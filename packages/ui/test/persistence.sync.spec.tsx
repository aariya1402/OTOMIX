// Item 6 · hybrid sync queue. IndexedDB is the source of truth; the gateway is a backup target.
// The real api client runs against a stubbed fetch, so these tests also prove what goes over the wire.
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { cleanup, fireEvent, screen, waitFor } from '@testing-library/react';
import { fetchTrackByHash, fetchTracks } from '../src/api/client';
import { runAnalysisWorkerLocal, runDecodeWorkerLocal, runQcWorkerLocal } from '../../adapter/src/ingest/decode-worker';
import type { AnalysisResult, DecodeResult, FileQcResult } from '../../adapter/src/ingest/decode-worker';
import { decodeAll } from '../../workers/src/decode';
import { analyzeWithEssentia, runFileQcWithEssentia } from '../../workers/src/essentia-browser';
import { openIndexedDbLibraryStore } from '../src/storage/indexed-db';
import { LIBRARY_DB_NAME } from '../src/storage/library-store';
import type { PersistedTrack, SyncQueueItem } from '../src/storage/library-store';
import { createFakeIndexedDb } from './helpers/fake-idb';
import { CountingURL, ImmediateAudio, flacFile, renderApp } from './helpers/persistence-fixtures';

vi.mock('../src/api/client', async (importOriginal) => {
  const actual = await importOriginal<typeof import('../src/api/client')>();
  return { ...actual, fetchTrackByHash: vi.fn().mockResolvedValue(null), fetchTracks: vi.fn() };
});

vi.mock('../../adapter/src/ingest/decode-worker', () => ({
  runDecodeWorkerLocal: vi.fn(),
  runAnalysisWorkerLocal: vi.fn(),
  runQcWorkerLocal: vi.fn(),
}));

const SERVER_RESPONSE = { track_id: 'server-1', title: 'persisted.flac', bpm: 100, camelot_key: '8A', energy: 0.5 };

function jsonResponse(body: unknown, status = 200): Response {
  return new Response(JSON.stringify(body), { status, headers: { 'Content-Type': 'application/json' } });
}

function assertNoAudioUpload(fetchSpy: ReturnType<typeof vi.fn<typeof fetch>>): void {
  expect(
    fetchSpy.mock.calls.some(
      ([, init]) => init?.body instanceof FormData || init?.body instanceof Blob || init?.body instanceof ArrayBuffer
    )
  ).toBe(false);
}

async function uploadFlac(): Promise<void> {
  await screen.findByTestId('audio-upload-dropzone');
  fireEvent.change(screen.getByLabelText('Browse audio files'), { target: { files: [flacFile()] } });
}

describe('MixPlanApp IndexedDB persistence — sync queue', () => {
  let fetchSpy: ReturnType<typeof vi.fn<typeof fetch>>;
  const factory = () => createFakeIndexedDb();

  beforeEach(() => {
    vi.mocked(fetchTracks).mockReset().mockResolvedValue({ items: [], next_cursor: null });
    vi.mocked(fetchTrackByHash).mockReset().mockResolvedValue(null);
    vi.mocked(runDecodeWorkerLocal).mockReset().mockImplementation(
      async (bytes, format) => (await decodeAll(bytes, format, 't', 's')) as DecodeResult
    );
    vi.mocked(runAnalysisWorkerLocal).mockReset().mockImplementation(
      async (pcm, sampleRate) => analyzeWithEssentia(pcm, sampleRate) as AnalysisResult
    );
    vi.mocked(runQcWorkerLocal).mockReset().mockImplementation(
      async (pcm, sampleRate) => runFileQcWithEssentia(pcm, sampleRate) as FileQcResult
    );
    fetchSpy = vi.fn<typeof fetch>();
    vi.stubGlobal('fetch', fetchSpy);
    vi.stubGlobal('Audio', ImmediateAudio);
    vi.stubGlobal('URL', CountingURL);
  });

  afterEach(() => {
    cleanup();
    vi.unstubAllGlobals();
  });

  it('(c)(g) a successful write drains the queue immediately and sends only JSON metadata', async () => {
    const idb = factory();
    fetchSpy.mockImplementation(async () => jsonResponse(SERVER_RESPONSE));
    renderApp(await openIndexedDbLibraryStore(idb));

    await uploadFlac();
    await screen.findByTestId(/^bpm-local-/);
    await waitFor(() => expect(fetchSpy).toHaveBeenCalledOnce());
    await waitFor(() => expect(idb.dump(LIBRARY_DB_NAME, 'syncQueue')).toHaveLength(0));

    const [url, init] = fetchSpy.mock.calls[0] ?? [];
    expect(url).toBe('/api/v1/ingest-metadata');
    expect(typeof init?.body).toBe('string');
    expect(JSON.parse(init?.body as string)).toMatchObject({ filename: 'persisted.flac', title: 'persisted.flac' });
    assertNoAudioUpload(fetchSpy);
    expect(fetchSpy.mock.calls.some(([target]) => String(target) === '/api/v1/ingest')).toBe(false);

    const [stored] = idb.dump(LIBRARY_DB_NAME, 'tracks') as unknown as PersistedTrack[];
    expect(stored?.serverTrackId).toBe('server-1');
    await waitFor(() => expect(screen.queryByTestId(/^sync-pending-badge-/)).not.toBeInTheDocument());
    expect(screen.queryByTestId('sync-error')).not.toBeInTheDocument();
  });

  it('(d) offline: the track stays in IndexedDB queued with a pending badge, and drains on the online event', async () => {
    const idb = factory();
    fetchSpy.mockRejectedValue(new TypeError('Failed to fetch'));
    renderApp(await openIndexedDbLibraryStore(idb));

    await uploadFlac();
    const pending = await screen.findByTestId(/^sync-pending-badge-/, {}, { timeout: 5000 });
    expect(pending).toHaveTextContent('sync pending');
    // The badge appears as soon as the item is queued; wait for the first (failed) drain to finish.
    await waitFor(() => expect(fetchSpy).toHaveBeenCalledOnce());
    await waitFor(() =>
      expect((idb.dump(LIBRARY_DB_NAME, 'syncQueue') as unknown as SyncQueueItem[])[0]?.attempts).toBe(1)
    );
    expect(idb.dump(LIBRARY_DB_NAME, 'tracks')).toHaveLength(1);
    const queue = idb.dump(LIBRARY_DB_NAME, 'syncQueue') as unknown as SyncQueueItem[];
    expect(queue).toHaveLength(1);
    expect(queue[0]).toMatchObject({ status: 'pending', attempts: 1, serverFailures: 0 });
    expect(screen.getByTestId(/^sync-pending-badge-/)).toBeInTheDocument();
    // Offline is not an error alert: the track is simply waiting.
    expect(screen.queryByTestId('sync-error')).not.toBeInTheDocument();
    assertNoAudioUpload(fetchSpy);

    fetchSpy.mockReset().mockImplementation(async () => jsonResponse(SERVER_RESPONSE));
    window.dispatchEvent(new Event('online'));

    await waitFor(() => expect(idb.dump(LIBRARY_DB_NAME, 'syncQueue')).toHaveLength(0));
    await waitFor(() => expect(screen.queryByTestId(/^sync-pending-badge-/)).not.toBeInTheDocument());
    expect(idb.dump(LIBRARY_DB_NAME, 'tracks')).toHaveLength(1);
  });

  it('retries a previous-session sync queue without hydrating its local track', async () => {
    const idb = factory();
    fetchSpy.mockRejectedValue(new TypeError('Failed to fetch'));
    const first = renderApp(await openIndexedDbLibraryStore(idb));
    await uploadFlac();
    await screen.findByTestId(/^sync-pending-badge-/, {}, { timeout: 5000 });
    first.unmount();

    fetchSpy.mockReset().mockImplementation(async () => jsonResponse(SERVER_RESPONSE));
    renderApp(await openIndexedDbLibraryStore(idb));
    await waitFor(() => expect(idb.dump(LIBRARY_DB_NAME, 'syncQueue')).toHaveLength(0));
    await screen.findByTestId('audio-upload-dropzone');
    expect(screen.queryByTestId(/^track-row-local-/)).not.toBeInTheDocument();
    await waitFor(() => expect(screen.queryByTestId(/^sync-pending-badge-/)).not.toBeInTheDocument());
    expect(idb.dump(LIBRARY_DB_NAME, 'tracks')).toHaveLength(1);
  });

  it('a payload the server rejects for good is marked failed, surfaced, and the track is kept', async () => {
    const idb = factory();
    fetchSpy.mockImplementation(async () => new Response('{}', { status: 422, statusText: 'Unprocessable' }));
    renderApp(await openIndexedDbLibraryStore(idb));

    await uploadFlac();
    expect(await screen.findByTestId(/^sync-failed-badge-/, {}, { timeout: 5000 })).toHaveTextContent('sync failed');
    expect(await screen.findByTestId('sync-error', {}, { timeout: 5000 })).toHaveTextContent('HTTP 422');
    const queue = idb.dump(LIBRARY_DB_NAME, 'syncQueue') as unknown as SyncQueueItem[];
    expect(queue[0]).toMatchObject({ status: 'failed' });
    expect(idb.dump(LIBRARY_DB_NAME, 'tracks')).toHaveLength(1);
    expect(screen.queryByTestId(/^sync-pending-badge-/)).not.toBeInTheDocument();
  });
});
