// Item 6 · IndexedDB hydration. The production store (openIndexedDbLibraryStore) runs on the
// in-repo FakeIDBFactory; analysis and decoding are the real Essentia / FLAC paths.
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { createHash } from 'node:crypto';
import { cleanup, fireEvent, screen, waitFor } from '@testing-library/react';
import { fetchTrackByHash, fetchTracks, ingestAudioMetadata } from '../src/api/client';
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
  fetchAudioBlob: vi.fn(),
  fetchTrackByHash: vi.fn(),
  fetchTracks: vi.fn(),
  ingestAudioMetadata: vi.fn(),
}));

vi.mock('../../adapter/src/ingest/decode-worker', () => ({
  runDecodeWorkerLocal: vi.fn(),
  runAnalysisWorkerLocal: vi.fn(),
  runQcWorkerLocal: vi.fn(),
}));

const mockedFetchTracks = vi.mocked(fetchTracks);
const mockedFetchTrackByHash = vi.mocked(fetchTrackByHash);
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
    contentHash: 'a'.repeat(64),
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
    mockedFetchTrackByHash.mockReset().mockResolvedValue(null);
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

  it('(a)(b) persists analyzed metadata but starts a new session without hydrating local tracks', async () => {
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
      contentHash: createHash('sha256').update(Buffer.from(await file.arrayBuffer())).digest('hex'),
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

    // (b) A new app instance ignores old local records; IndexedDB retains them for storage/sync.
    first.unmount();
    renderApp(await openIndexedDbLibraryStore(factory));
    await screen.findByTestId('audio-upload-dropzone');
    expect(screen.queryByTestId(`track-row-${stored?.trackId}`)).not.toBeInTheDocument();
    expect(factory.dump(LIBRARY_DB_NAME, 'tracks')).toHaveLength(1);
    expect(originalBpm).toBeTruthy();
    expect(originalKey).toBeTruthy();
    expect(mockedFetchTracks).toHaveBeenCalledTimes(2);
    // A new session never re-runs analysis or hydrates old local records.
    expect(vi.mocked(runAnalysisWorkerLocal)).toHaveBeenCalledTimes(1);
  });

  it('(c) migrates legacy records in storage without loading them into the new session', async () => {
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

    await screen.findByTestId('audio-upload-dropzone');
    expect(screen.queryByTestId('track-row-local-v1')).not.toBeInTheDocument();
    const migrated = factory.dump(LIBRARY_DB_NAME, 'tracks')[0];
    expect(migrated).toMatchObject({ partialFactors: ['mixability', 'energy', 'T0', 'hasKick'] });
    expect(migrated).not.toHaveProperty('T0Beats');
    expect(migrated).not.toHaveProperty('hasKick');
  });

  it('does not hydrate persisted Fast or Deep tracks in a new session', async () => {
    const factory = createFakeIndexedDb();
    const store = await openIndexedDbLibraryStore(factory);
    await store.putTrack(seedRecord({ trackId: 'local-fast', analysisStage: 'fast' }));
    await store.putTrack(seedRecord({
      trackId: 'local-deep',
      analysisStage: 'deep',
      deepAnalysis: {
        bpm: 126,
        camelotKey: '8A',
        energy: 0.6,
        T0Beats: 2,
        hasKick: true,
        beatTicks: [2, 4],
        kickPositions: [2],
        phaseOffset: 0.012,
        segments: [],
      },
    }));

    renderApp(store);

    await screen.findByTestId('audio-upload-dropzone');
    expect(screen.queryByTestId('track-row-local-fast')).not.toBeInTheDocument();
    expect(screen.queryByTestId('track-row-local-deep')).not.toBeInTheDocument();
    expect(factory.dump(LIBRARY_DB_NAME, 'tracks')).toHaveLength(2);
  });

  it('(e) does not show a stale persisted track in a new session', async () => {
    const factory = createFakeIndexedDb();
    const store = await openIndexedDbLibraryStore(factory);
    await store.putTrack(seedRecord({ analysisConfigVersion: 'cfg-00000000' }));
    renderApp(store);

    await screen.findByTestId('audio-upload-dropzone');
    expect(screen.queryByTestId('stale-badge-local-seeded')).not.toBeInTheDocument();
    expect(screen.queryByTestId('title-local-seeded')).not.toBeInTheDocument();
    expect(factory.dump(LIBRARY_DB_NAME, 'tracks')).toHaveLength(1);
    expect(vi.mocked(runAnalysisWorkerLocal)).not.toHaveBeenCalled();
  });

  it('(f) does not load persisted file handles into a new session', async () => {
    const factory = createFakeIndexedDb();
    const store = await openIndexedDbLibraryStore(factory);
    const file = new File(['x'.repeat(1234)], 'seeded.flac');
    await store.putTrack(seedRecord({ handle: fileHandle(file, () => 'denied') }));
    renderApp(store);

    await screen.findByTestId('audio-upload-dropzone');
    expect(screen.queryByTestId('track-row-local-seeded')).not.toBeInTheDocument();
    expect(screen.queryByTestId('needs-file-badge-local-seeded')).not.toBeInTheDocument();
    expect(screen.queryByTestId('repick-prompt')).not.toBeInTheDocument();
    expect(factory.dump(LIBRARY_DB_NAME, 'tracks')).toHaveLength(1);
  });

  it('clears the Library UI while preserving IndexedDB metadata and pending sync work', async () => {
    const factory = createFakeIndexedDb();
    const store = await openIndexedDbLibraryStore(factory);
    await store.putTrack(seedRecord());
    mockedFetchTracks.mockResolvedValue({
      items: [{
        feature_id: 'feature-server-seeded',
        tenant_id: 'otomix',
        track_id: 'server-seeded',
        title: 'Server Seeded',
        url: null,
        schema_version: '1.0.0',
        bpm: 126,
        camelot_key: '8A',
        energy_scalar: 0.5,
        energy_stars: 3,
        mixability: 0.5,
        groove_mode: 'straight',
        registry_json: { grid: { t0_seconds: 0.5, has_kick: true } },
        analyzed_at: '2026-01-01T00:00:00.000Z',
      }],
      next_cursor: null,
    });
    renderApp(store);

    await screen.findByTestId('track-row-server-seeded');
    expect(screen.queryByTestId('track-row-local-seeded')).not.toBeInTheDocument();
    await store.putQueueItem({
      trackId: 'local-seeded',
      payload: {
        content_hash: 'a'.repeat(64),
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
      expect(screen.queryByTestId('track-row-server-seeded')).not.toBeInTheDocument();
      expect(screen.queryByTestId('track-row-local-seeded')).not.toBeInTheDocument();
      expect(factory.dump(LIBRARY_DB_NAME, 'tracks')).toHaveLength(1);
      expect(factory.dump(LIBRARY_DB_NAME, 'syncQueue')).toHaveLength(1);
    });
    expect(screen.queryByTestId('storage-error')).not.toBeInTheDocument();
  });

  it('reuses server metadata by raw file hash without running analysis', async () => {
    const file = flacFile();
    const contentHash = createHash('sha256')
      .update(Buffer.from(await file.arrayBuffer()))
      .digest('hex');
    const factory = createFakeIndexedDb();
    const store = await openIndexedDbLibraryStore(factory);
    mockedFetchTrackByHash.mockResolvedValue({
      feature_id: 'feature-cached',
      tenant_id: 'otomix',
      track_id: 'server-cached',
      title: 'Cached Track',
      url: null,
      schema_version: '1.2.0',
      bpm: 126,
      camelot_key: '8A',
      energy_scalar: 0.5,
      energy_stars: 3,
      mixability: 0.5,
      groove_mode: 'straight',
      registry_json: { grid: { t0_seconds: 0.5, has_kick: true } },
      analyzed_at: '2026-01-01T00:00:00.000Z',
      deep_analysis: {
        bpm: 126,
        camelotKey: '8A',
        energy: 0.5,
        T0Beats: 2,
        hasKick: true,
        beatTicks: [2, 4, 6],
        segments: [{ start: 0, end: 8, label: 'intro' }],
        kickPositions: [2, 4, 6],
        phaseOffset: 0.012,
      },
    });
    renderApp(store);

    await screen.findByTestId('audio-upload-dropzone');
    fireEvent.change(screen.getByLabelText('Browse audio files'), { target: { files: [file] } });

    const row = await screen.findByTestId('track-row-server-cached');
    expect(row).toHaveAttribute('data-analysis-stage', 'deep');
    expect(mockedFetchTrackByHash).toHaveBeenCalledWith(contentHash);
    expect(vi.mocked(runDecodeWorkerLocal)).not.toHaveBeenCalled();
    expect(vi.mocked(runAnalysisWorkerLocal)).not.toHaveBeenCalled();
    expect(vi.mocked(runQcWorkerLocal)).not.toHaveBeenCalled();
    expect(mockedIngest).not.toHaveBeenCalled();
    const [stored] = factory.dump(LIBRARY_DB_NAME, 'tracks') as unknown as PersistedTrack[];
    expect(stored).toMatchObject({
      trackId: 'server-cached',
      contentHash,
      deepAnalysis: { beatTicks: [2, 4, 6] },
      serverTrackId: 'server-cached',
    });
  });

  it('defaults saved tracks without a QC verdict to not-checked', async () => {
    const file = flacFile();
    const contentHash = createHash('sha256')
      .update(Buffer.from(await file.arrayBuffer()))
      .digest('hex');
    const factory = createFakeIndexedDb();
    const store = await openIndexedDbLibraryStore(factory);
    await store.putTrack(seedRecord({ contentHash, fileName: file.name }));
    renderApp(store);

    await screen.findByTestId('audio-upload-dropzone');
    fireEvent.change(screen.getByLabelText('Browse audio files'), { target: { files: [file] } });

    expect(await screen.findByTestId('track-row-local-seeded')).toBeInTheDocument();
    expect(screen.getByTestId('qc-status-local-seeded')).toHaveTextContent('❌');
    expect(screen.getByTestId('qc-status-local-seeded')).toHaveAttribute('aria-label', 'QC not checked');
    expect(vi.mocked(runQcWorkerLocal)).not.toHaveBeenCalled();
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

    await screen.findByTestId('audio-upload-dropzone');
    expect(screen.queryByTestId('track-row-local-seeded')).not.toBeInTheDocument();
    expect(screen.queryByTestId('repick-prompt')).not.toBeInTheDocument();
  });
});
