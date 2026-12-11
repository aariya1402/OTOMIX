import { decodeAll } from './decode.js';
import type { DecodeFormat, DecodeResult } from './decode.js';
import { analyzeFullPcm } from './analyze.js';
import type { AnalysisResult, DeepAnalysisResult, EssentiaEngine } from './analyze.js';
import type { FileQcResult } from './qc/file-qc.js';
import type { QcDiagnosticEvent } from './qc/file-qc.js';

export { decodeAll };
export type { DecodeFormat, DecodeResult, DecodeValue } from './decode.js';

export type { AnalysisErrorCode, AnalysisFeatures, AnalysisResult } from './analyze.js';
export type { FileQcReport, FileQcResult, QcIssue, QcIssueCode, QcSeverity } from './qc/file-qc.js';

interface DecodeWorkerRequest {
  bytes: Uint8Array;
  format: DecodeFormat;
}

async function handleDeepAnalyze(request: AnalyzeWorkerRequest): Promise<DeepAnalysisResult> {
  // Support both old format (pcm directly) and new format (transferred buffer with offset/length)
  let pcm: Float32Array;
  if (request.buffer instanceof ArrayBuffer) {
    // Reconstruct Float32Array from transferred buffer with offset/length
    const byteOffset = request.byteOffset ?? 0;
    const length = request.length ?? (request.buffer.byteLength - byteOffset) / 4;
    pcm = new Float32Array(request.buffer, byteOffset, length);
  } else if (request.pcm instanceof Float32Array) {
    pcm = request.pcm;
  } else {
    return { ok: false, error: { code: 'INVALID_PCM', message: 'analyze-deep requires a Float32Array or transferred buffer with sampleRate' } };
  }
  
  if (typeof request.sampleRate !== 'number') {
    return { ok: false, error: { code: 'INVALID_PCM', message: 'analyze-deep requires a sampleRate' } };
  }
  
  try {
    const { EssentiaWASM } = await import('essentia.js/dist/essentia-wasm.es.js');
    const Essentia = (await import('essentia.js/dist/essentia.js-core.es.js')).default;
    return await analyzeFullPcm(pcm, request.sampleRate, () => new Essentia(EssentiaWASM) as EssentiaEngine);
  } catch (error: unknown) {
    return { ok: false, error: { code: 'ANALYSIS_FAILED', message: error instanceof Error ? error.message : String(error) } };
  }
}

interface AnalyzeWorkerRequest {
  type: 'analyze' | 'analyze-deep';
  pcm?: Float32Array;
  sampleRate: number;
  // For analyze-deep with transferred buffer
  buffer?: ArrayBuffer;
  byteOffset?: number;
  length?: number;
}

interface QcWorkerRequest {
  type: 'qc';
  pcm: Float32Array;
  sampleRate: number;
}

type WorkerRequest = DecodeWorkerRequest | AnalyzeWorkerRequest | QcWorkerRequest;

interface DecodeWorkerScope {
  readonly document?: Document;
  onmessage: ((event: MessageEvent<WorkerRequest>) => void) | null;
  postMessage(message: DecodeResult | AnalysisResult | FileQcResult | WorkerLogMessage, transfer?: Transferable[]): void;
}

interface WorkerLogMessage {
  readonly type: 'log';
  readonly level: 'info';
  readonly message: string;
  readonly data: QcDiagnosticEvent | { readonly pcmLength: number; readonly sampleRate: number; readonly durationMs: number };
}

function reportQcDiagnostic(event: QcDiagnosticEvent): void {
  workerScope.postMessage({
    type: 'log',
    level: 'info',
    message: `[QC PERF] ${event.stage} ${event.phase}`,
    data: event,
  });
}

function isDeepAnalyzeRequest(request: WorkerRequest): request is AnalyzeWorkerRequest {
  return (request as AnalyzeWorkerRequest).type === 'analyze-deep';
}

function isAnalyzeRequest(request: WorkerRequest): request is AnalyzeWorkerRequest {
  const type = (request as AnalyzeWorkerRequest).type;
  return type === 'analyze' || type === 'analyze-deep';
}

function isQcRequest(request: WorkerRequest): request is QcWorkerRequest {
  return (request as QcWorkerRequest).type === 'qc';
}

async function handleQc(request: QcWorkerRequest): Promise<FileQcResult> {
  if (!(request.pcm instanceof Float32Array) || typeof request.sampleRate !== 'number') {
    return {
      ok: false,
      error: { code: 'INVALID_PCM', message: 'qc requires a Float32Array and sampleRate' },
    };
  }
  try {
    // Same lazy Essentia chunk as analysis; decode-only sessions never download it.
    const importStartedAt = performance.now();
    workerScope.postMessage({
      type: 'log',
      level: 'info',
      message: '[QC PERF] Essentia module import start',
      data: { pcmLength: request.pcm.length, sampleRate: request.sampleRate, durationMs: 0 },
    });
    const { runFileQcWithEssentia } = await import('./essentia-browser.js');
    workerScope.postMessage({
      type: 'log',
      level: 'info',
      message: '[QC PERF] Essentia module import complete',
      data: {
        pcmLength: request.pcm.length,
        sampleRate: request.sampleRate,
        durationMs: Math.round(performance.now() - importStartedAt),
      },
    });
    const qcStartedAt = performance.now();
    const result = runFileQcWithEssentia(request.pcm, request.sampleRate, reportQcDiagnostic);
    workerScope.postMessage({
      type: 'log',
      level: 'info',
      message: '[QC PERF] Worker QC complete',
      data: {
        pcmLength: request.pcm.length,
        sampleRate: request.sampleRate,
        durationMs: Math.round(performance.now() - qcStartedAt),
      },
    });
    return result;
  } catch (error: unknown) {
    workerScope.postMessage({
      type: 'log',
      level: 'info',
      message: '[QC PERF] Worker QC failed',
      data: {
        stage: 'worker',
        phase: 'failure',
        message: error instanceof Error ? error.message : String(error),
      },
    });
    return {
      ok: false,
      error: { code: 'QC_FAILED', message: error instanceof Error ? error.message : String(error) },
    };
  }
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
    const request = event.data;
    if (isAnalyzeRequest(request)) {
      void (isDeepAnalyzeRequest(request) ? handleDeepAnalyze(request) : handleAnalyze(request))
        .then((result) => workerScope.postMessage(result));
      return;
    }
    if (isQcRequest(request)) {
      void handleQc(request).then((result) => workerScope.postMessage(result));
      return;
    }
    // Decode request - wrap in try/catch to prevent worker crash
    try {
      void decodeAll(request.bytes, request.format, 'local', 'decode').then(
        (result) => {
          if (result.ok && result.value.pcm.buffer instanceof ArrayBuffer) {
            // Transfer the PCM ArrayBuffer back to main thread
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
    } catch (error: unknown) {
      // Catch synchronous errors during decodeAll call
      workerScope.postMessage({
        ok: false,
        error: 'DECODE_FAILED',
        message: error instanceof Error ? error.message : String(error),
      });
    }
  };
}
