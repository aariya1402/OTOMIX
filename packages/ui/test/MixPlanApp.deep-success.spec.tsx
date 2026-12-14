import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import * as fs from 'node:fs';
import * as path from 'node:path';
import { cleanup, fireEvent, render, screen, waitFor } from '@testing-library/react';
import { MixPlanApp } from '../src/components/MixPlanApp';
import { emptyLibraryState } from '../src/state/library';
import { emptyQueueState } from '../src/state/queue';
import { fetchTracks, ingestAudioMetadata } from '../src/api/client';
import { ingestLocal } from '../../adapter/src/ingest/ingest-local';
import {
  runAnalysisWorkerLocal,
  runDecodeWorkerLocal,
  runDeepAnalysisWorkerLocal,
  runQcWorkerLocal,
} from '../../adapter/src/ingest/decode-worker';
import type { AnalysisResult, DecodeResult, FileQcResult } from '../../adapter/src/ingest/decode-worker';

const persistenceMocks = vi.hoisted(() => ({
  findTrackByContentHash: vi.fn().mockResolvedValue(undefined),
  persistAnalyzed: vi.fn(),
  persistFetchedTrack: vi.fn().mockResolvedValue(true),
  persistTrackAnalysis: vi.fn(),
}));

vi.mock('../src/storage/usePersistentLibrary', () => ({
  usePersistentLibrary: () => ({
    hydrating: false,
    needsFileIds: new Set(),
    serverTrackIds: new Set(),
    findTrackByContentHash: persistenceMocks.findTrackByContentHash,
    persistAnalyzed: persistenceMocks.persistAnalyzed,
    persistFetchedTrack: persistenceMocks.persistFetchedTrack,
    persistTrackAnalysis: persistenceMocks.persistTrackAnalysis,
    restoreAccess: vi.fn(),
    attachPickedFile: vi.fn(),
    markersFor: () => [],
  }),
}));

vi.mock('../src/api/client', () => ({
  fetchAudioBlob: vi.fn(),
  fetchTrackByHash: vi.fn().mockResolvedValue(null),
  fetchTracks: vi.fn(),
  ingestAudioMetadata: vi.fn(),
}));

vi.mock('../../adapter/src/ingest/ingest-local', async (importOriginal) => {
  const actual = await importOriginal<typeof import('../../adapter/src/ingest/ingest-local')>();
  return { ...actual, ingestLocal: vi.fn(actual.ingestLocal) };
});

vi.mock('../../adapter/src/ingest/decode-worker', () => ({
  runDecodeWorkerLocal: vi.fn(),
  runAnalysisWorkerLocal: vi.fn(),
  runQcWorkerLocal: vi.fn(),
  runDeepAnalysisWorkerLocal: vi.fn(),
}));

const mockedFetchTracks = vi.mocked(fetchTracks);
const mockedIngestAudioMetadata = vi.mocked(ingestAudioMetadata);
const mockedIngestLocal = vi.mocked(ingestLocal);
const mockedRunDecodeWorkerLocal = vi.mocked(runDecodeWorkerLocal);
const mockedRunAnalysisWorkerLocal = vi.mocked(runAnalysisWorkerLocal);
const mockedRunQcWorkerLocal = vi.mocked(runQcWorkerLocal);
const mockedRunDeepAnalysisWorkerLocal = vi.mocked(runDeepAnalysisWorkerLocal);

const FLAC_FIXTURE = new Uint8Array(
  fs.readFileSync(path.resolve(__dirname, '../../workers/test/fixtures/5s-48khz-stereo.flac'))
);

class ImmediateAudio extends EventTarget {
  readonly duration = 4.25;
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
  static override createObjectURL(_object: Blob | MediaSource): string {
    return 'blob:local-track';
  }

  static override revokeObjectURL(_url: string): void {}
}

function renderApp(): void {
  render(
    <MixPlanApp
      libraryState={emptyLibraryState()}
      queueState={emptyQueueState()}
      onAddToQueue={() => {}}
      onRemoveFromQueue={() => {}}
      onReorderQueue={() => {}}
      onSetStarterTrack={() => {}}
      onTrackSelect={() => {}}
    />
  );
}

async function uploadFile(): Promise<File> {
  await screen.findByTestId('audio-upload-dropzone');
  const file = new File([FLAC_FIXTURE], 'deep-success.flac', { type: 'audio/flac' });
  const arrayBuffer = new ArrayBuffer(FLAC_FIXTURE.length);
  new Uint8Array(arrayBuffer).set(FLAC_FIXTURE);
  Object.defineProperty(file, 'arrayBuffer', {
    value: () => Promise.resolve(arrayBuffer),
  });
  fireEvent.change(screen.getByLabelText('Browse audio files'), {
    target: { files: [file] },
  });
  return file;
}

describe('MixPlanApp deep analysis persistence', () => {
  beforeEach(() => {
    mockedFetchTracks.mockReset();
    mockedFetchTracks.mockResolvedValue({ items: [], next_cursor: null });
    mockedIngestAudioMetadata.mockReset();
    mockedIngestAudioMetadata.mockResolvedValue({
      track_id: 'server-track',
      title: 'deep-success.flac',
      bpm: 128,
      camelot_key: '8A',
      energy: 0.5,
    });
    mockedIngestLocal.mockClear();
    mockedRunDecodeWorkerLocal.mockReset();
    mockedRunDecodeWorkerLocal.mockResolvedValue({
      ok: true,
      value: {
        pcm: new Float32Array(44100 * 4),
        sampleRate: 44100,
        sha256: 'deep-success-sha',
      },
    } as DecodeResult);
    mockedRunAnalysisWorkerLocal.mockReset();
    mockedRunAnalysisWorkerLocal.mockResolvedValue({
      ok: true,
      value: {
        bpm: 128,
        camelotKey: '8A',
        energy: 0.5,
        T0Beats: 0,
        hasKick: true,
      },
    } as AnalysisResult);
    mockedRunQcWorkerLocal.mockReset();
    mockedRunQcWorkerLocal.mockResolvedValue({
      ok: true,
      value: { issues: [] },
    } as FileQcResult);
    mockedRunDeepAnalysisWorkerLocal.mockReset();
    persistenceMocks.persistAnalyzed.mockReset();
    persistenceMocks.persistAnalyzed.mockResolvedValue(true);
    persistenceMocks.persistTrackAnalysis.mockReset();
  });

  afterEach(() => {
    cleanup();
    vi.unstubAllGlobals();
  });

  it('marks and persists the track as deep after deep analysis succeeds', async () => {
    vi.stubGlobal('fetch', vi.fn<typeof fetch>());
    vi.stubGlobal('Audio', ImmediateAudio);
    vi.stubGlobal('URL', TestURL);
    persistenceMocks.persistTrackAnalysis.mockResolvedValue(true);
    let releaseDeep: ((result: Awaited<ReturnType<typeof runDeepAnalysisWorkerLocal>>) => void) | undefined;
    mockedRunDeepAnalysisWorkerLocal.mockImplementation(() => new Promise((resolve) => {
      releaseDeep = resolve;
    }));

    renderApp();
    await uploadFile();

    const row = await screen.findByTestId(/^track-row-local-/);
    expect(row).toHaveAttribute('data-analysis-stage', 'fast');
    await waitFor(() => expect(mockedRunDeepAnalysisWorkerLocal).toHaveBeenCalledOnce());
    expect(persistenceMocks.persistTrackAnalysis).not.toHaveBeenCalled();

    releaseDeep?.({
      ok: true,
      value: {
        beatTicks: [1, 2],
        kickPositions: [1],
        phaseOffset: 0.012,
        segments: [],
        bpm: 128,
        camelotKey: '8A',
        energy: 0.5,
        T0Beats: 0,
        hasKick: true,
      },
    });

    await waitFor(() => expect(persistenceMocks.persistTrackAnalysis).toHaveBeenCalledOnce());
    const updatedTrack = persistenceMocks.persistTrackAnalysis.mock.calls[0]?.[0];
    expect(updatedTrack).toMatchObject({
      analysisStage: 'deep',
      deepAnalysis: {
        beatTicks: [1, 2],
        kickPositions: [1],
        phaseOffset: 0.012,
        segments: [],
      },
    });
    expect(row).toHaveAttribute('data-analysis-stage', 'deep');
  }, 30000);

  it('re-decodes a local track for manual deep analysis and persists refreshed features', async () => {
    const responseBytes = new ArrayBuffer(FLAC_FIXTURE.length);
    new Uint8Array(responseBytes).set(FLAC_FIXTURE);
    const fetchMock = vi.fn<typeof fetch>().mockResolvedValue({
      ok: true,
      arrayBuffer: () => Promise.resolve(responseBytes),
    } as Response);
    vi.stubGlobal('fetch', fetchMock);
    vi.stubGlobal('Audio', ImmediateAudio);
    vi.stubGlobal('URL', TestURL);
    persistenceMocks.persistTrackAnalysis.mockResolvedValue(true);

    let releaseFast: ((result: AnalysisResult) => void) | undefined;
    mockedRunAnalysisWorkerLocal.mockImplementationOnce(() => new Promise((resolve) => {
      releaseFast = resolve;
    }));
    let releaseManualDeep:
      ((result: Awaited<ReturnType<typeof runDeepAnalysisWorkerLocal>>) => void) | undefined;
    mockedRunDeepAnalysisWorkerLocal
      .mockResolvedValueOnce({
        ok: true,
        value: {
          beatTicks: [1, 2],
          kickPositions: [1],
          phaseOffset: 0.012,
          segments: [],
          bpm: 128,
          camelotKey: '8A',
          energy: 0.5,
          T0Beats: 0,
          hasKick: true,
        },
      })
      .mockImplementationOnce(() => new Promise((resolve) => {
        releaseManualDeep = resolve;
      }));

    renderApp();
    await uploadFile();

    const row = await screen.findByTestId(/^track-row-local-/);
    const trackId = row.getAttribute('data-testid')?.replace('track-row-', '')!;
    const analyzeButton = screen.getByTestId(`deep-analyze-${trackId}`);
    expect(screen.getByTestId(`analysis-progress-${trackId}`)).toBeInTheDocument();
    expect(analyzeButton).toBeDisabled();

    releaseFast?.({
      ok: true,
      value: {
        bpm: 128,
        camelotKey: '8A',
        energy: 0.5,
        T0Beats: 0,
        hasKick: true,
      },
    });
    await waitFor(() => expect(mockedRunDeepAnalysisWorkerLocal).toHaveBeenCalledOnce());
    await waitFor(() => expect(persistenceMocks.persistTrackAnalysis).toHaveBeenCalledOnce());
    await waitFor(() => expect(
      screen.queryByTestId(`analysis-progress-${trackId}`)
    ).not.toBeInTheDocument());
    expect(analyzeButton).toBeEnabled();

    fireEvent.click(analyzeButton);
    await waitFor(() => expect(mockedRunDeepAnalysisWorkerLocal).toHaveBeenCalledTimes(2));
    expect(fetchMock).toHaveBeenCalledWith('blob:local-track');
    expect(mockedRunDecodeWorkerLocal).toHaveBeenCalledTimes(2);
    expect(screen.getByTestId(`analysis-progress-${trackId}`)).toBeInTheDocument();
    expect(analyzeButton).toBeDisabled();

    releaseManualDeep?.({
      ok: true,
      value: {
        beatTicks: [2, 4],
        kickPositions: [2, 4],
        phaseOffset: 0.02,
        segments: [],
        bpm: 130,
        camelotKey: '9A',
        energy: 0.6,
        T0Beats: 2,
        hasKick: true,
      },
    });

    await waitFor(() => expect(persistenceMocks.persistTrackAnalysis).toHaveBeenCalledTimes(2));
    expect(persistenceMocks.persistTrackAnalysis.mock.calls[1]?.[0]).toMatchObject({
      bpm: 130,
      camelotKey: '9A',
      T0Beats: 2,
      deepAnalysis: { kickPositions: [2, 4] },
    });
    expect(screen.getByTestId(`bpm-${trackId}`)).toHaveTextContent('130.0 BPM');
    await waitFor(() => expect(
      screen.queryByTestId(`analysis-progress-${trackId}`)
    ).not.toBeInTheDocument());
    expect(analyzeButton).toBeEnabled();
  }, 30000);

  it('keeps the fast stage and surfaces a storage error when deep persistence fails', async () => {
    vi.stubGlobal('fetch', vi.fn<typeof fetch>());
    vi.stubGlobal('Audio', ImmediateAudio);
    vi.stubGlobal('URL', TestURL);
    persistenceMocks.persistTrackAnalysis.mockResolvedValue(false);
    mockedRunDeepAnalysisWorkerLocal.mockResolvedValue({
      ok: true,
      value: {
        beatTicks: [1, 2],
        kickPositions: [1],
        phaseOffset: 0.012,
        segments: [],
        bpm: 128,
        camelotKey: '8A',
        energy: 0.5,
        T0Beats: 0,
        hasKick: true,
      },
    });

    renderApp();
    await uploadFile();

    await waitFor(() => expect(persistenceMocks.persistTrackAnalysis).toHaveBeenCalledOnce());
    const row = await screen.findByTestId(/^track-row-local-/);
    expect(row).toHaveAttribute('data-analysis-stage', 'fast');
    expect(await screen.findByTestId('storage-error')).toHaveTextContent('Failed to save deep analysis');
  }, 30000);
});
