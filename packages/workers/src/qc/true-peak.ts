// OTOMIX Item 5 · File QC · True-peak measurement (ITU-R BS.1770-4 style).
//
// Essentia's TruePeakDetector is NOT used: essentia.js 0.1.3 throws a raw C++ exception
// pointer on every call (see KI-A10), so the inter-sample peak is measured here instead.
// The signal is oversampled 4x (2x from 96 kHz up, as BS.1770-4 prescribes) with
// polyphase windowed-sinc FIR phases of 48 taps each, and the largest magnitude is reported.

export const TRUE_PEAK_LIMIT_DBTP = 0;

const TAPS_PER_PHASE = 48;
const HALF_SPAN = TAPS_PER_PHASE / 2;
const FIRST_TAP_OFFSET = -(HALF_SPAN - 1);

function sinc(value: number): number {
  if (value === 0) return 1;
  const arg = Math.PI * value;
  return Math.sin(arg) / arg;
}

function blackman(value: number): number {
  const ratio = value / HALF_SPAN;
  return 0.42 + 0.5 * Math.cos(Math.PI * ratio) + 0.08 * Math.cos(2 * Math.PI * ratio);
}

// Phase `p` of an L-fold oversampler interpolates the point n + p/L from the 48 nearest samples.
function buildPhaseFilters(factor: number): Float64Array[] {
  const filters: Float64Array[] = [];
  for (let phase = 1; phase < factor; phase++) {
    const fraction = phase / factor;
    const taps = new Float64Array(TAPS_PER_PHASE);
    let sum = 0;
    for (let index = 0; index < TAPS_PER_PHASE; index++) {
      const distance = fraction - (FIRST_TAP_OFFSET + index);
      taps[index] = sinc(distance) * blackman(distance);
      sum += taps[index] as number;
    }
    // Unity DC gain so a constant signal is reproduced exactly.
    for (let index = 0; index < TAPS_PER_PHASE; index++) taps[index] = (taps[index] as number) / sum;
    filters.push(taps);
  }
  return filters;
}

const FILTERS_BY_FACTOR = new Map<number, Float64Array[]>([
  [2, buildPhaseFilters(2)],
  [4, buildPhaseFilters(4)],
]);

/** Returns the true peak in dBTP (0 dBTP = full scale), or -Infinity for digital silence. */
export function measureTruePeakDb(pcm: Float32Array, sampleRate: number): number {
  if (!Number.isFinite(sampleRate) || sampleRate <= 0) {
    throw new RangeError(`sampleRate must be a positive number, received ${sampleRate}`);
  }
  const filters = FILTERS_BY_FACTOR.get(sampleRate >= 96_000 ? 2 : 4) as Float64Array[];
  const length = pcm.length;
  let peak = 0;
  for (let index = 0; index < length; index++) {
    const sample = Math.abs(pcm[index] as number);
    if (sample > peak) peak = sample;
  }
  if (peak === 0) return Number.NEGATIVE_INFINITY;

  for (let index = 0; index < length; index++) {
    for (const taps of filters) {
      let value = 0;
      const start = index + FIRST_TAP_OFFSET;
      for (let tap = 0; tap < TAPS_PER_PHASE; tap++) {
        const position = start + tap;
        if (position >= 0 && position < length) {
          value += (pcm[position] as number) * (taps[tap] as number);
        }
      }
      const magnitude = Math.abs(value);
      if (magnitude > peak) peak = magnitude;
    }
  }
  return 20 * Math.log10(peak);
}
