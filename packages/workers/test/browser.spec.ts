// OTOMIX Worker Protocol Test — analyze-deep routing
import { describe, it, expect, vi, beforeEach, afterEach } from 'vitest';
import type { DeepAnalysisResult, AnalyzeWorkerRequest, AnalysisResult, FileQcResult, DecodeResult, DecodeFormat } from '../src/analyze.js';
import type { WorkerRequest } from '../src/browser.js';

// Mock the Essentia imports to avoid loading WASM in tests
vi.mock('essentia.js/dist/essentia-wasm.es.js', () => ({
  EssentiaWASM: {},
}));

vi.mock('essentia.js/dist/essentia.js-core.es.js', () => ({
  default: class MockEssentia {
    constructor() {}
  },
}));

// Mock analyzeFullPcm to return a predictable result
vi.mock('../src/analyze.js', async (importOriginal) => {
  const actual = await importOriginal();
  return {
    ...actual,
    analyzeFullPcm: vi.fn(async (pcm: Float32Array, sampleRate: number) => {
      // Return a successful deep analysis result
      return {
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
      } as DeepAnalysisResult;
    }),
    analyzeWithEssentia: vi.fn(async () => ({
      ok: true,
      value: { bpm: 128, camelotKey: '8A', energy: 0.5, T0Beats: 5, hasKick: true },
    })),
    runFileQcWithEssentia: vi.fn(async () => ({
      ok: true,
      value: { issues: [] },
    })),
  };
});

// Mock decode
vi.mock('../src/decode.js', async (importOriginal) => {
  const actual = await importOriginal();
  return {
    ...actual,
    decodeAll: vi.fn(async () => ({
      ok: true,
      value: { pcm: new Float32Array(10), sampleRate: 22050 },
    })),
  };
});

// Mock file-qc
vi.mock('../src/qc/file-qc.js', async (importOriginal) => {
  const actual = await importOriginal();
  return {
    ...actual,
    runFileQcWithEssentia: vi.fn(async () => ({
      ok: true,
      value: { issues: [] },
    })),
  };
});

// CRITICAL: Set up global mocks BEFORE any imports
// The browser.ts module captures globalThis.postMessage at load time
const postMessageMock = vi.fn();
const originalPostMessage = globalThis.postMessage;
globalThis.postMessage = postMessageMock;

// Mock globalThis to have no document (worker-like environment)
Object.defineProperty(globalThis, 'document', {
  value: undefined,
  configurable: true,
});

describe('Worker Protocol — analyze-deep routing', () => {
  let originalPostMessage: typeof globalThis.postMessage | undefined;

  beforeEach(() => {
    // Reset modules to force re-import of browser.ts with fresh mocks
    vi.resetModules();
    
    postMessageMock.mockClear();
    // Restore original postMessage for cleanup
    originalPostMessage = globalThis.postMessage;
    globalThis.postMessage = postMessageMock;
    
    // Mock globalThis to have no document (worker-like environment)
    Object.defineProperty(globalThis, 'document', {
      value: undefined,
      configurable: true,
    });
  });

  afterEach(() => {
    if (originalPostMessage !== undefined) {
      globalThis.postMessage = originalPostMessage;
    } else {
      delete globalThis.postMessage;
    }
    vi.clearAllMocks();
  });

  async function dispatchMessage(request: WorkerRequest): Promise<void> {
    // Import browser module fresh (it sets up onmessage at load time)
    const browser = await import('../src/browser.js');
    
    // Get the onmessage handler that was set up at module load
    const workerScope = globalThis as unknown as {
      document?: Document;
      onmessage: ((event: MessageEvent<WorkerRequest>) => void) | null;
      postMessage: (message: unknown, transfer?: Transferable[]) => void;
    };
    
    // The browser.ts uses globalThis.postMessage directly (workerScope.postMessage)
    // Our mock is already set as globalThis.postMessage, so it should work
    if (workerScope.onmessage) {
      await workerScope.onmessage({ data: request } as MessageEvent<WorkerRequest>);
      // Flush microtasks to allow .then() callbacks to run
      await Promise.resolve();
    }
  }

  it('routes analyze-deep request and posts DeepAnalysisResult', async () => {
    // Create a mock analyze-deep request
    const request: AnalyzeWorkerRequest = {
      type: 'analyze-deep',
      pcm: new Float32Array(10),
      sampleRate: 22050,
    };

    // Dispatch the message to the worker handler
    await dispatchMessage(request);

    // Wait for postMessage to be called (handleDeepAnalyze uses .then() which is a microtask)
    await vi.waitFor(() => expect(postMessageMock).toHaveBeenCalledTimes(1));
    
    const postedResult = postMessageMock.mock.calls[0][0] as DeepAnalysisResult;
    
    expect(postedResult.ok).toBe(true);
    if (postedResult.ok) {
      expect(postedResult.value.bpm).toBe(128);
      expect(postedResult.value.camelotKey).toBe('8A');
      expect(Array.isArray(postedResult.value.beatTicks)).toBe(true);
      expect(Array.isArray(postedResult.value.kickPositions)).toBe(true);
      expect(Array.isArray(postedResult.value.segments)).toBe(true);
    }
  });

  it('returns INVALID_PCM error for malformed analyze-deep request', async () => {
    // Missing pcm
    const badRequest1 = {
      type: 'analyze-deep',
      sampleRate: 22050,
    } as unknown as WorkerRequest;

    await dispatchMessage(badRequest1);

    expect(postMessageMock).toHaveBeenCalledTimes(1);
    const result1 = postMessageMock.mock.calls[0][0] as DeepAnalysisResult;
    expect(result1.ok).toBe(false);
    if (!result1.ok) {
      expect(result1.error.code).toBe('INVALID_PCM');
      expect(result1.error.message).toContain('Float32Array');
    }

    postMessageMock.mockClear();

    // Missing sampleRate
    const badRequest2 = {
      type: 'analyze-deep',
      pcm: new Float32Array(10),
    } as unknown as WorkerRequest;

    await dispatchMessage(badRequest2);

    expect(postMessageMock).toHaveBeenCalledTimes(1);
    const result2 = postMessageMock.mock.calls[0][0] as DeepAnalysisResult;
    expect(result2.ok).toBe(false);
    if (!result2.ok) {
      expect(result2.error.code).toBe('INVALID_PCM');
      expect(result2.error.message).toContain('sampleRate');
    }
  });

  it('returns ANALYSIS_FAILED when Essentia throws', async () => {
    // Re-mock analyzeFullPcm to throw
    const { analyzeFullPcm } = await import('../src/analyze.js');
    (analyzeFullPcm as ReturnType<typeof vi.fn>).mockRejectedValueOnce(new Error('WASM failed'));

    const request: AnalyzeWorkerRequest = {
      type: 'analyze-deep',
      pcm: new Float32Array(10),
      sampleRate: 22050,
    };

    await dispatchMessage(request);

    // Wait for postMessage to be called (handleDeepAnalyze uses .then() which is a microtask)
    await vi.waitFor(() => expect(postMessageMock).toHaveBeenCalledTimes(1));
    
    const result = postMessageMock.mock.calls[0][0] as DeepAnalysisResult;
    expect(result.ok).toBe(false);
    if (!result.ok) {
      expect(result.error.code).toBe('ANALYSIS_FAILED');
      expect(result.error.message).toBe('WASM failed');
    }
  });
});