// OTOMIX Item 6 · Storage layer: real openIndexedDbLibraryStore on an in-repo IDBFactory,
// sync queue policy, config fingerprint and handle re-attach.
import { describe, expect, it, vi } from 'vitest';
import { openIndexedDbLibraryStore, isIndexedDbAvailable } from '../src/storage/indexed-db';
import { LIBRARY_DB_NAME, assertMetadataOnly } from '../src/storage/library-store';
import type { PersistedTrack, SyncQueueItem } from '../src/storage/library-store';
import {
  SYNC_MAX_SERVER_FAILURES,
  backoffDelayMs,
  classifySyncError,
  drainSyncQueue,
} from '../src/storage/sync-queue';
import { fingerprintAnalysisConfig, currentAnalysisConfigVersion } from '../src/storage/analysis-version';
import { reattachHandle, supportsFileSystemAccess } from '../src/storage/file-handles';
import type { FileHandleLike } from '../src/storage/file-handles';
import { createFakeIndexedDb } from './helpers/fake-idb';

function track(overrides: Partial<PersistedTrack> = {}): PersistedTrack {
  return {
    trackId: 'local-1',
    contentHash: 'b'.repeat(64),
    title: 'Track One',
    bpm: 128,
    camelotKey: '8A',
    energyStars: 3,
    mixability: 0,
    T0Beats: 10,
    hasKick: true,
    partialFactors: ['mixability', 'energy'],
    qcIssueCodes: [],
    analysisConfigVersion: 'cfg-test',
    fileName: 'one.flac',
    sizeBytes: 1234,
    durationMs: 5000,
    createdAt: 1,
    ...overrides,
  };
}

function queueItem(overrides: Partial<SyncQueueItem> = {}): SyncQueueItem {
  return {
    trackId: 'local-1',
    payload: {
      content_hash: 'b'.repeat(64),
      filename: 'one.flac',
      duration_ms: 5000,
      size_bytes: 1234,
      title: 'Track One',
      bpm: 128,
      camelot_key: '8A',
      energy: 0.5,
    },
    status: 'pending',
    attempts: 0,
    serverFailures: 0,
    nextAttemptAt: 0,
    createdAt: 1,
    ...overrides,
  };
}

describe('IndexedDB library store', () => {
  it('reports availability from the factory, not from an assumption', () => {
    expect(isIndexedDbAvailable({})).toBe(false);
    expect(isIndexedDbAvailable({ indexedDB: createFakeIndexedDb() })).toBe(true);
    return expect(openIndexedDbLibraryStore(undefined)).rejects.toThrow('not available');
  });

  it('(a) stores the analyzed track with the expected metadata-only shape', async () => {
    const factory = createFakeIndexedDb();
    const store = await openIndexedDbLibraryStore(factory);
    await store.putTrack(track());

    const [stored] = factory.dump(LIBRARY_DB_NAME, 'tracks');
    expect(Object.keys(stored ?? {}).sort()).toEqual(
      [
        'analysisConfigVersion', 'bpm', 'camelotKey', 'contentHash', 'createdAt', 'durationMs', 'energyStars',
        'fileName', 'hasKick', 'mixability', 'partialFactors', 'qcIssueCodes', 'sizeBytes', 'T0Beats', 'title', 'trackId',
      ].sort()
    );
    expect(stored).toMatchObject({ bpm: 128, camelotKey: '8A', partialFactors: ['mixability', 'energy'] });
  });

  it('round-trips, lists in creation order, deletes, and survives a re-open of the same database', async () => {
    const factory = createFakeIndexedDb();
    const first = await openIndexedDbLibraryStore(factory);
    await first.putTrack(track({ trackId: 'b', createdAt: 2 }));
    await first.putTrack(track({ trackId: 'a', createdAt: 1 }));
    first.close();

    const second = await openIndexedDbLibraryStore(factory);
    expect((await second.listTracks()).map((entry) => entry.trackId)).toEqual(['a', 'b']);
    expect((await second.getTrack('a'))?.title).toBe('Track One');
    await second.deleteTrack('a');
    expect(await second.getTrack('a')).toBeUndefined();
  });

  it('(c) v1 records stay present and are marked for re-analysis without invented grid values', async () => {
    const factory = createFakeIndexedDb();
    const oldRequest = factory.open(LIBRARY_DB_NAME, 1);
    const oldDatabase = await new Promise<typeof oldRequest.result>((resolve) => {
      oldRequest.onsuccess = () => resolve(oldRequest.result);
    });
    oldDatabase.createObjectStore('tracks', { keyPath: 'trackId' });
    oldDatabase.createObjectStore('syncQueue', { keyPath: 'trackId' });
    const oldTrack = {
      trackId: 'v1-track',
      title: 'Legacy track',
      bpm: 120,
      camelotKey: '8A',
      energyStars: 3,
      mixability: 0,
      partialFactors: ['mixability', 'energy'],
      qcIssueCodes: [],
      analysisConfigVersion: 'cfg-test',
      fileName: 'legacy.flac',
      sizeBytes: 1234,
      durationMs: 5000,
      createdAt: 1,
    };
    const seedRequest = oldDatabase.transaction('tracks', 'readwrite')
      .objectStore('tracks')
      .put(oldTrack);
    await new Promise<void>((resolve) => {
      seedRequest.onsuccess = () => resolve();
    });
    oldDatabase.close();

    const migratedStore = await openIndexedDbLibraryStore(factory);
    const migrated = await migratedStore.getTrack('v1-track');
    const raw = factory.dump(LIBRARY_DB_NAME, 'tracks')[0];

    expect(migrated?.trackId).toBe('v1-track');
    expect(migrated?.partialFactors).toEqual(['mixability', 'energy', 'T0', 'hasKick']);
    expect(raw).not.toHaveProperty('T0Beats');
    expect(raw).not.toHaveProperty('hasKick');
  });

  it('keeps a file handle on the record by reference', async () => {
    const handle: FileHandleLike = { kind: 'file', name: 'one.flac', getFile: async () => new File([], 'one.flac') };
    const store = await openIndexedDbLibraryStore(createFakeIndexedDb());
    await store.putTrack(track({ handle }));
    expect((await store.getTrack('local-1'))?.handle).toBe(handle);
  });

  it('rejects PCM, AudioBuffer-like and Blob payloads and writes nothing', async () => {
    const factory = createFakeIndexedDb();
    const store = await openIndexedDbLibraryStore(factory);
    const withPcm = { ...track(), pcm: new Float32Array(8) } as unknown as PersistedTrack;
    await expect(store.putTrack(withPcm)).rejects.toThrow('metadata-only');
    const withBuffer = { ...track(), nested: { data: new ArrayBuffer(4) } } as unknown as PersistedTrack;
    await expect(store.putTrack(withBuffer)).rejects.toThrow('track.nested.data');
    const withBlob = queueItem({ payload: { content_hash: 'b'.repeat(64), blob: new Blob(['x']) } as never });
    await expect(store.putQueueItem(withBlob)).rejects.toThrow('metadata-only');
    expect(factory.dump(LIBRARY_DB_NAME, 'tracks')).toHaveLength(0);
    expect(factory.dump(LIBRARY_DB_NAME, 'syncQueue')).toHaveLength(0);
    expect(() => assertMetadataOnly({ ok: [1, 'two', { three: 3 }] })).not.toThrow();
  });

  // TASK-005: Deep analysis storage tests
  it('round-trips deep analysis metadata and the Body/Attack phase offset', async () => {
    const factory = createFakeIndexedDb();
    const store = await openIndexedDbLibraryStore(factory);
    const deepTrack = track({
      trackId: 'deep-1',
      analysisStage: 'deep',
      deepAnalysis: {
        bpm: 128,
        camelotKey: '8A',
        energy: 0.75,
        T0Beats: 10,
        hasKick: true,
        beatTicks: [10.5, 11.0, 11.5, 12.0],
        kickPositions: [10.5, 11.5],
        phaseOffset: 0.012,
        vocalRegions: [{ startBeat: 20, endBeat: 32 }],
        vocalMapAssumedZero: false,
        segments: [
          { start: 10, end: 40, label: 'intro' },
          { start: 40, end: 80, label: 'verse' },
        ],
      },
    });
    await store.putTrack(deepTrack);

    const loaded = await store.getTrack('deep-1');
    expect(loaded).toBeDefined();
    expect(loaded?.analysisStage).toBe('deep');
    expect(loaded?.deepAnalysis).toBeDefined();
    expect(loaded?.deepAnalysis?.beatTicks).toEqual([10.5, 11.0, 11.5, 12.0]);
    expect(loaded?.deepAnalysis?.kickPositions).toEqual([10.5, 11.5]);
    expect(loaded?.deepAnalysis?.phaseOffset).toBe(0.012);
    expect(loaded?.deepAnalysis?.vocalRegions).toEqual([{ startBeat: 20, endBeat: 32 }]);
    expect(loaded?.deepAnalysis?.vocalMapAssumedZero).toBe(false);
    expect(loaded?.deepAnalysis?.segments).toEqual([
      { start: 10, end: 40, label: 'intro' },
      { start: 40, end: 80, label: 'verse' },
    ]);
  });

  it('hydrates legacy records without analysisStage/deepAnalysis to fast stage', async () => {
    const factory = createFakeIndexedDb();
    // Manually insert a legacy record without analysisStage or deepAnalysis
    const oldRequest = factory.open(LIBRARY_DB_NAME, 1);
    const oldDatabase = await new Promise<typeof oldRequest.result>((resolve) => {
      oldRequest.onsuccess = () => resolve(oldRequest.result);
    });
    oldDatabase.createObjectStore('tracks', { keyPath: 'trackId' });
    oldDatabase.createObjectStore('syncQueue', { keyPath: 'trackId' });
    const legacyTrack = {
      trackId: 'legacy-1',
      title: 'Legacy Track',
      bpm: 120,
      camelotKey: '8A',
      energyStars: 3,
      mixability: 0,
      partialFactors: ['mixability', 'energy'],
      qcIssueCodes: [],
      analysisConfigVersion: 'cfg-test',
      fileName: 'legacy.flac',
      sizeBytes: 1234,
      durationMs: 5000,
      createdAt: 1,
      // No analysisStage, no deepAnalysis
    };
    const seedRequest = oldDatabase.transaction('tracks', 'readwrite')
      .objectStore('tracks')
      .put(legacyTrack);
    await new Promise<void>((resolve) => {
      seedRequest.onsuccess = () => resolve();
    });
    oldDatabase.close();

    const migratedStore = await openIndexedDbLibraryStore(factory);
    const loaded = await migratedStore.getTrack('legacy-1');

    expect(loaded).toBeDefined();
    expect(loaded?.analysisStage).toBe('fast'); // defaults to 'fast'
    expect(loaded?.deepAnalysis).toBeUndefined();
  });

  it('rejects deepAnalysis containing binary payloads (Float32Array, AudioBuffer, Blob)', async () => {
    const factory = createFakeIndexedDb();
    const store = await openIndexedDbLibraryStore(factory);

    // Float32Array in deepAnalysis
    const withPcmInDeep = track({
      trackId: 'bin-1',
      analysisStage: 'deep',
      deepAnalysis: {
        bpm: 128,
        camelotKey: '8A',
        energy: 0.5,
        T0Beats: 0,
        hasKick: true,
        beatTicks: [0, 1, 2],
        kickPositions: [0],
        phaseOffset: null,
        segments: [],
        // @ts-expect-error - intentionally adding binary for test
        pcm: new Float32Array(8),
      },
    });
    await expect(store.putTrack(withPcmInDeep)).rejects.toThrow('metadata-only');

    // ArrayBuffer in deepAnalysis
    const withBufferInDeep = track({
      trackId: 'bin-2',
      analysisStage: 'deep',
      deepAnalysis: {
        bpm: 128,
        camelotKey: '8A',
        energy: 0.5,
        T0Beats: 0,
        hasKick: true,
        beatTicks: [0, 1, 2],
        kickPositions: [0],
        phaseOffset: null,
        segments: [],
        // @ts-expect-error - intentionally adding binary for test
        buffer: new ArrayBuffer(4),
      },
    });
    await expect(store.putTrack(withBufferInDeep)).rejects.toThrow('metadata-only');

    // Blob in deepAnalysis
    const withBlobInDeep = track({
      trackId: 'bin-3',
      analysisStage: 'deep',
      deepAnalysis: {
        bpm: 128,
        camelotKey: '8A',
        energy: 0.5,
        T0Beats: 0,
        hasKick: true,
        beatTicks: [0, 1, 2],
        kickPositions: [0],
        phaseOffset: null,
        segments: [],
        // @ts-expect-error - intentionally adding binary for test
        blob: new Blob(['x']),
      },
    });
    await expect(store.putTrack(withBlobInDeep)).rejects.toThrow('metadata-only');

    // Verify nothing was written
    expect(factory.dump(LIBRARY_DB_NAME, 'tracks')).toHaveLength(0);
  });
});

describe('sync queue', () => {
  it('classifies network, server and permanent failures', () => {
    expect(classifySyncError(new TypeError('Failed to fetch'))).toBe('network');
    expect(classifySyncError(new Error('Metadata ingest failed: HTTP 503'))).toBe('server');
    expect(classifySyncError(new Error('Metadata ingest failed: HTTP 429'))).toBe('server');
    expect(classifySyncError(new Error('Metadata ingest failed: HTTP 401'))).toBe('server');
    expect(classifySyncError(new Error('Metadata ingest failed: HTTP 400'))).toBe('permanent');
    expect(backoffDelayMs(1)).toBe(2000);
    expect(backoffDelayMs(3)).toBe(8000);
    expect(backoffDelayMs(20)).toBe(60000);
  });

  it('(c) a successful drain empties the queue and records the server id on the track', async () => {
    const store = await openIndexedDbLibraryStore(createFakeIndexedDb());
    await store.putTrack(track());
    await store.putQueueItem(queueItem());
    const send = vi.fn().mockResolvedValue({ track_id: 'server-9' });

    const result = await drainSyncQueue(store, send);

    expect(send).toHaveBeenCalledOnce();
    expect(result.synced).toEqual([{ trackId: 'local-1', serverTrackId: 'server-9' }]);
    expect(await store.listQueue()).toHaveLength(0);
    expect((await store.getTrack('local-1'))?.serverTrackId).toBe('server-9');
  });

  it('(d) a network failure keeps the item pending without burning the server-failure cap', async () => {
    const store = await openIndexedDbLibraryStore(createFakeIndexedDb());
    await store.putTrack(track());
    await store.putQueueItem(queueItem());
    const send = vi.fn().mockRejectedValue(new TypeError('Failed to fetch'));

    const offline = await drainSyncQueue(store, send, { now: () => 1000 });
    const [pending] = await store.listQueue();
    expect(pending).toMatchObject({ status: 'pending', attempts: 1, serverFailures: 0, nextAttemptAt: 3000 });
    expect(offline.retryAt).toBe(3000);

    // Within the backoff window nothing is sent; 'online' (ignoreBackoff) retries immediately.
    await drainSyncQueue(store, send, { now: () => 1500 });
    expect(send).toHaveBeenCalledTimes(1);
    send.mockResolvedValueOnce({ track_id: 'server-1' });
    await drainSyncQueue(store, send, { now: () => 1500, ignoreBackoff: true });
    expect(await store.listQueue()).toHaveLength(0);
  });

  it('marks an item failed after repeated server errors and immediately for a rejected payload', async () => {
    const store = await openIndexedDbLibraryStore(createFakeIndexedDb());
    await store.putTrack(track());
    await store.putQueueItem(queueItem());
    const send = vi.fn().mockRejectedValue(new Error('Metadata ingest failed: HTTP 503'));
    let outcome = await drainSyncQueue(store, send, { ignoreBackoff: true });
    for (let attempt = 1; attempt < SYNC_MAX_SERVER_FAILURES; attempt += 1) {
      expect(outcome.failed).toHaveLength(0);
      outcome = await drainSyncQueue(store, send, { ignoreBackoff: true });
    }
    expect(outcome.failed).toHaveLength(1);
    expect((await store.listQueue())[0]).toMatchObject({ status: 'failed', serverFailures: SYNC_MAX_SERVER_FAILURES });
    await drainSyncQueue(store, send, { ignoreBackoff: true });
    expect(send).toHaveBeenCalledTimes(SYNC_MAX_SERVER_FAILURES);

    await store.putQueueItem(queueItem({ trackId: 'local-2' }));
    send.mockRejectedValue(new Error('Metadata ingest failed: HTTP 400'));
    const rejected = await drainSyncQueue(store, send, { ignoreBackoff: true });
    expect(rejected.failed.map((entry) => entry.trackId)).toEqual(['local-2']);
  });
});

describe('analysis config version', () => {
  it('is stable across key order and changes when a value changes', () => {
    expect(fingerprintAnalysisConfig({ a: 1, b: { c: 2, d: 3 } })).toBe(
      fingerprintAnalysisConfig({ b: { d: 3, c: 2 }, a: 1 })
    );
    expect(fingerprintAnalysisConfig({ a: 1 })).not.toBe(fingerprintAnalysisConfig({ a: 2 }));
    expect(currentAnalysisConfigVersion()).toMatch(/^cfg-[0-9a-f]{8}$/);
  });
});

describe('file handle re-attach', () => {
  const file = new File(['x'], 'one.flac');
  const handle = (query: string, request?: string): FileHandleLike => ({
    kind: 'file',
    name: 'one.flac',
    getFile: async () => file,
    queryPermission: async () => query as 'granted',
    ...(request ? { requestPermission: async () => request as 'granted' } : {}),
  });

  it('detects File System Access support instead of assuming it', () => {
    expect(supportsFileSystemAccess({})).toBe(false);
    expect(supportsFileSystemAccess({ showOpenFilePicker: () => undefined })).toBe(true);
  });

  it('attaches on granted permission and reports why it cannot otherwise', async () => {
    expect(await reattachHandle(handle('granted'), { interactive: false })).toEqual({ status: 'attached', file });
    expect(await reattachHandle(undefined, { interactive: true })).toEqual({ status: 'needs-file', reason: 'no-handle' });
    expect(await reattachHandle(handle('prompt', 'granted'), { interactive: false })).toEqual({
      status: 'needs-file',
      reason: 'permission-prompt',
    });
    expect(await reattachHandle(handle('prompt', 'granted'), { interactive: true })).toEqual({ status: 'attached', file });
    expect(await reattachHandle(handle('denied'), { interactive: true })).toEqual({
      status: 'needs-file',
      reason: 'permission-denied',
    });
    const gone = { ...handle('granted'), getFile: async () => { throw new Error('NotFoundError'); } };
    expect(await reattachHandle(gone, { interactive: true })).toEqual({ status: 'needs-file', reason: 'unavailable' });
  });
});
