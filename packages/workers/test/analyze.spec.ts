// OTOMIX Item 4 · Real Essentia.js analysis of decoded fixture audio (no mocks).
import { describe, it, expect, vi } from 'vitest';
import * as fs from 'node:fs';
import * as path from 'node:path';
import { decodeAll } from '../src/decode';
import type { DecodeFormat } from '../src/decode';
import { analyzePcm, toCamelot } from '../src/analyze';
import type { EssentiaEngine } from '../src/analyze';
import { analyzeWithEssentia } from '../src/essentia-browser';

const FX = path.resolve(__dirname, 'fixtures');
const CAMELOT = /^([1-9]|1[0-2])[AB]$/;

async function decodeFixture(name: string, format: DecodeFormat): Promise<Float32Array> {
  const bytes = new Uint8Array(fs.readFileSync(path.join(FX, name)));
  const decoded = await decodeAll(bytes, format, 't', 's');
  if (!decoded.ok) throw new Error(decoded.message);
  expect(decoded.value.sampleRate).toBe(44100);
  return decoded.value.pcm;
}

describe('analyzeWithEssentia on real decoded fixtures', () => {
  for (const [name, format] of [
    ['5s-48khz-stereo.flac', 'flac'],
    ['5s-48khz-stereo.wav', 'wav'],
    ['5s-48khz-stereo.mp3', 'mp3'],
  ] as const) {
    it(`analyzes ${name}: BPM, Camelot key and energy are real values`, async () => {
      const pcm = await decodeFixture(name, format);
      const result = analyzeWithEssentia(pcm, 44100);
      expect(result.ok).toBe(true);
      if (!result.ok) return;
      const { bpm, camelotKey, energy } = result.value;
      expect(Number.isFinite(bpm)).toBe(true);
      expect(bpm).toBeGreaterThan(0);
      expect(bpm).not.toBe(120);
      expect(camelotKey).toMatch(CAMELOT);
      expect(camelotKey).not.toBe('8');
      expect(Number.isFinite(energy)).toBe(true);
      expect(energy).toBeGreaterThanOrEqual(0);
      expect(energy).toBeLessThanOrEqual(1);
      expect(energy).not.toBe(4.5);
    });
  }

  it('is deterministic and independent between runs (WASM state is released)', async () => {
    const pcm = await decodeFixture('5s-48khz-stereo.flac', 'flac');
    const first = analyzeWithEssentia(pcm, 44100);
    const second = analyzeWithEssentia(pcm, 44100);
    expect(second).toEqual(first);
  });

  it('rejects PCM that is not 44100 Hz with INVALID_PCM (no fallback values)', () => {
    const result = analyzeWithEssentia(new Float32Array(48000 * 5), 48000);
    expect(result).toMatchObject({ ok: false, error: { code: 'INVALID_PCM' } });
  });

  it('rejects PCM that is too short with INVALID_PCM', () => {
    const result = analyzeWithEssentia(new Float32Array(1000), 44100);
    expect(result).toMatchObject({ ok: false, error: { code: 'INVALID_PCM' } });
  });

  it('rejects non-finite PCM with INVALID_PCM', () => {
    const pcm = new Float32Array(44100 * 3);
    pcm[10] = Number.NaN;
    expect(analyzeWithEssentia(pcm, 44100)).toMatchObject({
      ok: false,
      error: { code: 'INVALID_PCM' },
    });
  });

  it('reports ANALYSIS_FAILED for digital silence instead of inventing a tempo', () => {
    const result = analyzeWithEssentia(new Float32Array(44100 * 5), 44100);
    expect(result).toMatchObject({ ok: false, error: { code: 'ANALYSIS_FAILED' } });
  });

  it('measures the tempo and key of a synthetic 128 BPM C-major signal', () => {
    const sampleRate = 44100;
    const seconds = 24;
    const beatSamples = Math.round((60 / 128) * sampleRate);
    const pcm = new Float32Array(sampleRate * seconds);
    const chord = [261.63, 329.63, 392.0];
    for (let i = 0; i < pcm.length; i++) {
      const t = i / sampleRate;
      let sample = 0.08 * chord.reduce((sum, f) => sum + Math.sin(2 * Math.PI * f * t), 0);
      const sinceBeat = i % beatSamples;
      if (sinceBeat < 2205) {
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

    const result = analyzePcm(new Float32Array(44100 * 3), 44100, () => engine);

    expect(result).toMatchObject({
      ok: false,
      error: { code: 'ANALYSIS_FAILED', message: 'wasm exploded' },
    });
    expect(vector.delete).toHaveBeenCalledOnce();
    expect(engine.shutdown).toHaveBeenCalledOnce();
  });
});
