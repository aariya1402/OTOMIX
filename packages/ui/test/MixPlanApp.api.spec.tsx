import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import * as fs from 'node:fs';
import * as path from 'node:path';
import { cleanup, fireEvent, render, screen, waitFor } from '@testing-library/react';
import { MixPlanApp } from '../src/components/MixPlanApp';
import { addTracks, emptyLibraryState } from '../src/state/library';
import { emptyQueueState } from '../src/state/queue';
import { fetchTracks, ingestAudioMetadata } from '../src/api/client';
import { ingestLocal } from '../../adapter/src/ingest/ingest-local';
import { runAnalysisWorkerLocal, runDecodeWorkerLocal, runQcWorkerLocal } from '../../adapter/src/ingest/decode-worker';
import type { AnalysisResult, DecodeResult, FileQcResult } from '../../adapter/src/ingest/decode-worker';
import { decodeAll } from '../../workers/src/decode';
import { analyzeWithEssentia, runFileQcWithEssentia } from '../../workers/src/essentia-browser';
import { hostileWav } from '../../workers/test/qc/hostile-fixtures';
import type { HostileKind } from '../../workers/test/qc/hostile-fixtures';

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
  runDeepAnalysisWorkerLocal: vi.fn().mockResolvedValue({ ok: false, error: { code: 'ANALYSIS_FAILED', message: 'mock deep failure' } }),
}));

const mockedFetchTracks = vi.mocked(fetchTracks);
const mockedIngestAudioMetadata = vi.mocked(ingestAudioMetadata);
const mockedIngestLocal = vi.mocked(ingestLocal);
const mockedRunDecodeWorkerLocal = vi.mocked(runDecodeWorkerLocal);
const mockedRunAnalysisWorkerLocal = vi.mocked(runAnalysisWorkerLocal);
const mockedRunQcWorkerLocal = vi.mocked(runQcWorkerLocal);

const FLAC_FIXTURE = new Uint8Array(
  fs.readFileSync(path.resolve(__dirname, '../../workers/test/fixtures/5s-48khz-stereo.flac'))
);
const CAMELOT = /^([1-9]|1[0-2])[AB]$/;

// jsdom has no Worker: the transport is replaced, the work (decode + Essentia) is real.
function useRealDecodeTransport(): void {
  mockedRunDecodeWorkerLocal.mockImplementation(
    async (bytes, format) => (await decodeAll(bytes, format, 't', 's')) as DecodeResult
  );
}

function useRealAnalysisTransport(gate?: Promise<void>): void {
  mockedRunAnalysisWorkerLocal.mockImplementation(async (pcm, sampleRate) => {
    if (gate) await gate;
    return analyzeWithEssentia(pcm, sampleRate) as AnalysisResult;
  });
}

function useRealQcTransport(): void {
  mockedRunQcWorkerLocal.mockImplementation(
    async (pcm, sampleRate) => runFileQcWithEssentia(pcm, sampleRate) as FileQcResult
  );
}

function createWavFile(kind: HostileKind): File {
  const bytes = hostileWav(kind);
  const file = new File([bytes], `${kind}.wav`, { type: 'audio/wav' });
  const arrayBuffer = new ArrayBuffer(bytes.length);
  new Uint8Array(arrayBuffer).set(bytes);
  Object.defineProperty(file, 'arrayBuffer', { value: () => Promise.resolve(arrayBuffer) });
  return file;
}

function assertNoAudioUpload(fetchSpy: ReturnType<typeof vi.fn<typeof fetch>>): void {
  expect(
    fetchSpy.mock.calls.some(([url, init]) =>
      String(url).includes('/api/v1/ingest') &&
      (init?.body instanceof FormData || init?.body instanceof Blob)
    )
  ).toBe(false);
}

async function selectFlac(file: File): Promise<void> {
  await screen.findByTestId('audio-upload-dropzone');
  fireEvent.change(screen.getByLabelText('Browse audio files'), {
    target: { files: [file] },
  });
}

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

function renderApp(libraryState = emptyLibraryState()): void {
  render(
    <MixPlanApp
      libraryState={libraryState}
      queueState={emptyQueueState()}
      onAddToQueue={() => {}}
      onRemoveFromQueue={() => {}}
      onReorderQueue={() => {}}
      onSetStarterTrack={() => {}}
      onTrackSelect={() => {}}
    />
  );
}

function createFlacFile(): { file: File; bytes: Uint8Array } {
  const bytes = FLAC_FIXTURE;
  const file = new File([bytes], 'new-track.flac', { type: 'audio/flac' });
  const arrayBuffer = new ArrayBuffer(bytes.length);
  new Uint8Array(arrayBuffer).set(bytes);
  Object.defineProperty(file, 'arrayBuffer', {
    value: () => Promise.resolve(arrayBuffer),
  });
  return { file, bytes };
}

describe('MixPlanApp catalog integration', () => {
  beforeEach(() => {
    mockedFetchTracks.mockReset();
    mockedIngestAudioMetadata.mockReset();
    mockedIngestLocal.mockClear();
    mockedRunDecodeWorkerLocal.mockReset();
    mockedRunAnalysisWorkerLocal.mockReset();
    mockedRunQcWorkerLocal.mockReset();
    useRealQcTransport();
  });

  afterEach(() => {
    cleanup();
    vi.unstubAllGlobals();
  });

  it('loads API tracks into the Library column', async () => {
    mockedFetchTracks.mockResolvedValue({
      items: [
        {
          feature_id: 'feature-1',
          tenant_id: 'otomix',
          track_id: 'track-live',
          title: 'Live Track.mp3',
          schema_version: '1.0',
          bpm: 124.5,
          camelot_key: '9A',
          energy_scalar: 0.85,
          energy_stars: 4,
          mixability: 0.87,
          groove_mode: 'straight',
          registry_json: {},
          analyzed_at: '2026-11-29T22:00:49.595Z',
        },
      ],
      next_cursor: null,
    });

    renderApp();

    expect(await screen.findByTestId('track-row-track-live')).toBeInTheDocument();
    expect(screen.getByTestId('title-track-live')).toHaveTextContent('Live Track.mp3');
    expect(screen.getByText('124.5 BPM')).toBeInTheDocument();
    expect(screen.getByTestId('library-count')).toHaveTextContent('1 track');
    expect(mockedFetchTracks).toHaveBeenCalledOnce();
  });

  it('shows the designed empty state when the API returns no tracks', async () => {
    mockedFetchTracks.mockResolvedValue({ items: [], next_cursor: null });

    renderApp();

    expect(await screen.findByTestId('library-empty')).toHaveTextContent('No tracks in library');
  });

  it('decodes locally, analyzes with real Essentia, and syncs only after analysis succeeds', async () => {
    mockedFetchTracks.mockResolvedValue({ items: [], next_cursor: null });
    const fetchSpy = vi.fn<typeof fetch>();
    vi.stubGlobal('fetch', fetchSpy);
    vi.stubGlobal('Audio', ImmediateAudio);
    vi.stubGlobal('URL', TestURL);
    useRealDecodeTransport();
    let releaseAnalysis: () => void = () => {};
    useRealAnalysisTransport(new Promise<void>((resolve) => { releaseAnalysis = resolve; }));
    mockedIngestAudioMetadata.mockResolvedValue({
      track_id: 'server-track',
      title: 'new-track.flac',
      bpm: 1,
      camelot_key: '1A',
      energy: 0.5,
    });
    renderApp();

    const { file, bytes } = createFlacFile();
    await selectFlac(file);

    // (a) the real FLAC is decoded locally, then handed to the analyzer
    await waitFor(() => expect(mockedRunAnalysisWorkerLocal).toHaveBeenCalledOnce());
    expect(mockedIngestLocal).toHaveBeenCalledOnce();
    expect(mockedIngestLocal.mock.calls[0]?.[0]).toMatchObject({
      filename: file.name,
      durationSeconds: 4.25,
    });
    expect(Array.from(mockedIngestLocal.mock.calls[0]?.[0].bytes ?? [])).toEqual(Array.from(bytes));
    const analyzedPcm = mockedRunAnalysisWorkerLocal.mock.calls[0]?.[0];
    expect(analyzedPcm?.length).toBeGreaterThan(44100 * 4);
    expect(mockedRunAnalysisWorkerLocal.mock.calls[0]?.[1]).toBe(44100);

    // The local track is visible while Fast Analysis is still pending.
    const fastRow = await screen.findByTestId(/^track-row-local-/);
    expect(fastRow).toHaveAttribute('data-analysis-stage', 'fast');
    expect(mockedIngestAudioMetadata).not.toHaveBeenCalled();

    releaseAnalysis();
    expect(await screen.findByText(file.name)).toBeInTheDocument();
    await waitFor(() => expect(mockedIngestAudioMetadata).toHaveBeenCalledOnce());

    // (b)(c)(d) real values, not the old mock constants
    const payload = mockedIngestAudioMetadata.mock.calls[0]?.[0];
    expect(payload).toMatchObject({
      filename: file.name,
      title: file.name,
      size_bytes: file.size,
    });
    expect(Number.isFinite(payload?.bpm)).toBe(true);
    expect(payload?.bpm).toBeGreaterThan(0);
    expect(payload?.bpm).not.toBe(120);
    expect(payload?.camelot_key).toMatch(CAMELOT);
    expect(payload?.camelot_key).not.toBe('8');
    expect(Number.isFinite(payload?.energy)).toBe(true);
    expect(payload?.energy).toBeGreaterThanOrEqual(0);
    expect(payload?.energy).toBeLessThanOrEqual(1);
    expect(payload?.energy).not.toBe(4.5);
    expect(Number.isFinite(payload?.t0_seconds)).toBe(true);
    expect(payload?.t0_seconds).toBeGreaterThanOrEqual(0);
    expect(typeof payload?.has_kick).toBe('boolean');
    expect(mockedRunAnalysisWorkerLocal.mock.invocationCallOrder[0]).toBeLessThan(
      mockedIngestAudioMetadata.mock.invocationCallOrder[0] ?? 0
    );

    // The library row shows the analyzed values instead of the placeholders.
    expect(await screen.findByTestId(/^bpm-local-/)).toHaveTextContent(`${payload?.bpm.toFixed(1)} BPM`);
    expect(screen.getByTestId(/^key-local-/)).toHaveTextContent(payload?.camelot_key ?? 'missing');
    expect(screen.queryByRole('alert')).not.toBeInTheDocument();

    // KI-A8/KI-A9: analyzed tracks are selectable and visibly partial instead of showing 0%.
    const row = screen.getByTestId(/^track-row-local-/);
    expect(row).toHaveClass('selectable');
    expect(row).not.toHaveClass('unmixable');
    expect(row).toHaveAttribute('draggable', 'true');
    expect(screen.getByTestId(/^mixability-partial-local-/)).toBeInTheDocument();
    expect(screen.getByTestId(/^energy-partial-local-/)).toBeInTheDocument();
    expect(screen.queryByText('0%')).not.toBeInTheDocument();

    // (a) File QC ran on the decoded 44.1 kHz PCM and the clean FLAC carries no QC badge
    expect(mockedRunQcWorkerLocal).toHaveBeenCalledOnce();
    expect(mockedRunQcWorkerLocal.mock.calls[0]?.[1]).toBe(44100);
    expect(screen.queryByTestId(/^qc-badge-/)).not.toBeInTheDocument();
    // (g) audio bytes never reach /api/v1/ingest
    assertNoAudioUpload(fetchSpy);
    expect(mockedFetchTracks).toHaveBeenCalledOnce();
  }, 30000);

  it('keeps the local track and surfaces a separate sync error when metadata sync fails', async () => {
    mockedFetchTracks.mockResolvedValue({ items: [], next_cursor: null });
    const fetchSpy = vi.fn<typeof fetch>();
    vi.stubGlobal('fetch', fetchSpy);
    vi.stubGlobal('Audio', ImmediateAudio);
    vi.stubGlobal('URL', TestURL);
    useRealDecodeTransport();
    useRealAnalysisTransport();
    mockedIngestAudioMetadata.mockRejectedValue(new Error('Metadata ingest failed: HTTP 503'));
    renderApp();

    const { file } = createFlacFile();
    await selectFlac(file);

    // (f) sync error is its own alert, distinct from decode/analysis errors
    expect(await screen.findByTestId('sync-error')).toHaveTextContent('HTTP 503');
    expect(screen.queryByTestId('analysis-error')).not.toBeInTheDocument();
    expect(screen.getByText(file.name)).toBeInTheDocument();
    const syncedPayload = mockedIngestAudioMetadata.mock.calls[0]?.[0];
    expect(screen.getByTestId(/^bpm-local-/)).toHaveTextContent(`${syncedPayload?.bpm.toFixed(1)} BPM`);
    expect(screen.getByTestId(/^key-local-/)).toHaveTextContent(syncedPayload?.camelot_key ?? 'missing');
    assertNoAudioUpload(fetchSpy);
  }, 30000);

  it('keeps the local track but does not sync when fast analysis fails', async () => {
    mockedFetchTracks.mockResolvedValue({ items: [], next_cursor: null });
    const fetchSpy = vi.fn<typeof fetch>();
    vi.stubGlobal('fetch', fetchSpy);
    vi.stubGlobal('Audio', ImmediateAudio);
    vi.stubGlobal('URL', TestURL);
    useRealDecodeTransport();
    mockedRunAnalysisWorkerLocal.mockResolvedValue({
      ok: false,
      error: { code: 'ANALYSIS_FAILED', message: 'Essentia returned no usable tempo' },
    });
    renderApp();

    const { file } = createFlacFile();
    await selectFlac(file);

    expect(await screen.findByTestId('analysis-error')).toHaveTextContent('ANALYSIS_FAILED');
    expect(screen.queryByTestId('sync-error')).not.toBeInTheDocument();
    expect(screen.getByText(file.name)).toBeInTheDocument();
    expect(screen.getByTestId(/^track-row-local-/)).toHaveAttribute('data-analysis-stage', 'fast');
    expect(mockedIngestAudioMetadata).not.toHaveBeenCalled();
    assertNoAudioUpload(fetchSpy);
  }, 30000);

  it('does not sync analysis values that violate the metadata contract', async () => {
    mockedFetchTracks.mockResolvedValue({ items: [], next_cursor: null });
    vi.stubGlobal('fetch', vi.fn<typeof fetch>());
    vi.stubGlobal('Audio', ImmediateAudio);
    vi.stubGlobal('URL', TestURL);
    useRealDecodeTransport();
    mockedRunAnalysisWorkerLocal.mockResolvedValue({
      ok: true,
      value: { bpm: 128, camelotKey: '13A', energy: 0.5, T0Beats: 0, hasKick: false },
    });
    renderApp();

    const { file } = createFlacFile();
    await selectFlac(file);

    expect(await screen.findByTestId('analysis-error')).toHaveTextContent('outside the metadata contract');
    expect(mockedIngestAudioMetadata).not.toHaveBeenCalled();
  }, 30000);


  it.each([
    ['discontinuity', 'DISCONTINUITY_DETECTED'],
    ['truePeakReject', 'TRUE_PEAK_EXCEEDED'],
  ] as const)('keeps a QC-flagged %s file in the library with a warning', async (kind, code) => {
    mockedFetchTracks.mockResolvedValue({ items: [], next_cursor: null });
    const fetchSpy = vi.fn<typeof fetch>();
    vi.stubGlobal('fetch', fetchSpy);
    vi.stubGlobal('Audio', ImmediateAudio);
    vi.stubGlobal('URL', TestURL);
    useRealDecodeTransport();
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
    mockedIngestAudioMetadata.mockResolvedValue({
      track_id: 'server-track',
      title: `${kind}.wav`,
      bpm: 128,
      camelot_key: '8A',
      energy: 0.5,
    });
    renderApp();

    const file = createWavFile(kind);
    await selectFlac(file);

    const row = await screen.findByTestId(/^track-row-local-/);
    expect(row).toBeInTheDocument();
    const status = await screen.findByTestId(/^qc-status-local-/);
    expect(status).toHaveAttribute('aria-label', 'QC warning');
    expect(status).toHaveAttribute('title', expect.stringContaining(code));
    expect(await screen.findByTestId(/^qc-badge-local-/)).toBeInTheDocument();
    expect(screen.queryByRole('alert')).not.toBeInTheDocument();
    expect(mockedRunQcWorkerLocal).toHaveBeenCalledOnce();
    await waitFor(() => expect(mockedRunAnalysisWorkerLocal).toHaveBeenCalledOnce());
    // (d) no audio bytes reach /api/v1/ingest
    assertNoAudioUpload(fetchSpy);
  }, 30000);

  it('keeps a click-flagged file as a local track with a visible QC badge (not rejected)', async () => {
    mockedFetchTracks.mockResolvedValue({ items: [], next_cursor: null });
    const fetchSpy = vi.fn<typeof fetch>();
    vi.stubGlobal('fetch', fetchSpy);
    vi.stubGlobal('Audio', ImmediateAudio);
    vi.stubGlobal('URL', TestURL);
    useRealDecodeTransport();
    useRealAnalysisTransport();
    mockedIngestAudioMetadata.mockResolvedValue({
      track_id: 'server-track',
      title: 'clicks.wav',
      bpm: 1,
      camelot_key: '1A',
      energy: 0.5,
    });
    renderApp();

    const file = createWavFile('clicks');
    await selectFlac(file);

    // (e) the flagged track is added, carries the QC marker, and still goes on to analysis
    const badge = await screen.findByTestId(/^qc-badge-local-/);
    expect(badge).toHaveAttribute('title', expect.stringContaining('CLICK_DETECTED'));
    const status = await screen.findByTestId(/^qc-status-local-/);
    expect(status).toHaveTextContent('⚠️');
    expect(status).toHaveAttribute('aria-label', 'QC warning');
    expect(status).toHaveAttribute('title', expect.stringContaining('CLICK_DETECTED'));
    expect(screen.getByText(file.name)).toBeInTheDocument();
    await waitFor(() => expect(mockedRunAnalysisWorkerLocal).toHaveBeenCalledOnce());
    expect(screen.queryByText(/INVALID_ARGUMENT/)).not.toBeInTheDocument();
    // the QC marker survives the analysis update of the track
    await waitFor(() => expect(screen.getByTestId(/^qc-badge-local-/)).toBeInTheDocument());
    assertNoAudioUpload(fetchSpy);
  }, 30000);

  it('shows decode errors and does not add a track when local decoding fails', async () => {
    mockedFetchTracks.mockResolvedValue({ items: [], next_cursor: null });
    const fetchSpy = vi.fn<typeof fetch>();
    vi.stubGlobal('fetch', fetchSpy);
    vi.stubGlobal('Audio', ImmediateAudio);
    vi.stubGlobal('URL', TestURL);
    mockedRunDecodeWorkerLocal.mockResolvedValue({
      ok: false,
      error: 'OOM',
      message: 'decoder ran out of memory',
    });
    renderApp();

    const { file } = createFlacFile();
    await screen.findByTestId('audio-upload-dropzone');
    fireEvent.change(screen.getByLabelText('Browse audio files'), {
      target: { files: [file] },
    });

    expect(await screen.findByRole('alert')).toHaveTextContent(
      'OOM: decoder ran out of memory'
    );
    expect(mockedIngestLocal).toHaveBeenCalledOnce();
    expect(screen.queryByText(file.name)).not.toBeInTheDocument();
    expect(mockedRunAnalysisWorkerLocal).not.toHaveBeenCalled();
    expect(mockedIngestAudioMetadata).not.toHaveBeenCalled();
    assertNoAudioUpload(fetchSpy);
  });

  it('shows an error when the API request fails', async () => {
    mockedFetchTracks.mockRejectedValue(new Error('HTTP 503 Service Unavailable'));
    const staleLibraryState = addTracks(emptyLibraryState(), [{
      trackId: 'stale-track',
      title: 'Stale Track.mp3',
      bpm: 120,
      camelotKey: '8A',
      energyStars: 3,
      mixability: 0.75,
      isWildcard: false,
      T0Beats: 0,
      hasKick: false,
    }]);

    renderApp(staleLibraryState);

    expect(await screen.findByRole('alert')).toHaveTextContent('HTTP 503 Service Unavailable');
    expect(screen.getByTestId('library-count')).toHaveTextContent('0 tracks');
    expect(screen.queryByTestId('track-row-stale-track')).not.toBeInTheDocument();
  });
});
