import type { LogEntry } from './logger-types.js';

const MAX_ENTRIES = 1000;
const STORAGE_KEY = 'otomix-debug-logs';

let entries: LogEntry[] = [];
let originalFetch: typeof fetch | null = null;
let isInitialized = false;

function loadFromStorage(): void {
  try {
    const stored = localStorage.getItem(STORAGE_KEY);
    if (stored) {
      entries = JSON.parse(stored);
      if (!Array.isArray(entries)) entries = [];
    }
  } catch {
    entries = [];
  }
}

function saveToStorage(): void {
  try {
    localStorage.setItem(STORAGE_KEY, JSON.stringify(entries.slice(-MAX_ENTRIES)));
  } catch {
    // Ignore storage errors
  }
}

function addEntry(level: LogEntry['level'], message: string, data?: unknown): void {
  const entry: LogEntry = {
    timestamp: Date.now(),
    level,
    message,
    data: data ?? undefined,
  };
  entries.push(entry);
  if (entries.length > MAX_ENTRIES) {
    entries = entries.slice(-MAX_ENTRIES);
  }
  saveToStorage();
}

export const logger = {
  init(): void {
    if (isInitialized) return;
    isInitialized = true;
    loadFromStorage();

    // Intercept console methods
    const originalLog = console.log.bind(console);
    const originalWarn = console.warn.bind(console);
    const originalError = console.error.bind(console);

    console.log = (...args: unknown[]) => {
      originalLog(...args);
      addEntry('info', args.map(a => (typeof a === 'object' ? JSON.stringify(a) : String(a))).join(' '));
    };
    console.warn = (...args: unknown[]) => {
      originalWarn(...args);
      addEntry('warn', args.map(a => (typeof a === 'object' ? JSON.stringify(a) : String(a))).join(' '));
    };
    console.error = (...args: unknown[]) => {
      originalError(...args);
      addEntry('error', args.map(a => (typeof a === 'object' ? JSON.stringify(a) : String(a))).join(' '));
    };

    // Intercept fetch
    originalFetch = window.fetch.bind(window);
    window.fetch = async (input: RequestInfo | URL, init?: RequestInit) => {
      const start = Date.now();
      const url = typeof input === 'string' ? input : input instanceof URL ? input.toString() : input.url;
      const method = init?.method ?? 'GET';
      addEntry('info', '[FETCH] ' + method + ' ' + url, { requestInit: init });
      try {
        const fetchImpl = originalFetch;
        if (!fetchImpl) throw new Error('Logger fetch interceptor is not initialized');
        const response = await fetchImpl(input, init);
        const duration = Date.now() - start;
        addEntry('info', '[FETCH] ' + method + ' ' + url + ' -> ' + response.status + ' (' + duration + 'ms)', { status: response.status, duration });
        return response;
      } catch (error) {
        const duration = Date.now() - start;
        addEntry('error', '[FETCH] ' + method + ' ' + url + ' -> ERROR (' + duration + 'ms)', { error: String(error), duration });
        throw error;
      }
    };

    // Intercept window.onerror
    window.addEventListener('error', (event) => {
      addEntry('error', '[WINDOW ERROR] ' + event.message, {
        filename: event.filename,
        lineno: event.lineno,
        colno: event.colno,
        stack: event.error?.stack,
      });
    });

    // Intercept unhandled promise rejections
    window.addEventListener('unhandledrejection', (event) => {
      addEntry('error', '[UNHANDLED REJECTION] ' + event.reason, {
        stack: event.reason?.stack,
      });
    });

    // Intercept Web Worker messages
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
        transfer: Array.isArray(transferOrOptions) ? transferOrOptions.length : undefined,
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
    if (originalOnMessage && originalOnMessage.set) {
      Object.defineProperty(Worker.prototype, 'onmessage', {
        set(handler: ((this: Worker, ev: MessageEvent) => void) | null) {
          const wrapped = handler ? (ev: MessageEvent) => {
            addEntry('info', '[WORKER RECV]', { data: ev.data });
            handler.call(this, ev);
          } : null;
          if (originalOnMessage.set) originalOnMessage.set.call(this, wrapped);
        },
        get() {
          return originalOnMessage.get?.call(this);
        },
        configurable: true,
      });
    }

    addEntry('info', '[LOGGER] System logger initialized');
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

  getEntries(): LogEntry[] {
    return [...entries];
  },

  clear(): void {
    entries = [];
    saveToStorage();
  },

  download(): void {
    const blob = new Blob([JSON.stringify(entries, null, 2)], { type: 'application/json' });
    const url = URL.createObjectURL(blob);
    const a = document.createElement('a');
    a.href = url;
    a.download = 'otomix-debug-logs.json';
    a.click();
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
  button.addEventListener('click', () => {
    logger.download();
  });
  return button;
}

export function autoMountLogButton(): void {
  if (document.readyState === 'loading') {
    document.addEventListener('DOMContentLoaded', () => {
      document.body.appendChild(createLogDownloadButton());
    });
  } else {
    document.body.appendChild(createLogDownloadButton());
  }
}
