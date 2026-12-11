import { afterEach, describe, expect, it, vi } from 'vitest';
import { CircularLogBuffer, logger, MAX_LOG_ENTRIES } from '../src/utils/logger';
import type { LogEntry } from '../src/utils/logger-types';
import { fileTimestamp } from '../src/utils/file-timestamp';

function logEntry(index: number): LogEntry {
  return { timestamp: index, level: 'info', message: `entry-${index}` };
}

describe('debug logger', () => {
  afterEach(() => {
    logger.clear();
    vi.restoreAllMocks();
    vi.unstubAllGlobals();
  });

  it('keeps only the newest entries in its circular buffer', () => {
    const buffer = new CircularLogBuffer(3);
    buffer.append(logEntry(1));
    buffer.append(logEntry(2));
    buffer.append(logEntry(3));
    buffer.append(logEntry(4));

    expect(buffer.toArray().map((entry) => entry.message)).toEqual(['entry-2', 'entry-3', 'entry-4']);
  });

  it('formats timestamps for downloadable filenames', () => {
    expect(fileTimestamp(new Date(2025, 0, 2, 3, 4, 5))).toBe('2025-01-02_03-04-05');
  });

  it('rotates the session id when clearing logs', () => {
    logger.info('before reset');
    const previousSessionId = logger.getEntries()[0]?.sessionId;

    logger.clear();
    logger.info('after reset');

    expect(logger.getEntries()[0]?.sessionId).toBeTruthy();
    expect(logger.getEntries()[0]?.sessionId).not.toBe(previousSessionId);
  });

  it('clears prior session logs and records explicit file size limit errors', () => {
    const storage = {
      getItem: vi.fn(() => JSON.stringify([
        { timestamp: 1, level: 'error', message: 'previous-session-error', sessionId: 'old-session' },
      ])),
      setItem: vi.fn(),
      removeItem: vi.fn(),
    };
    vi.stubGlobal('localStorage', storage);
    vi.stubGlobal('window', {
      fetch: vi.fn(),
      addEventListener: vi.fn(),
    });
    vi.stubGlobal('document', {
      readyState: 'loading',
      addEventListener: vi.fn(),
    });
    vi.stubGlobal('Worker', undefined);
    vi.stubGlobal('crypto', {
      randomUUID: () => 'current-session',
    });
    vi.stubGlobal('console', {
      log: vi.fn(),
      warn: vi.fn(),
      error: vi.fn(),
    });

    logger.info('pre-init entry');
    logger.init();

    expect(storage.removeItem).toHaveBeenCalledWith('otomix-debug-logs');
    expect(storage.getItem).not.toHaveBeenCalled();
    expect(logger.getEntries()).not.toContainEqual(
      expect.objectContaining({ message: 'previous-session-error' })
    );
    expect(logger.getEntries().every((entry) => entry.sessionId === 'current-session')).toBe(true);

    logger.error('[UPLOAD] File size limit exceeded', {
      filename: 'too-large.mp3',
      size: 31 * 1024 * 1024,
      limit: 30 * 1024 * 1024,
    });
    expect(logger.getEntries()).toContainEqual(
      expect.objectContaining({
        level: 'error',
        message: '[UPLOAD] File size limit exceeded',
        sessionId: 'current-session',
        data: {
          filename: 'too-large.mp3',
          size: 31 * 1024 * 1024,
          limit: 30 * 1024 * 1024,
        },
      })
    );
  });

  it('caps 20,000 log entries and downloads them without serializing the whole array', async () => {
    const originalUrl = URL;
    const createObjectURL = vi.fn((_blob: Blob) => 'blob:debug-logs');
    const MockURL = class extends originalUrl {};
    Object.defineProperty(MockURL, 'createObjectURL', { configurable: true, value: createObjectURL });
    Object.defineProperty(MockURL, 'revokeObjectURL', { configurable: true, value: vi.fn() });
    vi.stubGlobal('URL', MockURL);
    const click = vi.fn();
    const anchor = { href: '', download: '', click };
    vi.stubGlobal('document', {
      createElement: vi.fn(() => anchor),
    });
    const pcm = new Float32Array(100_000);

    for (let index = 0; index < 20_000; index++) {
      logger.info(`[stress] ${index}`, { pcm, index });
    }

    const stored = logger.getEntries();
    expect(stored).toHaveLength(MAX_LOG_ENTRIES);
    expect(stored[0]?.message).toBe('[stress] 10000');
    expect(stored[0]?.data).toEqual({ pcm: { type: 'Float32Array', length: 100_000, byteLength: 400_000 }, index: 10_000 });

    expect(() => logger.download()).not.toThrow();
    expect(createObjectURL).toHaveBeenCalledOnce();
    const blob = createObjectURL.mock.calls[0]?.[0];
    expect(blob).toBeInstanceOf(Blob);
    expect(JSON.parse(await blob!.text())).toHaveLength(MAX_LOG_ENTRIES);
    expect(click).toHaveBeenCalledOnce();
    expect(anchor.download).toMatch(/^otomix-debug-logs-\d{4}-\d{2}-\d{2}_\d{2}-\d{2}-\d{2}\.json$/);
  });
});
