// OTOMIX §4.1 · Item 4 · Local-first BPM / Camelot key / energy analysis.
//
// Runtime-agnostic: the Essentia engine is injected so the same logic runs in a
// browser Web Worker (ES build) and in the Node engine worker (UMD build).
// Energy reuses the repo's computeEnergy() so the score keeps the §4.3 semantics.

import { computeEnergy } from '@otomix/core/dist/features/energy.js';

export const ANALYSIS_SAMPLE_RATE = 44100;
const MIN_ANALYSIS_SAMPLES = ANALYSIS_SAMPLE_RATE * 2;
const SILENCE_RMS_FLOOR = 1e-4;
// Matches the gateway's accepted range for POST /api/v1/ingest-metadata (bpm 60..200).
const MIN_TEMPO_BPM = 60;
const MAX_TEMPO_BPM = 200;

export type AnalysisErrorCode = 'ANALYSIS_FAILED' | 'INVALID_PCM' | 'TIMEOUT';

export interface AnalysisFeatures {
  bpm: number;
  camelotKey: string;
  energy: number;
}

export type AnalysisResult =
  | { ok: true; value: AnalysisFeatures }
  | { ok: false; error: { code: AnalysisErrorCode; message: string } };

interface Disposable {
  delete?: () => void;
}

export interface EssentiaEngine {
  arrayToVector(input: Float32Array): Disposable;
  RhythmExtractor2013(signal: unknown, maxTempo: number, method: string, minTempo: number): {
    bpm: number;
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
  if (scale === 'major') return `${MAJOR_CAMELOT_NUMBER[pitchClass]}B`;
  if (scale === 'minor') {
    // A minor key shares its Camelot number with its relative major (3 semitones up).
    return `${MAJOR_CAMELOT_NUMBER[(pitchClass + 3) % 12]}A`;
  }
  return undefined;
}

function failure(code: AnalysisErrorCode, message: string): AnalysisResult {
  return { ok: false, error: { code, message } };
}

function isUsablePcm(pcm: Float32Array): boolean {
  // Essentia's WASM heap would silently propagate NaN/Infinity into every feature.
  for (let index = 0; index < pcm.length; index++) {
    if (!Number.isFinite(pcm[index])) return false;
  }
  return true;
}

function collectDisposables(into: Disposable[], output: Record<string, unknown>): void {
  for (const value of Object.values(output)) {
    if (value !== null && typeof value === 'object' && typeof (value as Disposable).delete === 'function') {
      into.push(value as Disposable);
    }
  }
}

export function analyzePcm(
  pcm: Float32Array,
  sampleRate: number,
  createEngine: () => EssentiaEngine
): AnalysisResult {
  if (sampleRate !== ANALYSIS_SAMPLE_RATE) {
    return failure('INVALID_PCM', `PCM must be ${ANALYSIS_SAMPLE_RATE} Hz, received ${sampleRate} Hz`);
  }
  if (pcm.length < MIN_ANALYSIS_SAMPLES) {
    return failure('INVALID_PCM', `PCM must contain at least ${MIN_ANALYSIS_SAMPLES} samples`);
  }
  if (!isUsablePcm(pcm)) {
    return failure('INVALID_PCM', 'PCM contains non-finite samples');
  }

  const disposables: Disposable[] = [];
  let engine: EssentiaEngine | undefined;
  try {
    engine = createEngine();
    const signal = engine.arrayToVector(pcm);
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
      return failure('ANALYSIS_FAILED', `Essentia returned no usable tempo (bpm=${bpm})`);
    }
    const camelotKey = toCamelot(key.key, key.scale);
    if (camelotKey === undefined) {
      return failure('ANALYSIS_FAILED', `Essentia returned an unmappable key (${key.key} ${key.scale})`);
    }
    const energy = computeEnergy({
      rms_energy: rms.rms,
      onset_rate: onset.onsetRate,
      danceability: danceability.danceability,
      dynamic_complexity: dynamics.dynamicComplexity,
    }).raw;
    if (!Number.isFinite(energy) || energy < 0 || energy > 1) {
      return failure('ANALYSIS_FAILED', `Energy score out of range (${energy})`);
    }

    return { ok: true, value: { bpm, camelotKey, energy } };
  } catch (error: unknown) {
    return failure('ANALYSIS_FAILED', error instanceof Error ? error.message : String(error));
  } finally {
    for (const item of disposables) item.delete?.();
    engine?.shutdown();
  }
}
