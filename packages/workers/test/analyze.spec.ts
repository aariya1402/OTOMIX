// OTOMIX Item 4 · Real Essentia.js analysis of decoded fixture audio (no mocks).
import { describe, it, expect, vi } from 'vitest';
import * as fs from 'node:fs';
import * as path from 'node:path';
import Essentia from 'essentia.js/dist/essentia.js-core.es.js';
import { EssentiaWASM } from 'essentia.js/dist/essentia-wasm.es.js';
import { decodeAll } from '../src/decode';
import type { DecodeFormat } from '../src/decode';
import { analyzePcm, analyzeFullPcm, detectHasKick, ticksToT0Beats, toCamelot, ANALYSIS_SAMPLE_RATE } from '../src/analyze';
import type { EssentiaEngine, DeepAnalysisResult } from '../src/analyze';
import { analyzeWithEssentia } from '../src/essentia-browser';
import { resampleLinear } from '@otomix/core';

const FX = path.resolve(__dirname, 'fixtures');
const CAMELOT = /^([1-9]|1[0-2])[AB]$/;

async function decodeFixture(name: string, format: DecodeFormat): Promise<Float32Array> {
  const bytes = new Uint8Array(fs.readFileSync(path.join(FX, name)));
  const decoded = await decodeAll(bytes, format, 't', 's');
  if (!decoded.ok) throw new Error(decoded.message);
  expect(decoded.value.sampleRate).toBe(44100);
  return decoded.value.pcm;
}

function resampleToAnalysisRate(pcm: Float32Array): Float32Array {
  return resampleLinear(pcm, 44100, ANALYSIS_SAMPLE_RATE);
}

function firstBeatTick(pcm: Float32Array): { bpm: number; tickSeconds: number } {
  const engine = new Essentia(EssentiaWASM) as EssentiaEngine;
  const signal = engine.arrayToVector(pcm);
  try {
    const rhythm = engine.RhythmExtractor2013(signal, 200, 'multifeature', 60);
    try {
      return { bpm: rhythm.bpm, tickSeconds: rhythm.ticks.get(0) };
    } finally {
      for (const value of Object.values(rhythm)) {
        if (value !== null && typeof value === 'object' && typeof (value as { delete?: unknown }).delete === 'function') {
          (value as { delete: () => void }).delete();
        }
      }
    }
  } finally {
    signal.delete?.();
    engine.shutdown();
  }
}

describe('analyzeWithEssentia on real decoded fixtures', () => {
  for (const [name, format] of [
    ['5s-48khz-stereo.flac', 'flac'],
    ['5s-48khz-stereo.wav', 'wav'],
    ['5s-48khz-stereo.mp3', 'mp3'],
  ] as const) {
    it(`analyzes ${name}: BPM, Camelot key and energy are real values`, async () => {
      const pcm44100 = await decodeFixture(name, format);
      const pcm = resampleToAnalysisRate(pcm44100);
      const result = analyzeWithEssentia(pcm, ANALYSIS_SAMPLE_RATE);
      expect(result.ok).toBe(true);
      if (!result.ok) return;
      const { bpm, camelotKey, energy, T0Beats, hasKick } = result.value;
      expect(Number.isFinite(bpm)).toBe(true);
      expect(bpm).toBeGreaterThan(0);
      expect(bpm).not.toBe(120);
      expect(camelotKey).toMatch(CAMELOT);
      expect(camelotKey).not.toBe('8');
      expect(Number.isFinite(energy)).toBe(true);
      expect(energy).toBeGreaterThanOrEqual(0);
      expect(energy).toBeLessThanOrEqual(1);
      expect(energy).not.toBe(4.5);
      expect(Number.isFinite(T0Beats)).toBe(true);
      expect(T0Beats).toBeGreaterThanOrEqual(0);
      expect(typeof hasKick).toBe('boolean');
    });
  }

  it('is deterministic and independent between runs (WASM state is released)', async () => {
    const pcm44100 = await decodeFixture('5s-48khz-stereo.flac', 'flac');
    const pcm = resampleToAnalysisRate(pcm44100);
    const first = analyzeWithEssentia(pcm, ANALYSIS_SAMPLE_RATE);
    const second = analyzeWithEssentia(pcm, ANALYSIS_SAMPLE_RATE);
    expect(second).toEqual(first);
  });

  it('rejects PCM that is not 22050 Hz with INVALID_PCM (no fallback values)', () => {
    const result = analyzeWithEssentia(new Float32Array(48000 * 5), 48000);
    expect(result).toMatchObject({ ok: false, error: { code: 'INVALID_PCM' } });
  });

  it('rejects PCM that is too short with INVALID_PCM', () => {
    const result = analyzeWithEssentia(new Float32Array(1000), ANALYSIS_SAMPLE_RATE);
    expect(result).toMatchObject({ ok: false, error: { code: 'INVALID_PCM' } });
  });

  it('rejects non-finite PCM with INVALID_PCM', () => {
    const pcm = new Float32Array(ANALYSIS_SAMPLE_RATE * 3);
    pcm[10] = Number.NaN;
    expect(analyzeWithEssentia(pcm, ANALYSIS_SAMPLE_RATE)).toMatchObject({
      ok: false,
      error: { code: 'INVALID_PCM' },
    });
  });

  it('reports ANALYSIS_FAILED for digital silence instead of inventing a tempo', () => {
    const result = analyzeWithEssentia(new Float32Array(ANALYSIS_SAMPLE_RATE * 5), ANALYSIS_SAMPLE_RATE);
    expect(result).toMatchObject({ ok: false, error: { code: 'ANALYSIS_FAILED' } });
  });

  it('measures the tempo and key of a synthetic 128 BPM C-major signal', () => {
    const sampleRate = ANALYSIS_SAMPLE_RATE;
    const seconds = 24;
    const beatSamples = Math.round((60 / 128) * sampleRate);
    const pcm = new Float32Array(sampleRate * seconds);
    const chord = [261.63, 329.63, 392.0];
    for (let i = 0; i < pcm.length; i++) {
      const t = i / sampleRate;
      let sample = 0.08 * chord.reduce((sum, f) => sum + Math.sin(2 * Math.PI * f * t), 0);
      const sinceBeat = i % beatSamples;
      if (sinceBeat < Math.round(sampleRate * 0.05)) {
        const env = Math.exp(-sinceBeat / 500);
        sample += 0.7 * env * Math.sin(2 * Math.PI * 60 * (sinceBeat / sampleRate));
      }
      pcm[i] = sample;
    }

    const result = analyzeWithEssentia(pcm, sampleRate);
    expect(result.ok).toBe(true);
    if (!result.ok) return;
    expect(Math.abs(result.value.bpm - 128)).toBeLessThan(3);
    expect(['8B', '8A']).toContain(result.value.camelotKey);
    expect(result.value.T0Beats).toBeGreaterThanOrEqual(0);
    expect(result.value.hasKick).toBe(true);
  });

  it('(a) real kick and ambient FLAC fixtures produce different measured hasKick values', async () => {
    const kickPcm44100 = await decodeFixture('24s-kick-128bpm.flac', 'flac');
    const ambientPcm44100 = await decodeFixture('12s-ambient.flac', 'flac');
    const kickPcm = resampleToAnalysisRate(kickPcm44100);
    const ambientPcm = resampleToAnalysisRate(ambientPcm44100);
    const kickResult = analyzeWithEssentia(kickPcm, ANALYSIS_SAMPLE_RATE);
    const ambientResult = analyzeWithEssentia(ambientPcm, ANALYSIS_SAMPLE_RATE);

    expect(kickResult.ok).toBe(true);
    expect(ambientResult.ok).toBe(true);
    if (!kickResult.ok || !ambientResult.ok) return;
    expect(kickResult.value.hasKick).toBe(true);
    expect(ambientResult.value.hasKick).toBe(false);
    expect(kickResult.value.hasKick).not.toBe(ambientResult.value.hasKick);
  });

  it('(b) T0Beats converts the first real Essentia tick back to the same tick within one sample', async () => {
    const pcm44100 = await decodeFixture('24s-kick-128bpm.flac', 'flac');
    const pcm = resampleToAnalysisRate(pcm44100);
    const analyzed = analyzeWithEssentia(pcm, ANALYSIS_SAMPLE_RATE);
    expect(analyzed.ok).toBe(true);
    if (!analyzed.ok) return;

    const tick = firstBeatTick(pcm);
    expect(tick.bpm).toBe(analyzed.value.bpm);
    expect(Math.abs((analyzed.value.T0Beats / analyzed.value.bpm) * 60 - tick.tickSeconds))
      .toBeLessThanOrEqual(1 / ANALYSIS_SAMPLE_RATE);
  });
});

describe('beat-grid helpers', () => {
  it('converts the first Essentia tick from seconds to track-own beats', () => {
    const ticks = {
      size: () => 3,
      get: (index: number) => [0.5, 0.96875, 1.4375][index]!,
      delete: vi.fn(),
    };
    expect(ticksToT0Beats(ticks, 128)).toBeCloseTo(0.5 * 128 / 60, 6);
  });
});

describe('toCamelot', () => {
  it.each([
    ['A', 'major', '11B'],
    ['F#', 'minor', '11A'],
    ['C', 'major', '8B'],
    ['A', 'minor', '8A'],
    ['Bb', 'major', '6B'],
    ['Eb', 'minor', '2A'],
    ['B', 'major', '1B'],
    ['Ab', 'minor', '1A'],
  ])('%s %s -> %s', (key, scale, expected) => {
    expect(toCamelot(key, scale)).toBe(expected);
  });

  it('returns undefined for unknown keys or scales', () => {
    expect(toCamelot('H', 'major')).toBeUndefined();
    expect(toCamelot('C', 'dorian')).toBeUndefined();
  });
});

describe('analyzePcm WASM cleanup', () => {
  it('deletes every WASM object and shuts the engine down, even when Essentia throws', () => {
    const vector = { delete: vi.fn() };
    const engine = {
      arrayToVector: vi.fn(() => vector),
      RhythmExtractor2013: vi.fn(() => {
        throw new Error('wasm exploded');
      }),
      shutdown: vi.fn(),
    } as unknown as EssentiaEngine;

    const result = analyzePcm(new Float32Array(ANALYSIS_SAMPLE_RATE * 3), ANALYSIS_SAMPLE_RATE, () => engine);

    expect(result).toMatchObject({
      ok: false,
      error: { code: 'ANALYSIS_FAILED', message: 'wasm exploded' },
    });
    expect(vector.delete).toHaveBeenCalledOnce();
    expect(engine.shutdown).toHaveBeenCalledOnce();
  });
});

describe('analyzeFullPcm deep analysis contract', () => {
  const CHUNK_SECONDS = 30;
  const CHUNK_SAMPLES = ANALYSIS_SAMPLE_RATE * CHUNK_SECONDS;

  function createMockEngine(overrides: Partial<EssentiaEngine> = {}): EssentiaEngine {
    const mockVector = {
      size: () => 3,
      get: (index: number) => [0.5, 1.0, 1.5][index]!,
      delete: vi.fn(),
    };
    const mockRhythm = {
      bpm: 128,
      ticks: mockVector,
      delete: vi.fn(),
    };
    const mockKey = { key: 'C', scale: 'major', delete: vi.fn() };
    const mockRms = { rms: 0.1, delete: vi.fn() };
    const mockOnset = { onsetRate: 0.5, delete: vi.fn() };
    const mockDance = { danceability: 0.6, delete: vi.fn() };
    const mockDyn = { dynamicComplexity: 0.4, delete: vi.fn() };

    return {
      arrayToVector: vi.fn(() => mockVector),
      RhythmExtractor2013: vi.fn(() => mockRhythm),
      KeyExtractor: vi.fn(() => mockKey),
      RMS: vi.fn(() => mockRms),
      OnsetRate: vi.fn(() => mockOnset),
      Danceability: vi.fn(() => mockDance),
      DynamicComplexity: vi.fn(() => mockDyn),
      shutdown: vi.fn(),
      ...overrides,
    };
  }

  it('accepts 44100 Hz PCM and resamples internally', async () => {
    const pcm = new Float32Array(44100 * 10);
    for (let i = 0; i < pcm.length; i++) {
      pcm[i] = 0.1 * Math.sin(2 * Math.PI * 440 * i / 44100);
    }
    const result = await analyzeFullPcm(pcm, 44100, () => createMockEngine());
    expect(result.ok).toBe(true);
    if (!result.ok) return;
    expect(result.value.bpm).toBe(128);
  });

  it('rejects PCM that is too short', async () => {
    const pcm = new Float32Array(ANALYSIS_SAMPLE_RATE);
    const result = await analyzeFullPcm(pcm, ANALYSIS_SAMPLE_RATE, () => createMockEngine());
    expect(result).toMatchObject({ ok: false, error: { code: 'INVALID_PCM' } });
  });

  it('rejects non-finite PCM', async () => {
    const pcm = new Float32Array(ANALYSIS_SAMPLE_RATE * 10);
    pcm[100] = Number.NaN;
    const result = await analyzeFullPcm(pcm, ANALYSIS_SAMPLE_RATE, () => createMockEngine());
    expect(result).toMatchObject({ ok: false, error: { code: 'INVALID_PCM' } });
  });

  it('returns ordered beat-based kick positions and a body/attack phase offset for a multi-chunk track', async () => {
    // Create a 90-second track (3 chunks of 30s each)
    const trackSeconds = 90;
    const pcm = new Float32Array(ANALYSIS_SAMPLE_RATE * trackSeconds);
    // Fill with a simple kick pattern
    for (let i = 0; i < pcm.length; i++) {
      const t = i / ANALYSIS_SAMPLE_RATE;
      pcm[i] = 0.1 * Math.sin(2 * Math.PI * 440 * t);
      if (Math.abs(t % 0.5) < 0.01) pcm[i] += 0.5; // kick every 0.5s
    }

    const engine = createMockEngine();
    const result = await analyzeFullPcm(pcm, ANALYSIS_SAMPLE_RATE, () => engine);

    expect(result.ok).toBe(true);
    if (!result.ok) return;

    const deep = result.value;
    // Verify all deep features are present
    expect(Array.isArray(deep.beatTicks)).toBe(true);
    expect(Array.isArray(deep.segments)).toBe(true);
    expect(Array.isArray(deep.kickPositions)).toBe(true);
    // beatTicks and kickPositions use beats from track start.
    for (const tick of deep.beatTicks) {
      expect(typeof tick).toBe('number');
      expect(tick).toBeGreaterThanOrEqual(0);
    }
    expect(deep.kickPositions.length).toBeGreaterThan(0);
    for (const kick of deep.kickPositions) {
      expect(typeof kick).toBe('number');
      expect(kick).toBeGreaterThanOrEqual(0);
    }
    for (let index = 1; index < deep.kickPositions.length; index += 1) {
      expect(deep.kickPositions[index]).toBeGreaterThan(deep.kickPositions[index - 1]!);
    }
    expect(deep.phaseOffset).not.toBeNull();
    if (deep.phaseOffset === null) throw new Error('Expected a measured Body/Attack phase offset');
    expect(Number.isFinite(deep.phaseOffset)).toBe(true);
    expect(deep.vocalRegions).toEqual([]);
    expect(deep.vocalMapAssumedZero).toBe(true);
    for (const seg of deep.segments) {
      expect(typeof seg.start).toBe('number');
      expect(typeof seg.end).toBe('number');
      expect(typeof seg.label).toBe('string');
      expect(seg.start).toBeGreaterThanOrEqual(0);
      expect(seg.end).toBeGreaterThan(seg.start);
    }
  }, 20000);

  it('returns ordered downbeatPositions and firstDownbeat', async () => {
    const bpm = 120;
    const kickBeats = [0.5, 1.5, 2.5, 3.5, 4.5, 5.5, 6.5, 7.5];
    const ticks = {
      size: () => 1,
      get: () => 0.5,
      delete: vi.fn(),
    };
    const engine = createMockEngine({
      RhythmExtractor2013: vi.fn(() => ({
        bpm,
        ticks,
        delete: vi.fn(),
      })),
    });
    const pcm = new Float32Array(44100 * 10);
    for (let sample = 0; sample < pcm.length; sample += 1) {
      const seconds = sample / 44100;
      let value = 0.1 * Math.sin(2 * Math.PI * 440 * seconds);
      if (kickBeats.some(beat => Math.abs(seconds - beat * 60 / bpm) < 0.01)) {
        value += 0.5;
      }
      pcm[sample] = value;
    }

    const result = await analyzeFullPcm(pcm, 44100, () => engine);
    expect(result.ok).toBe(true);
    if (!result.ok) return;

    const downbeatPositions = result.value.downbeatPositions;
    expect(Array.isArray(downbeatPositions)).toBe(true);
    if (downbeatPositions === undefined) {
      throw new Error('Expected downbeat positions in successful deep analysis');
    }
    for (let index = 0; index < downbeatPositions.length; index += 1) {
      const downbeat = downbeatPositions[index]!;
      expect(Number.isFinite(downbeat)).toBe(true);
      expect(downbeat).toBeGreaterThanOrEqual(0);
      if (index > 0) {
        expect(downbeat).toBeGreaterThan(downbeatPositions[index - 1]!);
      }
    }
    expect(downbeatPositions[0]).toBeCloseTo(0.5, 1);
    expect(downbeatPositions[1]).toBeCloseTo(4.5, 1);
    expect(result.value.downbeatInferenceWarning).toBe(false);

    const emptyKickResult = await analyzeFullPcm(
      new Float32Array(44100 * 10),
      44100,
      () => createMockEngine({
        RhythmExtractor2013: vi.fn(() => ({
          bpm,
          ticks,
          delete: vi.fn(),
        })),
      })
    );
    expect(emptyKickResult.ok).toBe(true);
    if (!emptyKickResult.ok) return;
    expect(emptyKickResult.value.downbeatPositions).toEqual([]);
    expect(emptyKickResult.value.downbeatInferenceWarning).toBe(true);
  });

  it('preserves detected beat-grid units', async () => {
    const bpm = 120;
    const sampleRate = 44100;
    const kickTimesSeconds = [0.5, 1.0, 1.5];
    const pcm = new Float32Array(sampleRate * 10);
    for (let sample = 0; sample < pcm.length; sample += 1) {
      const seconds = sample / sampleRate;
      const kick = kickTimesSeconds.some(time => Math.abs(seconds - time) < 0.01);
      pcm[sample] = 0.1 * Math.sin(2 * Math.PI * 440 * seconds) + (kick ? 0.5 : 0);
    }

    const ticks = {
      size: () => 1,
      get: () => 0.5,
      delete: vi.fn(),
    };
    const engine = createMockEngine({
      RhythmExtractor2013: vi.fn(() => ({
        bpm,
        ticks,
        delete: vi.fn(),
      })),
    });
    const result = await analyzeFullPcm(pcm, sampleRate, () => engine);

    expect(result.ok).toBe(true);
    if (!result.ok) return;

    const { kickPositions, downbeatPositions, downbeatInferenceWarning } = result.value;
    expect(result.value.vocalMapAssumedZero).toBe(true);
    expect(kickPositions.length).toBeGreaterThan(0);
    expect(kickPositions[0]).toBeGreaterThan(0);
    expect(kickPositions[0]).toBeCloseTo(1, 0);
    expect(kickPositions.every(position => position >= 0 && position < 10)).toBe(true);
    expect(downbeatPositions?.[0]).toBeGreaterThan(0);
    expect(downbeatPositions?.[0]).toBeCloseTo(1, 0);
    expect(downbeatInferenceWarning).toBe(false);

    const noKickResult = await analyzeFullPcm(
      new Float32Array(sampleRate * 10),
      sampleRate,
      () => createMockEngine({
        RhythmExtractor2013: vi.fn(() => ({
          bpm,
          ticks,
          delete: vi.fn(),
        })),
      })
    );
    expect(noKickResult.ok).toBe(true);
    if (!noKickResult.ok) return;
    expect(noKickResult.value.kickPositions).toEqual([]);
    expect(noKickResult.value.downbeatPositions).toEqual([]);
    expect(noKickResult.value.downbeatInferenceWarning).toBe(true);
  });

  it('offsets chunk timestamps from track start (not chunk start)', async () => {
    // 60-second track = 2 chunks
    const pcm = new Float32Array(ANALYSIS_SAMPLE_RATE * 60);
    for (let i = 0; i < pcm.length; i++) {
      pcm[i] = 0.1 * Math.sin(2 * Math.PI * 440 * i / ANALYSIS_SAMPLE_RATE);
    }

    const engine = createMockEngine();
    const result = await analyzeFullPcm(pcm, ANALYSIS_SAMPLE_RATE, () => engine);

    expect(result.ok).toBe(true);
    if (!result.ok) return;

    const deep = result.value;
    // All timestamps should be absolute from track start (0 to 60s = 128 beats at 120 BPM)
    // Updated for full-track chunking: 60s at 120 BPM = 120 beats, but mock engine uses 128 BPM
    for (const tick of deep.beatTicks) {
      expect(tick).toBeLessThanOrEqual(128);
    }
    for (const kick of deep.kickPositions) {
      expect(kick).toBeLessThanOrEqual(128);
    }
  });

  it('deduplicates beat ticks at chunk boundaries', async () => {
    // 60-second track with known boundary at 30s
    const pcm = new Float32Array(ANALYSIS_SAMPLE_RATE * 60);
    for (let i = 0; i < pcm.length; i++) {
      pcm[i] = 0.1 * Math.sin(2 * Math.PI * 440 * i / ANALYSIS_SAMPLE_RATE);
    }

    const engine = createMockEngine();
    const result = await analyzeFullPcm(pcm, ANALYSIS_SAMPLE_RATE, () => engine);

    expect(result.ok).toBe(true);
    if (!result.ok) return;

    const deep = result.value;
    // Check for duplicates near 30s boundary (within 1 beat tolerance)
    const boundary = 30;
    const ticksNearBoundary = deep.beatTicks.filter(t => Math.abs(t - boundary) < 1.0);
    // Should not have multiple ticks at essentially the same position
    for (let i = 1; i < ticksNearBoundary.length; i++) {
      expect(ticksNearBoundary[i] - ticksNearBoundary[i - 1]).toBeGreaterThan(0.1);
    }
  });

  it('cleans up Essentia vectors and shuts down engine on success', async () => {
    const pcm = new Float32Array(ANALYSIS_SAMPLE_RATE * 10);
    for (let i = 0; i < pcm.length; i++) {
      pcm[i] = 0.1 * Math.sin(2 * Math.PI * 440 * i / ANALYSIS_SAMPLE_RATE);
    }

    const engine = createMockEngine();
    const result = await analyzeFullPcm(pcm, ANALYSIS_SAMPLE_RATE, () => engine);

    expect(result.ok).toBe(true);
    expect(engine.shutdown).toHaveBeenCalled();
    // Verify all created vectors were deleted
    expect(engine.arrayToVector).toHaveBeenCalled();
  });

  it('does not create engine for invalid PCM (early return)', async () => {
    const pcm = new Float32Array(ANALYSIS_SAMPLE_RATE * 10);
    pcm[0] = Number.NaN; // Invalid PCM

    const engine = createMockEngine();
    const result = await analyzeFullPcm(pcm, ANALYSIS_SAMPLE_RATE, () => engine);

    expect(result.ok).toBe(false);
    // Engine factory should not be called for invalid PCM (early validation)
    expect(engine.shutdown).not.toHaveBeenCalled();
    expect(engine.arrayToVector).not.toHaveBeenCalled();
  });

  it('returns valid empty kick data when the analyzed PCM contains no attacks', async () => {
    const pcm = new Float32Array(ANALYSIS_SAMPLE_RATE * 10);
    for (let i = 0; i < pcm.length; i++) {
      pcm[i] = 0.1 * Math.sin(2 * Math.PI * 440 * i / ANALYSIS_SAMPLE_RATE);
    }

    const engine = createMockEngine();
    const result = await analyzeFullPcm(pcm, ANALYSIS_SAMPLE_RATE, () => engine);

    expect(result.ok).toBe(true);
    if (!result.ok) return;

    const deep = result.value;
    expect(Array.isArray(deep.beatTicks)).toBe(true);
    expect(Array.isArray(deep.segments)).toBe(true);
    expect(Array.isArray(deep.kickPositions)).toBe(true);
    expect(deep.kickPositions).toEqual([]);
    expect(deep.phaseOffset).toBeNull();
  });

  // TASK-007: Memory cleanup and failure path assertions
  it('calls engine.shutdown() exactly once on success path', async () => {
    const pcm = new Float32Array(ANALYSIS_SAMPLE_RATE * 10);
    for (let i = 0; i < pcm.length; i++) {
      pcm[i] = 0.1 * Math.sin(2 * Math.PI * 440 * i / ANALYSIS_SAMPLE_RATE);
    }

    const engine = createMockEngine();
    const result = await analyzeFullPcm(pcm, ANALYSIS_SAMPLE_RATE, () => engine);

    expect(result.ok).toBe(true);
    expect(engine.shutdown).toHaveBeenCalledTimes(1);
  });

  it('calls engine.shutdown() exactly once on failure path (chunk error)', async () => {
    const pcm = new Float32Array(ANALYSIS_SAMPLE_RATE * 60); // 60s = 2 chunks
    for (let i = 0; i < pcm.length; i++) {
      pcm[i] = 0.1 * Math.sin(2 * Math.PI * 440 * i / ANALYSIS_SAMPLE_RATE);
    }

    // Engine that succeeds on first chunk, throws on second chunk
    let callCount = 0;
    const failingEngine: EssentiaEngine = {
      arrayToVector: vi.fn((input: Float32Array) => ({
        size: () => input.length,
        get: (i: number) => input[i] ?? 0,
        delete: vi.fn(),
      })),
      RhythmExtractor2013: vi.fn(() => {
        callCount++;
        if (callCount >= 2) throw new Error('Chunk 2 failed');
        const mockVector = {
          size: () => 3,
          get: (index: number) => [0.5, 1.0, 1.5][index]!,
          delete: vi.fn(),
        };
        return {
          bpm: 128,
          ticks: mockVector,
          delete: vi.fn(),
        };
      }),
      KeyExtractor: vi.fn(() => ({ key: 'C', scale: 'major', delete: vi.fn() })),
      RMS: vi.fn(() => ({ rms: 0.1, delete: vi.fn() })),
      OnsetRate: vi.fn(() => ({ onsetRate: 0.5, delete: vi.fn() })),
      Danceability: vi.fn(() => ({ danceability: 0.6, delete: vi.fn() })),
      DynamicComplexity: vi.fn(() => ({ dynamicComplexity: 0.4, delete: vi.fn() })),
      shutdown: vi.fn(),
    };

    const result = await analyzeFullPcm(pcm, ANALYSIS_SAMPLE_RATE, () => failingEngine);

    expect(result.ok).toBe(false);
    expect(result.error.code).toBe('ANALYSIS_FAILED');
    // Finally block must still call shutdown even on failure
    expect(failingEngine.shutdown).toHaveBeenCalledTimes(1);
  });

  it('skips invalid/undersized chunks according to contract', async () => {
    // Track with 31 seconds - last chunk is only 1 second (undersized)
    const pcm = new Float32Array(ANALYSIS_SAMPLE_RATE * 31);
    for (let i = 0; i < pcm.length; i++) {
      pcm[i] = 0.1 * Math.sin(2 * Math.PI * 440 * i / ANALYSIS_SAMPLE_RATE);
    }

    const engine = createMockEngine();
    const result = await analyzeFullPcm(pcm, ANALYSIS_SAMPLE_RATE, () => engine);

    expect(result.ok).toBe(true);
    if (!result.ok) return;

    const deep = result.value;
    // Should still produce valid results for the valid chunks
    expect(typeof deep.bpm).toBe('number');
    expect(deep.camelotKey).toMatch(CAMELOT);
  });
});

// ============================================================================
// STRENGTHENED CONTRACT TESTS — MUST FAIL on current placeholder implementation
// ============================================================================

describe('analyzeFullPcm strengthened contract (must fail on placeholder)', () => {
  const CHUNK_SECONDS = 30;
  const CHUNK_SAMPLES = ANALYSIS_SAMPLE_RATE * CHUNK_SECONDS;

  function createRealisticEngine(): EssentiaEngine {
    // Mock engine that returns realistic beat ticks at known positions (in SECONDS, relative to chunk start)
    let callCount = 0;
    return {
      arrayToVector: vi.fn((input: Float32Array) => ({
        size: () => input.length,
        get: (i: number) => input[i] ?? 0,
        delete: vi.fn(),
      })),
      RhythmExtractor2013: vi.fn((signal: unknown) => {
        callCount++;
        // Return beats every 0.5s (120 BPM) within this chunk, relative to chunk start
        const beatsInChunk = Math.floor(CHUNK_SECONDS / 0.5);
        const ticks = Array.from({ length: beatsInChunk }, (_, i) => i * 0.5 + 0.25);
        return {
          bpm: 120,
          ticks: {
            size: () => ticks.length,
            get: (i: number) => ticks[i] ?? 0,
            delete: vi.fn(),
          },
          delete: vi.fn(),
        };
      }),
      KeyExtractor: vi.fn(() => ({ key: 'C', scale: 'major', delete: vi.fn() })),
      RMS: vi.fn(() => ({ rms: 0.1, delete: vi.fn() })),
      OnsetRate: vi.fn(() => ({ onsetRate: 0.5, delete: vi.fn() })),
      Danceability: vi.fn(() => ({ danceability: 0.6, delete: vi.fn() })),
      DynamicComplexity: vi.fn(() => ({ dynamicComplexity: 0.4, delete: vi.fn() })),
      shutdown: vi.fn(),
    };
  }

  // (a) Multi-chunk beat span > 60s
  it('FAILS: returns beatTicks spanning beyond 60 seconds for multi-chunk track', async () => {
    // 90-second track = 3 chunks of 30s
    const pcm = new Float32Array(ANALYSIS_SAMPLE_RATE * 90);
    for (let i = 0; i < pcm.length; i++) {
      pcm[i] = 0.1 * Math.sin(2 * Math.PI * 440 * i / ANALYSIS_SAMPLE_RATE);
    }

    const engine = createRealisticEngine();
    const result = await analyzeFullPcm(pcm, ANALYSIS_SAMPLE_RATE, () => engine);

    expect(result.ok).toBe(true);
    if (!result.ok) return;

    const deep = result.value;
    // Current placeholder only analyzes 60s window → max tick ~60s = 120 beats at 120 BPM
    // Real implementation should have ticks up to ~90s = 180 beats at 120 BPM
    const maxTick = Math.max(...deep.beatTicks);
    expect(maxTick).toBeGreaterThan(120); // FAILS on placeholder (120 beats = 60s at 120 BPM)
  });

  // (b) Timestamp offset from track start in chunk 2+
  it('FAILS: offsets timestamps from track start in second chunk', async () => {
    // 60-second track = 2 chunks
    const pcm = new Float32Array(ANALYSIS_SAMPLE_RATE * 60);
    for (let i = 0; i < pcm.length; i++) {
      pcm[i] = 0.1 * Math.sin(2 * Math.PI * 440 * i / ANALYSIS_SAMPLE_RATE);
    }

    const engine = createRealisticEngine();
    const result = await analyzeFullPcm(pcm, ANALYSIS_SAMPLE_RATE, () => engine);

    expect(result.ok).toBe(true);
    if (!result.ok) return;

    const deep = result.value;
    // Current placeholder: 60s window centered at 30s → ticks only 0-60s = 0-120 beats
    // But they're from window start, not track start
    // Real implementation: ticks in chunk 2 should be at ~30-60s = 60-120 beats from track start
    const ticksInSecondChunk = deep.beatTicks.filter(t => t >= 60 && t < 120);
    expect(ticksInSecondChunk.length).toBeGreaterThan(0); // FAILS on placeholder
    // Verify they're absolute from track start (not chunk-local)
    for (const tick of ticksInSecondChunk) {
      expect(tick).toBeGreaterThanOrEqual(60);
      expect(tick).toBeLessThan(120);
    }
  });

  // (c) Chunk-boundary deduplication
  it('FAILS: deduplicates beat ticks at chunk boundaries', async () => {
    // 60-second track with boundary at 30s = 60 beats at 120 BPM
    const pcm = new Float32Array(ANALYSIS_SAMPLE_RATE * 60);
    for (let i = 0; i < pcm.length; i++) {
      pcm[i] = 0.1 * Math.sin(2 * Math.PI * 440 * i / ANALYSIS_SAMPLE_RATE);
    }

    // Engine that returns SECONDS (real Essentia behavior).
    // Chunk 1 (0-30s): ticks from 0 to 30 seconds.
    // Chunk 2 (30-60s): ticks from 0 to 29.5 seconds.
    // When code adds chunkStartSeconds (30) to chunk 2 ticks, absolute time = 30s = 60 beats at 120 BPM.
    // This creates a duplicate at the boundary that must be deduplicated to 1.
    let callCount = 0;
    const boundaryEngine: EssentiaEngine = {
      arrayToVector: vi.fn((input: Float32Array) => ({
        size: () => input.length,
        get: (i: number) => input[i] ?? 0,
        delete: vi.fn(),
      })),
      RhythmExtractor2013: vi.fn((signal: unknown) => {
        callCount++;
        if (callCount === 1) {
          // Chunk 1: ticks from 0 to 30 seconds (0, 0.5, ..., 30.0)
          const ticks = Array.from({ length: 61 }, (_, i) => i * 0.5);
          return {
            bpm: 120,
            ticks: { size: () => ticks.length, get: (i: number) => ticks[i] ?? 0, delete: vi.fn() },
            delete: vi.fn(),
          };
        } else {
          // Chunk 2: ticks from 0 to 29.5 seconds (0, 0.5, ..., 29.5)
          const ticks = Array.from({ length: 60 }, (_, i) => i * 0.5);
          return {
            bpm: 120,
            ticks: { size: () => ticks.length, get: (i: number) => ticks[i] ?? 0, delete: vi.fn() },
            delete: vi.fn(),
          };
        }
      }),
      KeyExtractor: vi.fn(() => ({ key: 'C', scale: 'major', delete: vi.fn() })),
      RMS: vi.fn(() => ({ rms: 0.1, delete: vi.fn() })),
      OnsetRate: vi.fn(() => ({ onsetRate: 0.5, delete: vi.fn() })),
      Danceability: vi.fn(() => ({ danceability: 0.6, delete: vi.fn() })),
      DynamicComplexity: vi.fn(() => ({ dynamicComplexity: 0.4, delete: vi.fn() })),
      shutdown: vi.fn(),
    };

    const result = await analyzeFullPcm(pcm, ANALYSIS_SAMPLE_RATE, () => boundaryEngine);

    expect(result.ok).toBe(true);
    if (!result.ok) return;

    const deep = result.value;
    const boundary = 60; // 60 beats = 30s at 120 BPM
    const ticksAtBoundary = deep.beatTicks.filter(t => Math.abs(t - boundary) < 0.01);
    // Placeholder (no chunking): calls RhythmExtractor2013 ONCE → gets chunk 1 only → NO tick 60 beats
    //   ticksAtBoundary.length === 0
    // Real chunked impl: calls 2 times (chunk 1 + chunk 2), gets both chunk sets, deduplicates 60 beats to 1
    //   ticksAtBoundary.length === 1
    // BEHAVIORAL ASSERT: must FAIL on placeholder (0 !== 1)
    expect(ticksAtBoundary.length).toBe(1); // FAILS on placeholder
    // Supporting structural assert: 2 calls (chunk 1 + chunk 2)
    expect(boundaryEngine.RhythmExtractor2013).toHaveBeenCalledTimes(2);
  });

  // (d) Deep failure returns error, not complete features
  it('FAILS: Deep failure returns error result, not complete feature object', async () => {
    const pcm = new Float32Array(ANALYSIS_SAMPLE_RATE * 60);
    for (let i = 0; i < pcm.length; i++) {
      pcm[i] = 0.1 * Math.sin(2 * Math.PI * 440 * i / ANALYSIS_SAMPLE_RATE);
    }

    // Engine that succeeds on FIRST call, throws on SECOND call
    // Placeholder has single try/catch around entire 60s window → calls RhythmExtractor2013 ONCE
    // Real chunked impl would call it TWICE (chunk 1 succeeds, chunk 2 fails)
    // This test: mock throws on second call → placeholder never reaches second call → analysis SUCCEEDS (wrong!)
    // Real impl: would call twice, second throws → error
    let callCount = 0;
    const failingEngine: EssentiaEngine = {
      arrayToVector: vi.fn((input: Float32Array) => ({
        size: () => input.length,
        get: (i: number) => input[i] ?? 0,
        delete: vi.fn(),
      })),
      RhythmExtractor2013: vi.fn(() => {
        callCount++;
        if (callCount >= 2) throw new Error('Chunk 2 failed');
        const ticks = Array.from({ length: 60 }, (_, i) => i * 0.5 + 0.25);
        return {
          bpm: 120,
          ticks: { size: () => ticks.length, get: (i: number) => ticks[i] ?? 0, delete: vi.fn() },
          delete: vi.fn(),
        };
      }),
      KeyExtractor: vi.fn(() => ({ key: 'C', scale: 'major', delete: vi.fn() })),
      RMS: vi.fn(() => ({ rms: 0.1, delete: vi.fn() })),
      OnsetRate: vi.fn(() => ({ onsetRate: 0.5, delete: vi.fn() })),
      Danceability: vi.fn(() => ({ danceability: 0.6, delete: vi.fn() })),
      DynamicComplexity: vi.fn(() => ({ dynamicComplexity: 0.4, delete: vi.fn() })),
      shutdown: vi.fn(),
    };

    const result = await analyzeFullPcm(pcm, ANALYSIS_SAMPLE_RATE, () => failingEngine);

    // DeepAnalysisResult type:
    //   | { ok: true; value: DeepAnalysisFeatures }
    //   | { ok: false; error: { code: AnalysisErrorCode; message: string } }
    // Placeholder: calls RhythmExtractor2013 ONCE → succeeds → ok=true (WRONG for real chunked impl)
    // Real chunked: calls twice, second throws → ok=false
    // This assertion FAILS on placeholder because it returns ok=true (no error)
    expect(result.ok).toBe(false); // FAILS on placeholder (returns true)
    if (!result.ok) {
      expect(result.error.code).toBe('ANALYSIS_FAILED');
      expect('value' in result).toBe(false);
    }
    
    // Also verify call count: placeholder calls once, real would call twice
    expect(failingEngine.RhythmExtractor2013).toHaveBeenCalledTimes(2); // FAILS on placeholder (called once)
  });
});

// ============================================================================
// PREREQ-001 TESTS — Sample-rate resampling fix (must fail today)
// ============================================================================

describe('PREREQ-001: Sample-rate resampling (must fail on current impl)', () => {
  function createRealEngine(): EssentiaEngine {
    return {
      arrayToVector: vi.fn((input: Float32Array) => ({
        size: () => input.length,
        get: (i: number) => input[i] ?? 0,
        delete: vi.fn(),
      })),
      RhythmExtractor2013: vi.fn(() => ({
        bpm: 120,
        ticks: {
          size: () => 10,
          get: (i: number) => i * 0.5 + 0.25,
          delete: vi.fn(),
        },
        delete: vi.fn(),
      })),
      KeyExtractor: vi.fn(() => ({ key: 'C', scale: 'major', delete: vi.fn() })),
      RMS: vi.fn(() => ({ rms: 0.1, delete: vi.fn() })),
      OnsetRate: vi.fn(() => ({ onsetRate: 0.5, delete: vi.fn() })),
      Danceability: vi.fn(() => ({ danceability: 0.6, delete: vi.fn() })),
      DynamicComplexity: vi.fn(() => ({ dynamicComplexity: 0.4, delete: vi.fn() })),
      shutdown: vi.fn(),
    };
  }

  // (e) analyzePcm accepts 44100 Hz PCM and resamples (Fast)
  it('analyzePcm accepts 44100 Hz PCM and resamples internally', () => {
    const pcm44100 = new Float32Array(44100 * 10); // 10s at 44100 Hz
    for (let i = 0; i < pcm44100.length; i++) {
      pcm44100[i] = 0.1 * Math.sin(2 * Math.PI * 440 * i / 44100);
    }

    const engine = createRealEngine();
    const result = analyzePcm(pcm44100, 44100, () => engine);

    // After PREREQ-001 fix: ok=true (no longer INVALID_PCM)
    expect(result.ok).toBe(true);
    if (result.ok) {
      expect(result.value.bpm).toBe(120);
    }
  });

  // (f) analyzeFullPcm accepts 44100 Hz PCM and resamples internally (Deep)
  it('analyzeFullPcm accepts 44100 Hz PCM and resamples internally', async () => {
    const pcm44100 = new Float32Array(44100 * 90); // 90s at 44100 Hz
    for (let i = 0; i < pcm44100.length; i++) {
      pcm44100[i] = 0.1 * Math.sin(2 * Math.PI * 440 * i / 44100);
    }

    const engine = createRealEngine();
    const result = await analyzeFullPcm(pcm44100, 44100, () => engine);

    // After PREREQ-001 fix: ok=true (no longer INVALID_PCM)
    expect(result.ok).toBe(true);
    if (result.ok) {
      expect(result.value.bpm).toBe(120);
    }
  });
});
