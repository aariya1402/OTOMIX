// OTOMIX Item 6 · Native IndexedDB implementation of LibraryStore (no idb/dexie dependency).
import {
  LIBRARY_DB_NAME,
  LIBRARY_DB_VERSION,
  assertMetadataOnly,
} from './library-store';
import type { LibraryStore, PersistedTrack, SyncQueueItem } from './library-store';

const TRACKS = 'tracks';
const SYNC_QUEUE = 'syncQueue';

export function isIndexedDbAvailable(scope: { indexedDB?: IDBFactory } = globalThis): boolean {
  return typeof scope.indexedDB === 'object' && scope.indexedDB !== null;
}

function requestToPromise<T>(request: IDBRequest<T>): Promise<T> {
  return new Promise((resolve, reject) => {
    request.onsuccess = () => resolve(request.result);
    request.onerror = () => reject(request.error ?? new Error('IndexedDB request failed'));
  });
}

function transactionDone(transaction: IDBTransaction): Promise<void> {
  return new Promise((resolve, reject) => {
    transaction.oncomplete = () => resolve();
    transaction.onerror = () => reject(transaction.error ?? new Error('IndexedDB transaction failed'));
    transaction.onabort = () => reject(transaction.error ?? new Error('IndexedDB transaction aborted'));
  });
}

function upgrade(database: IDBDatabase, oldVersion: number, transaction: IDBTransaction): void {
  // Policy: additive migrations only. Each future version adds a guarded block below.
  if (oldVersion < 1) {
    database.createObjectStore(TRACKS, { keyPath: 'trackId' });
    database.createObjectStore(SYNC_QUEUE, { keyPath: 'trackId' });
  }
  if (oldVersion >= 1 && oldVersion < LIBRARY_DB_VERSION) {
    const store = transaction.objectStore(TRACKS);
    const request = store.getAll();
    request.onsuccess = () => {
      for (const record of request.result as PersistedTrack[]) {
        const hasT0 = typeof record.T0Beats === 'number' && Number.isFinite(record.T0Beats) && record.T0Beats >= 0;
        const hasKick = typeof record.hasKick === 'boolean';
        if (hasT0 && hasKick) continue;
        const partialFactors = Array.from(new Set([
          ...(record.partialFactors ?? []),
          ...(!hasT0 ? ['T0'] : []),
          ...(!hasKick ? ['hasKick'] : []),
        ]));
        store.put({ ...record, partialFactors });
      }
    };
  }
}

export function openIndexedDbLibraryStore(
  factory: IDBFactory | undefined = globalThis.indexedDB,
  name: string = LIBRARY_DB_NAME
): Promise<LibraryStore> {
  if (!factory) return Promise.reject(new Error('IndexedDB is not available in this environment'));

  return new Promise((resolve, reject) => {
    const openRequest = factory.open(name, LIBRARY_DB_VERSION);
    openRequest.onupgradeneeded = (event) => {
      if (!openRequest.transaction) {
        reject(new Error('IndexedDB upgrade has no version-change transaction'));
        return;
      }
      upgrade(openRequest.result, event.oldVersion, openRequest.transaction);
    };
    openRequest.onerror = () => reject(openRequest.error ?? new Error('Unable to open IndexedDB'));
    openRequest.onblocked = () => reject(new Error('IndexedDB upgrade is blocked by another tab'));
    openRequest.onsuccess = () => {
      const database = openRequest.result;
      database.onversionchange = () => database.close();

      const write = async (storeName: string, value: unknown): Promise<void> => {
        const transaction = database.transaction(storeName, 'readwrite');
        const done = transactionDone(transaction);
        transaction.objectStore(storeName).put(value);
        await done;
      };
      const readAll = async <T>(storeName: string): Promise<T[]> => {
        const transaction = database.transaction(storeName, 'readonly');
        return requestToPromise(transaction.objectStore(storeName).getAll() as IDBRequest<T[]>);
      };
      const remove = async (storeName: string, key: string): Promise<void> => {
        const transaction = database.transaction(storeName, 'readwrite');
        const done = transactionDone(transaction);
        transaction.objectStore(storeName).delete(key);
        await done;
      };
      const clearLibrary = async (): Promise<void> => {
        const transaction = database.transaction([TRACKS, SYNC_QUEUE], 'readwrite');
        const done = transactionDone(transaction);
        transaction.objectStore(TRACKS).clear();
        transaction.objectStore(SYNC_QUEUE).clear();
        await done;
      };

      const store: LibraryStore = {
        putTrack: async (track: PersistedTrack) => {
          assertMetadataOnly(track, 'track');
          await write(TRACKS, track);
        },
        getTrack: async (trackId) => {
          const transaction = database.transaction(TRACKS, 'readonly');
          const found = await requestToPromise(
            transaction.objectStore(TRACKS).get(trackId) as IDBRequest<PersistedTrack | undefined>
          );
          if (!found) return undefined;
          // Hydrate legacy records: default analysisStage to 'fast' if missing
          return {
            ...found,
            analysisStage: found.analysisStage ?? 'fast',
          };
        },
        deleteTrack: (trackId) => remove(TRACKS, trackId),
        clearLibrary,
        listTracks: async () =>
          (await readAll<PersistedTrack>(TRACKS)).sort((first, second) => first.createdAt - second.createdAt),
        putQueueItem: async (item: SyncQueueItem) => {
          assertMetadataOnly(item, 'queueItem');
          await write(SYNC_QUEUE, item);
        },
        listQueue: async () =>
          (await readAll<SyncQueueItem>(SYNC_QUEUE)).sort((first, second) => first.createdAt - second.createdAt),
        removeQueueItem: (trackId) => remove(SYNC_QUEUE, trackId),
        close: () => database.close(),
      };
      resolve(store);
    };
  });
}
