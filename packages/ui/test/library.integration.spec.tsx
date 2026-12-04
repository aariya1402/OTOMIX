import { describe, expect, it } from 'vitest';
import { render, screen } from '@testing-library/react';
import { LibraryColumn } from '../src/components/LibraryColumn';

describe('LibraryColumn integration', () => {
  const mockTracks = [
    {
      trackId: 'track-1',
      title: 'First Track.mp3',
      bpm: 120,
      camelotKey: '8A',
      energyStars: 3,
      mixability: 0.8,
      grooveMode: 'straight',
      registryJson: { grid: { t0_seconds: 0.5, bpm_seed: 120, grooveMode: 'straight' } },
      analyzedAt: '2026-11-27T00:00:00Z',
      isWildcard: false,
      T0Beats: 1,
      hasKick: true,
    },
    {
      trackId: 'track-2',
      title: 'Second Track.mp3',
      bpm: 124,
      camelotKey: '9A',
      energyStars: 4,
      mixability: 0.9,
      grooveMode: 'straight',
      registryJson: { grid: { t0_seconds: 1.0, bpm_seed: 124, grooveMode: 'straight' } },
      analyzedAt: '2026-11-27T00:00:00Z',
      isWildcard: false,
      T0Beats: 2,
      hasKick: false,
    },
  ];

  it('renders tracks passed as props', () => {
    render(
      <LibraryColumn
        tracks={mockTracks}
        loading={false}
        selectableIds={['track-1', 'track-2']}
        onTrackClick={() => {}}
      />
    );

    expect(screen.getByText('120.0 BPM')).toBeInTheDocument();
    expect(screen.getByText('124.0 BPM')).toBeInTheDocument();
    expect(screen.getByTestId('title-track-1')).toHaveTextContent('First Track.mp3');
    expect(screen.getByText('8A')).toBeInTheDocument();
    expect(screen.getByText('9A')).toBeInTheDocument();
  });
});