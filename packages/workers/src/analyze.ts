// OTOMIX §4.1 · Item 4 · Local-first BPM / Camelot key / energy analysis.

// Runtime-agnostic: the Essentia engine is injected so the same logic runs in a
// browser Web Worker (ES build) and in the Node engine worker (UMD build).
// Energy reuses the repo's computeEnergy() so the score keeps the §4.3 semantics.

import {
  computeEnergy,
  extractAttackGrid,
  extractBodyGrid,
  phaseOffset as calculatePhaseOffset,
  resampleLinear,
  secondsToBeats,
} from '@otomix/core';
import type { VocalRegion } from '@otomix/core';

// Optimized: analyze at 22050 Hz (half rate) for BPM/Key - sufficient for DJ analysis
export const ANALYSIS_SAMPLE_RATE = 22050;

// Decoder outputs 44100 Hz; we accept both 44100 and 22050 and resample internally.
const DECODER_SAMPLE_RATE = 44100;
const MIN_ANALYSIS_SAMPLES = ANALYSIS_SAMPLE_RATE * 2;
const SILENCE_RMS_FLOOR = 1e-4;
// Matches the gateway's accepted range for POST /api/v1/ingest-metadata (bpm 60..200).
const MIN_TEMPO_BPM = 60;
const MAX_TEMPO_BPM = 200;

// Analyze only a 60-second window from the middle of the track (standard DJ practice)
const ANALYSIS_WINDOW_SECONDS = 60;
const ANALYSIS_WINDOW_SAMPLES = ANALYSIS_SAMPLE_RATE * ANALYSIS_WINDOW_SECONDS;

// MT-21: duplicated from @otomix/core/vocal/fallback to avoid Vite web-worker bundling issues; keep behavior identical
function buildZeroVocalMap(frames: number, reason: string): {
  vMap: Float32Array;
  vocalMapAssumedZero: boolean;
  reason: string;
} {
  if (frames < 0) throw new Error('frames must be >= 0');
  const vMap = new Float32Array(frames);
  return {
    vMap,
    vocalMapAssumedZero: true,
    reason,
  };
}

export type AnalysisErrorCode = 'ANALYSIS_FAILED' | 'INVALID_PCM' | 'TIMEOUT';

export interface AnalysisFeatures {
  bpm: number;
  camelotKey: string;
  energy: number;
  T0Beats: number;
  hasKick: boolean;
}

export type AnalysisResult =
  | { ok: true; value: AnalysisFeatures }
  | { ok: false; error: { code: AnalysisErrorCode; message: string } };

// Deep analysis features (full track analysis)
export interface DeepAnalysisFeatures extends AnalysisFeatures {
  // Full beat grid from RhythmExtractor2013 (in beats from track start)
  beatTicks: number[];
  // Structural segments (intro, verse, chorus, etc.) — boundaries in beats from track start
  segments: Array<{ start: number; end: number; label: string | undefined }>;
  // Attack Grid onset positions across the full track (in beats from track start)
  kickPositions: number[];
  /** Track-relative downbeat positions (beat 1 of a 4/4 bar), in beats. */
  downbeatPositions?: number[];
  /** True when downbeats could not be inferred because no kick grid was available. */
  downbeatInferenceWarning?: boolean;
  // Median Body-minus-Attack peak offset in seconds; null when no body peaks were detected.
  phaseOffset: number | null;
  // Track-relative beat intervals; empty when vocal inference is unavailable.
  vocalRegions?: VocalRegion[];
  // True means the empty vocal map is an explicit fallback, not measured vocal absence.
  vocalMapAssumedZero?: boolean;
}

export type DeepAnalysisResult =
  | { ok: true; value: DeepAnalysisFeatures }
  | { ok: false; error: { code: AnalysisErrorCode; message: string } };

interface Disposable {
  delete?: () => void;
}

export interface EssentiaEngine {
  arrayToVector(input: Float32Array): Disposable;
  RhythmExtractor2013(signal: unknown, maxTempo: number, method: string, minTempo: number): {
    bpm: number;
    ticks: EssentiaFloatVector;
  } & Record<string, unknown>;
  KeyExtractor(
    audio: unknown,
    averageDetuningCorrection: boolean,
    frameSize: number,
    hopSize: number,
    hpcpSize: number,
    maxFrequency: number,
    maximumSpectralPeaks: number,
    minFrequency: number,
    pcpThreshold: number,
    profileType: string,
    sampleRate: number,
    spectralPeaksThreshold: number,
    tuningFrequency: number,
    weightType: string,
    windowType: string
  ): { key: string; scale: string } & Record<string, unknown>;
  RMS(array: unknown): { rms: number } & Record<string, unknown>;
  OnsetRate(signal: unknown): { onsetRate: number } & Record<string, unknown>;
  Danceability(signal: unknown): { danceability: number } & Record<string, unknown>;
  DynamicComplexity(signal: unknown): { dynamicComplexity: number } & Record<string, unknown>;
  shutdown(): void;
}

interface EssentiaFloatVector extends Disposable {
  size(): number;
  get(index: number): number;
}

const PITCH_CLASS: Readonly<Record<string, number>> = {
  C: 0, 'B#': 0,
  'C#': 1, Db: 1,
  D: 2,
  'D#': 3, Eb: 3,
  E: 4, Fb: 4,
  F: 5, 'E#': 5,
  'F#': 6, Gb: 6,
  G: 7,
  'G#': 8, Ab: 8,
  A: 9,
  'A#': 10, Bb: 10,
  B: 11, Cb: 11,
};

// Camelot number of the major key on each pitch class (C major = 8B, G major = 9B, ...).
const MAJOR_CAMELOT_NUMBER = [8, 3, 10, 5, 12, 7, 2, 9, 4, 11, 6, 1] as const;

export function toCamelot(key: string, scale: string): string | undefined {
  const pitchClass = PITCH_CLASS[key];
  if (pitchClass === undefined) return undefined;
  if (scale === 'major') return MAJOR_CAMELOT_NUMBER[pitchClass] + 'B';
  if (scale === 'minor') {
    // A minor key shares its Camelot number with its relative major (3 semitones up).
    return MAJOR_CAMELOT_NUMBER[(pitchClass + 3) % 12] + 'A';
  }
  return undefined;
}

function failure(code: AnalysisErrorCode, message: string): AnalysisResult {
  return { ok: false, error: { code, message } };
}

function deepFailure(code: AnalysisErrorCode, message: string): DeepAnalysisResult {
  return { ok: false, error: { code, message } };
}

function isUsablePcm(pcm: Float32Array): boolean {
  // Essentia's WASM heap would silently propagate NaN/Infinity into every feature.
  for (let index = 0; index < pcm.length; index++) {
    if (!Number.isFinite(pcm[index])) return false;
  }
  return true;
}

export function ticksToT0Beats(ticks: EssentiaFloatVector, bpm: number): number | undefined {
  if (!Number.isFinite(bpm) || bpm <= 0 || ticks.size() === 0) return undefined;
  const firstTick = ticks.get(0);
  if (!Number.isFinite(firstTick) || firstTick < 0) return undefined;
  return firstTick * bpm / 60;
}

function median(values: readonly number[]): number | null {
  if (values.length === 0) return null;
  const sorted = [...values].sort((first, second) => first - second);
  const middle = Math.floor(sorted.length / 2);
  if (sorted.length % 2 === 1) return sorted[middle]!;
  return ((sorted[middle - 1] ?? 0) + (sorted[middle] ?? 0)) / 2;
}

/** Detects repeated low-frequency transients without inventing kick data at the UI or DB boundary. */
export function detectHasKick(pcm: Float32Array, sampleRate: number): boolean {
  if (!isUsablePcm(pcm) || sampleRate <= 0 || pcm.length < 441) return false;

  const frameSize = Math.max(1, Math.round(sampleRate * 0.01));
  const cutoff = 150;
  const alpha = (2 * Math.PI * cutoff) / (sampleRate + 2 * Math.PI * cutoff);
  let low = 0;
  let lowFiltered = 0;
  let blockStart = 0;
  let blockSum = 0;
  const frameRms: number[] = [];

  for (let index = 0; index < pcm.length; index += 1) {
    const value = pcm[index] ?? 0;
    low += alpha * (value - low);
    lowFiltered += alpha * (low - lowFiltered);
    blockSum += lowFiltered * lowFiltered;
    if (index - blockStart + 1 === frameSize || index === pcm.length - 1) {
      frameRms.push(Math.sqrt(blockSum / (index - blockStart + 1)));
      blockSum = 0;
      blockStart = index + 1;
    }
  }

  if (frameRms.length < 20) return false;
  const baselineFrames = [...frameRms].sort((a, b) => a - b);
  const median = baselineFrames[Math.floor(baselineFrames.length / 2)] ?? 0;
  if (!(median >= 0)) return false;
  const threshold = median * 2.25 + 1e-5;
  const transientFrames: number[] = [];

  for (let index = 1; index < frameRms.length - 1; index += 1) {
    const value = frameRms[index] ?? 0;
    if (
      value >= threshold &&
      value >= (frameRms[index - 1] ?? 0) &&
      value >= (frameRms[index + 1] ?? 0)
    ) {
      transientFrames.push(index);
    }
  }

  if (transientFrames.length === 0) return false;
  const clusters: number[] = [];
  for (const frame of transientFrames) {
    const previous = clusters[clusters.length - 1];
    if (previous === undefined || frame - previous >= Math.max(8, Math.round(sampleRate / frameSize / 10))) {
      clusters.push(frame);
    }
  }
  return clusters.length >= 2;
}

function collectDisposables(into: Disposable[], output: Record<string, unknown>): void {
  for (const value of Object.values(output)) {
    if (value !== null && typeof value === 'object' && typeof (value as Disposable).delete === 'function') {
      into.push(value as Disposable);
    }
  }
}

/**
 * Extract a 60-second window from the middle of the track for analysis.
 * This is standard DJ practice and dramatically reduces processing time.
 */
function extractAnalysisWindow(pcm: Float32Array, sampleRate: number): Float32Array {
  const totalSeconds = pcm.length / sampleRate;
  if (totalSeconds <= ANALYSIS_WINDOW_SECONDS) {
    return pcm; // Track is shorter than window, use all
  }
  const startSecond = (totalSeconds - ANALYSIS_WINDOW_SECONDS) / 2;
  const startSample = Math.round(startSecond * sampleRate);
  const endSample = startSample + ANALYSIS_WINDOW_SAMPLES;
  return pcm.subarray(startSample, Math.min(endSample, pcm.length));
}

/**
 * Deep analysis processes the full track in 30-second chunks to avoid full-track WASM allocation.
 * Each chunk is analyzed independently, then results are merged with absolute timestamps.
 */
export async function analyzeFullPcm(
  pcm: Float32Array,
  sampleRate: number,
  createEngine: () => EssentiaEngine
): Promise<DeepAnalysisResult> {
  // Accept both 44100 Hz (decoder output) and 22050 Hz (analysis rate)
  if (sampleRate !== ANALYSIS_SAMPLE_RATE && sampleRate !== DECODER_SAMPLE_RATE) {
    return deepFailure('INVALID_PCM', 'PCM must be ' + ANALYSIS_SAMPLE_RATE + ' Hz or ' + DECODER_SAMPLE_RATE + ' Hz, received ' + sampleRate + ' Hz');
  }
  if (pcm.length < MIN_ANALYSIS_SAMPLES) {
    return deepFailure('INVALID_PCM', 'PCM must contain at least ' + MIN_ANALYSIS_SAMPLES + ' samples');
  }
  if (!isUsablePcm(pcm)) {
    return deepFailure('INVALID_PCM', 'PCM contains non-finite samples');
  }

  // Resample full PCM to analysis rate if needed
  const fullAnalysisPcm = sampleRate === DECODER_SAMPLE_RATE
    ? resampleLinear(pcm, DECODER_SAMPLE_RATE, ANALYSIS_SAMPLE_RATE)
    : pcm;
  const gridPcm = sampleRate === DECODER_SAMPLE_RATE
    ? pcm
    : resampleLinear(pcm, sampleRate, DECODER_SAMPLE_RATE);

  const totalSeconds = fullAnalysisPcm.length / ANALYSIS_SAMPLE_RATE;
  const CHUNK_SECONDS = 30;
  const CHUNK_SAMPLES = ANALYSIS_SAMPLE_RATE * CHUNK_SECONDS;
  const numChunks = Math.ceil(totalSeconds / CHUNK_SECONDS);

  let engine: EssentiaEngine | undefined;
  const disposables: Disposable[] = [];

  try {
    engine = createEngine();

    // First, analyze a 60-second window from the middle for key/energy (fast features)
    // BPM will be determined from the first chunk in the loop below
    const windowPcm = extractAnalysisWindow(fullAnalysisPcm, ANALYSIS_SAMPLE_RATE);
    const windowSignal = engine.arrayToVector(windowPcm);
    disposables.push(windowSignal);

    const windowKeyResult = engine.KeyExtractor(
      windowSignal, true, 4096, 4096, 12, 3500, 60, 25, 0.2, 'bgate',
      ANALYSIS_SAMPLE_RATE, 0.0001, 440, 'cosine', 'hann'
    );
    collectDisposables(disposables, windowKeyResult);
    const windowRmsResult = engine.RMS(windowSignal);
    collectDisposables(disposables, windowRmsResult);
    const windowOnsetResult = engine.OnsetRate(windowSignal);
    collectDisposables(disposables, windowOnsetResult);
    const windowDanceabilityResult = engine.Danceability(windowSignal);
    collectDisposables(disposables, windowDanceabilityResult);
    const windowDynamicsResult = engine.DynamicComplexity(windowSignal);
    collectDisposables(disposables, windowDynamicsResult);

    const camelotKey = toCamelot(windowKeyResult.key, windowKeyResult.scale);
    if (camelotKey === undefined) {
      return deepFailure('ANALYSIS_FAILED', 'Essentia returned an unmappable key (' + windowKeyResult.key + ' ' + windowKeyResult.scale + ')');
    }

    const energy = computeEnergy({
      rms_energy: windowRmsResult.rms,
      onset_rate: windowOnsetResult.onsetRate,
      danceability: windowDanceabilityResult.danceability,
      dynamic_complexity: windowDynamicsResult.dynamicComplexity,
    }).raw;

    // Now process full track in chunks for BPM and beat grid
    const beatTicks: number[] = [];
    let previousTick: number | undefined;
    let globalBpm: number | undefined;
    let firstChunkRhythm: { bpm: number; ticks: EssentiaFloatVector } | undefined;

    for (let chunkIndex = 0; chunkIndex < numChunks; chunkIndex++) {
      const chunkStartSample = chunkIndex * CHUNK_SAMPLES;
      const chunkEndSample = Math.min(chunkStartSample + CHUNK_SAMPLES, fullAnalysisPcm.length);
      const chunkPcm = fullAnalysisPcm.subarray(chunkStartSample, chunkEndSample);

      // Skip chunks that are too small (less than 2 seconds)
      if (chunkPcm.length < ANALYSIS_SAMPLE_RATE * 2) {
        continue;
      }

      const chunkStartSeconds = chunkIndex * CHUNK_SECONDS;
      const signal = engine.arrayToVector(chunkPcm);
      disposables.push(signal);

      const rhythm = engine.RhythmExtractor2013(signal, MAX_TEMPO_BPM, 'multifeature', MIN_TEMPO_BPM);
      collectDisposables(disposables, rhythm);

      // Set global BPM from the first valid chunk
      if (globalBpm === undefined) {
        globalBpm = rhythm.bpm;
        firstChunkRhythm = rhythm;
        if (!Number.isFinite(globalBpm) || globalBpm <= 0) {
          return deepFailure('ANALYSIS_FAILED', 'Essentia returned no usable tempo (bpm=' + globalBpm + ')');
        }
      }

      const tickCount = rhythm.ticks.size();
      for (let i = 0; i < tickCount; i++) {
        const tick = rhythm.ticks.get(i);
        if (Number.isFinite(tick) && tick >= 0) {
          // Convert chunk-local seconds to absolute seconds from track start
          const absoluteSeconds = chunkStartSeconds + tick;
          // Convert to beats using global BPM
          const absoluteBeats = secondsToBeats(absoluteSeconds, globalBpm!);
          
          // Deduplicate at chunk boundaries (within 0.01 beats tolerance)
          if (previousTick === undefined || Math.abs(absoluteBeats - previousTick) > 0.01) {
            beatTicks.push(absoluteBeats);
            previousTick = absoluteBeats;
          }
        }
      }
    }

    // T0Beats from the first chunk's rhythm
    if (globalBpm === undefined || firstChunkRhythm === undefined) {
      return deepFailure('ANALYSIS_FAILED', 'Essentia returned no usable beat tick for T0');
    }
    const T0Beats = ticksToT0Beats(firstChunkRhythm.ticks, globalBpm);
    if (T0Beats === undefined) {
      return deepFailure('ANALYSIS_FAILED', 'Essentia returned no usable beat tick for T0');
    }

    const segments: DeepAnalysisFeatures['segments'] = [];
    // Convert segment boundaries from seconds to beats (placeholder for TASK-006)
    const segmentsInBeats = segments.map(seg => ({
      start: secondsToBeats(seg.start, globalBpm!),
      end: secondsToBeats(seg.end, globalBpm!),
      label: seg.label,
    }));
    const hasKick = detectHasKick(windowPcm, ANALYSIS_SAMPLE_RATE);
    const vocalFallback = buildZeroVocalMap(0, 'voice_instrumental inference is deferred');
    const attackOnsets = extractAttackGrid(gridPcm, DECODER_SAMPLE_RATE);
    const kickPositionsInBeats: number[] = [];
    const phaseOffsetsSeconds: number[] = [];
    for (const attackSample of attackOnsets) {
      const attackSeconds = attackSample / DECODER_SAMPLE_RATE;
      kickPositionsInBeats.push(secondsToBeats(attackSeconds, globalBpm!));
      const bodyPeakSample = extractBodyGrid(gridPcm, DECODER_SAMPLE_RATE, attackSample);
      if (bodyPeakSample !== null) {
        phaseOffsetsSeconds.push(
          calculatePhaseOffset(bodyPeakSample / DECODER_SAMPLE_RATE, attackSeconds)
        );
      }
    }
    const downbeatInferenceWarning = kickPositionsInBeats.length === 0;
    const downbeatPositions = downbeatInferenceWarning
      ? []
      : kickPositionsInBeats.filter((_, index) => index % 4 === 0);

    return {
      ok: true,
      value: {
        bpm: globalBpm!,
        camelotKey,
        energy,
        T0Beats,
        hasKick,
        beatTicks,
        segments: segmentsInBeats,
        kickPositions: kickPositionsInBeats,
        downbeatPositions,
        downbeatInferenceWarning,
        phaseOffset: median(phaseOffsetsSeconds),
        vocalRegions: [],
        vocalMapAssumedZero: vocalFallback.vocalMapAssumedZero,
      }
    };
  } catch (error: unknown) {
    return deepFailure('ANALYSIS_FAILED', error instanceof Error ? error.message : String(error));
  } finally {
    for (const item of disposables) item.delete?.();
    engine?.shutdown();
  }
}

export function analyzePcm(
  pcm: Float32Array,
  sampleRate: number,
  createEngine: () => EssentiaEngine
): AnalysisResult {
  // Accept both 44100 Hz (decoder output) and 22050 Hz (analysis rate)
  if (sampleRate !== ANALYSIS_SAMPLE_RATE && sampleRate !== DECODER_SAMPLE_RATE) {
    return failure('INVALID_PCM', 'PCM must be ' + ANALYSIS_SAMPLE_RATE + ' Hz or ' + DECODER_SAMPLE_RATE + ' Hz, received ' + sampleRate + ' Hz');
  }
  if (pcm.length < MIN_ANALYSIS_SAMPLES) {
    return failure('INVALID_PCM', 'PCM must contain at least ' + MIN_ANALYSIS_SAMPLES + ' samples');
  }
  if (!isUsablePcm(pcm)) {
    return failure('INVALID_PCM', 'PCM contains non-finite samples');
  }

  // Extract 60-second window from middle for faster analysis
  const windowPcm = extractAnalysisWindow(pcm, sampleRate);
  // Resample window to analysis rate if needed (decoder outputs 44100 Hz)
  const analysisPcm = sampleRate === DECODER_SAMPLE_RATE
    ? resampleLinear(windowPcm, DECODER_SAMPLE_RATE, ANALYSIS_SAMPLE_RATE)
    : windowPcm;

  const disposables: Disposable[] = [];
  let engine: EssentiaEngine | undefined;
  try {
    engine = createEngine();
    const signal = engine.arrayToVector(analysisPcm);
    disposables.push(signal);

    const rhythm = engine.RhythmExtractor2013(signal, MAX_TEMPO_BPM, 'multifeature', MIN_TEMPO_BPM);
    collectDisposables(disposables, rhythm);
    const key = engine.KeyExtractor(
      signal, true, 4096, 4096, 12, 3500, 60, 25, 0.2, 'bgate',
      ANALYSIS_SAMPLE_RATE, 0.0001, 440, 'cosine', 'hann'
    );
    collectDisposables(disposables, key);
    const rms = engine.RMS(signal);
    collectDisposables(disposables, rms);
    const onset = engine.OnsetRate(signal);
    collectDisposables(disposables, onset);
    const danceability = engine.Danceability(signal);
    collectDisposables(disposables, danceability);
    const dynamics = engine.DynamicComplexity(signal);
    collectDisposables(disposables, dynamics);

    const bpm = rhythm.bpm;
    if (!Number.isFinite(rms.rms) || rms.rms < SILENCE_RMS_FLOOR) {
      return failure('ANALYSIS_FAILED', 'Audio is silent; tempo and key are undefined');
    }
    if (!Number.isFinite(bpm) || bpm <= 0) {
      return failure('ANALYSIS_FAILED', 'Essentia returned no usable tempo (bpm=' + bpm + ')');
    }
    const camelotKey = toCamelot(key.key, key.scale);
    if (camelotKey === undefined) {
      return failure('ANALYSIS_FAILED', 'Essentia returned an unmappable key (' + key.key + ' ' + key.scale + ')');
    }
    const energy = computeEnergy({
      rms_energy: rms.rms,
      onset_rate: onset.onsetRate,
      danceability: danceability.danceability,
      dynamic_complexity: dynamics.dynamicComplexity,
    }).raw;
    if (!Number.isFinite(energy) || energy < 0 || energy > 1) {
      return failure('ANALYSIS_FAILED', 'Energy score out of range (' + energy + ')');
    }

    const T0Beats = ticksToT0Beats(rhythm.ticks, bpm);
    if (T0Beats === undefined) {
      return failure('ANALYSIS_FAILED', 'Essentia returned no usable beat tick for T0');
    }
    // Use full PCM for kick detection (more accurate)
    const hasKick = detectHasKick(pcm, sampleRate);

    return { ok: true, value: { bpm, camelotKey, energy, T0Beats, hasKick } };
  } catch (error: unknown) {
    return failure('ANALYSIS_FAILED', error instanceof Error ? error.message : String(error));
  } finally {
    for (const item of disposables) item.delete?.();
    engine?.shutdown();
  }
}

