// OTOMIX Item 6 · Write queue drain for the gateway backup (POST /api/v1/ingest-metadata).
//
// The queue holds JSON metadata only. Policy:
//  - network failure (fetch rejected, no HTTP status): keep pending, back off, never counted
//    against the cap, because being offline says nothing about the payload;
//  - HTTP 408/429/401/403/5xx: keep pending, back off, counted; reaching the cap marks failed;
//  - any other HTTP 4xx: the payload is rejected for good, marked failed immediately.
// Failed items are not retried automatically (manual retry is a KI-A11 follow-up).
import type { AudioMetadataPayload } from '../api/client';
import type { LibraryStore, SyncQueueItem } from './library-store';

export const SYNC_MAX_SERVER_FAILURES = 5;
export const SYNC_BASE_DELAY_MS = 2000;
export const SYNC_MAX_DELAY_MS = 60000;

export type SendMetadata = (payload: AudioMetadataPayload) => Promise<{ readonly track_id: string }>;
export type SyncErrorKind = 'network' | 'server' | 'permanent';

export function classifySyncError(error: unknown): SyncErrorKind {
  const match = /HTTP (\d{3})/.exec(error instanceof Error ? error.message : String(error));
  if (!match) return 'network';
  const status = Number(match[1]);
  if (status >= 500 || status === 408 || status === 429 || status === 401 || status === 403) return 'server';
  return 'permanent';
}

export function backoffDelayMs(attempts: number): number {
  return Math.min(SYNC_MAX_DELAY_MS, SYNC_BASE_DELAY_MS * 2 ** Math.max(0, attempts - 1));
}

export interface DrainOptions {
  readonly now?: () => number;
  /** App start and the browser 'online' event retry immediately instead of waiting for backoff. */
  readonly ignoreBackoff?: boolean;
}

export interface DrainResult {
  readonly synced: readonly { readonly trackId: string; readonly serverTrackId: string }[];
  readonly failed: readonly { readonly trackId: string; readonly message: string }[];
  /** Earliest time a pending item becomes due again, or null when nothing is waiting. */
  readonly retryAt: number | null;
}

export async function drainSyncQueue(
  store: LibraryStore,
  send: SendMetadata,
  options: DrainOptions = {}
): Promise<DrainResult> {
  const now = options.now ?? Date.now;
  const synced: { trackId: string; serverTrackId: string }[] = [];
  const failed: { trackId: string; message: string }[] = [];
  let offline = false;

  for (const item of await store.listQueue()) {
    if (item.status !== 'pending') continue;
    if (offline) break;
    if (!options.ignoreBackoff && item.nextAttemptAt > now()) continue;

    try {
      const result = await send(item.payload);
      const track = await store.getTrack(item.trackId);
      if (track) await store.putTrack({ ...track, serverTrackId: result.track_id });
      await store.removeQueueItem(item.trackId);
      synced.push({ trackId: item.trackId, serverTrackId: result.track_id });
    } catch (error: unknown) {
      const kind = classifySyncError(error);
      const message = error instanceof Error ? error.message : String(error);
      const attempts = item.attempts + 1;
      const serverFailures = item.serverFailures + (kind === 'network' ? 0 : 1);
      const exhausted = kind === 'permanent' || serverFailures >= SYNC_MAX_SERVER_FAILURES;
      const next: SyncQueueItem = {
        ...item,
        status: exhausted ? 'failed' : 'pending',
        attempts,
        serverFailures,
        nextAttemptAt: now() + backoffDelayMs(attempts),
        lastError: message,
      };
      await store.putQueueItem(next);
      if (exhausted) failed.push({ trackId: item.trackId, message });
      if (kind === 'network') offline = true;
    }
  }

  const waiting = (await store.listQueue()).filter((item) => item.status === 'pending');
  const retryAt = waiting.length > 0 ? Math.min(...waiting.map((item) => item.nextAttemptAt)) : null;
  return { synced, failed, retryAt };
}
