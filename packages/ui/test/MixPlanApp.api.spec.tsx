import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { cleanup, fireEvent, render, screen, waitFor } from '@testing-library/react';
import { MixPlanApp } from '../src/components/MixPlanApp';
import { addTracks, emptyLibraryState } from '../src/state/library';
import { emptyQueueState } from '../src/state/queue';
import { fetchTracks, ingestAudioMetadata } from '../src/api/client';

vi.mock('../src/api/client', () => ({
  fetchTracks: vi.fn(),
  ingestAudioMetadata: vi.fn(),
}));

const mockedFetchTracks = vi.mocked(fetchTracks);
const mockedIngestAudioMetadata = vi.mocked(ingestAudioMetadata);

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

describe('MixPlanApp catalog integration', () => {
  beforeEach(() => {
    mockedFetchTracks.mockReset();
    mockedIngestAudioMetadata.mockReset();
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

  it('keeps the selected audio local and syncs JSON metadata', async () => {
    mockedFetchTracks.mockResolvedValue({ items: [], next_cursor: null });
    mockedIngestAudioMetadata.mockResolvedValue({
      track_id: 'metadata-track',
      title: 'new-track.flac',
      bpm: 128,
      camelot_key: '8A',
      energy: 0.6,
    });
    vi.stubGlobal('Audio', ImmediateAudio);
    vi.stubGlobal('URL', TestURL);
    renderApp();

    const file = new File([new Uint8Array([0x66, 0x4c, 0x61, 0x43])], 'new-track.flac', {
      type: 'audio/flac',
    });
    await screen.findByTestId('audio-upload-dropzone');
    fireEvent.change(screen.getByLabelText('Browse audio files'), {
      target: { files: [file] },
    });

    expect(await screen.findByText('new-track.flac')).toBeInTheDocument();
    await waitFor(() => expect(mockedIngestAudioMetadata).toHaveBeenCalledOnce());

    const payload = mockedIngestAudioMetadata.mock.calls[0]?.[0];
    expect(payload).toEqual(expect.objectContaining({
      filename: file.name,
      duration_ms: 4250,
      size_bytes: file.size,
      title: file.name,
      energy: 0.6,
    }));
    expect(payload?.bpm).toBeGreaterThanOrEqual(100);
    expect(payload?.bpm).toBeLessThanOrEqual(150);
    expect(payload?.camelot_key).toMatch(/^(?:1[0-2]|[1-9])[AB]$/);
    expect(mockedFetchTracks).toHaveBeenCalledOnce();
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
