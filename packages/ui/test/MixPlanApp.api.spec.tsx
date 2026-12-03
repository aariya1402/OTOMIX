import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { cleanup, fireEvent, render, screen, waitFor } from '@testing-library/react';
import { MixPlanApp } from '../src/components/MixPlanApp';
import { addTracks, emptyLibraryState } from '../src/state/library';
import { emptyQueueState } from '../src/state/queue';
import { fetchTracks, ingestAudioMetadata } from '../src/api/client';
import { ingestLocal } from '../../adapter/src/ingest/ingest-local';
import { runDecodeWorkerLocal } from '../../adapter/src/ingest/decode-worker';
import type { DecodeResult } from '../../adapter/src/ingest/decode-worker';

vi.mock('../src/api/client', () => ({
  fetchTracks: vi.fn(),
  ingestAudioMetadata: vi.fn(),
}));

vi.mock('../../adapter/src/ingest/ingest-local', async (importOriginal) => {
  const actual = await importOriginal<typeof import('../../adapter/src/ingest/ingest-local')>();
  return { ...actual, ingestLocal: vi.fn(actual.ingestLocal) };
});

vi.mock('../../adapter/src/ingest/decode-worker', () => ({
  runDecodeWorkerLocal: vi.fn(),
}));

const mockedFetchTracks = vi.mocked(fetchTracks);
const mockedIngestAudioMetadata = vi.mocked(ingestAudioMetadata);
const mockedIngestLocal = vi.mocked(ingestLocal);
const mockedRunDecodeWorkerLocal = vi.mocked(runDecodeWorkerLocal);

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
  const bytes = new Uint8Array([0x66, 0x4c, 0x61, 0x43]);
  const file = new File([bytes], 'new-track.flac', { type: 'audio/flac' });
  const arrayBuffer = new ArrayBuffer(bytes.length);
  new Uint8Array(arrayBuffer).set(bytes);
  Object.defineProperty(file, 'arrayBuffer', {
    value: () => Promise.resolve(arrayBuffer),
  });
  return { file, bytes };
}

const successfulDecode: DecodeResult = {
  ok: true,
  value: {
    pcm: new Float32Array(44100),
    sampleRate: 44100,
    sha256: 'a'.repeat(64),
  },
};

describe('MixPlanApp catalog integration', () => {
  beforeEach(() => {
    mockedFetchTracks.mockReset();
    mockedIngestAudioMetadata.mockReset();
    mockedIngestLocal.mockClear();
    mockedRunDecodeWorkerLocal.mockReset();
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

  it('decodes the selected audio locally before adding it without server sync', async () => {
    mockedFetchTracks.mockResolvedValue({ items: [], next_cursor: null });
    const fetchSpy = vi.fn<typeof fetch>();
    vi.stubGlobal('fetch', fetchSpy);
    vi.stubGlobal('Audio', ImmediateAudio);
    vi.stubGlobal('URL', TestURL);
    let finishDecode: ((result: DecodeResult) => void) | undefined;
    mockedRunDecodeWorkerLocal.mockImplementation(
      () => new Promise((resolve) => {
        finishDecode = resolve;
      })
    );
    renderApp();

    const { file, bytes } = createFlacFile();
    await screen.findByTestId('audio-upload-dropzone');
    fireEvent.change(screen.getByLabelText('Browse audio files'), {
      target: { files: [file] },
    });

    await waitFor(() => expect(mockedRunDecodeWorkerLocal).toHaveBeenCalledOnce());
    expect(mockedIngestLocal).toHaveBeenCalledOnce();
    expect(mockedIngestLocal.mock.calls[0]?.[0]).toMatchObject({
      filename: file.name,
      durationSeconds: 4.25,
    });
    expect(Array.from(mockedIngestLocal.mock.calls[0]?.[0].bytes ?? [])).toEqual(Array.from(bytes));
    expect(screen.queryByText(file.name)).not.toBeInTheDocument();

    if (!finishDecode) throw new Error('Decode worker was not started');
    finishDecode(successfulDecode);

    expect(await screen.findByText(file.name)).toBeInTheDocument();
    expect(mockedIngestAudioMetadata).not.toHaveBeenCalled();
    expect(
      fetchSpy.mock.calls.some(([url, init]) =>
        String(url).includes('/api/v1/ingest') &&
        (init?.body instanceof FormData || init?.body instanceof Blob)
      )
    ).toBe(false);
    expect(mockedFetchTracks).toHaveBeenCalledOnce();
  });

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
    expect(mockedIngestAudioMetadata).not.toHaveBeenCalled();
    expect(
      fetchSpy.mock.calls.some(([url, init]) =>
        String(url).includes('/api/v1/ingest') &&
        (init?.body instanceof FormData || init?.body instanceof Blob)
      )
    ).toBe(false);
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
    }]);

    renderApp(staleLibraryState);

    expect(await screen.findByRole('alert')).toHaveTextContent('HTTP 503 Service Unavailable');
    expect(screen.getByTestId('library-count')).toHaveTextContent('0 tracks');
    expect(screen.queryByTestId('track-row-stale-track')).not.toBeInTheDocument();
  });
});
