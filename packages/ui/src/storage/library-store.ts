// OTOMIX Item 6 · Library store contract (hybrid storage role).
//
// IndexedDB is the runtime source of truth for the library; the gateway is a backup/sync
// target fed through a write queue. The store holds metadata only: PCM, AudioBuffers and any
// other decoded audio bytes are reconstructible from the on-disk file and are rejected here.
import type { AudioMetadataPayload } from '../api/client';
import type { FileHandleLike } from './file-handles';
import type { DeepAnalysisFeatures } from '@otomix/workers';

export const LIBRARY_DB_NAME = 'otomix-library';
// v1: `tracks` and `syncQueue`; v2 marks old tracks for T0/hasKick re-analysis without backfilling values.
// A bump must add a case to indexed-db.ts; migrations may be additive but never drop `tracks`.
export const LIBRARY_DB_VERSION = 2;

// Markers that describe the analysis itself and therefore survive a reload. Runtime-only
// markers (needs file, stale, sync pending/failed) are derived on every load, not persisted.
export type PersistedPartialFactor = 'mixability' | 'energy' | 'fileQc' | 'T0' | 'hasKick';

export type AnalysisStage = 'fast' | 'deep';
export type PersistedQcStatus = 'pending' | 'clean' | 'warning' | 'rejected' | 'not-checked';

export interface PersistedTrack {
  readonly trackId: string;
  readonly contentHash: string;
  readonly title: string;
  readonly bpm: number;
  readonly camelotKey: string;
  readonly energyStars: number;
  readonly mixability: number;
  /** First downbeat position in beats of the track's own tempo. */
  readonly T0Beats: number;
  /** Low-frequency kick presence measured during local analysis. */
  readonly hasKick: boolean;
  readonly partialFactors: readonly PersistedPartialFactor[];
  readonly qcIssueCodes: readonly string[];
  readonly qcStatus?: PersistedQcStatus;
  readonly analysisConfigVersion: string;
  readonly fileName: string;
  readonly sizeBytes: number;
  readonly durationMs: number;
  readonly createdAt: number;
  /** Analysis stage: 'fast' (60s window) or 'deep' (full track). */
  readonly analysisStage: 'fast' | 'deep';
  /** Deep analysis features (kick positions in beats; body/attack phase offset in seconds). */
  readonly deepAnalysis?: DeepAnalysisFeatures;
  /** Set once the gateway acknowledged the metadata; hides the duplicate catalog row. */
  readonly serverTrackId?: string;
  /** Present only where the File System Access API produced a handle. */
  readonly handle?: FileHandleLike;
}

export type SyncStatus = 'pending' | 'failed';

export interface SyncQueueItem {
  readonly trackId: string;
  readonly payload: AudioMetadataPayload;
  readonly status: SyncStatus;
  /** Every failed attempt; drives the backoff delay. */
  readonly attempts: number;
  /** Failed attempts that reached the server (5xx/429/401...). Offline failures are not counted. */
  readonly serverFailures: number;
  readonly nextAttemptAt: number;
  readonly createdAt: number;
  readonly lastError?: string;
}

export interface LibraryStore {
  putTrack(track: PersistedTrack): Promise<void>;
  getTrack(trackId: string): Promise<PersistedTrack | undefined>;
  deleteTrack(trackId: string): Promise<void>;
  clearLibrary(): Promise<void>;
  listTracks(): Promise<PersistedTrack[]>;
  putQueueItem(item: SyncQueueItem): Promise<void>;
  listQueue(): Promise<SyncQueueItem[]>;
  removeQueueItem(trackId: string): Promise<void>;
  close(): void;
}

function isAudioBytes(value: unknown): boolean {
  if (value instanceof ArrayBuffer || ArrayBuffer.isView(value)) return true;
  if (typeof Blob !== 'undefined' && value instanceof Blob) return true;
  const audioBufferCtor = (globalThis as unknown as { AudioBuffer?: abstract new (...args: never[]) => unknown })
    .AudioBuffer;
  return typeof audioBufferCtor === 'function' && value instanceof audioBufferCtor;
}

/** Throws when a record would carry PCM, an AudioBuffer, a Blob or any binary payload. */
export function assertMetadataOnly(value: unknown, path = 'record'): void {
  if (isAudioBytes(value)) {
    throw new TypeError(`Refusing to persist audio bytes at ${path}: the library store is metadata-only`);
  }
  if (Array.isArray(value)) {
    value.forEach((entry, index) => assertMetadataOnly(entry, `${path}[${index}]`));
    return;
  }
  if (value !== null && typeof value === 'object') {
    for (const [key, entry] of Object.entries(value)) {
      if (key === 'handle') continue;
      assertMetadataOnly(entry, `${path}.${key}`);
    }
  }
}
