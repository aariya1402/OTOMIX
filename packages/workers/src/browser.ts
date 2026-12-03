import { decodeAll } from './decode.js';
import type { DecodeFormat, DecodeResult } from './decode.js';

export { decodeAll };
export type { DecodeFormat, DecodeResult, DecodeValue } from './decode.js';

interface DecodeWorkerRequest {
  bytes: Uint8Array;
  format: DecodeFormat;
}

interface DecodeWorkerScope {
  readonly document?: Document;
  onmessage: ((event: MessageEvent<DecodeWorkerRequest>) => void) | null;
  postMessage(message: DecodeResult, transfer?: Transferable[]): void;
}

const workerScope = globalThis as unknown as DecodeWorkerScope;
if (typeof workerScope.document === 'undefined' && typeof workerScope.postMessage === 'function') {
  workerScope.onmessage = (event) => {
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
