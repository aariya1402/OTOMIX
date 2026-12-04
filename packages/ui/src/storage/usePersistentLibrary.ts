// OTOMIX Item 6 · Hybrid persistence for the local library.
//
// IndexedDB is the runtime source of truth: tracks are hydrated from it on mount and every
// analysed track is written to it. Hydration re-opens FileSystemHandles (where the browser
// produced them) to get a fresh blob URL; a track whose file cannot be re-opened is kept and
// marked 'needsFile', never deleted. A persisted analysis config fingerprint that differs from
// the current one marks the track 'staleAnalysis' ("re-analysis recommended"), never re-run.
import { useCallback, useEffect, useRef, useState } from 'react';
import type { LibraryTrack, PartialFactor } from '../state/library';
import { currentAnalysisConfigVersion } from './analysis-version';
import { reattachHandle } from './file-handles';
import type { FileHandleLike } from './file-handles';
import { isIndexedDbAvailable, openIndexedDbLibraryStore } from './indexed-db';
import type { LibraryStore, PersistedPartialFactor, PersistedTrack } from './library-store';

export interface PersistenceOptions {
  /** undefined: open the default IndexedDB when available; null: persistence disabled. */
  readonly store?: LibraryStore | null;
  /** Creates (and tracks for revocation) a blob URL for a re-attached file. */
  readonly createObjectUrl: (file: File) => string;
  readonly onStorageError: (message: string) => void;
}

export interface PersistAnalyzedInput {
  readonly track: LibraryTrack;
  readonly fileName: string;
  readonly sizeBytes: number;
  readonly durationMs: number;
  readonly handle?: FileHandleLike | undefined;
}

export type AttachPickedResult =
  | { readonly ok: true; readonly url: string }
  | { readonly ok: false; readonly message: string };

const PERSISTED_FACTORS: readonly PartialFactor[] = ['mixability', 'energy', 'fileQc'];

function toLibraryTrack(record: PersistedTrack, localUrl: string | undefined): LibraryTrack {
  return {
    trackId: record.trackId,
    title: record.title,
    bpm: record.bpm,
    camelotKey: record.camelotKey,
    energyStars: record.energyStars,
    mixability: record.mixability,
    isWildcard: false,
    partialFactors: record.partialFactors,
    ...(record.qcIssueCodes.length > 0 ? { qcIssueCodes: record.qcIssueCodes } : {}),
    ...(localUrl ? { localUrl } : {}),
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
  const storeRef = useRef<LibraryStore | null>(null);
  const recordsRef = useRef(new Map<string, PersistedTrack>());
  const optionsRef = useRef(options);
  optionsRef.current = options;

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
    };

    void hydrate()
      .catch((error: unknown) => {
        if (!cancelled) optionsRef.current.onStorageError(`Local library unavailable: ${errorMessage(error)}`);
      })
      .finally(() => {
        if (!cancelled) setHydrating(false);
      });

    return () => {
      cancelled = true;
      storeRef.current = null;
      owned?.close();
    };
  }, [options.store]);

  /** Writes the analysed track to IndexedDB. Returns false when there is no usable store. */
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
      partialFactors: (input.track.partialFactors ?? []).filter((factor): factor is PersistedPartialFactor =>
        PERSISTED_FACTORS.includes(factor)
      ),
      qcIssueCodes: input.track.qcIssueCodes ?? [],
      analysisConfigVersion: currentAnalysisConfigVersion(),
      fileName: input.fileName,
      sizeBytes: input.sizeBytes,
      durationMs: input.durationMs,
      createdAt: Date.now(),
      ...(input.handle ? { handle: input.handle } : {}),
    };
    try {
      await store.putTrack(record);
      recordsRef.current.set(record.trackId, record);
      return true;
    } catch (error: unknown) {
      optionsRef.current.onStorageError(`Could not save "${record.title}" locally: ${errorMessage(error)}`);
      return false;
    }
  }, []);

  const clearNeedsFile = useCallback((trackId: string) => {
    setNeedsFileIds((current) => {
      if (!current.has(trackId)) return current;
      const next = new Set(current);
      next.delete(trackId);
      return next;
    });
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
    ],
    [needsFileIds, staleIds]
  );

  return {
    hydrating,
    hydratedTracks,
    needsFileIds,
    serverTrackIds,
    persistAnalyzed,
    restoreAccess,
    attachPickedFile,
    markersFor,
  };
}
