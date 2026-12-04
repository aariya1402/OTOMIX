// @rt-safe
import type { BiquadCoeffs } from './biquad.js';
import type { EqProfile } from '../config/transition-config.js';

/**
 * Parameters of a native Web Audio BiquadFilterNode.
 * `q` is the node's own Q unit: linear for peaking, and decibels for lowpass/highpass.
 */
export type BiquadSpecType = 'lowshelf' | 'peaking' | 'highshelf' | 'lowpass' | 'highpass';

export interface BiquadSpec {
  readonly type: BiquadSpecType;
  readonly frequency: number;
  readonly gainDb: number;
  readonly q: number;
}

/** Linear Q of a 2nd-order Butterworth section. */
export const BUTTERWORTH_Q = Math.SQRT1_2;

/**
 * Coefficients of the native BiquadFilterNode, computed from the Web Audio API
 * specification (shelves use S = 1, lowpass/highpass take Q in dB). Normalised by a0 so the
 * result drives the existing `Biquad` class. The runtime never runs this: the browser's own node
 * does the filtering. This is the reference model that lets the specs we hand to the node be
 * verified on real PCM in Node.
 */
export function webAudioBiquadCoeffs(spec: BiquadSpec, sampleRate: number): BiquadCoeffs {
  if (!(sampleRate > 0)) throw new RangeError('sampleRate must be > 0');
  if (!(spec.frequency > 0 && spec.frequency < sampleRate / 2)) {
    throw new RangeError('frequency must be in (0, sampleRate / 2)');
  }
  const A = Math.pow(10, spec.gainDb / 40);
  const w0 = (2 * Math.PI * spec.frequency) / sampleRate;
  const cos = Math.cos(w0);
  const sin = Math.sin(w0);

  let b0: number;
  let b1: number;
  let b2: number;
  let a0: number;
  let a1: number;
  let a2: number;

  switch (spec.type) {
    case 'lowpass':
    case 'highpass': {
      const alpha = sin / (2 * Math.pow(10, spec.q / 20));
      const isLow = spec.type === 'lowpass';
      b0 = (isLow ? 1 - cos : 1 + cos) / 2;
      b1 = isLow ? 1 - cos : -(1 + cos);
      b2 = b0;
      a0 = 1 + alpha;
      a1 = -2 * cos;
      a2 = 1 - alpha;
      break;
    }
    case 'peaking': {
      if (!(spec.q > 0)) throw new RangeError('peaking q must be > 0');
      const alpha = sin / (2 * spec.q);
      b0 = 1 + alpha * A;
      b1 = -2 * cos;
      b2 = 1 - alpha * A;
      a0 = 1 + alpha / A;
      a1 = -2 * cos;
      a2 = 1 - alpha / A;
      break;
    }
    case 'lowshelf': {
      const k = 2 * Math.sqrt(A) * (sin / 2) * Math.SQRT2;
      b0 = A * (A + 1 - (A - 1) * cos + k);
      b1 = 2 * A * (A - 1 - (A + 1) * cos);
      b2 = A * (A + 1 - (A - 1) * cos - k);
      a0 = A + 1 + (A - 1) * cos + k;
      a1 = -2 * (A - 1 + (A + 1) * cos);
      a2 = A + 1 + (A - 1) * cos - k;
      break;
    }
    case 'highshelf': {
      const k = 2 * Math.sqrt(A) * (sin / 2) * Math.SQRT2;
      b0 = A * (A + 1 + (A - 1) * cos + k);
      b1 = -2 * A * (A - 1 + (A + 1) * cos);
      b2 = A * (A + 1 + (A - 1) * cos - k);
      a0 = A + 1 - (A - 1) * cos + k;
      a1 = 2 * (A - 1 - (A + 1) * cos);
      a2 = A + 1 - (A - 1) * cos - k;
      break;
    }
  }

  return { b0: b0 / a0, b1: b1 / a0, b2: b2 / a0, a1: a1 / a0, a2: a2 / a0 };
}

/** The three native nodes of the playback EQ, in signal order: low shelf, mid peak, high shelf. */
export function eqProfileToBiquadSpecs(profile: EqProfile): readonly [BiquadSpec, BiquadSpec, BiquadSpec] {
  return [
    { type: 'lowshelf', frequency: profile.low.frequency, gainDb: profile.low.gainDb, q: profile.low.q },
    { type: 'peaking', frequency: profile.mid.frequency, gainDb: profile.mid.gainDb, q: profile.mid.q },
    { type: 'highshelf', frequency: profile.high.frequency, gainDb: profile.high.gainDb, q: profile.high.q },
  ];
}

/** Lowpass/highpass node spec from a linear Q (the node's Q is in dB for these types). */
export function filterToBiquadSpec(
  kind: 'lowpass' | 'highpass',
  cutoffHz: number,
  linearQ: number = BUTTERWORTH_Q
): BiquadSpec {
  if (!(linearQ > 0)) throw new RangeError('linearQ must be > 0');
  return { type: kind, frequency: cutoffHz, gainDb: 0, q: 20 * Math.log10(linearQ) };
}
