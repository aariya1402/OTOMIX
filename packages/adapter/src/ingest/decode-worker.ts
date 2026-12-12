// OTOMIX Â§5.2 Â· Mother Â§1 Â· GAP-014
export type DecodeFormat = 'mp3' | 'wav' | 'flac' | 'unknown';
export interface DecodeValue {
  pcm: Float32Array;
  sampleRate: number;
  sha256: string;
}
export type DecodeResult =
  | { ok: true; value: DecodeValue }
  | { ok: false; error: 'INVALID_ARGUMENT' | 'DECODE_FAILED' | 'TIMEOUT' | 'OOM'; message: string };

export type AnalysisErrorCode = 'ANALYSIS_FAILED' | 'INVALID_PCM' | 'TIMEOUT';
export interface AnalysisFeatures {
  bpm: number;
  camelotKey: string;
  energy: number;
  T0Beats: number;
  hasKick: boolean;
}
export type AnalysisResult =
  | { ok: true; value: AnalysisFeatures }
  | { ok: false; error: { code: AnalysisErrorCode; message: string } };
export interface DeepAnalysisFeatures extends AnalysisFeatures {
  beatTicks: number[];
  segments: Array<{ start: number; end: number; label: string }>;
  kickPositions: number[];
  phaseOffset: number | null;
}
export type DeepAnalysisResult =
  | { ok: true; value: DeepAnalysisFeatures }
  | { ok: false; error: { code: AnalysisErrorCode; message: string } };

export type QcIssueCode =
  | 'CLICK_DETECTED'
  | 'SATURATION_DETECTED'
  | 'DISCONTINUITY_DETECTED'
  | 'TRUE_PEAK_EXCEEDED';
export interface QcIssue {
  code: QcIssueCode;
  severity: 'flag' | 'reject';
  detail?: string;
}
export interface FileQcReport {
  ok: boolean;
  issues: QcIssue[];
}
export type FileQcResult =
  | { ok: true; value: FileQcReport }
  | { ok: false; error: { code: 'INVALID_PCM' | 'QC_FAILED' | 'TIMEOUT'; message: string } };

const ANALYSIS_TIMEOUT_MS = 120_000;
const QC_TIMEOUT_MS = 120_000;

function logWorkerEvent(type: string, data: unknown): void {
  console.log('[WORKER] ' + type, data);
}

interface WorkerLogMessage {
  readonly type: 'log';
  readonly level: 'info';
  readonly message: string;
  readonly data?: unknown;
}

function isWorkerLogMessage(value: unknown): value is WorkerLogMessage {
  if (typeof value !== 'object' || value === null) return false;
  const message = value as Partial<WorkerLogMessage>;
  return message.type === 'log' && message.level === 'info' && typeof message.message === 'string';
}

export function runQcWorkerLocal(
  pcm: Float32Array,
  sampleRate: number,
  workerUrl: string,
  timeoutMs: number = QC_TIMEOUT_MS
): Promise<FileQcResult> {
  return new Promise((resolve) => {
    let w: Worker;
    try {
      w = new Worker(workerUrl, { type: 'module' });
    } catch (err) {
      resolve({ ok: false, error: { code: 'QC_FAILED', message: (err as Error).message } });
      return;
    }
    const finish = (result: FileQcResult) => {
      window.clearTimeout(timer);
      w.terminate();
      resolve(result);
    };
    const timer = window.setTimeout(
      () =>
        finish({ ok: false, error: { code: 'TIMEOUT', message: 'File QC exceeded ' + timeoutMs + ' ms' } }),
      timeoutMs
    );
    w.onmessage = (ev: MessageEvent) => {
      if (isWorkerLogMessage(ev.data)) {
        logWorkerEvent(ev.data.message, ev.data.data);
        return;
      }
      logWorkerEvent('QC_RECV', ev.data);
      finish(ev.data as FileQcResult);
    };
    w.onerror = (ev) =>
      finish({ ok: false, error: { code: 'QC_FAILED', message: String(ev.message) } });
    // Copy so the decoded PCM stays usable on the main thread after the transfer.
    const copy = new Float32Array(pcm.length);
    copy.set(pcm);
    logWorkerEvent('QC_SEND', { pcmLength: copy.length, sampleRate });
    w.postMessage({ type: 'qc', pcm: copy, sampleRate }, [copy.buffer]);
  });
}

export function runAnalysisWorkerLocal(
  pcm: Float32Array,
  sampleRate: number,
  workerUrl: string,
  timeoutMs: number = ANALYSIS_TIMEOUT_MS
): Promise<AnalysisResult> {
  return new Promise((resolve) => {
    let w: Worker;
    try {
      w = new Worker(workerUrl, { type: 'module' });
    } catch (err) {
      resolve({ ok: false, error: { code: 'ANALYSIS_FAILED', message: (err as Error).message } });
      return;
    }

    const finish = (result: AnalysisResult) => {
      window.clearTimeout(timer);
      w.terminate();
      resolve(result);
    };
    const timer = window.setTimeout(
      () =>
        finish({
          ok: false,
          error: { code: 'TIMEOUT', message: 'Analysis exceeded ' + timeoutMs + ' ms' },
        }),
      timeoutMs
    );
    w.onmessage = (ev: MessageEvent) => {
      logWorkerEvent('ANALYSIS_RECV', ev.data);
      finish(ev.data as AnalysisResult);
    };
    w.onerror = (ev) =>
      finish({ ok: false, error: { code: 'ANALYSIS_FAILED', message: String(ev.message) } });
    // Copy so the decoded PCM stays usable on the main thread after the transfer.
    const copy = new Float32Array(pcm.length);
    copy.set(pcm);
    logWorkerEvent('ANALYSIS_SEND', { pcmLength: copy.length, sampleRate });
    w.postMessage({ type: 'analyze', pcm: copy, sampleRate }, [copy.buffer]);
  });
}

export function runDeepAnalysisWorkerLocal(pcm: Float32Array, sampleRate: number, workerUrl: string, timeoutMs: number = ANALYSIS_TIMEOUT_MS): Promise<DeepAnalysisResult> {
  return new Promise((resolve) => {
    let worker: Worker;
    try { worker = new Worker(workerUrl, { type: 'module' }); }
    catch (error) { resolve({ ok: false, error: { code: 'ANALYSIS_FAILED', message: (error as Error).message } }); return; }
    const timer = setTimeout(() => { worker.terminate(); resolve({ ok: false, error: { code: 'TIMEOUT', message: 'Deep analysis exceeded ' + timeoutMs + ' ms' } }); }, timeoutMs);
    worker.onmessage = (event: MessageEvent) => { clearTimeout(timer); worker.terminate(); resolve(event.data as DeepAnalysisResult); };
    worker.onerror = (event) => { clearTimeout(timer); worker.terminate(); resolve({ ok: false, error: { code: 'ANALYSIS_FAILED', message: String(event.message) } }); };
    
    // Transfer ownership of the PCM buffer to the worker to avoid a full copy.
    // If pcm is a subarray (byteOffset > 0 or byteLength < buffer.byteLength), we must send
    // the full buffer plus offset/length so the worker can reconstruct the exact view.
    // The worker will reconstruct: new Float32Array(buffer, byteOffset, length).
    const buffer = pcm.buffer;
    const byteOffset = pcm.byteOffset;
    const length = pcm.length;
    
    worker.postMessage(
      { type: 'analyze-deep', buffer, byteOffset, length, sampleRate },
      [buffer]
    );
  });
}

export function runDecodeWorkerLocal(
  bytes: Uint8Array,
  format: DecodeFormat,
  workerUrl: string
): Promise<DecodeResult> {
  return new Promise((resolve) => {
    let w: Worker;
    try {
      w = new Worker(workerUrl, { type: 'module' });
    } catch (err) {
      resolve({ ok: false, error: 'DECODE_FAILED', message: (err as Error).message });
      return;
    }
    w.onmessage = (ev: MessageEvent) => {
      logWorkerEvent('DECODE_RECV', ev.data);
      w.terminate();
      // Transfer the PCM ArrayBuffers back to main thread
      const result = ev.data as DecodeResult;
      if (result.ok && result.value.pcm.buffer instanceof ArrayBuffer) {
        resolve(result);
      } else {
        resolve(result);
      }
    };
    w.onerror = (ev) => {
      w.terminate();
      resolve({ ok: false, error: 'DECODE_FAILED', message: String(ev.message) });
    };
    // Transfer the input bytes to avoid copying
    logWorkerEvent('DECODE_SEND', { byteLength: bytes.length, format });
    w.postMessage({ bytes, format }, [bytes.buffer]);
  });
}
