import { decodeAll } from './decode.js';
import type { DecodeFormat, DecodeResult } from './decode.js';
import type { AnalysisResult } from './analyze.js';

export { decodeAll };
export type { DecodeFormat, DecodeResult, DecodeValue } from './decode.js';

export type { AnalysisErrorCode, AnalysisFeatures, AnalysisResult } from './analyze.js';

interface DecodeWorkerRequest {
  bytes: Uint8Array;
  format: DecodeFormat;
}

interface AnalyzeWorkerRequest {
  type: 'analyze';
  pcm: Float32Array;
  sampleRate: number;
}

type WorkerRequest = DecodeWorkerRequest | AnalyzeWorkerRequest;

interface DecodeWorkerScope {
  readonly document?: Document;
  onmessage: ((event: MessageEvent<WorkerRequest>) => void) | null;
  postMessage(message: DecodeResult | AnalysisResult, transfer?: Transferable[]): void;
}

function isAnalyzeRequest(request: WorkerRequest): request is AnalyzeWorkerRequest {
  return (request as AnalyzeWorkerRequest).type === 'analyze';
}

async function handleAnalyze(request: AnalyzeWorkerRequest): Promise<AnalysisResult> {
  if (!(request.pcm instanceof Float32Array) || typeof request.sampleRate !== 'number') {
    return {
      ok: false,
      error: { code: 'INVALID_PCM', message: 'analyze requires a Float32Array and sampleRate' },
    };
  }
  try {
    // Loaded lazily so decode-only sessions never download the Essentia WASM chunk.
    const { analyzeWithEssentia } = await import('./essentia-browser.js');
    return analyzeWithEssentia(request.pcm, request.sampleRate);
  } catch (error: unknown) {
    return {
      ok: false,
      error: {
        code: 'ANALYSIS_FAILED',
        message: error instanceof Error ? error.message : String(error),
      },
    };
  }
}

const workerScope = globalThis as unknown as DecodeWorkerScope;
if (typeof workerScope.document === 'undefined' && typeof workerScope.postMessage === 'function') {
  workerScope.onmessage = (event) => {
    if (isAnalyzeRequest(event.data)) {
      void handleAnalyze(event.data).then((result) => workerScope.postMessage(result));
      return;
    }
    void decodeAll(event.data.bytes, event.data.format, 'local', 'decode').then(
      (result) => {
        if (result.ok && result.value.pcm.buffer instanceof ArrayBuffer) {
          workerScope.postMessage(result, [result.value.pcm.buffer]);
        } else {
          workerScope.postMessage(result);
        }
      },
      (error: unknown) => {
        workerScope.postMessage({
          ok: false,
          error: 'DECODE_FAILED',
          message: error instanceof Error ? error.message : String(error),
        });
      }
    );
  };
}
