import { describe, expect, it } from 'vitest';
import { Biquad } from '../src/dsp/biquad';
import {
  BUTTERWORTH_Q,
  eqProfileToBiquadSpecs,
  filterToBiquadSpec,
  webAudioBiquadCoeffs,
} from '../src/dsp/web-audio-biquad';
import type { BiquadSpec } from '../src/dsp/web-audio-biquad';
import type { EqProfile } from '../src/config/transition-config';

const FS = 48000;

function sine(freq: number, seconds: number, amplitude = 0.5): Float32Array {
  const out = new Float32Array(Math.round(FS * seconds));
  for (let i = 0; i < out.length; i++) out[i] = amplitude * Math.sin((2 * Math.PI * freq * i) / FS);
  return out;
}

/** Deterministic white-ish noise (LCG), uniform in [-0.5, 0.5). */
function noise(length: number): Float32Array {
  const out = new Float32Array(length);
  let state = 123456789;
  for (let i = 0; i < length; i++) {
    state = (Math.imul(state, 1664525) + 1013904223) >>> 0;
    out[i] = state / 0x100000000 - 0.5;
  }
  return out;
}

function runChain(specs: readonly BiquadSpec[], pcm: Float32Array): Float32Array {
  const filters = specs.map((s) => new Biquad(webAudioBiquadCoeffs(s, FS)));
  const out = new Float32Array(pcm.length);
  for (let i = 0; i < pcm.length; i++) {
    let x = pcm[i]!;
    for (const f of filters) x = f.process(x);
    out[i] = x;
  }
  return out;
}

function rms(pcm: Float32Array, skip = 0): number {
  let sum = 0;
  for (let i = skip; i < pcm.length; i++) sum += pcm[i]! * pcm[i]!;
  return Math.sqrt(sum / (pcm.length - skip));
}

/** Gain in dB of a steady sine through the chain, measured after the transient settles. */
function toneGainDb(specs: readonly BiquadSpec[], freq: number): number {
  const dry = sine(freq, 1);
  const wet = runChain(specs, dry);
  return 20 * Math.log10(rms(wet, FS / 4) / rms(dry, FS / 4));
}

/** Power spectrum band energy via a radix-2 FFT of the first 8192 samples. */
function bandEnergy(pcm: Float32Array, loHz: number, hiHz: number): number {
  const n = 8192;
  const re = new Float64Array(n);
  const im = new Float64Array(n);
  for (let i = 0; i < n; i++) re[i] = pcm[i]! * (0.5 - 0.5 * Math.cos((2 * Math.PI * i) / (n - 1)));
  const bits = Math.log2(n);
  for (let i = 0; i < n; i++) {
    let j = 0;
    for (let b = 0; b < bits; b++) if (i & (1 << b)) j |= 1 << (bits - 1 - b);
    if (j > i) [re[i], re[j]] = [re[j]!, re[i]!];
  }
  for (let size = 2; size <= n; size <<= 1) {
    const half = size / 2;
    const step = (-2 * Math.PI) / size;
    for (let start = 0; start < n; start += size) {
      for (let k = 0; k < half; k++) {
        const wr = Math.cos(step * k);
        const wi = Math.sin(step * k);
        const a = start + k;
        const b = a + half;
        const tr = re[b]! * wr - im[b]! * wi;
        const ti = re[b]! * wi + im[b]! * wr;
        re[b] = re[a]! - tr;
        im[b] = im[a]! - ti;
        re[a] = re[a]! + tr;
        im[a] = im[a]! + ti;
      }
    }
  }
  let energy = 0;
  for (let k = Math.floor((loHz * n) / FS); k <= Math.floor((hiHz * n) / FS); k++) {
    energy += re[k]! * re[k]! + im[k]! * im[k]!;
  }
  return energy;
}

const flatProfile: EqProfile = {
  low: { frequency: 200, gainDb: 0, q: 0.7 },
  mid: { frequency: 1000, gainDb: 0, q: 1 },
  high: { frequency: 8000, gainDb: 0, q: 0.7 },
};

describe('EQ path (native BiquadFilterNode specs on real PCM)', () => {
  it('(a) a low-shelf boost lifts 100 Hz far more than 1 kHz', () => {
    const specs = eqProfileToBiquadSpecs({ ...flatProfile, low: { frequency: 200, gainDb: 12, q: 0.7 } });
    const low = toneGainDb(specs, 100);
    const mid = toneGainDb(specs, 1000);
    expect(low).toBeGreaterThan(9);
    expect(low).toBeLessThan(12.5);
    expect(Math.abs(mid)).toBeLessThan(0.5);
    expect(low - mid).toBeGreaterThan(8);
  });

  it('(a) a low-shelf cut attenuates 100 Hz more than 1 kHz', () => {
    const specs = eqProfileToBiquadSpecs({ ...flatProfile, low: { frequency: 200, gainDb: -12, q: 0.7 } });
    expect(toneGainDb(specs, 100)).toBeLessThan(-9);
    expect(Math.abs(toneGainDb(specs, 1000))).toBeLessThan(0.5);
  });

  it('a mid peak and a high shelf act on their own bands', () => {
    const peak = eqProfileToBiquadSpecs({ ...flatProfile, mid: { frequency: 1000, gainDb: 9, q: 2 } });
    expect(toneGainDb(peak, 1000)).toBeGreaterThan(8);
    expect(Math.abs(toneGainDb(peak, 100))).toBeLessThan(0.5);
    const shelf = eqProfileToBiquadSpecs({ ...flatProfile, high: { frequency: 8000, gainDb: -12, q: 0.7 } });
    expect(toneGainDb(shelf, 16000)).toBeLessThan(-9);
    expect(Math.abs(toneGainDb(shelf, 1000))).toBeLessThan(0.5);
  });

  it('a 0 dB profile leaves the signal unchanged', () => {
    const dry = sine(440, 0.25);
    const wet = runChain(eqProfileToBiquadSpecs(flatProfile), dry);
    let maxError = 0;
    for (let i = 0; i < dry.length; i++) maxError = Math.max(maxError, Math.abs(wet[i]! - dry[i]!));
    expect(maxError).toBeLessThan(1e-5);
  });
});

describe('filter path', () => {
  it('(b) a 2 kHz lowpass removes most high-band noise energy and keeps the low band', () => {
    const dry = noise(8192);
    const wet = runChain([filterToBiquadSpec('lowpass', 2000)], dry);
    const highDry = bandEnergy(dry, 6000, 20000);
    const highWet = bandEnergy(wet, 6000, 20000);
    expect(highWet / highDry).toBeLessThan(0.02);
    expect(bandEnergy(wet, 100, 1000) / bandEnergy(dry, 100, 1000)).toBeGreaterThan(0.8);
  });

  it('a Butterworth lowpass is -3 dB at the cutoff and rolls off above it', () => {
    const specs = [filterToBiquadSpec('lowpass', 1000, BUTTERWORTH_Q)];
    expect(toneGainDb(specs, 1000)).toBeCloseTo(-3.01, 1);
    expect(toneGainDb(specs, 4000)).toBeLessThan(-20);
    expect(Math.abs(toneGainDb(specs, 100))).toBeLessThan(0.1);
  });

  it('a highpass removes low frequencies', () => {
    const specs = [filterToBiquadSpec('highpass', 1000)];
    expect(toneGainDb(specs, 100)).toBeLessThan(-18);
    expect(Math.abs(toneGainDb(specs, 8000))).toBeLessThan(0.2);
  });

  it('rejects an out-of-range cutoff instead of producing unstable coefficients', () => {
    expect(() => webAudioBiquadCoeffs(filterToBiquadSpec('lowpass', FS), FS)).toThrow(RangeError);
  });
});
