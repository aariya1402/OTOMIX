// OTOMIX Item 5 · Unit tests for the TypeScript true-peak meter (no mocks, generated PCM).
import { describe, it, expect } from 'vitest';
import { measureTruePeakDb, TRUE_PEAK_LIMIT_DBTP } from '../../src/qc/true-peak';

const SAMPLE_RATE = 48000;

function sine(frequency: number, amplitude: number, phase: number, seconds = 1): Float32Array {
  const pcm = new Float32Array(Math.round(SAMPLE_RATE * seconds));
  for (let index = 0; index < pcm.length; index++) {
    pcm[index] = amplitude * Math.sin(2 * Math.PI * frequency * (index / SAMPLE_RATE) + phase);
  }
  return pcm;
}

describe('measureTruePeakDb', () => {
  it('reports about -1 dBTP for a 997 Hz sine at -1 dBFS', () => {
    const amplitude = 10 ** (-1 / 20);
    const dbtp = measureTruePeakDb(sine(997, amplitude, 0), SAMPLE_RATE);
    expect(Math.abs(dbtp - -1)).toBeLessThan(0.1);
  });

  it('detects inter-sample overshoot that the sample peak misses', () => {
    // fs/4 with a 45 degree phase puts every sample at 0.707 of the true crest.
    const pcm = sine(SAMPLE_RATE / 4, 1.1, Math.PI / 4);
    const samplePeak = pcm.reduce((max, value) => Math.max(max, Math.abs(value)), 0);
    expect(samplePeak).toBeLessThan(1);
    const dbtp = measureTruePeakDb(pcm, SAMPLE_RATE);
    expect(dbtp).toBeGreaterThan(TRUE_PEAK_LIMIT_DBTP);
    expect(Math.abs(dbtp - 20 * Math.log10(1.1))).toBeLessThan(0.15);
  });

  it('returns -Infinity for silence without throwing', () => {
    expect(measureTruePeakDb(new Float32Array(SAMPLE_RATE), SAMPLE_RATE)).toBe(
      Number.NEGATIVE_INFINITY
    );
  });
});
