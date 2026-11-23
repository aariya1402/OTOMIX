import { describe, it, expect } from 'vitest';
import { EngineClient } from '../src/engine-client';
import * as path from 'node:path';
import { fileURLToPath } from 'node:url';

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const workerPath = path.resolve(__dirname, '../../workers/src/engine-isolated.ts');

describe('Engine API Isolation', () => {
  it('runs real analysis in an isolated worker', async () => {
    const client = new EngineClient(workerPath);
    const sampleRate = 44100;
    const pcm = new Float32Array(sampleRate * 10);
    const samplesPerBeat = Math.round(sampleRate * 60 / 120);
    for (let beat = 0; beat < pcm.length; beat += samplesPerBeat) {
      pcm[beat] = 1;
    }
    const buffer = Buffer.from(pcm.buffer, pcm.byteOffset, pcm.byteLength);
    const request = {
      pcm_buffer: buffer.toString('base64'),
      sample_rate: sampleRate,
      channels: 1,
      length: pcm.length,
    };

    const response = await client.runAnalysis(request);
    expect(response.status).toBe('success');
    if (response.status === 'success') {
      expect(response.features.bpm).toBeCloseTo(120, 0);
      expect(response.features).not.toHaveProperty('received_bytes');
    }
  }, 30000);

  it('T2: rejects invalid request at the client boundary', async () => {
    const client = new EngineClient(workerPath);
    
    const badRequest = {
      sample_rate: 44100,
      channels: 2,
      length: 1024,
    };

    const response = await client.runAnalysis(badRequest);
    expect(response.status).toBe('error');
    if (response.status === 'error') {
      expect(response.message).toContain('Client pre-validation failed');
    }
  });
});