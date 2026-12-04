import { describe, it, expect } from 'vitest';
import { EngineClient } from '../src/engine-client';
import * as fs from 'node:fs';
import * as path from 'node:path';
import { fileURLToPath } from 'node:url';
import { decodeAll } from '../../workers/src/decode';

const __dirname = path.dirname(fileURLToPath(import.meta.url));
// Resolve the worker path relative to the test file. 
// Node 24 supports loading .ts files natively via type stripping.
const workerPath = path.resolve(__dirname, '../../workers/src/engine-isolated.ts');

async function fixtureRequest() {
  const bytes = new Uint8Array(
    fs.readFileSync(path.resolve(__dirname, '../../workers/test/fixtures/5s-48khz-stereo.wav'))
  );
  const decoded = await decodeAll(bytes, 'wav', 't', 's');
  if (!decoded.ok) throw new Error(decoded.message);
  const { pcm, sampleRate } = decoded.value;
  return {
    pcm_buffer: Buffer.from(pcm.buffer, pcm.byteOffset, pcm.byteLength).toString('base64'),
    sample_rate: sampleRate,
    channels: 1,
    length: pcm.length,
  };
}

describe('Engine API Isolation', () => {
  it('T1: runs real Essentia analysis on a decoded fixture in an isolated worker', async () => {
    const client = new EngineClient(workerPath);
    const request = await fixtureRequest();

    const response = await client.runAnalysis(request);

    expect(response.status).toBe('success');
    if (response.status === 'success') {
      const { bpm, camelot_key, energy } = response.features as {
        bpm: number;
        camelot_key: string;
        energy: number;
      };
      expect(Number.isFinite(bpm)).toBe(true);
      expect(bpm).toBeGreaterThan(0);
      expect(bpm).not.toBe(120);
      expect(camelot_key).toMatch(/^([1-9]|1[0-2])[AB]$/);
      expect(Number.isFinite(energy)).toBe(true);
      expect(energy).toBeGreaterThanOrEqual(0);
      expect(energy).toBeLessThanOrEqual(1);
      expect(energy).not.toBe(4.5);
      // Verify the worker actually decoded the base64 payload
      expect(response.features).toHaveProperty('received_bytes', request.length * 4);
      expect(response.features).toHaveProperty('received_channels', 1);
    }
  }, 20000); // worker spin-up + WASM instantiation

  it('T3: returns a structured error instead of mock values for unusable PCM', async () => {
    const client = new EngineClient(workerPath);

    const response = await client.runAnalysis({
      pcm_buffer: 'AAAAAA==', // 4 bytes of zeros: far too short to analyze
      sample_rate: 44100,
      channels: 1,
      length: 1,
    });

    expect(response.status).toBe('error');
    if (response.status === 'error') {
      expect(response.message).toContain('INVALID_PCM');
    }
  }, 20000);

  it('T2: rejects invalid request at the client boundary', async () => {
    const client = new EngineClient(workerPath);
    
    const badRequest = {
      // Missing pcm_buffer
      sample_rate: 44100,
      channels: 2,
      length: 1024,
    } as any;

    const response = await client.runAnalysis(badRequest);
    
    expect(response.status).toBe('error');
    if (response.status === 'error') {
      expect(response.message).toContain('Client pre-validation failed');
    }
  });
});