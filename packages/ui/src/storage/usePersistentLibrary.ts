// OTOMIX Item 6 · Hybrid persistence for the local library.
//
// IndexedDB is the runtime source of truth: tracks are hydrated from it on mount and every
// analysed track is written to it. Hydration re-opens FileSystemHandles (where the browser
// produced them) to get a fresh blob URL; a track whose file cannot be re-opened is kept and
// marked 'needsFile', never deleted. A persisted analysis config fingerprint that differs from
// the current one marks the track 'staleAnalysis' ("re-analysis recommended"), never re-run.
import { useCallback, useEffect, useRef, useState } from 'react';
import type { AudioMetadataPayload } from '../api/client';
import type { LibraryTrack, PartialFactor } from '../state/library';
import { currentAnalysisConfigVersion } from './analysis-version';
import { reattachHandle } from './file-handles';
import type { FileHandleLike } from './file-handles';
import { isIndexedDbAvailable, openIndexedDbLibraryStore } from './indexed-db';
import type { LibraryStore, PersistedPartialFactor, PersistedTrack } from './library-store';
import { drainSyncQueue } from './sync-queue';
import type { SendMetadata } from './sync-queue';

export interface PersistenceOptions {
  /** undefined: open the default IndexedDB when available; null: persistence disabled. */
  readonly store?: LibraryStore | null;
  /** Creates (and tracks for revocation) a blob URL for a re-attached file. */
  readonly createObjectUrl: (file: File) => string;
  readonly onStorageError: (message: string) => void;
  /** Gateway backup call (POST /api/v1/ingest-metadata). Never receives audio bytes. */
  readonly sendMetadata: SendMetadata;
  /** A queue item the gateway rejected for good (or after the retry cap). */
  readonly onSyncFailure: (message: string) => void;
}

export interface PersistAnalyzedInput {
  readonly track: LibraryTrack;
  readonly fileName: string;
  readonly sizeBytes: number;
  readonly durationMs: number;
  readonly handle?: FileHandleLike | undefined;
  /** JSON metadata queued for the gateway backup. */
  readonly payload: AudioMetadataPayload;
}

export type AttachPickedResult =
  | { readonly ok: true; readonly url: string }
  | { readonly ok: false; readonly message: string };

const PERSISTED_FACTORS: readonly PartialFactor[] = ['mixability', 'energy', 'fileQc', 'T0', 'hasKick'];

function toLibraryTrack(record: PersistedTrack, localUrl: string | undefined): LibraryTrack {
  const measuredT0 =
    typeof (record as Partial<PersistedTrack>).T0Beats === 'number' &&
    Number.isFinite((record as Partial<PersistedTrack>).T0Beats) &&
    (record as Partial<PersistedTrack>).T0Beats! >= 0;
  const measuredKick = typeof (record as Partial<PersistedTrack>).hasKick === 'boolean';
  const partialFactors = [
    ...(record.partialFactors ?? []),
    ...(!measuredT0 ? ['T0'] : []),
    ...(!measuredKick ? ['hasKick'] : []),
  ];
  return {
    trackId: record.trackId,
    title: record.title,
    bpm: record.bpm,
    camelotKey: record.camelotKey,
    energyStars: record.energyStars,
    mixability: record.mixability,
    // The required UI field uses NaN only as a marked-missing sentinel for v1 records.
    T0Beats: measuredT0 ? (record as Partial<PersistedTrack>).T0Beats! : Number.NaN,
    hasKick: measuredKick ? (record as Partial<PersistedTrack>).hasKick! : false,
    isWildcard: false,
    partialFactors: Array.from(new Set(partialFactors)) as readonly PartialFactor[],
    ...(record.qcIssueCodes.length > 0 ? { qcIssueCodes: record.qcIssueCodes } : {}),
    ...(localUrl ? { localUrl } : {}),
    analysisStage: record.analysisStage ?? 'fast',
    ...(record.deepAnalysis ? { deepAnalysis: record.deepAnalysis } : {}),
  };
}

function errorMessage(error: unknown): string {
  return error instanceof Error ? error.message : String(error);
}

export function usePersistentLibrary(options: PersistenceOptions) {
  const enabled = options.store !== null && (options.store !== undefined || isIndexedDbAvailable());
  const [hydrating, setHydrating] = useState(enabled);
  const [hydratedTracks, setHydratedTracks] = useState<readonly LibraryTrack[]>([]);
  const [needsFileIds, setNeedsFileIds] = useState<ReadonlySet<string>>(new Set());
  const [staleIds, setStaleIds] = useState<ReadonlySet<string>>(new Set());
  const [serverTrackIds, setServerTrackIds] = useState<ReadonlySet<string>>(new Set());
  const [pendingIds, setPendingIds] = useState<ReadonlySet<string>>(new Set());
  const [failedIds, setFailedIds] = useState<ReadonlySet<string>>(new Set());
  const storeRef = useRef<LibraryStore | null>(null);
  const recordsRef = useRef(new Map<string, PersistedTrack>());
  const optionsRef = useRef(options);
  optionsRef.current = options;
  const mountedRef = useRef(true);
  const retryTimerRef = useRef<ReturnType<typeof setTimeout> | null>(null);
  const drainChainRef = useRef<Promise<unknown>>(Promise.resolve());
  const drainRef = useRef<(ignoreBackoff: boolean) => Promise<void>>(async () => {});

  const refreshQueueMarkers = useCallback(async (store: LibraryStore): Promise<void> => {
    const queue = await store.listQueue();
    if (!mountedRef.current) return;
    setPendingIds(new Set(queue.filter((item) => item.status === 'pending').map((item) => item.trackId)));
    setFailedIds(new Set(queue.filter((item) => item.status === 'failed').map((item) => item.trackId)));
  }, []);

  // Drains are serialised so a write, the 'online' event and a retry timer never overlap.
  const drainOnce = useCallback(async (ignoreBackoff: boolean): Promise<void> => {
    const store = storeRef.current;
    if (!store) return;
    try {
      const result = await drainSyncQueue(store, (payload) => optionsRef.current.sendMetadata(payload), {
        ignoreBackoff,
      });
      if (!mountedRef.current) return;
      if (result.synced.length > 0) {
        setServerTrackIds((current) => new Set([...current, ...result.synced.map((entry) => entry.serverTrackId)]));
      }
      for (const failure of result.failed) {
        optionsRef.current.onSyncFailure(`${failure.trackId}: ${failure.message}`);
      }
      await refreshQueueMarkers(store);
      if (retryTimerRef.current) clearTimeout(retryTimerRef.current);
      retryTimerRef.current =
        result.retryAt === null
          ? null
          : setTimeout(() => void drainRef.current(false), Math.max(0, result.retryAt - Date.now()));
    } catch (error: unknown) {
      if (mountedRef.current) optionsRef.current.onStorageError(`Sync queue unavailable: ${errorMessage(error)}`);
    }
  }, [refreshQueueMarkers]);

  const drain = useCallback(
    (ignoreBackoff: boolean): Promise<void> => {
      const next = drainChainRef.current.then(() => drainOnce(ignoreBackoff));
      drainChainRef.current = next.catch(() => undefined);
      return next;
    },
    [drainOnce]
  );
  drainRef.current = drain;

  useEffect(() => {
    mountedRef.current = true;
    const onOnline = (): void => void drainRef.current(true);
    window.addEventListener('online', onOnline);
    return () => {
      mountedRef.current = false;
      window.removeEventListener('online', onOnline);
      if (retryTimerRef.current) clearTimeout(retryTimerRef.current);
    };
  }, []);

  useEffect(() => {
    let cancelled = false;
    let owned: LibraryStore | null = null;

    const hydrate = async (): Promise<void> => {
      const provided = optionsRef.current.store;
      let store: LibraryStore | null = null;
      if (provided) {
        store = provided;
      } else if (provided === undefined && isIndexedDbAvailable()) {
        store = await openIndexedDbLibraryStore();
        owned = store;
      }
      if (cancelled) return;
      storeRef.current = store;
      if (!store) return;

      const records = await store.listTracks();
      const version = currentAnalysisConfigVersion();
      const tracks: LibraryTrack[] = [];
      const needsFile = new Set<string>();
      const stale = new Set<string>();
      const serverIds = new Set<string>();
      for (const record of records) {
        recordsRef.current.set(record.trackId, record);
        if (record.serverTrackId) serverIds.add(record.serverTrackId);
        if (record.analysisConfigVersion !== version) stale.add(record.trackId);
        const reattached = await reattachHandle(record.handle, { interactive: false });
        let localUrl: string | undefined;
        if (reattached.status === 'attached') {
          localUrl = optionsRef.current.createObjectUrl(reattached.file);
        } else {
          needsFile.add(record.trackId);
        }
        tracks.push(toLibraryTrack(record, localUrl));
      }
      if (cancelled) return;
      setHydratedTracks(tracks);
      setNeedsFileIds(needsFile);
      setStaleIds(stale);
      setServerTrackIds(serverIds);
      await refreshQueueMarkers(store);
    };

    void hydrate()
      .catch((error: unknown) => {
        if (!cancelled) optionsRef.current.onStorageError(`Local library unavailable: ${errorMessage(error)}`);
      })
      .finally(() => {
        if (cancelled) return;
        setHydrating(false);
        // App start: items left over from a previous session are retried immediately.
        void drainRef.current(true);
      });

    return () => {
      cancelled = true;
      storeRef.current = null;
      owned?.close();
    };
  }, [options.store, refreshQueueMarkers]);

  /**
   * Writes the analysed track to IndexedDB first, then queues its metadata and attempts an
   * immediate drain. Returns false when there is no usable store (the caller syncs directly).
   */
  const persistAnalyzed = useCallback(async (input: PersistAnalyzedInput): Promise<boolean> => {
    const store = storeRef.current;
    if (!store) return false;

    const record: PersistedTrack = {
      trackId: input.track.trackId,
      title: input.track.title,
      bpm: input.track.bpm,
      camelotKey: input.track.camelotKey,
      energyStars: input.track.energyStars,
      mixability: input.track.mixability,
      T0Beats: input.track.T0Beats,
      hasKick: input.track.hasKick,
      partialFactors: (input.track.partialFactors ?? []).filter((factor): factor is PersistedPartialFactor =>
        PERSISTED_FACTORS.includes(factor)
      ),
      qcIssueCodes: input.track.qcIssueCodes ?? [],
      analysisConfigVersion: currentAnalysisConfigVersion(),
      fileName: input.fileName,
      sizeBytes: input.sizeBytes,
      durationMs: input.durationMs,
      createdAt: Date.now(),
      analysisStage: input.track.analysisStage ?? 'fast',
      ...(input.track.deepAnalysis ? { deepAnalysis: input.track.deepAnalysis } : {}),
      ...(input.handle ? { handle: input.handle } : {}),
    };
    try {
      await store.putTrack(record);
      recordsRef.current.set(record.trackId, record);
      await store.putQueueItem({
        trackId: record.trackId,
        payload: input.payload,
        status: 'pending',
        attempts: 0,
        serverFailures: 0,
        nextAttemptAt: 0,
        createdAt: record.createdAt,
      });
      await refreshQueueMarkers(store);
    } catch (error: unknown) {
      optionsRef.current.onStorageError(`Could not save "${record.title}" locally: ${errorMessage(error)}`);
      return false;
    }
    await drain(true);
    return true;
  }, [drain, refreshQueueMarkers]);

  const clearNeedsFile = useCallback((trackId: string) => {
    setNeedsFileIds((current) => {
      if (!current.has(trackId)) return current;
      const next = new Set(current);
      next.delete(trackId);
      return next;
    });
  }, []);

  const persistTrackAnalysis = useCallback(async (track: LibraryTrack): Promise<boolean> => {
    const store = storeRef.current;
    const record = recordsRef.current.get(track.trackId);
    if (!store || !record) return false;
    const updated: PersistedTrack = {
      ...record,
      title: track.title,
      bpm: track.bpm,
      camelotKey: track.camelotKey,
      energyStars: track.energyStars,
      mixability: track.mixability,
      T0Beats: track.T0Beats,
      hasKick: track.hasKick,
      partialFactors: (track.partialFactors ?? []).filter((factor): factor is PersistedPartialFactor =>
        PERSISTED_FACTORS.includes(factor)
      ),
      qcIssueCodes: track.qcIssueCodes ?? [],
      analysisStage: track.analysisStage,
      ...(track.deepAnalysis ? { deepAnalysis: track.deepAnalysis } : {}),
    };
    try {
      await store.putTrack(updated);
      recordsRef.current.set(track.trackId, updated);
      setHydratedTracks((tracks) => tracks.map((current) => current.trackId === track.trackId
        ? {
            ...current,
            analysisStage: track.analysisStage,
            ...(track.deepAnalysis ? { deepAnalysis: track.deepAnalysis } : {}),
          }
        : current));
      return true;
    } catch (error: unknown) {
      optionsRef.current.onStorageError(`Could not update analysis stage for "${record.title}": ${errorMessage(error)}`);
      return false;
    }
  }, []);

  const clearLocalLibrary = useCallback(async (): Promise<boolean> => {
    const store = storeRef.current;
    if (!store) {
      optionsRef.current.onStorageError('Local library is unavailable; saved tracks could not be cleared.');
      return false;
    }

    try {
      await drainChainRef.current;
      await store.clearLibrary();
      recordsRef.current.clear();
      setHydratedTracks([]);
      setNeedsFileIds(new Set());
      setStaleIds(new Set());
      setServerTrackIds(new Set());
      setPendingIds(new Set());
      setFailedIds(new Set());
      if (retryTimerRef.current) clearTimeout(retryTimerRef.current);
      retryTimerRef.current = null;
      return true;
    } catch (error: unknown) {
      optionsRef.current.onStorageError(`Could not clear the local library: ${errorMessage(error)}`);
      return false;
    }
  }, []);

  /** Click path (user gesture): the browser may prompt to re-grant access to the stored handle. */
  const restoreAccess = useCallback(
    async (trackId: string): Promise<string | null> => {
      const reattached = await reattachHandle(recordsRef.current.get(trackId)?.handle, { interactive: true });
      if (reattached.status !== 'attached') return null;
      clearNeedsFile(trackId);
      return optionsRef.current.createObjectUrl(reattached.file);
    },
    [clearNeedsFile]
  );

  /** Manual re-pick: only a file of the original size is accepted; analysis is not re-run. */
  const attachPickedFile = useCallback(
    (trackId: string, file: File): AttachPickedResult => {
      const record = recordsRef.current.get(trackId);
      if (record && record.sizeBytes !== file.size) {
        return {
          ok: false,
          message: `"${file.name}" does not match the original file (${record.fileName}, ${record.sizeBytes} bytes)`,
        };
      }
      clearNeedsFile(trackId);
      return { ok: true, url: optionsRef.current.createObjectUrl(file) };
    },
    [clearNeedsFile]
  );

  const markersFor = useCallback(
    (trackId: string): readonly PartialFactor[] => [
      ...(needsFileIds.has(trackId) ? (['needsFile'] as const) : []),
      ...(staleIds.has(trackId) ? (['staleAnalysis'] as const) : []),
      ...(pendingIds.has(trackId) ? (['syncPending'] as const) : []),
      ...(failedIds.has(trackId) ? (['syncFailed'] as const) : []),
    ],
    [needsFileIds, staleIds, pendingIds, failedIds]
  );

  return {
    hydrating,
    hydratedTracks,
    needsFileIds,
    serverTrackIds,
    persistAnalyzed,
    persistTrackAnalysis,
    clearLocalLibrary,
    restoreAccess,
    attachPickedFile,
    markersFor,
  };
}
