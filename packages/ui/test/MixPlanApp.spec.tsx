// OTOMIX §4.9 · MixPlan App Component Tests (P08-T02-S02-M01)

import { describe, it, expect, beforeEach, vi, afterEach } from 'vitest';
import { render, screen, fireEvent, cleanup, waitFor } from '@testing-library/react';
import { useState } from 'react';
import { MixPlanApp } from '../src/components/MixPlanApp';
import { ingestLocal } from '../../adapter/src/ingest/ingest-local';
import {
  runAnalysisWorkerLocal,
  runDeepAnalysisWorkerLocal,
  runQcWorkerLocal,
} from '../../adapter/src/ingest/decode-worker';
import type { LibraryTrack } from '../src/state/library';
import type { LibraryState } from '../src/state/library';
import type { QueueState } from '../src/state/queue';
import { emptyLibraryState, addTracks, selectAllTracks } from '../src/state/library';
import { emptyQueueState, addToQueue, removeFromQueue, setStarterTrack } from '../src/state/queue';
import { fetchTracks } from '../src/api/client';
import type { CatalogFeature } from '../src/api/client';

vi.mock('../src/api/client', () => ({
  fetchAudioBlob: vi.fn(),
  fetchTrackByHash: vi.fn().mockResolvedValue(null),
  fetchTracks: vi.fn(),
  ingestAudioMetadata: vi.fn().mockResolvedValue({
    track_id: 'server-track',
    title: 'batch-upload.wav',
    bpm: 128,
    camelot_key: '8A',
    energy: 0.5,
  }),
}));

vi.mock('../../adapter/src/ingest/ingest-local', async (importOriginal) => {
  const actual = await importOriginal<typeof import('../../adapter/src/ingest/ingest-local')>();
  return { ...actual, ingestLocal: vi.fn() };
});

vi.mock('../../adapter/src/ingest/decode-worker', () => ({
  runDecodeWorkerLocal: vi.fn(),
  runAnalysisWorkerLocal: vi.fn(),
  runQcWorkerLocal: vi.fn(),
  runDeepAnalysisWorkerLocal: vi.fn(),
}));

const mockedFetchTracks = vi.mocked(fetchTracks);
const mockedIngestLocal = vi.mocked(ingestLocal);
const mockedRunAnalysisWorkerLocal = vi.mocked(runAnalysisWorkerLocal);
const mockedRunQcWorkerLocal = vi.mocked(runQcWorkerLocal);
const mockedRunDeepAnalysisWorkerLocal = vi.mocked(runDeepAnalysisWorkerLocal);

const createTrack = (overrides: Partial<LibraryTrack> = {}): LibraryTrack => ({
  trackId: 'track-1',
  title: 'Track 1',
  bpm: 128.0,
  camelotKey: '8A',
  energyStars: 3,
  mixability: 0.8,
  isWildcard: false,
  T0Beats: 0,
  hasKick: false,
  ...overrides
});

function catalogFeature(track: LibraryTrack): CatalogFeature {
  return {
    feature_id: `feature-${track.trackId}`,
    tenant_id: 'tenant-test',
    track_id: track.trackId,
    title: track.title,
    url: track.url ?? null,
    schema_version: '1.0',
    bpm: track.bpm,
    camelot_key: track.camelotKey,
    energy_scalar: track.energyStars / 5,
    energy_stars: track.energyStars,
    mixability: track.mixability,
    groove_mode: 'straight',
    registry_json: {},
    analyzed_at: '2026-01-01T00:00:00.000Z',
  };
}

function mockCatalogTracks(tracks: readonly LibraryTrack[]): void {
  mockedFetchTracks.mockResolvedValue({
    items: tracks.map(catalogFeature),
    next_cursor: null,
  });
}

class ImmediateAudio extends EventTarget {
  readonly duration = 1;
  preload = '';
  src = '';

  load(): void {
    this.dispatchEvent(new Event('loadedmetadata'));
  }

  removeAttribute(): void {
    this.src = '';
  }
}

class TestURL extends URL {
  private static nextObjectUrl = 0;

  static override createObjectURL(_object: Blob | MediaSource): string {
    this.nextObjectUrl += 1;
    return `blob:upload-${this.nextObjectUrl}`;
  }

  static override revokeObjectURL(_url: string): void {}
}

function createSizedUpload(name: string, size: number): File {
  const bytes = new Uint8Array([1, 2, 3, 4]);
  const arrayBuffer = new ArrayBuffer(bytes.length);
  new Uint8Array(arrayBuffer).set(bytes);
  const file = new File([bytes], name, { type: 'audio/wav' });
  Object.defineProperty(file, 'size', { value: size });
  Object.defineProperty(file, 'arrayBuffer', { value: () => Promise.resolve(arrayBuffer) });
  return file;
}

describe('MixPlanApp (P08-T02-S02-M01)', () => {
  const mockOnAddToQueue = vi.fn();
  const mockOnRemoveFromQueue = vi.fn();
  const mockOnReorderQueue = vi.fn();
  const mockOnSetStarterTrack = vi.fn();
  const mockOnTrackSelect = vi.fn();

  const libraryTracks = [
    createTrack({ trackId: 'track-a', bpm: 128.0, camelotKey: '8A', energyStars: 3, mixability: 0.8 }),
    createTrack({ trackId: 'track-b', bpm: 124.5, camelotKey: '9A', energyStars: 4, mixability: 0.9 }),
    createTrack({ trackId: 'track-c', bpm: 130.0, camelotKey: '7B', energyStars: 2, mixability: 0.7 }),
    createTrack({ trackId: 'track-d', bpm: 126.0, camelotKey: '8B', energyStars: 5, mixability: 0.95 }),
    createTrack({ trackId: 'track-low', bpm: 120.0, camelotKey: '1A', energyStars: 1, mixability: 0.39 }), // Below threshold
    createTrack({ trackId: 'track-wildcard', bpm: 128.0, camelotKey: '8A', energyStars: 3, mixability: 0.8, isWildcard: true })
  ];

  let libraryState: LibraryState;
  let queueState: QueueState;

  beforeEach(() => {
    vi.clearAllMocks();
    mockedIngestLocal.mockReset();
    mockedRunAnalysisWorkerLocal.mockReset();
    mockedRunQcWorkerLocal.mockReset();
    mockedRunDeepAnalysisWorkerLocal.mockReset();
    window.localStorage.clear();
    
    // Build library state
    libraryState = addTracks(emptyLibraryState(), libraryTracks);
    
    // Build queue state with track-a as starter
    queueState = setStarterTrack(emptyQueueState(), 'track-a');
    queueState = addToQueue(queueState, 'track-b');
    queueState = addToQueue(queueState, 'track-c');
    mockCatalogTracks(libraryTracks);
  });

  afterEach(() => {
    cleanup();
    vi.unstubAllGlobals();
  });

  it('renders app title and two-column layout', () => {
    render(<MixPlanApp
      libraryState={libraryState}
      queueState={queueState}
      onAddToQueue={mockOnAddToQueue}
      onRemoveFromQueue={mockOnRemoveFromQueue}
      onReorderQueue={mockOnReorderQueue}
      onSetStarterTrack={mockOnSetStarterTrack}
      onTrackSelect={mockOnTrackSelect}
    />);

    expect(screen.getByTestId('app-title')).toHaveTextContent('OTOMIX MixPlan');
    expect(screen.getByTestId('mixplan-columns')).toBeInTheDocument();
    expect(screen.getByTestId('library-wrapper')).toBeInTheDocument();
    expect(screen.getByTestId('queue-wrapper')).toBeInTheDocument();
  });

  it('shows starter track indicator in header', () => {
    render(<MixPlanApp
      libraryState={libraryState}
      queueState={queueState}
      onAddToQueue={mockOnAddToQueue}
      onRemoveFromQueue={mockOnRemoveFromQueue}
      onReorderQueue={mockOnReorderQueue}
      onSetStarterTrack={mockOnSetStarterTrack}
      onTrackSelect={mockOnTrackSelect}
    />);

    expect(screen.getByTestId('starter-indicator')).toHaveTextContent('Starter: track-a');
  });

  it('renders LibraryColumn with all tracks', async () => {
    render(<MixPlanApp
      libraryState={libraryState}
      queueState={queueState}
      onAddToQueue={mockOnAddToQueue}
      onRemoveFromQueue={mockOnRemoveFromQueue}
      onReorderQueue={mockOnReorderQueue}
      onSetStarterTrack={mockOnSetStarterTrack}
      onTrackSelect={mockOnTrackSelect}
    />);

    await screen.findByTestId('track-row-track-a');
    // Library should show all 6 tracks
    expect(screen.getByTestId('library-count')).toHaveTextContent('6 tracks');
    expect(screen.getByTestId('track-row-track-a')).toBeInTheDocument();
    expect(screen.getByTestId('track-row-track-b')).toBeInTheDocument();
    expect(screen.getByTestId('track-row-track-c')).toBeInTheDocument();
    expect(screen.getByTestId('track-row-track-d')).toBeInTheDocument();
    expect(screen.getByTestId('track-row-track-low')).toBeInTheDocument();
    expect(screen.getByTestId('track-row-track-wildcard')).toBeInTheDocument();
  });

  it('keeps the library empty after clearing and remounting', async () => {
    const tracks = [
      createTrack({ trackId: 'cleared-server-a', title: 'Server Track A' }),
      createTrack({ trackId: 'cleared-server-b', title: 'Server Track B' }),
    ];
    mockCatalogTracks(tracks);

    const renderApp = () => render(
      <MixPlanApp
        libraryState={emptyLibraryState()}
        queueState={emptyQueueState()}
        onAddToQueue={mockOnAddToQueue}
        onRemoveFromQueue={mockOnRemoveFromQueue}
        onReorderQueue={mockOnReorderQueue}
        onSetStarterTrack={mockOnSetStarterTrack}
        onTrackSelect={mockOnTrackSelect}
      />
    );

    const firstRender = renderApp();
    await screen.findByTestId('track-row-cleared-server-a');
    await screen.findByTestId('track-row-cleared-server-b');
    expect(mockedFetchTracks).toHaveBeenCalledTimes(1);

    fireEvent.click(screen.getByTestId('clear-local-library'));
    expect(await screen.findByTestId('library-empty')).toHaveTextContent('No tracks in library');
    expect(window.localStorage.getItem('library-cleared')).toBe('true');

    firstRender.unmount();
    renderApp();

    expect(await screen.findByTestId('library-empty')).toHaveTextContent('No tracks in library');
    expect(screen.queryByTestId('track-row-cleared-server-a')).not.toBeInTheDocument();
    expect(screen.queryByTestId('track-row-cleared-server-b')).not.toBeInTheDocument();
    expect(mockedFetchTracks).toHaveBeenCalledTimes(1);
  });

  it('skips oversized files and continues processing valid files in the batch', async () => {
    mockedIngestLocal.mockImplementation(async ({ filename }) => ({
      format: 'wav',
      sampleRate: 44_100,
      pcm: new Float32Array(16),
      sha256: 'test-hash',
      durationMs: 1000,
      displayMetadata: { title: filename },
    }));
    mockedRunAnalysisWorkerLocal.mockResolvedValue({
      ok: true,
      value: {
        bpm: 128,
        camelotKey: '8A',
        energy: 0.5,
        T0Beats: 0,
        hasKick: true,
      },
    });
    mockedRunQcWorkerLocal.mockResolvedValue({ ok: true, value: { ok: true, issues: [] } });
    mockedRunDeepAnalysisWorkerLocal.mockResolvedValue({
      ok: false,
      error: { code: 'ANALYSIS_FAILED', message: 'Deep test complete' },
    });
    vi.stubGlobal('Audio', ImmediateAudio);
    vi.stubGlobal('URL', TestURL);

    render(<MixPlanApp
      libraryState={emptyLibraryState()}
      queueState={emptyQueueState()}
      onAddToQueue={mockOnAddToQueue}
      onRemoveFromQueue={mockOnRemoveFromQueue}
      onReorderQueue={mockOnReorderQueue}
      onSetStarterTrack={mockOnSetStarterTrack}
      onTrackSelect={mockOnTrackSelect}
    />);

    await screen.findByTestId('audio-upload-dropzone');
    fireEvent.change(screen.getByLabelText('Browse audio files'), {
      target: {
        files: [
          createSizedUpload('valid-a.wav', 10 * 1024 * 1024),
          createSizedUpload('too-large.wav', 150 * 1024 * 1024),
          createSizedUpload('valid-b.wav', 10 * 1024 * 1024),
        ],
      },
    });

    await waitFor(() => {
      expect(screen.getAllByTestId(/^track-row-local-/)).toHaveLength(2);
    });
    expect(screen.getByTestId('skipped-files-error')).toHaveTextContent(
      'Skipped 1 file: too-large.wav (File is too large. Please select a file under 100MB.)'
    );
    expect(mockedIngestLocal.mock.calls.map(([input]) => input.filename)).toEqual([
      'valid-a.wav',
      'valid-b.wav',
    ]);
  });

  it('frees PCM after deep analysis fails for a track without a QC report', async () => {
    mockedIngestLocal.mockImplementation(async ({ filename }) => ({
      format: 'wav',
      sampleRate: 44_100,
      pcm: new Float32Array(16),
      sha256: 'fast-phase-hash',
      durationMs: 1000,
      displayMetadata: { title: filename },
    }));
    mockedRunAnalysisWorkerLocal.mockResolvedValue({
      ok: true,
      value: {
        bpm: 128,
        camelotKey: '8A',
        energy: 0.5,
        T0Beats: 0,
        hasKick: true,
      },
    });
    mockedRunDeepAnalysisWorkerLocal.mockResolvedValue({
      ok: false,
      error: { code: 'ANALYSIS_FAILED', message: 'Deep test complete' },
    });
    const freedPcmLog = vi.spyOn(console, 'log').mockImplementation(() => {});
    vi.stubGlobal('Audio', ImmediateAudio);
    vi.stubGlobal('URL', TestURL);

    render(<MixPlanApp
      libraryState={emptyLibraryState()}
      queueState={emptyQueueState()}
      onAddToQueue={mockOnAddToQueue}
      onRemoveFromQueue={mockOnRemoveFromQueue}
      onReorderQueue={mockOnReorderQueue}
      onSetStarterTrack={mockOnSetStarterTrack}
      onTrackSelect={mockOnTrackSelect}
    />);

    await screen.findByTestId('audio-upload-dropzone');
    fireEvent.change(screen.getByLabelText('Browse audio files'), {
      target: { files: [createSizedUpload('fast-track.wav', 1024)] },
    });

    const row = await screen.findByTestId(/^track-row-local-/);
    expect(row).toHaveAttribute('data-analysis-stage', 'fast');
    await waitFor(() => expect(mockedRunDeepAnalysisWorkerLocal).toHaveBeenCalledOnce());
    const trackId = row.getAttribute('data-testid')?.replace('track-row-', '');
    await waitFor(() => {
      expect(freedPcmLog).toHaveBeenCalledWith('[PIPELINE] Freed PCM memory for trackId:', trackId);
    });
  });

  it('does not add a QC-rejected file when ingest reports a rejection', async () => {
    mockedIngestLocal.mockRejectedValue(
      new Error('INVALID_ARGUMENT: File QC rejected the file: DISCONTINUITY_DETECTED')
    );
    vi.stubGlobal('Audio', ImmediateAudio);
    vi.stubGlobal('URL', TestURL);

    render(<MixPlanApp
      libraryState={emptyLibraryState()}
      queueState={emptyQueueState()}
      onAddToQueue={mockOnAddToQueue}
      onRemoveFromQueue={mockOnRemoveFromQueue}
      onReorderQueue={mockOnReorderQueue}
      onSetStarterTrack={mockOnSetStarterTrack}
      onTrackSelect={mockOnTrackSelect}
    />);

    await screen.findByTestId('audio-upload-dropzone');
    fireEvent.change(screen.getByLabelText('Browse audio files'), {
      target: { files: [createSizedUpload('qc-rejected.wav', 1024)] },
    });

    expect(await screen.findByRole('alert')).toHaveTextContent('File QC rejected the file');
    expect(screen.queryByTestId(/^track-row-local-/)).not.toBeInTheDocument();
    expect(mockOnAddToQueue).not.toHaveBeenCalled();
    expect(mockedRunAnalysisWorkerLocal).not.toHaveBeenCalled();
  });

  it('renders QueueColumn with queue tracks', async () => {
    render(<MixPlanApp
      libraryState={libraryState}
      queueState={queueState}
      onAddToQueue={mockOnAddToQueue}
      onRemoveFromQueue={mockOnRemoveFromQueue}
      onReorderQueue={mockOnReorderQueue}
      onSetStarterTrack={mockOnSetStarterTrack}
      onTrackSelect={mockOnTrackSelect}
    />);

    await screen.findByTestId('queue-row-track-a');
    // Queue should show 3 tracks
    expect(screen.getByTestId('queue-count')).toHaveTextContent('3 tracks');
    expect(screen.getByTestId('queue-row-track-a')).toBeInTheDocument();
    expect(screen.getByTestId('queue-row-track-b')).toBeInTheDocument();
    expect(screen.getByTestId('queue-row-track-c')).toBeInTheDocument();
  });

  it('rejects adding a track without an audio source and reports the reason', async () => {
    const emptyQueue = emptyQueueState();
    render(<MixPlanApp
      libraryState={libraryState}
      queueState={emptyQueue}
      onAddToQueue={mockOnAddToQueue}
      onRemoveFromQueue={mockOnRemoveFromQueue}
      onReorderQueue={mockOnReorderQueue}
      onSetStarterTrack={mockOnSetStarterTrack}
      onTrackSelect={mockOnTrackSelect}
    />);

    const row = await screen.findByTestId('track-row-track-a');
    const dataTransfer = new DataTransfer();
    fireEvent.dragStart(row, { dataTransfer });
    fireEvent.drop(screen.getByTestId('queue-empty-state'), { dataTransfer });

    expect(mockOnAddToQueue).not.toHaveBeenCalled();
    expect(await screen.findByTestId('queue-error')).toHaveTextContent(
      'This track has no audio file and cannot be mixed'
    );
  });

  it('adds the closest available BPM and Camelot match with Generate MixPlan', async () => {
    libraryState = addTracks(libraryState, [
      createTrack({ trackId: 'tempo-match', bpm: 130, camelotKey: '1A', mixability: 0.9, url: '/audio/tempo.mp3' }),
      createTrack({ trackId: 'key-match', bpm: 125, camelotKey: '7B', mixability: 0.7, url: '/audio/key.mp3' }),
    ]);
    queueState = emptyQueueState();
    mockCatalogTracks(selectAllTracks(libraryState));

    render(<MixPlanApp
      libraryState={libraryState}
      queueState={queueState}
      onAddToQueue={mockOnAddToQueue}
      onRemoveFromQueue={mockOnRemoveFromQueue}
      onReorderQueue={mockOnReorderQueue}
      onSetStarterTrack={mockOnSetStarterTrack}
      onTrackSelect={mockOnTrackSelect}
    />);

    await screen.findByTestId('track-row-tempo-match');
    fireEvent.click(screen.getByRole('button', { name: 'Generate MixPlan' }));

    expect(mockOnAddToQueue).toHaveBeenCalledWith('tempo-match');
  });

  it('shows a visible error when Generate MixPlan has no audio-backed tracks', async () => {
    queueState = emptyQueueState();
    mockCatalogTracks(libraryTracks);
    const consoleError = vi.spyOn(console, 'error').mockImplementation(() => {});
    render(<MixPlanApp
      libraryState={libraryState}
      queueState={queueState}
      onAddToQueue={mockOnAddToQueue}
      onRemoveFromQueue={mockOnRemoveFromQueue}
      onReorderQueue={mockOnReorderQueue}
      onSetStarterTrack={mockOnSetStarterTrack}
      onTrackSelect={mockOnTrackSelect}
    />);

    await screen.findByTestId('track-row-track-a');
    fireEvent.click(screen.getByRole('button', { name: 'Generate MixPlan' }));

    expect(await screen.findByTestId('queue-error')).toHaveTextContent(
      'No available tracks have an audio source'
    );
    expect(consoleError).toHaveBeenCalledWith(
      '[MIXPLAN] Generate MixPlan failed:',
      expect.stringContaining('No available tracks have an audio source')
    );
  });

  it('explains when a queued track has no audio source', async () => {
    const queuedTrack = createTrack({
      trackId: 'queued-audio-track',
      title: 'Queued Audio Track',
    });
    const availableTrack = createTrack({
      trackId: 'available-audio-track',
      title: 'Available Audio Track',
      url: '/audio/available-track.mp3',
    });
    libraryState = addTracks(emptyLibraryState(), [queuedTrack, availableTrack]);
    queueState = setStarterTrack(emptyQueueState(), queuedTrack.trackId);
    mockCatalogTracks([queuedTrack, availableTrack]);
    render(<MixPlanApp
      libraryState={libraryState}
      queueState={queueState}
      onAddToQueue={mockOnAddToQueue}
      onRemoveFromQueue={mockOnRemoveFromQueue}
      onReorderQueue={mockOnReorderQueue}
      onSetStarterTrack={mockOnSetStarterTrack}
      onTrackSelect={mockOnTrackSelect}
    />);

    await screen.findByTestId('track-row-available-audio-track');
    fireEvent.click(screen.getByRole('button', { name: 'Generate MixPlan' }));

    expect(await screen.findByTestId('queue-error')).toHaveTextContent(
      'A queued track has no audio source'
    );
    expect(mockOnAddToQueue).not.toHaveBeenCalled();
  });

  it('lets a re-picked file enable Deep Analyze on a server-hydrated track', async () => {
    const serverTrack = createTrack({
      trackId: 'server-track-no-audio',
      title: 'Server Track',
    });
    libraryState = emptyLibraryState();
    queueState = emptyQueueState();
    mockCatalogTracks([serverTrack]);
    vi.stubGlobal('URL', TestURL);
    render(<MixPlanApp
      libraryState={libraryState}
      queueState={queueState}
      onAddToQueue={mockOnAddToQueue}
      onRemoveFromQueue={mockOnRemoveFromQueue}
      onReorderQueue={mockOnReorderQueue}
      onSetStarterTrack={mockOnSetStarterTrack}
      onTrackSelect={mockOnTrackSelect}
    />);

    await screen.findByTestId('track-row-server-track-no-audio');
    expect(screen.getByTestId('deep-analyze-server-track-no-audio')).toBeDisabled();
    fireEvent.click(screen.getByRole('button', { name: 'Re-pick file for Server Track' }));

    fireEvent.change(await screen.findByTestId('repick-input'), {
      target: { files: [createSizedUpload('server-track.wav', 1024)] },
    });

    await waitFor(() => {
      expect(screen.getByTestId('deep-analyze-server-track-no-audio')).toBeEnabled();
    });
  });

  it('builds a consecutive BPM-compatible chain and skips later out-of-range tracks', async () => {
    const tracks = [
      createTrack({ trackId: 'chain-a', bpm: 120, url: '/audio/a.mp3', mixability: 0.8 }),
      createTrack({ trackId: 'chain-b', bpm: 125, url: '/audio/b.mp3', mixability: 0.9 }),
      createTrack({ trackId: 'chain-c', bpm: 140, url: '/audio/c.mp3', mixability: 0.7 }),
    ];
    libraryState = addTracks(emptyLibraryState(), tracks);
    queueState = emptyQueueState();
    mockCatalogTracks(tracks);

    function QueueHarness() {
      const [managedQueueState, setManagedQueueState] = useState(emptyQueueState());
      return (
        <MixPlanApp
          libraryState={libraryState}
          queueState={managedQueueState}
          onAddToQueue={(trackId) => setManagedQueueState((state) => addToQueue(state, trackId))}
          onRemoveFromQueue={(trackId) => setManagedQueueState((state) => removeFromQueue(state, trackId))}
          onReorderQueue={() => {}}
          onSetStarterTrack={(trackId) => setManagedQueueState((state) => setStarterTrack(state, trackId))}
          onTrackSelect={() => {}}
        />
      );
    }

    render(<QueueHarness />);

    await screen.findByTestId('track-row-chain-a');
    fireEvent.click(screen.getByRole('button', { name: 'Generate MixPlan' }));

    expect(await screen.findByTestId('queue-row-chain-a')).toBeInTheDocument();
    expect(await screen.findByTestId('queue-row-chain-b')).toBeInTheDocument();
    expect(screen.queryByTestId('queue-row-chain-c')).not.toBeInTheDocument();
  });

  it('uses the configured BPM difference tolerance as a hard chain filter', async () => {
    const tracks = [
      createTrack({ trackId: 'configured-a', bpm: 120, url: '/audio/a.mp3', mixability: 0.8 }),
      createTrack({ trackId: 'configured-b', bpm: 125, url: '/audio/b.mp3', mixability: 0.9 }),
    ];
    libraryState = addTracks(emptyLibraryState(), tracks);
    queueState = emptyQueueState();
    mockCatalogTracks(tracks);

    render(<MixPlanApp
      libraryState={libraryState}
      queueState={queueState}
      onAddToQueue={mockOnAddToQueue}
      onRemoveFromQueue={mockOnRemoveFromQueue}
      onReorderQueue={mockOnReorderQueue}
      onSetStarterTrack={mockOnSetStarterTrack}
      onTrackSelect={mockOnTrackSelect}
      userConfig={{ bpmTolerance: 0.02 }}
    />);

    await screen.findByTestId('track-row-configured-a');
    fireEvent.click(screen.getByRole('button', { name: 'Generate MixPlan' }));

    expect(mockOnAddToQueue).toHaveBeenCalledWith('configured-a');
    expect(mockOnAddToQueue).not.toHaveBeenCalledWith('configured-b');
  });

  it('marks selectable tracks correctly (excludes low mixability and wildcards)', async () => {
    render(<MixPlanApp
      libraryState={libraryState}
      queueState={queueState}
      onAddToQueue={mockOnAddToQueue}
      onRemoveFromQueue={mockOnRemoveFromQueue}
      onReorderQueue={mockOnReorderQueue}
      onSetStarterTrack={mockOnSetStarterTrack}
      onTrackSelect={mockOnTrackSelect}
    />);

    await screen.findByTestId('track-row-track-a');
    // Selectable tracks (mixability >= 0.4 and not wildcard)
    expect(screen.getByTestId('track-row-track-a')).toHaveStyle({ opacity: 1 });
    expect(screen.getByTestId('track-row-track-b')).toHaveStyle({ opacity: 1 });
    expect(screen.getByTestId('track-row-track-c')).toHaveStyle({ opacity: 1 });
    expect(screen.getByTestId('track-row-track-d')).toHaveStyle({ opacity: 1 });

    // Unmixable track (below threshold)
    expect(screen.getByTestId('track-row-track-low')).toHaveStyle({ opacity: 0.5 });

    // Wildcard track
    expect(screen.getByTestId('track-row-track-wildcard')).toHaveStyle({ opacity: 0.5 });
    expect(screen.getByTestId('wildcard-badge-track-wildcard')).toBeInTheDocument();
  });

  it('calls onTrackSelect when library track is clicked', async () => {
    render(<MixPlanApp
      libraryState={libraryState}
      queueState={queueState}
      onAddToQueue={mockOnAddToQueue}
      onRemoveFromQueue={mockOnRemoveFromQueue}
      onReorderQueue={mockOnReorderQueue}
      onSetStarterTrack={mockOnSetStarterTrack}
      onTrackSelect={mockOnTrackSelect}
    />);

    await screen.findByTestId('track-row-track-d');
    fireEvent.click(screen.getByTestId('track-row-track-d'));

    expect(mockOnTrackSelect).toHaveBeenCalledWith('track-d');
  });

  it('does not call onTrackSelect for unmixable tracks', async () => {
    render(<MixPlanApp
      libraryState={libraryState}
      queueState={queueState}
      onAddToQueue={mockOnAddToQueue}
      onRemoveFromQueue={mockOnRemoveFromQueue}
      onReorderQueue={mockOnReorderQueue}
      onSetStarterTrack={mockOnSetStarterTrack}
      onTrackSelect={mockOnTrackSelect}
    />);

    await screen.findByTestId('track-row-track-low');
    fireEvent.click(screen.getByTestId('track-row-track-low'));

    expect(mockOnTrackSelect).not.toHaveBeenCalled();
  });

  it('shows loading state in LibraryColumn when loading=true', () => {
    render(<MixPlanApp
      libraryState={libraryState}
      queueState={queueState}
      onAddToQueue={mockOnAddToQueue}
      onRemoveFromQueue={mockOnRemoveFromQueue}
      onReorderQueue={mockOnReorderQueue}
      onSetStarterTrack={mockOnSetStarterTrack}
      onTrackSelect={mockOnTrackSelect}
      loading={true}
    />);

    expect(screen.getByTestId('library-count')).toHaveTextContent('Loading...');
    const skeletons = screen.getAllByTestId('skeleton-row');
    expect(skeletons).toHaveLength(5);
  });

  it('passes correct queue IDs to QueueColumn', async () => {
    // Create queue with different order
    let customQueueState = setStarterTrack(emptyQueueState(), 'track-c');
    customQueueState = addToQueue(customQueueState, 'track-a');
    customQueueState = addToQueue(customQueueState, 'track-b');

    render(<MixPlanApp
      libraryState={libraryState}
      queueState={customQueueState}
      onAddToQueue={mockOnAddToQueue}
      onRemoveFromQueue={mockOnRemoveFromQueue}
      onReorderQueue={mockOnReorderQueue}
      onSetStarterTrack={mockOnSetStarterTrack}
      onTrackSelect={mockOnTrackSelect}
    />);

    await screen.findByTestId('queue-row-track-c');
    // Queue should show track-c as starter (slot 1)
    expect(screen.getByTestId('slot-1')).toHaveTextContent('1★');
    expect(screen.getByTestId('starter-badge-track-c')).toBeInTheDocument();
    expect(screen.getByTestId('slot-2')).toHaveTextContent('2');
    expect(screen.getByTestId('slot-3')).toHaveTextContent('3');
  });

  it('shows empty queue state when queue is empty', () => {
    render(<MixPlanApp
      libraryState={libraryState}
      queueState={emptyQueueState()}
      onAddToQueue={mockOnAddToQueue}
      onRemoveFromQueue={mockOnRemoveFromQueue}
      onReorderQueue={mockOnReorderQueue}
      onSetStarterTrack={mockOnSetStarterTrack}
      onTrackSelect={mockOnTrackSelect}
    />);

    expect(screen.getByTestId('queue-count')).toHaveTextContent('0 tracks');
    expect(screen.getByTestId('queue-empty-state')).toBeInTheDocument();
    expect(screen.getByTestId('empty-title')).toHaveTextContent('Drop tracks here to start your mix');
  });
});