// OTOMIX §3.2 · Mother §2.2
import { hammingWindow, WINDOW_SIZE } from './hamming.js';
import { fft } from './fft.js';
import { ATTACK_HOP_SIZE, ATTACK_CUTOFF_HZ, SAMPLE_RATE } from '../constants/grid.js';

const HOP_SIZE = ATTACK_HOP_SIZE;
const CUTOFF_HZ = ATTACK_CUTOFF_HZ;

export function extractAttackGrid(pcm: Float32Array, sampleRate: number): number[] {
  if (sampleRate !== SAMPLE_RATE) throw new Error(`Only ${SAMPLE_RATE / 1000} kHz supported`);
  if (pcm.length < WINDOW_SIZE) return [];

  const binWidth = sampleRate / WINDOW_SIZE;
  const cutoffBin = Math.floor(CUTOFF_HZ / binWidth);

  const numFrames = Math.floor((pcm.length - WINDOW_SIZE) / HOP_SIZE) + 1;
  const frameRe = new Float32Array(WINDOW_SIZE);
  const frameIm = new Float32Array(WINDOW_SIZE);
  let previousMagnitudes = new Float32Array(WINDOW_SIZE / 2);
  let currentMagnitudes = new Float32Array(WINDOW_SIZE / 2);
  const flux = new Float32Array(numFrames);

  for (let f = 0; f < numFrames; f++) {
    const offset = f * HOP_SIZE;
    for (let i = 0; i < WINDOW_SIZE; i++) {
      frameRe[i] = pcm[offset + i] * hammingWindow[i];
      frameIm[i] = 0;
    }
    fft(frameRe, frameIm);
    for (let k = 0; k < WINDOW_SIZE / 2; k++) {
      currentMagnitudes[k] = k <= cutoffBin ? 0 : Math.hypot(frameRe[k], frameIm[k]);
    }
    if (f > 0) {
      let sum = 0;
      for (let k = cutoffBin + 1; k < WINDOW_SIZE / 2; k++) {
        const diff = currentMagnitudes[k] - previousMagnitudes[k];
        if (diff > 0) sum += diff * diff;
      }
      flux[f] = sum;
    }

    const swap = previousMagnitudes;
    previousMagnitudes = currentMagnitudes;
    currentMagnitudes = swap;
  }

  const sortedFlux = new Float32Array(numFrames);
  sortedFlux.set(flux);
  sortedFlux.sort();

  const median = sortedFlux[Math.floor(numFrames / 2)];
  let madSum = 0;
  for (let i = 0; i < numFrames; i++) {
    madSum += Math.abs(flux[i] - median);
  }
  const mad = madSum / numFrames;
  const threshold = Math.max(median + 1.5 * mad, 2.0);

  const peaks: number[] = [];
  for (let f = 1; f < numFrames - 1; f++) {
    if (flux[f] > flux[f - 1] && flux[f] > flux[f + 1] && flux[f] > threshold) {
      const sampleIndex = f * HOP_SIZE + (WINDOW_SIZE >> 1);
      if (peaks.length === 0 || sampleIndex - peaks[peaks.length - 1] >= HOP_SIZE) {
        peaks.push(sampleIndex);
      }
    }
  }
  return peaks;
}
