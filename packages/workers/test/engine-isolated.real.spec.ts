import { describe, it, expect } from 'vitest';
import { Worker } from 'node:worker_threads';
import * as path from 'node:path';

function runEngine(pcm: Float32Array, sampleRate: number): Promise<any> {
  return new Promise((resolve, reject) => {
    const worker = new Worker(path.resolve(__dirname, '../dist/engine-isolated.js'));
    worker.on('message', (msg) => { worker.terminate(); resolve(msg); });
    worker.on('error', reject);
    const buf = Buffer.from(pcm.buffer, pcm.byteOffset, pcm.byteLength);
    worker.postMessage({
      pcm_buffer: buf.toString('base64'),
      sample_rate: sampleRate,
      length: pcm.length,
      channels: 1,
    });
  });
}

function clickTrack(bpm: number, seconds: number, sampleRate = 44100): Float32Array {
  const n = seconds * sampleRate;
  const interval = Math.round((sampleRate * 60) / bpm);
  const pcm = new Float32Array(n);
  for (let i = 0; i < n; i += interval) pcm[i] = 1.0;
  return pcm;
}

describe('engine-isolated real Essentia (P12-T01-S01-M01)', () => {
  it('returns different bpm for different inputs (regression guard vs mock)', async () => {
    const a = await runEngine(clickTrack(120, 10), 44100);
    const b = await runEngine(clickTrack(90, 10), 44100);
    expect(a.status).toBe('success');
    expect(b.status).toBe('success');
    expect(a.features.bpm).not.toBe(b.features.bpm);
  }, 30000);

  it('120 BPM click track returns bpm within Â±1 of 120', async () => {
    const result = await runEngine(clickTrack(120, 10), 44100);
    expect(result.status).toBe('success');
    expect(Math.abs(result.features.bpm - 120)).toBeLessThanOrEqual(1);
  }, 30000);
});
