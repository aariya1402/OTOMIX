// packages/adapter/src/essentia-engine.ts
// Thin, typed wrapper around essentia.js. Produces field names matching
// extract-features.ts's SUPPORTED_FEATURES exactly. No field is fabricated:
// anything essentia.js cannot produce here is simply omitted.
//
// essentia.js key/scale -> numeric pitch-class mapping (0=C .. 11=B),
// matching the registry's expectation of a numeric key_* value.
const PITCH_CLASS: Record<string, number> = {
  C: 0, 'C#': 1, Db: 1, D: 2, 'D#': 3, Eb: 3, E: 4, F: 5,
  'F#': 6, Gb: 6, G: 7, 'G#': 8, Ab: 8, A: 9, 'A#': 10, Bb: 10, B: 11,
};

export interface EssentiaRawOutput {
  bpm?: number;
  beats_position?: number[];
  onset_rate?: number;
  danceability?: number;
  key_temperley?: number;
  key_krumhansl?: number;
  key_edma?: number;
}

type EssentiaModule = any; // essentia.js ships no first-class TS types for 0.1.3

let essentiaSingleton: EssentiaModule | null = null;

/** Initialize Essentia once per worker (expensive â€” do not call per-message). */
export async function getEssentia(): Promise<EssentiaModule> {
  if (essentiaSingleton) return essentiaSingleton;
  // eslint-disable-next-line @typescript-eslint/no-var-requires
  const { EssentiaWASM, Essentia } = await import('essentia.js');
  const wasm = EssentiaWASM;
  essentiaSingleton = new Essentia(wasm);
  return essentiaSingleton;
}

function keyProfileToPitchClass(essentia: EssentiaModule, vector: unknown, profileType: string): number | undefined {
  try {
    const result = essentia.KeyExtractor(
      vector, true, 4096, 4096, 12, 3500, 25, 60, 0.2,
      profileType, 44100, 0.0001, 440, 'cosine', 'hann',
    );
    return PITCH_CLASS[result.key as string];
  } catch {
    return undefined;
  }
}

/**
 * Run the real Essentia feature extraction on a mono PCM buffer.
 * Any algorithm that throws is caught per-feature (not per-call) so one
 * failing extractor does not blank the whole response.
 */
export function analyzeWithEssentia(essentia: EssentiaModule, pcm: Float32Array): EssentiaRawOutput {
  const out: EssentiaRawOutput = {};
  const vector = essentia.arrayToVector(pcm);

  try {
    const rhythm = essentia.RhythmExtractor2013(vector, 208, 'multifeature', 40);
    out.bpm = rhythm.bpm;
    if (rhythm.ticks && typeof rhythm.ticks.size === 'function') {
      const ticks: number[] = [];
      for (let i = 0; i < rhythm.ticks.size(); i++) ticks.push(rhythm.ticks.get(i));
      out.beats_position = ticks;
    }
  } catch (e) {
    console.error('[essentia-engine] RhythmExtractor2013 failed:', (e as Error).message);
  }

  try {
    const onset = essentia.OnsetRate(vector);
    out.onset_rate = onset.onsetRate;
  } catch (e) {
    console.error('[essentia-engine] OnsetRate failed:', (e as Error).message);
  }

  try {
    const dance = essentia.Danceability(vector, 10000, 310, 44100);
    out.danceability = dance.danceability;
  } catch (e) {
    console.error('[essentia-engine] Danceability failed:', (e as Error).message);
  }

  const temperley = keyProfileToPitchClass(essentia, vector, 'temperley');
  if (temperley !== undefined) out.key_temperley = temperley;
  const krumhansl = keyProfileToPitchClass(essentia, vector, 'krumhansl');
  if (krumhansl !== undefined) out.key_krumhansl = krumhansl;
  const edma = keyProfileToPitchClass(essentia, vector, 'edma');
  if (edma !== undefined) out.key_edma = edma;

  return out;
}
