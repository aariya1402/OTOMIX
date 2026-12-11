// Item 6 · IndexedDB hydration. The production store (openIndexedDbLibraryStore) runs on the
// in-repo FakeIDBFactory; analysis and decoding are the real Essentia / FLAC paths.
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { cleanup, fireEvent, screen, waitFor } from '@testing-library/react';
import { fetchTracks, ingestAudioMetadata } from '../src/api/client';
import { runAnalysisWorkerLocal, runDecodeWorkerLocal, runQcWorkerLocal } from '../../adapter/src/ingest/decode-worker';
import type { AnalysisResult, DecodeResult, FileQcResult } from '../../adapter/src/ingest/decode-worker';
import { decodeAll } from '../../workers/src/decode';
import { analyzeWithEssentia, runFileQcWithEssentia } from '../../workers/src/essentia-browser';
import { openIndexedDbLibraryStore } from '../src/storage/indexed-db';
import { LIBRARY_DB_NAME } from '../src/storage/library-store';
import type { PersistedTrack } from '../src/storage/library-store';
import { currentAnalysisConfigVersion } from '../src/storage/analysis-version';
import type { FileHandleLike } from '../src/storage/file-handles';
import { createFakeIndexedDb } from './helpers/fake-idb';
import { CountingURL, ImmediateAudio, flacFile, renderApp } from './helpers/persistence-fixtures';

vi.mock('../src/api/client', () => ({
  fetchTracks: vi.fn(),
  ingestAudioMetadata: vi.fn(),
}));

vi.mock('../../adapter/src/ingest/decode-worker', () => ({
  runDecodeWorkerLocal: vi.fn(),
  runAnalysisWorkerLocal: vi.fn(),
  runQcWorkerLocal: vi.fn(),
}));

const mockedFetchTracks = vi.mocked(fetchTracks);
const mockedIngest = vi.mocked(ingestAudioMetadata);

function fileHandle(file: File, permission: () => PermissionState): FileHandleLike {
  return {
    kind: 'file',
    name: file.name,
    getFile: async () => file,
    queryPermission: async () => permission(),
    requestPermission: async () => permission(),
  };
}

function seedRecord(overrides: Partial<PersistedTrack> = {}): PersistedTrack {
  return {
    trackId: 'local-seeded',
    title: 'Seeded Track',
    bpm: 126,
    camelotKey: '8A',
    energyStars: 4,
    mixability: 0,
    T0Beats: 10,
    hasKick: true,
    partialFactors: ['mixability', 'energy'],
    qcIssueCodes: [],
    analysisConfigVersion: currentAnalysisConfigVersion(),
    fileName: 'seeded.flac',
    sizeBytes: 1234,
    durationMs: 5000,
    createdAt: 1,
    ...overrides,
  };
}

describe('MixPlanApp IndexedDB persistence — hydration', () => {
  beforeEach(() => {
    mockedFetchTracks.mockReset().mockResolvedValue({ items: [], next_cursor: null });
    mockedIngest.mockReset().mockResolvedValue({
      track_id: 'server-1',
      title: 'persisted.flac',
      bpm: 1,
      camelot_key: '1A',
      energy: 0.5,
    });
    vi.mocked(runDecodeWorkerLocal).mockReset().mockImplementation(
      async (bytes, format) => (await decodeAll(bytes, format, 't', 's')) as DecodeResult
    );
    vi.mocked(runAnalysisWorkerLocal).mockReset().mockImplementation(
      async (pcm, sampleRate) => analyzeWithEssentia(pcm, sampleRate) as AnalysisResult
    );
    vi.mocked(runQcWorkerLocal).mockReset().mockImplementation(
      async (pcm, sampleRate) => runFileQcWithEssentia(pcm, sampleRate) as FileQcResult
    );
    vi.stubGlobal('Audio', ImmediateAudio);
    vi.stubGlobal('URL', CountingURL);
  });

  afterEach(() => {
    cleanup();
    vi.unstubAllGlobals();
  });

  it('(a)(b) writes a metadata-only record, then hydrates it after a simulated reload', async () => {
    const factory = createFakeIndexedDb();
    const store = await openIndexedDbLibraryStore(factory);
    let permission: PermissionState = 'granted';
    const file = flacFile();
    const handle = fileHandle(file, () => permission);
    const first = renderApp(store);

    await screen.findByTestId('audio-upload-dropzone');
    fireEvent.drop(screen.getByTestId('audio-upload-dropzone'), {
      dataTransfer: {
        files: [file],
        items: [{ kind: 'file', getAsFileSystemHandle: async () => handle }],
      },
    });
    const bpmCell = await screen.findByTestId(/^bpm-local-/);
    await waitFor(() => expect(factory.dump(LIBRARY_DB_NAME, 'tracks')).toHaveLength(1));

    // (a) shape: analysed values + QC marker fields, and nothing that is audio data.
    const [stored] = factory.dump(LIBRARY_DB_NAME, 'tracks') as unknown as PersistedTrack[];
    expect(stored).toMatchObject({
      title: 'persisted.flac',
      fileName: 'persisted.flac',
      sizeBytes: file.size,
      partialFactors: ['mixability', 'energy'],
      qcIssueCodes: [],
      analysisConfigVersion: currentAnalysisConfigVersion(),
    });
    expect(stored?.bpm).toBeGreaterThan(0);
    expect(stored?.camelotKey).toMatch(/^([1-9]|1[0-2])[AB]$/);
    expect(Number.isFinite(stored?.T0Beats)).toBe(true);
    expect(typeof stored?.hasKick).toBe('boolean');
    expect(stored?.handle).toBe(handle);
    expect(stored).not.toHaveProperty('localUrl');
    const hasBinary = (value: unknown): boolean =>
      value instanceof ArrayBuffer || ArrayBuffer.isView(value) || value instanceof Blob ||
      (typeof value === 'object' && value !== null && !('getFile' in value) &&
        Object.values(value).some(hasBinary));
    expect(hasBinary(stored)).toBe(false);
    const originalBpm = bpmCell.textContent;
    const originalKey = screen.getByTestId(/^key-local-/).textContent;

    // (b) reload: a brand-new app instance over the same IndexedDB.
    first.unmount();
    renderApp(await openIndexedDbLibraryStore(factory));
    expect(await screen.findByTestId(`bpm-${stored?.trackId}`)).toHaveTextContent(originalBpm ?? 'missing');
    expect(screen.getByTestId(`key-${stored?.trackId}`)).toHaveTextContent(originalKey ?? 'missing');
    expect(screen.queryByTestId(`needs-file-badge-${stored?.trackId}`)).not.toBeInTheDocument();
    expect(screen.queryByTestId(`stale-badge-${stored?.trackId}`)).not.toBeInTheDocument();
    expect(screen.getByTestId(`mixability-partial-${stored?.trackId}`)).toBeInTheDocument();
    expect(screen.getByTestId(`energy-partial-${stored?.trackId}`)).toBeInTheDocument();
    expect(mockedFetchTracks).toHaveBeenCalledTimes(2);
    // Hydration never re-runs analysis.
    expect(vi.mocked(runAnalysisWorkerLocal)).toHaveBeenCalledTimes(1);
  });

  it('(c) keeps a migrated v1 track selectable and does not invent grid values', async () => {
    const factory = createFakeIndexedDb();
    const oldRequest = factory.open(LIBRARY_DB_NAME, 1);
    const oldDatabase = await new Promise<typeof oldRequest.result>((resolve) => {
      oldRequest.onsuccess = () => resolve(oldRequest.result);
    });
    oldDatabase.createObjectStore('tracks', { keyPath: 'trackId' });
    oldDatabase.createObjectStore('syncQueue', { keyPath: 'trackId' });
    const oldRecord = {
      trackId: 'local-v1',
      title: 'Legacy track',
      bpm: 120,
      camelotKey: '8A',
      energyStars: 3,
      mixability: 0,
      partialFactors: ['mixability', 'energy'],
      qcIssueCodes: [],
      analysisConfigVersion: currentAnalysisConfigVersion(),
      fileName: 'legacy.flac',
      sizeBytes: 1234,
      durationMs: 5000,
      createdAt: 1,
    };
    const seedRequest = oldDatabase.transaction('tracks', 'readwrite')
      .objectStore('tracks')
      .put(oldRecord);
    await new Promise<void>((resolve) => {
      seedRequest.onsuccess = () => resolve();
    });
    oldDatabase.close();

    renderApp(await openIndexedDbLibraryStore(factory));

    const row = await screen.findByTestId('track-row-local-v1');
    expect(row).toHaveAttribute('draggable', 'true');
    const migrated = factory.dump(LIBRARY_DB_NAME, 'tracks')[0];
    expect(migrated).toMatchObject({ partialFactors: ['mixability', 'energy', 'T0', 'hasKick'] });
    expect(migrated).not.toHaveProperty('T0Beats');
    expect(migrated).not.toHaveProperty('hasKick');
  });

  it('(e) marks tracks stale when the analysis config fingerprint changed, without deleting them', async () => {
    const factory = createFakeIndexedDb();
    const store = await openIndexedDbLibraryStore(factory);
    await store.putTrack(seedRecord({ analysisConfigVersion: 'cfg-00000000' }));
    renderApp(store);

    expect(await screen.findByTestId('stale-badge-local-seeded')).toHaveTextContent('re-analysis recommended');
    expect(screen.getByTestId('title-local-seeded')).toHaveTextContent('Seeded Track');
    expect(factory.dump(LIBRARY_DB_NAME, 'tracks')).toHaveLength(1);
    expect(vi.mocked(runAnalysisWorkerLocal)).not.toHaveBeenCalled();
  });

  it('(f) keeps a track whose handle was denied, marks needs-file and prompts a re-pick on click', async () => {
    const factory = createFakeIndexedDb();
    const store = await openIndexedDbLibraryStore(factory);
    const file = new File(['x'.repeat(1234)], 'seeded.flac');
    await store.putTrack(seedRecord({ handle: fileHandle(file, () => 'denied') }));
    renderApp(store);

    expect(await screen.findByTestId('needs-file-badge-local-seeded')).toHaveTextContent('needs file');
    expect(screen.queryByTestId('repick-prompt')).not.toBeInTheDocument();

    fireEvent.click(screen.getByTestId('track-row-local-seeded'));
    expect(await screen.findByTestId('repick-prompt')).toBeInTheDocument();
    expect(factory.dump(LIBRARY_DB_NAME, 'tracks')).toHaveLength(1);

    // A different file is rejected; the original-size file restores the track.
    fireEvent.change(screen.getByTestId('repick-input'), { target: { files: [new File(['short'], 'other.flac')] } });
    expect(await screen.findByTestId('repick-error')).toBeInTheDocument();
    expect(screen.getByTestId('needs-file-badge-local-seeded')).toBeInTheDocument();

    fireEvent.change(screen.getByTestId('repick-input'), { target: { files: [file] } });
    await waitFor(() => expect(screen.queryByTestId('needs-file-badge-local-seeded')).not.toBeInTheDocument());
    expect(screen.queryByTestId('repick-prompt')).not.toBeInTheDocument();
  });

  it('clears local tracks and pending sync work from the UI and IndexedDB', async () => {
    const factory = createFakeIndexedDb();
    const store = await openIndexedDbLibraryStore(factory);
    await store.putTrack(seedRecord());
    renderApp(store);

    expect(await screen.findByTestId('track-row-local-seeded')).toBeInTheDocument();
    await store.putQueueItem({
      trackId: 'local-seeded',
      payload: {
        filename: 'seeded.flac',
        duration_ms: 5000,
        size_bytes: 1234,
        title: 'Seeded Track',
        bpm: 126,
        camelot_key: '8A',
        energy: 0.5,
      },
      status: 'pending',
      attempts: 0,
      serverFailures: 0,
      nextAttemptAt: 0,
      createdAt: 1,
    });

    fireEvent.click(screen.getByTestId('clear-local-library'));

    await waitFor(() => {
      expect(screen.queryByTestId('track-row-local-seeded')).not.toBeInTheDocument();
      expect(factory.dump(LIBRARY_DB_NAME, 'tracks')).toHaveLength(0);
      expect(factory.dump(LIBRARY_DB_NAME, 'syncQueue')).toHaveLength(0);
    });
    expect(screen.queryByTestId('storage-error')).not.toBeInTheDocument();
  });

  it('re-grants a prompt-state handle on click without asking for a re-pick', async () => {
    const factory = createFakeIndexedDb();
    const store = await openIndexedDbLibraryStore(factory);
    const file = new File(['x'.repeat(1234)], 'seeded.flac');
    let permission: PermissionState = 'prompt';
    const handle: FileHandleLike = {
      kind: 'file',
      name: file.name,
      getFile: async () => file,
      queryPermission: async () => permission,
      requestPermission: async () => {
        permission = 'granted';
        return permission;
      },
    };
    await store.putTrack(seedRecord({ handle }));
    renderApp(store);

    await screen.findByTestId('needs-file-badge-local-seeded');
    fireEvent.click(screen.getByTestId('track-row-local-seeded'));
    await waitFor(() => expect(screen.queryByTestId('needs-file-badge-local-seeded')).not.toBeInTheDocument());
    expect(screen.queryByTestId('repick-prompt')).not.toBeInTheDocument();
  });
});
