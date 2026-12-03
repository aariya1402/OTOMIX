import { beforeEach, describe, expect, it, vi } from 'vitest';
import { fireEvent, render, screen, waitFor } from '@testing-library/react';
import { MixPlanApp } from '../src/components/MixPlanApp';
import { addTracks, emptyLibraryState } from '../src/state/library';
import { emptyQueueState } from '../src/state/queue';
import { fetchTracks, uploadAudioFile } from '../src/api/client';

vi.mock('../src/api/client', () => ({
  fetchTracks: vi.fn(),
  uploadAudioFile: vi.fn(),
}));

const mockedFetchTracks = vi.mocked(fetchTracks);
const mockedUploadAudioFile = vi.mocked(uploadAudioFile);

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
    mockedUploadAudioFile.mockReset();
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

  it('refreshes the catalog after an audio file is uploaded', async () => {
    mockedFetchTracks.mockResolvedValue({ items: [], next_cursor: null });
    mockedUploadAudioFile.mockResolvedValue(undefined);
    renderApp();

    const file = new File([new Uint8Array([0x49, 0x44, 0x33])], 'new-track.mp3', {
      type: 'audio/mpeg',
    });
    await screen.findByTestId('audio-upload-dropzone');
    fireEvent.change(screen.getByLabelText('Browse audio files'), {
      target: { files: [file] },
    });

    await waitFor(() => expect(mockedUploadAudioFile).toHaveBeenCalledWith(file));
    await waitFor(() => expect(mockedFetchTracks).toHaveBeenCalledTimes(2));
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
