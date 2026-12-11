import type { LogEntry } from './logger-types.js';
import { fileTimestamp } from './file-timestamp.js';

export const MAX_LOG_ENTRIES = 10_000;

const STORAGE_KEY = 'otomix-debug-logs';
const MAX_PERSISTED_ENTRIES = 1_000;
const MAX_MESSAGE_LENGTH = 2_000;
const MAX_STRING_LENGTH = 1_000;
const MAX_ARRAY_ITEMS = 30;
const MAX_OBJECT_KEYS = 30;
const MAX_DATA_DEPTH = 5;
const DOWNLOAD_CHUNK_SIZE = 200;

export class CircularLogBuffer {
  private readonly buffer: Array<LogEntry | undefined>;
  private startIndex = 0;
  private entryCount = 0;

  constructor(readonly capacity = MAX_LOG_ENTRIES) {
    if (!Number.isSafeInteger(capacity) || capacity < 1) {
      throw new RangeError('Log buffer capacity must be a positive safe integer');
    }
    this.buffer = new Array<LogEntry | undefined>(capacity);
  }

  append(entry: LogEntry): void {
    if (this.entryCount < this.capacity) {
      this.buffer[(this.startIndex + this.entryCount) % this.capacity] = entry;
      this.entryCount++;
      return;
    }
    this.buffer[this.startIndex] = entry;
    this.startIndex = (this.startIndex + 1) % this.capacity;
  }

  replace(entries: readonly LogEntry[]): void {
    this.clear();
    for (const entry of entries.slice(-this.capacity)) this.append(entry);
  }

  toArray(): LogEntry[] {
    const result: LogEntry[] = [];
    for (let index = 0; index < this.entryCount; index++) {
      const entry = this.buffer[(this.startIndex + index) % this.capacity];
      if (entry) result.push(entry);
    }
    return result;
  }

  clear(): void {
    this.buffer.fill(undefined);
    this.startIndex = 0;
    this.entryCount = 0;
  }
}

const entries = new CircularLogBuffer();
let originalFetch: typeof fetch | null = null;
let isInitialized = false;
let storageTimer: ReturnType<typeof setTimeout> | null = null;

function createSessionId(): string {
  const cryptoApi = globalThis.crypto;
  if (typeof cryptoApi?.randomUUID === 'function') return cryptoApi.randomUUID();
  return `${Date.now()}-${Math.random().toString(36).slice(2)}`;
}

let sessionId = createSessionId();

function truncate(value: string, maximum = MAX_STRING_LENGTH): string {
  return value.length > maximum ? `${value.slice(0, maximum)}…[truncated]` : value;
}

function sanitizeValue(value: unknown, seen = new WeakSet<object>(), depth = 0): unknown {
  if (value === null || typeof value === 'boolean' || typeof value === 'number') return value;
  if (typeof value === 'string') return truncate(value);
  if (typeof value === 'undefined') return undefined;
  if (typeof value === 'bigint') return `${value.toString()}n`;
  if (typeof value === 'function') return `[Function${value.name ? `: ${value.name}` : ''}]`;
  if (typeof value === 'symbol') return String(value);

  if (value instanceof Error) {
    return {
      name: truncate(value.name),
      message: truncate(value.message),
      ...(value.stack ? { stack: truncate(value.stack) } : {}),
    };
  }
  if (ArrayBuffer.isView(value)) {
    return {
      type: value.constructor.name,
      length: 'length' in value ? value.length : undefined,
      byteLength: value.byteLength,
    };
  }
  if (value instanceof ArrayBuffer) return { type: 'ArrayBuffer', byteLength: value.byteLength };
  if (typeof Blob !== 'undefined' && value instanceof Blob) {
    return { type: 'Blob', size: value.size, mimeType: value.type };
  }
  if (value instanceof Date) return value.toISOString();
  if (depth >= MAX_DATA_DEPTH) return '[Depth limit]';
  if (seen.has(value)) return '[Circular]';
  seen.add(value);

  if (Array.isArray(value)) {
    const items = value.slice(0, MAX_ARRAY_ITEMS).map((item) => sanitizeValue(item, seen, depth + 1));
    if (value.length > MAX_ARRAY_ITEMS) items.push(`[${value.length - MAX_ARRAY_ITEMS} more items]`);
    return items;
  }

  const result: Record<string, unknown> = {};
  try {
    const keys = Object.keys(value);
    for (const key of keys.slice(0, MAX_OBJECT_KEYS)) {
      try {
        result[truncate(key)] = sanitizeValue(
          (value as Record<string, unknown>)[key],
          seen,
          depth + 1
        );
      } catch {
        result[truncate(key)] = '[Unreadable]';
      }
    }
    if (keys.length > MAX_OBJECT_KEYS) result['…'] = `[${keys.length - MAX_OBJECT_KEYS} more keys]`;
  } catch {
    return '[Unserializable object]';
  }
  return result;
}

function serializeValue(value: unknown): string {
  try {
    return JSON.stringify(sanitizeValue(value)) ?? 'null';
  } catch {
    return '"[Unserializable]"';
  }
}

function safeSanitizeValue(value: unknown): unknown {
  try {
    return sanitizeValue(value);
  } catch {
    return '[Unserializable]';
  }
}

function normalizeEntry(entry: LogEntry): LogEntry {
  const data = entry.data === undefined ? undefined : safeSanitizeValue(entry.data);
  return {
    timestamp: Number.isFinite(entry.timestamp) ? entry.timestamp : Date.now(),
    level: entry.level,
    message: truncate(entry.message, MAX_MESSAGE_LENGTH),
    ...(entry.sessionId ? { sessionId: truncate(entry.sessionId, 120) } : {}),
    ...(data === undefined ? {} : { data }),
  };
}

function saveToStorage(): void {
  if (storageTimer) {
    clearTimeout(storageTimer);
    storageTimer = null;
  }
  try {
    const recentEntries = entries.toArray().slice(-MAX_PERSISTED_ENTRIES);
    localStorage.setItem(STORAGE_KEY, JSON.stringify(recentEntries));
  } catch {
    // Storage is best-effort; in-memory logging remains available.
  }
}

function scheduleStorageSave(): void {
  if (storageTimer) return;
  storageTimer = setTimeout(() => {
    storageTimer = null;
    saveToStorage();
  }, 250);
}

function addEntry(level: LogEntry['level'], message: string, data?: unknown): void {
  entries.append(normalizeEntry({
    timestamp: Date.now(),
    level,
    message,
    sessionId,
    ...(data === undefined ? {} : { data }),
  }));
  scheduleStorageSave();
}

function formatConsoleArgs(args: readonly unknown[]): string {
  return truncate(args.map((arg) => typeof arg === 'string' ? truncate(arg) : serializeValue(arg)).join(' '), MAX_MESSAGE_LENGTH);
}

function elapsedSince(start: number): number {
  return Math.round(performance.now() - start);
}

function resultStatus(result: unknown): { ok?: boolean } {
  if (typeof result === 'object' && result !== null && 'ok' in result && typeof result.ok === 'boolean') {
    return { ok: result.ok };
  }
  return {};
}

export const logger = {
  init(): void {
    if (isInitialized || typeof window === 'undefined' || typeof document === 'undefined') return;
    isInitialized = true;
    if (storageTimer) {
      clearTimeout(storageTimer);
      storageTimer = null;
    }
    entries.clear();
    sessionId = createSessionId();
    try {
      localStorage.removeItem(STORAGE_KEY);
    } catch (error: unknown) {
      console.warn('[LOGGER] Could not clear persisted logs', error);
    }

    const appStartedAt = performance.now();
    const logAppLoad = () => addEntry('info', '[APP] load', { elapsedMs: elapsedSince(appStartedAt) });
    if (document.readyState === 'complete') {
      logAppLoad();
    } else {
      window.addEventListener('load', logAppLoad, { once: true });
    }
    window.addEventListener('beforeunload', () => {
      addEntry('info', '[APP] beforeunload', { elapsedMs: elapsedSince(appStartedAt) });
      saveToStorage();
    });
    document.addEventListener('click', (event) => {
      const target = event.target instanceof Element ? event.target : null;
      const identified = target?.closest('[data-testid], [id]') ?? target;
      const identifier =
        identified?.getAttribute('data-testid') ||
        (identified instanceof HTMLElement && identified.id ? `#${identified.id}` : identified?.tagName.toLowerCase()) ||
        'unknown';
      addEntry('info', `[CLICK] ${truncate(identifier, 120)}`);
    });

    const originalLog = console.log.bind(console);
    const originalWarn = console.warn.bind(console);
    const originalError = console.error.bind(console);

    console.log = (...args: unknown[]) => {
      originalLog(...args);
      addEntry('info', formatConsoleArgs(args));
    };
    console.warn = (...args: unknown[]) => {
      originalWarn(...args);
      addEntry('warn', formatConsoleArgs(args));
    };
    console.error = (...args: unknown[]) => {
      originalError(...args);
      addEntry('error', formatConsoleArgs(args));
    };

    originalFetch = window.fetch.bind(window);
    window.fetch = async (input: RequestInfo | URL, init?: RequestInit) => {
      const start = performance.now();
      const url = typeof input === 'string' ? input : input instanceof URL ? input.toString() : input.url;
      const method = init?.method ?? 'GET';
      addEntry('info', `[FETCH] ${method} ${url}`, { requestInit: init });
      try {
        const fetchImpl = originalFetch;
        if (!fetchImpl) throw new Error('Logger fetch interceptor is not initialized');
        const response = await fetchImpl(input, init);
        addEntry('info', `[FETCH] ${method} ${url} -> ${response.status}`, {
          status: response.status,
          durationMs: elapsedSince(start),
        });
        return response;
      } catch (error: unknown) {
        addEntry('error', `[FETCH] ${method} ${url} -> ERROR`, {
          error,
          durationMs: elapsedSince(start),
        });
        throw error;
      }
    };

    window.addEventListener('error', (event) => {
      addEntry('error', `[WINDOW ERROR] ${event.message}`, {
        filename: event.filename,
        lineno: event.lineno,
        colno: event.colno,
        stack: event.error?.stack,
      });
    });
    window.addEventListener('unhandledrejection', (event) => {
      addEntry('error', `[UNHANDLED REJECTION] ${String(event.reason)}`, {
        stack: event.reason instanceof Error ? event.reason.stack : undefined,
      });
    });

    if (typeof Worker !== 'undefined') {
      const originalPostMessage = Worker.prototype.postMessage;
      function loggedPostMessage(this: Worker, message: any, transfer: Transferable[]): void;
      function loggedPostMessage(this: Worker, message: any, options?: StructuredSerializeOptions): void;
      function loggedPostMessage(
        this: Worker,
        message: unknown,
        transferOrOptions?: Transferable[] | StructuredSerializeOptions
      ): void {
        addEntry('info', '[WORKER SEND]', {
          message,
          transferCount: Array.isArray(transferOrOptions) ? transferOrOptions.length : undefined,
        });
        if (Array.isArray(transferOrOptions)) {
          Reflect.apply(originalPostMessage, this, [message, transferOrOptions]);
        } else if (transferOrOptions) {
          Reflect.apply(originalPostMessage, this, [message, transferOrOptions]);
        } else {
          Reflect.apply(originalPostMessage, this, [message]);
        }
      }
      Worker.prototype.postMessage = loggedPostMessage;

      const originalOnMessage = Object.getOwnPropertyDescriptor(Worker.prototype, 'onmessage');
      if (originalOnMessage?.set) {
        Object.defineProperty(Worker.prototype, 'onmessage', {
          set(handler: ((this: Worker, ev: MessageEvent) => void) | null) {
            const wrapped = handler ? (ev: MessageEvent) => {
              addEntry('info', '[WORKER RECV]', { data: ev.data });
              handler.call(this, ev);
            } : null;
            originalOnMessage.set?.call(this, wrapped);
          },
          get() {
            return originalOnMessage.get?.call(this);
          },
          configurable: true,
        });
      }
    }

    addEntry('info', '[LOGGER] initialized');
  },

  info(message: string, data?: unknown): void {
    addEntry('info', message, data);
  },

  warn(message: string, data?: unknown): void {
    addEntry('warn', message, data);
  },

  error(message: string, data?: unknown): void {
    addEntry('error', message, data);
  },

  async measure<T>(stage: string, operation: () => Promise<T>, data?: unknown): Promise<T> {
    const startedAt = performance.now();
    addEntry('info', `[PERF] ${stage} start`, data);
    try {
      const result = await operation();
      addEntry('info', `[PERF] ${stage} complete`, {
        ...resultStatus(result),
        durationMs: elapsedSince(startedAt),
      });
      return result;
    } catch (error: unknown) {
      addEntry('error', `[PERF] ${stage} failed`, {
        durationMs: elapsedSince(startedAt),
        error,
      });
      throw error;
    }
  },

  getEntries(): LogEntry[] {
    return entries.toArray();
  },

  clear(): void {
    entries.clear();
    sessionId = createSessionId();
    saveToStorage();
  },

  download(): void {
    const snapshot = entries.toArray();
    const parts: BlobPart[] = ['[\n'];
    for (let start = 0; start < snapshot.length; start += DOWNLOAD_CHUNK_SIZE) {
      if (start > 0) parts.push(',\n');
      parts.push(snapshot
        .slice(start, start + DOWNLOAD_CHUNK_SIZE)
        .map((entry) => JSON.stringify(entry))
        .join(',\n'));
    }
    parts.push('\n]');

    const blob = new Blob(parts, { type: 'application/json' });
    const url = URL.createObjectURL(blob);
    const anchor = document.createElement('a');
    anchor.href = url;
    anchor.download = `otomix-debug-logs-${fileTimestamp()}.json`;
    anchor.click();
    URL.revokeObjectURL(url);
  },
};

export function createLogDownloadButton(): HTMLButtonElement {
  const button = document.createElement('button');
  button.textContent = 'Download Logs';
  button.style.cssText = 'position: fixed; bottom: 16px; right: 16px; z-index: 9999; padding: 8px 16px; background: #1a1a2e; color: #eaeaea; border: 1px solid #333; border-radius: 4px; cursor: pointer; font-family: monospace; font-size: 12px; box-shadow: 0 2px 8px rgba(0,0,0,0.3);';
  button.addEventListener('mouseenter', () => {
    button.style.background = '#2a2a4e';
  });
  button.addEventListener('mouseleave', () => {
    button.style.background = '#1a1a2e';
  });
  button.addEventListener('click', () => logger.download());
  return button;
}

export function autoMountLogButton(): void {
  if (document.readyState === 'loading') {
    document.addEventListener('DOMContentLoaded', () => {
      document.body.appendChild(createLogDownloadButton());
    }, { once: true });
  } else {
    document.body.appendChild(createLogDownloadButton());
  }
}
