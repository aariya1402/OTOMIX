// Minimal in-repo IDBFactory for Node/jsdom tests (jsdom ships no IndexedDB and
// fake-indexeddb is neither installed nor in pnpm-lock.yaml). It implements only what
// openIndexedDbLibraryStore uses: open/upgrade, transaction, objectStore put/get/getAll/delete.
// The production store code runs unmodified on top of it; nothing above IDB is mocked.
//
// Fidelity notes: records are structured-cloned (so functions/DataCloneError behave like the
// browser), except the `handle` field, which stays by reference because browsers persist
// FileSystemHandles natively and Node cannot clone the test doubles.

type Listener<T> = ((event: T) => void) | null;

class FakeRequest<T> {
  result!: T;
  error: DOMException | null = null;
  onsuccess: Listener<unknown> = null;
  onerror: Listener<unknown> = null;
}

interface StoreData {
  readonly keyPath: string;
  readonly records: Map<string, Record<string, unknown>>;
}

interface DatabaseData {
  version: number;
  readonly stores: Map<string, StoreData>;
}

function cloneRecord(value: Record<string, unknown>): Record<string, unknown> {
  const { handle, ...rest } = value;
  const copy = structuredClone(rest) as Record<string, unknown>;
  if (handle !== undefined) copy.handle = handle;
  return copy;
}

class FakeTransaction {
  oncomplete: Listener<unknown> = null;
  onerror: Listener<unknown> = null;
  onabort: Listener<unknown> = null;
  error: DOMException | null = null;
  private pending = 0;
  private finished = false;

  constructor(private readonly database: DatabaseData, private readonly storeNames: readonly string[]) {
    setTimeout(() => this.settle(), 0);
  }

  objectStore(name: string): FakeObjectStore {
    const data = this.database.stores.get(name);
    if (!data || !this.storeNames.includes(name)) throw new DOMException('NotFoundError', 'NotFoundError');
    return new FakeObjectStore(data, this);
  }

  run<T>(operation: () => T): FakeRequest<T> {
    const request = new FakeRequest<T>();
    this.pending += 1;
    setTimeout(() => {
      try {
        request.result = operation();
        request.onsuccess?.({ target: request });
      } catch (error: unknown) {
        request.error = error instanceof DOMException ? error : new DOMException(String(error), 'DataCloneError');
        this.error = request.error;
        request.onerror?.({ target: request });
        this.finished = true;
        this.onerror?.({ target: this });
        this.onabort?.({ target: this });
      }
      this.pending -= 1;
      this.settle();
    }, 0);
    return request;
  }

  private settle(): void {
    if (this.finished || this.pending > 0) return;
    this.finished = true;
    this.oncomplete?.({ target: this });
  }
}

class FakeObjectStore {
  constructor(private readonly data: StoreData, private readonly transaction: FakeTransaction) {}

  put(value: Record<string, unknown>): FakeRequest<string> {
    return this.transaction.run(() => {
      const key = String(value[this.data.keyPath]);
      this.data.records.set(key, cloneRecord(value));
      return key;
    });
  }

  get(key: string): FakeRequest<Record<string, unknown> | undefined> {
    return this.transaction.run(() => {
      const found = this.data.records.get(key);
      return found ? cloneRecord(found) : undefined;
    });
  }

  getAll(): FakeRequest<Record<string, unknown>[]> {
    return this.transaction.run(() => [...this.data.records.values()].map(cloneRecord));
  }

  delete(key: string): FakeRequest<undefined> {
    return this.transaction.run(() => {
      this.data.records.delete(key);
      return undefined;
    });
  }

  clear(): FakeRequest<undefined> {
    return this.transaction.run(() => {
      this.data.records.clear();
      return undefined;
    });
  }
}

class FakeDatabase {
  onversionchange: Listener<unknown> = null;
  closed = false;

  constructor(private readonly data: DatabaseData) {}

  get objectStoreNames(): { contains(name: string): boolean } {
    return { contains: (name) => this.data.stores.has(name) };
  }

  createObjectStore(name: string, options: { keyPath: string }): void {
    this.data.stores.set(name, { keyPath: options.keyPath, records: new Map() });
  }

  transaction(names: string | string[], _mode?: IDBTransactionMode): FakeTransaction {
    return new FakeTransaction(this.data, Array.isArray(names) ? names : [names]);
  }

  close(): void {
    this.closed = true;
  }
}

export class FakeIDBFactory {
  private readonly databases = new Map<string, DatabaseData>();

  open(name: string, version = 1): FakeOpenRequest {
    const request = new FakeOpenRequest();
    setTimeout(() => {
      let data = this.databases.get(name);
      const oldVersion = data?.version ?? 0;
      if (!data) {
        data = { version, stores: new Map() };
        this.databases.set(name, data);
      }
      const database = new FakeDatabase(data);
      request.result = database;
      if (version > oldVersion) {
        data.version = version;
        request.transaction = new FakeTransaction(data, [...data.stores.keys()]);
        request.onupgradeneeded?.({ oldVersion, newVersion: version, target: request });
        request.transaction.oncomplete = () => request.onsuccess?.({ target: request });
        request.transaction.onerror = () => request.onerror?.({ target: request });
      } else {
        request.onsuccess?.({ target: request });
      }
    }, 0);
    return request;
  }

  /** Test hook: read what is really in a store, bypassing the production store code. */
  dump(name: string, storeName: string): Record<string, unknown>[] {
    const store = this.databases.get(name)?.stores.get(storeName);
    return store ? [...store.records.values()] : [];
  }
}

export class FakeOpenRequest {
  result!: FakeDatabase;
  transaction: FakeTransaction | null = null;
  error: DOMException | null = null;
  onupgradeneeded: ((event: { oldVersion: number; newVersion: number; target: unknown }) => void) | null = null;
  onsuccess: Listener<unknown> = null;
  onerror: Listener<unknown> = null;
  onblocked: Listener<unknown> = null;
}

export function createFakeIndexedDb(): IDBFactory & FakeIDBFactory {
  return new FakeIDBFactory() as unknown as IDBFactory & FakeIDBFactory;
}
