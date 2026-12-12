import { afterEach, describe, expect, it, vi } from 'vitest';
import { runDecodeWorkerLocal, runDeepAnalysisWorkerLocal } from '../src/ingest/decode-worker';
import type { DecodeResult, DeepAnalysisResult } from '../src/ingest/decode-worker';

class TestWorker {
  static instance: TestWorker | undefined;

  onmessage: ((event: MessageEvent) => void) | null = null;
  onerror: ((event: ErrorEvent) => void) | null = null;
  postedMessage: unknown;
  transferList: Transferable[] = [];
  terminated = false;

  constructor(readonly url: string, readonly options: WorkerOptions) {
    TestWorker.instance = this;
  }

  postMessage(message: unknown, transferList: Transferable[] = []): void {
    this.postedMessage = message;
    this.transferList = transferList;
  }

  terminate(): void {
    this.terminated = true;
  }
}

describe('runDecodeWorkerLocal', () => {
  afterEach(() => {
    vi.unstubAllGlobals();
    TestWorker.instance = undefined;
  });

  it('forwards FLAC to the browser worker and resolves its result', async () => {
    vi.stubGlobal('Worker', TestWorker);
    const bytes = new Uint8Array([0x66, 0x4c, 0x61, 0x43]);
    const result: DecodeResult = {
      ok: true,
      value: {
        pcm: new Float32Array([0]),
        sampleRate: 44100,
        sha256: 'a'.repeat(64),
      },
    };

    const resultPromise = runDecodeWorkerLocal(bytes, 'flac', '/decode-worker.js');
    const worker = TestWorker.instance;
    expect(worker).toBeDefined();
    if (!worker) throw new Error('Worker was not created');

    expect(worker.url).toBe('/decode-worker.js');
    expect(worker.options).toEqual({ type: 'module' });
    expect(worker.postedMessage).toMatchObject({
      format: 'flac',
      bytes: expect.any(Uint8Array),
    });
    expect(worker.transferList).toHaveLength(1);
    expect(worker.terminated).toBe(false);

    worker.onmessage?.({ data: result } as MessageEvent);

    await expect(resultPromise).resolves.toEqual(result);
    expect(worker.terminated).toBe(true);
  });
});

describe('runDeepAnalysisWorkerLocal', () => {
  afterEach(() => {
    vi.unstubAllGlobals();
    TestWorker.instance = undefined;
  });

  it('transfers PCM buffer ownership to the worker', async () => {
    vi.stubGlobal('Worker', TestWorker);
    const pcm = new Float32Array([0.1, 0.2, 0.3, 0.4, 0.5]);
    const sampleRate = 22050;
    const result: DeepAnalysisResult = {
      ok: true,
      value: {
        bpm: 128,
        camelotKey: '8A',
        energy: 0.75,
        T0Beats: 10,
        hasKick: true,
        beatTicks: [10.5, 11.0, 11.5],
        kickPositions: [10.5, 11.5],
        phaseOffset: 0.012,
        segments: [
          { start: 10, end: 40, label: 'intro' },
          { start: 40, end: 80, label: 'verse' },
        ],
      },
    };

    const resultPromise = runDeepAnalysisWorkerLocal(pcm, sampleRate, '/analyze-worker.js');
    const worker = TestWorker.instance;
    expect(worker).toBeDefined();
    if (!worker) throw new Error('Worker was not created');

    expect(worker.url).toBe('/analyze-worker.js');
    expect(worker.options).toEqual({ type: 'module' });
    
    // Verify the message structure with transferred buffer
    expect(worker.postedMessage).toMatchObject({
      type: 'analyze-deep',
      buffer: expect.any(ArrayBuffer),
      byteOffset: 0,
      length: pcm.length,
      sampleRate: 22050,
    });
    
    // Verify the buffer was transferred (not copied)
    expect(worker.transferList).toHaveLength(1);
    expect(worker.transferList[0]).toBe(pcm.buffer);
    expect(worker.terminated).toBe(false);

    worker.onmessage?.({ data: result } as MessageEvent);

    await expect(resultPromise).resolves.toEqual(result);
    expect(worker.terminated).toBe(true);
  });

  it('handles subarray views by sending offset and length', async () => {
    vi.stubGlobal('Worker', TestWorker);
    // Create a subarray view (not the full buffer)
    const fullBuffer = new Float32Array([0, 0, 0.1, 0.2, 0.3, 0.4, 0.5, 0, 0]);
    const pcm = new Float32Array(fullBuffer.buffer, 8, 5); // offset 8 bytes (2 floats), length 5
    const sampleRate = 22050;
    const result: DeepAnalysisResult = {
      ok: true,
      value: {
        bpm: 128,
        camelotKey: '8A',
        energy: 0.75,
        T0Beats: 10,
        hasKick: true,
        beatTicks: [10.5, 11.0, 11.5],
        kickPositions: [10.5, 11.5],
        phaseOffset: 0.012,
        segments: [
          { start: 10, end: 40, label: 'intro' },
          { start: 40, end: 80, label: 'verse' },
        ],
      },
    };

    const resultPromise = runDeepAnalysisWorkerLocal(pcm, sampleRate, '/analyze-worker.js');
    const worker = TestWorker.instance;
    expect(worker).toBeDefined();
    if (!worker) throw new Error('Worker was not created');

    // Verify the message includes offset and length for subarray
    expect(worker.postedMessage).toMatchObject({
      type: 'analyze-deep',
      buffer: fullBuffer.buffer,
      byteOffset: 8,
      length: 5,
      sampleRate: 22050,
    });
    
    // Verify the full buffer was transferred
    expect(worker.transferList).toHaveLength(1);
    expect(worker.transferList[0]).toBe(fullBuffer.buffer);

    worker.onmessage?.({ data: result } as MessageEvent);

    await expect(resultPromise).resolves.toEqual(result);
    expect(worker.terminated).toBe(true);
  });
});
