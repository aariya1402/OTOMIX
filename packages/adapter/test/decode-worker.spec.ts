import { afterEach, describe, expect, it, vi } from 'vitest';
import { runDecodeWorkerLocal } from '../src/ingest/decode-worker';
import type { DecodeResult } from '../src/ingest/decode-worker';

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
