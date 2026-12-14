// OTOMIX §4.9 · Library Column Component Tests (P08-T02-S01-M01)

import { describe, it, expect, beforeEach, vi, afterEach } from 'vitest';
import { render, screen, fireEvent, waitFor, cleanup } from '@testing-library/react';
import { LibraryColumn } from '../src/components/LibraryColumn';
import type { LibraryTrack } from '../src/state/library';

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
  analysisStage: 'fast',
  ...overrides
});

describe('LibraryColumn (P08-T02-S01-M01)', () => {
  const mockOnTrackClick = vi.fn();

  beforeEach(() => {
    vi.clearAllMocks();
  });

  afterEach(() => {
    cleanup();
  });

  it('renders skeleton placeholders when loading=true', () => {
    render(<LibraryColumn tracks={[]} loading={true} selectableIds={[]} onTrackClick={mockOnTrackClick} />);

    expect(screen.getByTestId('library-title')).toHaveTextContent('Library');
    expect(screen.getByTestId('library-count')).toHaveTextContent('Loading...');

    const skeletons = screen.getAllByTestId('skeleton-row');
    expect(skeletons).toHaveLength(5);
  });

  it('renders 3 loaded rows with all five attributes when loading=false', () => {
    const tracks = [
      createTrack({ trackId: 'track-a', bpm: 128.0, camelotKey: '8A', energyStars: 3, mixability: 0.8 }),
      createTrack({ trackId: 'track-b', bpm: 124.5, camelotKey: '9A', energyStars: 4, mixability: 0.9 }),
      createTrack({ trackId: 'track-c', bpm: 130.0, camelotKey: '7B', energyStars: 2, mixability: 0.7 })
    ];

    render(<LibraryColumn tracks={tracks} loading={false} selectableIds={['track-a', 'track-b', 'track-c']} onTrackClick={mockOnTrackClick} />);

    expect(screen.getByTestId('library-title')).toHaveTextContent('Library');
    expect(screen.getByTestId('library-count')).toHaveTextContent('3 tracks');

    // Check track-a
    expect(screen.getByTestId('title-track-a')).toHaveTextContent('Track 1');
    expect(screen.getByTestId('bpm-track-a')).toHaveTextContent('128.0 BPM');
    expect(screen.getByTestId('key-track-a')).toHaveTextContent('8A');
    expect(screen.getByTestId('energy-track-a')).toHaveTextContent('★★★☆☆');
    expect(screen.getByTestId('mixability-track-a')).toHaveTextContent('80%');
    expect(screen.getByTestId('qc-status-track-a')).toHaveTextContent('❌');
    expect(screen.getByTestId('qc-status-track-a')).toHaveAttribute('aria-label', 'QC not checked');

    // Check track-b
    expect(screen.getByTestId('bpm-track-b')).toHaveTextContent('124.5 BPM');
    expect(screen.getByTestId('key-track-b')).toHaveTextContent('9A');
    expect(screen.getByTestId('energy-track-b')).toHaveTextContent('★★★★☆');
    expect(screen.getByTestId('mixability-track-b')).toHaveTextContent('90%');

    // Check track-c
    expect(screen.getByTestId('bpm-track-c')).toHaveTextContent('130.0 BPM');
    expect(screen.getByTestId('key-track-c')).toHaveTextContent('7B');
    expect(screen.getByTestId('energy-track-c')).toHaveTextContent('★★☆☆☆');
    expect(screen.getByTestId('mixability-track-c')).toHaveTextContent('70%');
  });

  it('shows analysis progress and calls the deep-analysis action', () => {
    const track = createTrack({ localUrl: 'blob:track-1' });
    const onReAnalyzeTrack = vi.fn().mockResolvedValue(undefined);
    const props = {
      tracks: [track],
      loading: false,
      selectableIds: ['track-1'],
      onTrackClick: mockOnTrackClick,
      onReAnalyzeTrack,
    };
    const { rerender } = render(
      <LibraryColumn {...props} analyzingTrackIds={new Set(['track-1'])} />
    );

    const actions = screen.getByTestId('track-actions-track-1');
    const progress = screen.getByTestId('analysis-progress-track-1');
    const analyzeButton = screen.getByTestId('deep-analyze-track-1');
    expect(progress).toHaveAttribute(
      'aria-label',
      'Analyzing Track 1'
    );
    expect(analyzeButton).toBeDisabled();
    expect(actions).toContainElement(progress);
    expect(actions).toContainElement(analyzeButton);
    expect(actions).toContainElement(screen.getByTestId('play-track-1'));

    rerender(<LibraryColumn {...props} />);
    expect(screen.queryByTestId('analysis-progress-track-1')).not.toBeInTheDocument();
    fireEvent.click(screen.getByRole('button', { name: 'Deep Analyze Track 1' }));
    expect(onReAnalyzeTrack).toHaveBeenCalledWith('track-1');
    expect(mockOnTrackClick).not.toHaveBeenCalled();
  });

  it('enables Deep Analyze when a server audio URL is available', () => {
    const track = createTrack({ trackId: 'server-audio', url: '/audio/server-audio.wav' });
    const onReAnalyzeTrack = vi.fn().mockResolvedValue(undefined);
    render(
      <LibraryColumn
        tracks={[track]}
        loading={false}
        selectableIds={['server-audio']}
        onTrackClick={mockOnTrackClick}
        onReAnalyzeTrack={onReAnalyzeTrack}
      />
    );

    const analyzeButton = screen.getByTestId('deep-analyze-server-audio');
    expect(analyzeButton).toBeEnabled();
    fireEvent.click(analyzeButton);
    expect(onReAnalyzeTrack).toHaveBeenCalledWith('server-audio');
  });

  it('shows deep-analysis status separately from QC status', () => {
    const tracks = [
      createTrack({
        trackId: 'deep-complete',
        analysisStage: 'deep',
        deepAnalysis: {
          bpm: 128,
          camelotKey: '8A',
          energy: 0.6,
          T0Beats: 0,
          hasKick: true,
          beatTicks: [0],
          segments: [],
          kickPositions: [0],
          downbeatPositions: [0],
          phaseOffset: null,
        },
      }),
      createTrack({ trackId: 'deep-running' }),
      createTrack({ trackId: 'deep-missing' }),
    ];

    render(
      <LibraryColumn
        tracks={tracks}
        loading={false}
        selectableIds={tracks.map((track) => track.trackId)}
        onTrackClick={mockOnTrackClick}
        analyzingTrackIds={new Set(['deep-running'])}
      />
    );

    expect(screen.getByTestId('deep-analysis-status-deep-complete')).toHaveTextContent('✓');
    expect(screen.getByTestId('deep-analysis-status-deep-complete')).toHaveAttribute(
      'aria-label',
      'Deep analysis complete'
    );
    expect(screen.getByTestId('deep-analysis-status-deep-running')).toHaveTextContent('⏳');
    expect(screen.getByTestId('deep-analysis-status-deep-running')).toHaveAttribute(
      'aria-label',
      'Deep analysis in progress'
    );
    expect(screen.getByTestId('deep-analysis-status-deep-missing')).toHaveTextContent('✗');
    expect(screen.getByTestId('deep-analysis-status-deep-missing')).toHaveAttribute(
      'aria-label',
      'Deep analysis not complete'
    );
  });

  it('explains missing audio and exposes the re-pick action', () => {
    const track = createTrack({ trackId: 'server-track', title: 'Server Track' });
    const onRepickFile = vi.fn();
    render(
      <LibraryColumn
        tracks={[track]}
        loading={false}
        selectableIds={['server-track']}
        onTrackClick={mockOnTrackClick}
        onReAnalyzeTrack={vi.fn().mockResolvedValue(undefined)}
        onRepickFile={onRepickFile}
      />
    );

    const analyzeButton = screen.getByTestId('deep-analyze-server-track');
    expect(analyzeButton).toBeDisabled();
    expect(analyzeButton).toHaveAttribute(
      'title',
      'No local audio source — re-pick file to enable deep analysis'
    );
    expect(analyzeButton).toHaveAttribute(
      'aria-label',
      'Deep Analyze Server Track unavailable: No local audio source — re-pick file to enable deep analysis'
    );

    fireEvent.click(screen.getByRole('button', { name: 'Re-pick file for Server Track' }));
    expect(onRepickFile).toHaveBeenCalledWith('server-track');
  });

  it('shows empty state when no tracks and not loading', () => {
    render(<LibraryColumn tracks={[]} loading={false} selectableIds={[]} onTrackClick={mockOnTrackClick} />);

    expect(screen.getByTestId('library-empty')).toHaveTextContent('No tracks in library');
  });

  it('marks unmixable tracks (below threshold) with reduced opacity', () => {
    const tracks = [
      createTrack({ trackId: 'selectable', mixability: 0.5 }),
      createTrack({ trackId: 'unmixable', mixability: 0.39 })
    ];

    render(<LibraryColumn tracks={tracks} loading={false} selectableIds={['selectable']} onTrackClick={mockOnTrackClick} />);

    const selectableRow = screen.getByTestId('track-row-selectable');
    const unmixableRow = screen.getByTestId('track-row-unmixable');

    expect(selectableRow).toHaveStyle({ opacity: 1 });
    expect(unmixableRow).toHaveStyle({ opacity: 0.5 });
  });

  it('shows wildcard badge for wildcard tracks', () => {
    const tracks = [
      createTrack({ trackId: 'normal', isWildcard: false }),
      createTrack({ trackId: 'wildcard', isWildcard: true })
    ];

    render(<LibraryColumn tracks={tracks} loading={false} selectableIds={['normal', 'wildcard']} onTrackClick={mockOnTrackClick} />);

    expect(screen.getByTestId('wildcard-badge-wildcard')).toHaveTextContent('Wildcard');
    expect(screen.queryByTestId('wildcard-badge-normal')).not.toBeInTheDocument();
  });

  it('renders the icon and accessible status for every QC state', () => {
    const tracks = [
      createTrack({ trackId: 'pending', qcStatus: 'pending' }),
      createTrack({ trackId: 'clean', qcStatus: 'clean' }),
      createTrack({ trackId: 'warning', qcStatus: 'warning', qcIssueCodes: ['CLICK_DETECTED'] }),
      createTrack({ trackId: 'rejected', qcStatus: 'rejected', qcIssueCodes: ['DISCONTINUITY_DETECTED'] }),
      createTrack({ trackId: 'not-checked', qcStatus: 'not-checked' }),
    ];
    render(
      <LibraryColumn
        tracks={tracks}
        loading={false}
        selectableIds={tracks.map((track) => track.trackId)}
        onTrackClick={mockOnTrackClick}
      />
    );

    expect(screen.getByTestId('qc-status-pending')).toHaveTextContent('⏳');
    expect(screen.getByTestId('qc-status-pending')).toHaveAttribute('aria-label', 'QC pending');
    expect(screen.getByTestId('qc-status-clean')).toHaveTextContent('✅');
    expect(screen.getByTestId('qc-status-clean')).toHaveAttribute('aria-label', 'QC passed');
    expect(screen.getByTestId('qc-status-warning')).toHaveTextContent('⚠️');
    expect(screen.getByTestId('qc-status-warning')).toHaveAttribute('title', 'QC: CLICK_DETECTED');
    expect(screen.getByTestId('qc-status-rejected')).toHaveTextContent('❌');
    expect(screen.getByTestId('qc-status-rejected')).toHaveAttribute('title', 'QC: DISCONTINUITY_DETECTED');
    expect(screen.getByTestId('qc-status-not-checked')).toHaveTextContent('❌');
    expect(screen.getByTestId('qc-status-not-checked')).toHaveAttribute('aria-label', 'QC not checked');
  });

  it('shows QC progress only while tracks remain pending QC', () => {
    const tracks = [createTrack({ qcStatus: 'pending' })];
    const { rerender } = render(
      <LibraryColumn
        tracks={tracks}
        loading={false}
        selectableIds={['track-1']}
        onTrackClick={mockOnTrackClick}
        qcProgress={{ completed: 3, total: 10 }}
      />
    );

    expect(screen.getByTestId('qc-progress')).toHaveTextContent('QC Progress: 3 / 10 completed');
    expect((screen.getByLabelText('QC progress') as HTMLProgressElement).value).toBe(3);

    rerender(
      <LibraryColumn
        tracks={[createTrack({ qcStatus: 'clean' })]}
        loading={false}
        selectableIds={['track-1']}
        onTrackClick={mockOnTrackClick}
        qcProgress={{ completed: 10, total: 10 }}
      />
    );
    expect(screen.queryByTestId('qc-progress')).not.toBeInTheDocument();
  });

  it('calls onTrackClick when a track row is clicked', () => {
    const tracks = [createTrack({ trackId: 'track-a' })];

    render(<LibraryColumn tracks={tracks} loading={false} selectableIds={['track-a']} onTrackClick={mockOnTrackClick} />);

    fireEvent.click(screen.getByTestId('track-row-track-a'));

    expect(mockOnTrackClick).toHaveBeenCalledWith('track-a');
  });

  it('sorts tracks by BPM and key', () => {
    const tracks = [
      createTrack({ trackId: 'track-a', title: 'Alpha', bpm: 128, camelotKey: '8A' }),
      createTrack({ trackId: 'track-b', title: 'Beta', bpm: 124, camelotKey: '9A' }),
      createTrack({ trackId: 'track-c', title: 'Gamma', bpm: 130, camelotKey: '7B' }),
    ];
    render(<LibraryColumn tracks={tracks} loading={false} selectableIds={tracks.map(track => track.trackId)} onTrackClick={mockOnTrackClick} />);

    fireEvent.change(screen.getByRole('combobox', { name: 'Sort tracks' }), { target: { value: 'bpm' } });
    expect(screen.getAllByTestId(/track-row-/).map(row => row.getAttribute('data-testid'))).toEqual([
      'track-row-track-b',
      'track-row-track-a',
      'track-row-track-c',
    ]);

    fireEvent.change(screen.getByRole('combobox', { name: 'Sort tracks' }), { target: { value: 'key' } });
    expect(screen.getAllByTestId(/track-row-/).map(row => row.getAttribute('data-testid'))).toEqual([
      'track-row-track-c',
      'track-row-track-a',
      'track-row-track-b',
    ]);
  });

  it('plays tracks with an uploaded URL and can drag selectable tracks', async () => {
    const tracks = [createTrack({ trackId: 'track-a', url: '/audio/otomix/123e4567-e89b-42d3-a456-426614174000.mp3' })];
    const onPlayTrack = vi.fn().mockResolvedValue(undefined);
    render(
      <LibraryColumn
        tracks={tracks}
        loading={false}
        selectableIds={['track-a']}
        onTrackClick={mockOnTrackClick}
        onPlayTrack={onPlayTrack}
      />
    );

    fireEvent.click(screen.getByRole('button', { name: 'Play Track 1' }));
    expect(onPlayTrack).toHaveBeenCalledWith(tracks[0]);
    await waitFor(() => expect(screen.getByRole('button', { name: 'Pause Track 1' })).toHaveAttribute('aria-pressed', 'true'));
    expect(mockOnTrackClick).not.toHaveBeenCalled();

    const dataTransfer = new DataTransfer();
    fireEvent.dragStart(screen.getByTestId('track-row-track-a'), { dataTransfer });
    expect(dataTransfer.getData('text/plain')).toBe('track-a');
  });

  it('does not keep a finished track marked as playing when playback state is controlled externally', async () => {
    let finishPlayback: (() => void) | undefined;
    const onPlayTrack = vi.fn(
      () => new Promise<void>((resolve) => {
        finishPlayback = resolve;
      })
    );
    render(
      <LibraryColumn
        tracks={[createTrack({ url: '/audio/otomix/123e4567-e89b-42d3-a456-426614174000.mp3' })]}
        loading={false}
        selectableIds={['track-1']}
        onTrackClick={mockOnTrackClick}
        onPlayTrack={onPlayTrack}
        currentTrackId={null}
      />
    );

    fireEvent.click(screen.getByRole('button', { name: 'Play Track 1' }));
    finishPlayback?.();

    await waitFor(() => {
      expect(screen.getByRole('button', { name: 'Play Track 1' })).toHaveAttribute('aria-pressed', 'false');
    });
  });

  it('accepts MP3, WAV, and FLAC from the picker and dropzone', async () => {
    const onUploadFiles = vi.fn().mockResolvedValue(undefined);
    render(
      <LibraryColumn
        tracks={[]}
        loading={false}
        selectableIds={[]}
        onTrackClick={mockOnTrackClick}
        onUploadFiles={onUploadFiles}
      />
    );

    const uploadInput = screen.getByLabelText('Browse audio files');
    expect(uploadInput).toHaveAttribute(
      'accept',
      '.mp3,.wav,.flac,audio/mpeg,audio/wav,audio/flac,audio/x-flac'
    );
    expect(uploadInput).toHaveAttribute('id', 'library-upload-input');
    expect(uploadInput).toHaveAttribute('name', 'library-upload');

    const dataTransfer = new DataTransfer();
    const files = [
      new File([new Uint8Array([0x49, 0x44, 0x33])], 'first.mp3', { type: 'audio/mpeg' }),
      new File([new Uint8Array([0x52, 0x49, 0x46, 0x46])], 'second.wav', { type: 'audio/wav' }),
      new File([new Uint8Array([0x66, 0x4c, 0x61, 0x43])], 'third.flac', { type: 'audio/flac' }),
    ];
    Object.defineProperty(dataTransfer, 'files', { value: files });
    fireEvent.drop(screen.getByTestId('audio-upload-dropzone'), { dataTransfer });

    await waitFor(() => expect(onUploadFiles).toHaveBeenCalledWith(files));
  });

  it('does not call onTrackClick for unmixable tracks when clicked', () => {
    const tracks = [
      createTrack({ trackId: 'selectable', mixability: 0.5 }),
      createTrack({ trackId: 'unmixable', mixability: 0.39 })
    ];

    render(<LibraryColumn tracks={tracks} loading={false} selectableIds={['selectable']} onTrackClick={mockOnTrackClick} />);

    fireEvent.click(screen.getByTestId('track-row-unmixable'));

    expect(mockOnTrackClick).not.toHaveBeenCalled();
  });
});