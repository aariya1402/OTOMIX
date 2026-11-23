// Essentia adapter. The dependency is pinned in this package to 0.1.3.
// Example: analyzeWithEssentia(await getEssentia(), { pcm, sampleRate: 44100 }).
const PITCH_CLASS: Record<string, number> = {
  C: 0, 'C#': 1, Db: 1, D: 2, 'D#': 3, Eb: 3, E: 4, F: 5,
  'F#': 6, Gb: 6, G: 7, 'G#': 8, Ab: 8, A: 9, 'A#': 10, Bb: 10, B: 11,
};

export interface EssentiaAnalysisInput {
  /** Mono PCM samples; every sample must be finite. */
  readonly pcm: Float32Array;
  /** Integer sample rate in hertz. */
  readonly sampleRate: number;
}

/** Measured fields returned by the Essentia algorithms used by this adapter. */
export interface EssentiaRawOutput {
  bpm?: number;
  beats_position?: number[];
  onset_rate?: number;
  danceability?: number;
  key_temperley?: number;
  key_krumhansl?: number;
  key_edma?: number;
}

interface EssentiaVector {
  size(): number;
  get(index: number): number;
}

interface EssentiaInstance {
  arrayToVector(pcm: Float32Array): unknown;
  RhythmExtractor2013(
    audio: unknown,
    maxTempo: number,
    method: 'multifeature',
    frameRate: number,
  ): { bpm: number; ticks: EssentiaVector };
  OnsetRate(audio: unknown): { onsetRate: number };
  Danceability(
    audio: unknown,
    frameSize: number,
    hopSize: number,
    sampleRate: number,
  ): { danceability: number };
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
    windowType: string,
  ): { key: string };
}

let essentiaSingleton: EssentiaInstance | null = null;

/** Initialize Essentia once per worker (expensive â€” do not call per-message). */
export async function getEssentia(): Promise<EssentiaInstance> {
  if (essentiaSingleton) return essentiaSingleton;
  const { EssentiaWASM, Essentia } = await import('essentia.js');
  essentiaSingleton = new Essentia(EssentiaWASM) as EssentiaInstance;
  return essentiaSingleton;
}

function keyProfileToPitchClass(
  essentia: EssentiaInstance,
  vector: unknown,
  profileType: string,
  sampleRate: number,
): number | undefined {
  try {
    const result = essentia.KeyExtractor(
      vector,
      true,
      4096,
      4096,
      12,
      3500,
      60,
      25,
      0.2,
      profileType,
      sampleRate,
      0.0001,
      440,
      'cosine',
      'hann',
    );
    const pitchClass = PITCH_CLASS[result.key];
    if (pitchClass === undefined) {
      console.error(`[essentia-engine] KeyExtractor returned unsupported key: ${result.key}`);
    }
    return pitchClass;
  } catch (error) {
    console.error(`[essentia-engine] KeyExtractor failed for ${profileType}:`, errorMessage(error));
    return undefined;
  }
}

/**
 * Extract features from finite mono PCM samples at the supplied sample rate.
 * Returns only measured Essentia fields supported by extract-features.ts.
 */
export function analyzeWithEssentia(
  essentia: EssentiaInstance,
  input: EssentiaAnalysisInput,
): EssentiaRawOutput {
  const { pcm, sampleRate } = input;
  if (!(pcm instanceof Float32Array) || pcm.length === 0) {
    throw new TypeError('PCM must be a non-empty Float32Array.');
  }
  if (!Number.isSafeInteger(sampleRate) || sampleRate <= 0) {
    throw new RangeError('sampleRate must be a positive integer.');
  }
  for (let i = 0; i < pcm.length; i++) {
    if (!Number.isFinite(pcm[i])) {
      throw new TypeError(`PCM sample ${i} is not finite.`);
    }
  }

  const out: EssentiaRawOutput = {};
  const vector = essentia.arrayToVector(pcm);

  try {
    const rhythm = essentia.RhythmExtractor2013(vector, 208, 'multifeature', 40);
    if (Number.isFinite(rhythm.bpm) && rhythm.bpm > 0) out.bpm = rhythm.bpm;
    if (rhythm.ticks && typeof rhythm.ticks.size === 'function') {
      const ticks: number[] = [];
      for (let i = 0; i < rhythm.ticks.size(); i++) ticks.push(rhythm.ticks.get(i));
      out.beats_position = ticks;
    }
  } catch (e) {
    console.error('[essentia-engine] RhythmExtractor2013 failed:', errorMessage(e));
  }

  try {
    const onset = essentia.OnsetRate(vector);
    if (Number.isFinite(onset.onsetRate)) out.onset_rate = onset.onsetRate;
  } catch (e) {
    console.error('[essentia-engine] OnsetRate failed:', errorMessage(e));
  }

  try {
    const dance = essentia.Danceability(vector, 10000, 310, sampleRate);
    if (Number.isFinite(dance.danceability)) out.danceability = dance.danceability;
  } catch (e) {
    console.error('[essentia-engine] Danceability failed:', errorMessage(e));
  }

  const temperley = keyProfileToPitchClass(essentia, vector, 'temperley', sampleRate);
  if (temperley !== undefined) out.key_temperley = temperley;
  const krumhansl = keyProfileToPitchClass(essentia, vector, 'krumhansl', sampleRate);
  if (krumhansl !== undefined) out.key_krumhansl = krumhansl;
  const edma = keyProfileToPitchClass(essentia, vector, 'edma', sampleRate);
  if (edma !== undefined) out.key_edma = edma;

  return out;
}

function errorMessage(error: unknown): string {
  return error instanceof Error ? error.message : String(error);
}
