import { describe, it, expect } from 'vitest';
import { Worker } from 'node:worker_threads';
import * as path from 'node:path';
import { readFile } from 'node:fs/promises';
import { decodeAll } from '../src/decode';
import { SUPPORTED_FEATURES } from '../../adapter/src/extract-features';

interface EngineResponse {
  status: 'success' | 'error';
  features?: Record<string, unknown>;
  message?: string;
}

function runEngine(pcm: Float32Array, sampleRate: number): Promise<EngineResponse> {
  return new Promise((resolve, reject) => {
    const worker = new Worker(path.resolve(__dirname, '../dist/engine-isolated.js'));
    worker.on('message', (msg) => { worker.terminate(); resolve(msg); });
    worker.on('error', reject);
    const buf = Buffer.from(pcm.buffer, pcm.byteOffset, pcm.byteLength);
    worker.postMessage({
      pcm_buffer: buf.toString('base64'),
      sample_rate: sampleRate,
      channels: 1,
      length: pcm.length,
    });
  });
}

async function loadTenSeconds(fileName: string): Promise<Float32Array> {
  const file = await readFile(path.resolve(__dirname, '../../../MP3', fileName));
  const decoded = await decodeAll(file, 'mp3', 'p12-t01', 'real-audio-test');
  if (!decoded.ok) throw new Error(`Could not decode ${fileName}: ${decoded.message}`);
  const sampleCount = decoded.value.sampleRate * 10;
  if (decoded.value.pcm.length < sampleCount) {
    throw new Error(`${fileName} is shorter than the required 10-second PCM slice.`);
  }
  return decoded.value.pcm.slice(0, sampleCount);
}

function clickTrack(bpm: number, seconds: number, sampleRate = 44100): Float32Array {
  const n = seconds * sampleRate;
  const interval = Math.round((sampleRate * 60) / bpm);
  const pcm = new Float32Array(n);
  for (let i = 0; i < n; i += interval) {
    for (let sample = 0; sample < Math.min(256, n - i); sample++) {
      pcm[i + sample] = Math.exp(-sample / 32);
    }
  }
  return pcm;
}

describe('engine-isolated real Essentia (P12-T01-S01-M01)', () => {
  it('extracts distinct tempo, key, and onset rate from different real PCM slices', async () => {
    const [aPcm, bPcm] = await Promise.all([
      loadTenSeconds('Alex Swank - Hope.mp3'),
      loadTenSeconds('Dj Meoz - Midnight Musing.mp3'),
    ]);
    const a = await runEngine(aPcm, 44100);
    const b = await runEngine(bPcm, 44100);
    expect(a.status).toBe('success');
    expect(b.status).toBe('success');
    expect(a.features?.bpm).not.toBe(b.features?.bpm);
    expect(a.features?.key_temperley).not.toBe(b.features?.key_temperley);
    expect(a.features?.onset_rate).not.toBe(b.features?.onset_rate);
    const supported = new Set<string>(SUPPORTED_FEATURES);
    expect(Object.keys(a.features ?? {}).every((field) => supported.has(field))).toBe(true);
    expect(Object.keys(b.features ?? {}).every((field) => supported.has(field))).toBe(true);
  }, 30000);

  it('measures a 120 BPM click track within 1 BPM', async () => {
    const result = await runEngine(clickTrack(120, 10), 44100);
    expect(result.status).toBe('success');
    expect(Math.abs(Number(result.features?.bpm) - 120)).toBeLessThanOrEqual(1);
  }, 30000);
});
