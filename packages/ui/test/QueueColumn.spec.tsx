// OTOMIX §4.9 · Queue Column Component Tests (P08-T02-S01-M02)

import { describe, it, expect, beforeEach, vi, afterEach } from 'vitest';
import { render, screen, fireEvent, cleanup } from '@testing-library/react';
import { QueueColumn } from '../src/components/QueueColumn';
import type { LibraryTrack } from '../src/state/library';
import { DEFAULT_MIXPLAN_FILTERS } from '../src/state/mixplan-selection';
import type { MixPlanFilterState } from '../src/state/mixplan-selection';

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

describe('QueueColumn (P08-T02-S01-M02)', () => {
  const mockOnAddToQueue = vi.fn();
  const mockOnRemoveFromQueue = vi.fn();
  const mockOnReorderQueue = vi.fn();
  const mockOnSetStarterTrack = vi.fn();
  const mockOnMixPlanFiltersChange = vi.fn();

  const libraryTracks = {
    'track-a': createTrack({ trackId: 'track-a', bpm: 128.0, camelotKey: '8A', energyStars: 3, mixability: 0.8 }),
    'track-b': createTrack({ trackId: 'track-b', bpm: 124.5, camelotKey: '9A', energyStars: 4, mixability: 0.9 }),
    'track-c': createTrack({ trackId: 'track-c', bpm: 130.0, camelotKey: '7B', energyStars: 2, mixability: 0.7 }),
    'track-d': createTrack({ trackId: 'track-d', bpm: 126.0, camelotKey: '8B', energyStars: 5, mixability: 0.95 })
  };

  beforeEach(() => {
    vi.clearAllMocks();
  });

  afterEach(() => {
    cleanup();
  });

  it('renders empty state with drop zone when queue is empty', () => {
    render(<QueueColumn
      queueIds={[]}
      libraryTracks={libraryTracks}
      onAddToQueue={mockOnAddToQueue}
      onRemoveFromQueue={mockOnRemoveFromQueue}
      onReorderQueue={mockOnReorderQueue}
      onSetStarterTrack={mockOnSetStarterTrack}
    />);

    expect(screen.getByTestId('queue-title')).toHaveTextContent('Queue');
    expect(screen.getByTestId('queue-count')).toHaveTextContent('0 tracks');
    expect(screen.getByTestId('queue-empty-state')).toBeInTheDocument();
    expect(screen.getByTestId('empty-title')).toHaveTextContent('Drop tracks here to start your mix');
    expect(screen.getByTestId('empty-subtitle')).toHaveTextContent('Drag tracks from the library to build your queue');
  });

  it.each([{ queueIds: [] }, { queueIds: ['track-a'] }])(
    'shows controlled MixPlan filters above Generate with queue %j',
    ({ queueIds }) => {
    const filters: MixPlanFilterState = { ...DEFAULT_MIXPLAN_FILTERS };
    render(<QueueColumn
      queueIds={queueIds}
      libraryTracks={libraryTracks}
      onAddToQueue={mockOnAddToQueue}
      onRemoveFromQueue={mockOnRemoveFromQueue}
      onReorderQueue={mockOnReorderQueue}
      onSetStarterTrack={mockOnSetStarterTrack}
      mixPlanFilters={filters}
      onMixPlanFiltersChange={mockOnMixPlanFiltersChange}
      onGenerateMixPlan={vi.fn()}
    />);

    expect(screen.getByTestId('mixplan-filters')).toBeInTheDocument();
    expect(screen.getByLabelText('Track count')).toHaveValue(10);
    expect(screen.getByLabelText('Minimum BPM')).toHaveValue('120');
    expect(screen.getByLabelText('Maximum BPM')).toHaveValue('140');
    expect(screen.getByLabelText('BPM difference tolerance')).toHaveValue('10');
      expect(screen.getByTestId('mixplan-filters').compareDocumentPosition(
        screen.getByRole('button', { name: 'Generate MixPlan' })
      ) & Node.DOCUMENT_POSITION_FOLLOWING).toBeTruthy();

      fireEvent.click(screen.getByRole('button', { name: 'Decrease track count' }));
      expect(mockOnMixPlanFiltersChange).toHaveBeenCalledWith({ ...filters, trackCount: 9 });
    }
  );

  it('keeps BPM slider directions intuitive and clamps crossing handles', () => {
    const filters: MixPlanFilterState = { ...DEFAULT_MIXPLAN_FILTERS };
    render(<QueueColumn
      queueIds={[]}
      libraryTracks={libraryTracks}
      onAddToQueue={mockOnAddToQueue}
      onRemoveFromQueue={mockOnRemoveFromQueue}
      onReorderQueue={mockOnReorderQueue}
      onSetStarterTrack={mockOnSetStarterTrack}
      mixPlanFilters={filters}
      onMixPlanFiltersChange={mockOnMixPlanFiltersChange}
      onGenerateMixPlan={vi.fn()}
    />);

    fireEvent.change(screen.getByLabelText('Minimum BPM'), { target: { value: '130' } });
    expect(mockOnMixPlanFiltersChange).toHaveBeenLastCalledWith({ ...filters, minBpm: 130 });
    fireEvent.change(screen.getByLabelText('Minimum BPM'), { target: { value: '150' } });
    expect(mockOnMixPlanFiltersChange).toHaveBeenLastCalledWith({ ...filters, minBpm: 139 });

    fireEvent.change(screen.getByLabelText('Maximum BPM'), { target: { value: '150' } });
    expect(mockOnMixPlanFiltersChange).toHaveBeenLastCalledWith({ ...filters, maxBpm: 150 });
    fireEvent.change(screen.getByLabelText('Maximum BPM'), { target: { value: '100' } });
    expect(mockOnMixPlanFiltersChange).toHaveBeenLastCalledWith({ ...filters, maxBpm: 121 });
  });

  it('renders queue with tracks when not empty', () => {
    render(<QueueColumn
      queueIds={['track-a', 'track-b']}
      libraryTracks={libraryTracks}
      onAddToQueue={mockOnAddToQueue}
      onRemoveFromQueue={mockOnRemoveFromQueue}
      onReorderQueue={mockOnReorderQueue}
      onSetStarterTrack={mockOnSetStarterTrack}
    />);

    expect(screen.getByTestId('queue-count')).toHaveTextContent('2 tracks');
    expect(screen.getByTestId('queue-row-track-a')).toBeInTheDocument();
    expect(screen.getByTestId('queue-row-track-b')).toBeInTheDocument();
    expect(screen.queryByTestId('queue-empty-state')).not.toBeInTheDocument();
  });

  it('shows starter badge on slot 1 (index 0)', () => {
    render(<QueueColumn
      queueIds={['track-a', 'track-b']}
      libraryTracks={libraryTracks}
      onAddToQueue={mockOnAddToQueue}
      onRemoveFromQueue={mockOnRemoveFromQueue}
      onReorderQueue={mockOnReorderQueue}
      onSetStarterTrack={mockOnSetStarterTrack}
    />);

    expect(screen.getByTestId('slot-1')).toHaveTextContent('1★');
    expect(screen.getByTestId('starter-badge-track-a')).toBeInTheDocument();
    expect(screen.getByTestId('slot-2')).toHaveTextContent('2');
    expect(screen.queryByTestId('starter-badge-track-b')).not.toBeInTheDocument();
  });

  it('shows track info (BPM, Key, Energy, Mixability) for each row', () => {
    render(<QueueColumn
      queueIds={['track-a', 'track-b']}
      libraryTracks={libraryTracks}
      onAddToQueue={mockOnAddToQueue}
      onRemoveFromQueue={mockOnRemoveFromQueue}
      onReorderQueue={mockOnReorderQueue}
      onSetStarterTrack={mockOnSetStarterTrack}
    />);

    // Track A
    expect(screen.getByTestId('queue-bpm-track-a')).toHaveTextContent('128.0 BPM');
    expect(screen.getByTestId('queue-key-track-a')).toHaveTextContent('8A');
    expect(screen.getByTestId('queue-energy-track-a')).toHaveTextContent('★★★☆☆');
    expect(screen.getByTestId('queue-mixability-track-a')).toHaveTextContent('80%');

    // Track B
    expect(screen.getByTestId('queue-bpm-track-b')).toHaveTextContent('124.5 BPM');
    expect(screen.getByTestId('queue-key-track-b')).toHaveTextContent('9A');
    expect(screen.getByTestId('queue-energy-track-b')).toHaveTextContent('★★★★☆');
    expect(screen.getByTestId('queue-mixability-track-b')).toHaveTextContent('90%');
  });

  it('shows lock icon for starter track and action buttons for others', () => {
    render(<QueueColumn
      queueIds={['track-a', 'track-b']}
      libraryTracks={libraryTracks}
      onAddToQueue={mockOnAddToQueue}
      onRemoveFromQueue={mockOnRemoveFromQueue}
      onReorderQueue={mockOnReorderQueue}
      onSetStarterTrack={mockOnSetStarterTrack}
    />);

    // Starter track (track-a) shows lock
    expect(screen.getByTestId('starter-locked-track-a')).toBeInTheDocument();
    expect(screen.queryByTestId('set-starter-track-a')).not.toBeInTheDocument();
    expect(screen.queryByTestId('remove-track-a')).not.toBeInTheDocument();

    // Non-starter track (track-b) shows action buttons
    expect(screen.getByTestId('set-starter-track-b')).toBeInTheDocument();
    expect(screen.getByTestId('remove-track-b')).toBeInTheDocument();
    expect(screen.queryByTestId('starter-locked-track-b')).not.toBeInTheDocument();
  });

  it('calls onRemoveFromQueue when remove button is clicked', () => {
    render(<QueueColumn
      queueIds={['track-a', 'track-b']}
      libraryTracks={libraryTracks}
      onAddToQueue={mockOnAddToQueue}
      onRemoveFromQueue={mockOnRemoveFromQueue}
      onReorderQueue={mockOnReorderQueue}
      onSetStarterTrack={mockOnSetStarterTrack}
    />);

    fireEvent.click(screen.getByTestId('remove-track-b'));

    expect(mockOnRemoveFromQueue).toHaveBeenCalledWith('track-b');
    expect(mockOnRemoveFromQueue).toHaveBeenCalledTimes(1);
  });

  it('calls onSetStarterTrack when set starter button is clicked', () => {
    render(<QueueColumn
      queueIds={['track-a', 'track-b']}
      libraryTracks={libraryTracks}
      onAddToQueue={mockOnAddToQueue}
      onRemoveFromQueue={mockOnRemoveFromQueue}
      onReorderQueue={mockOnReorderQueue}
      onSetStarterTrack={mockOnSetStarterTrack}
    />);

    fireEvent.click(screen.getByTestId('set-starter-track-b'));

    expect(mockOnSetStarterTrack).toHaveBeenCalledWith('track-b');
    expect(mockOnSetStarterTrack).toHaveBeenCalledTimes(1);
  });

  it('calls onAddToQueue when track is dropped from library', () => {
    render(<QueueColumn
      queueIds={['track-a']}
      libraryTracks={libraryTracks}
      onAddToQueue={mockOnAddToQueue}
      onRemoveFromQueue={mockOnRemoveFromQueue}
      onReorderQueue={mockOnReorderQueue}
      onSetStarterTrack={mockOnSetStarterTrack}
    />);

    const dropEvent = new DragEvent('drop', {
      dataTransfer: new DataTransfer()
    });
    dropEvent.dataTransfer.setData('text/plain', 'track-b');

    fireEvent.drop(screen.getByTestId('queue-rows'), dropEvent);

    expect(mockOnAddToQueue).toHaveBeenCalledWith('track-b');
  });

  it('accepts a Library track dropped directly onto a queued row', () => {
    render(<QueueColumn
      queueIds={['track-a']}
      libraryTracks={libraryTracks}
      onAddToQueue={mockOnAddToQueue}
      onRemoveFromQueue={mockOnRemoveFromQueue}
      onReorderQueue={mockOnReorderQueue}
      onSetStarterTrack={mockOnSetStarterTrack}
    />);

    const dataTransfer = new DataTransfer();
    dataTransfer.setData('text/plain', 'track-b');
    fireEvent.drop(screen.getByTestId('queue-row-track-a'), { dataTransfer });

    expect(mockOnAddToQueue).toHaveBeenCalledWith('track-b');
    expect(mockOnReorderQueue).not.toHaveBeenCalled();
  });

  it('does not add duplicate tracks when dropped', () => {
    render(<QueueColumn
      queueIds={['track-a', 'track-b']}
      libraryTracks={libraryTracks}
      onAddToQueue={mockOnAddToQueue}
      onRemoveFromQueue={mockOnRemoveFromQueue}
      onReorderQueue={mockOnReorderQueue}
      onSetStarterTrack={mockOnSetStarterTrack}
    />);

    const dropEvent = new DragEvent('drop', {
      dataTransfer: new DataTransfer()
    });
    dropEvent.dataTransfer.setData('text/plain', 'track-a'); // Already in queue

    fireEvent.drop(screen.getByTestId('queue-rows'), dropEvent);

    expect(mockOnAddToQueue).not.toHaveBeenCalled();
  });

  it('calls onReorderQueue when track is dragged and dropped to new position', () => {
    render(<QueueColumn
      queueIds={['track-a', 'track-b', 'track-c']}
      libraryTracks={libraryTracks}
      onAddToQueue={mockOnAddToQueue}
      onRemoveFromQueue={mockOnRemoveFromQueue}
      onReorderQueue={mockOnReorderQueue}
      onSetStarterTrack={mockOnSetStarterTrack}
    />);

    // Simulate drag start on track-b (index 1)
    const dragStartEvent = new DragEvent('dragstart', {
      dataTransfer: new DataTransfer()
    });
    dragStartEvent.dataTransfer.setData('text/plain', 'track-b');
    fireEvent.dragStart(screen.getByTestId('queue-row-track-b'), dragStartEvent);

    // Simulate drop on track-c position (index 2)
    const dropEvent = new DragEvent('drop', {
      dataTransfer: new DataTransfer()
    });
    dropEvent.dataTransfer.setData('text/plain', 'track-b');
    fireEvent.drop(screen.getByTestId('queue-row-track-c'), dropEvent);

    expect(mockOnReorderQueue).toHaveBeenCalledWith(1, 2);
  });

  it('does not allow reordering starter track (index 0)', () => {
    render(<QueueColumn
      queueIds={['track-a', 'track-b', 'track-c']}
      libraryTracks={libraryTracks}
      onAddToQueue={mockOnAddToQueue}
      onRemoveFromQueue={mockOnRemoveFromQueue}
      onReorderQueue={mockOnReorderQueue}
      onSetStarterTrack={mockOnSetStarterTrack}
    />);

    // Try to drag starter track (track-a at index 0)
    const dragStartEvent = new DragEvent('dragstart', {
      dataTransfer: new DataTransfer()
    });
    dragStartEvent.dataTransfer.setData('text/plain', 'track-a');
    fireEvent.dragStart(screen.getByTestId('queue-row-track-a'), dragStartEvent);

    // Try to drop at index 1
    const dropEvent = new DragEvent('drop', {
      dataTransfer: new DataTransfer()
    });
    dropEvent.dataTransfer.setData('text/plain', 'track-a');
    fireEvent.drop(screen.getByTestId('queue-row-track-b'), dropEvent);

    expect(mockOnReorderQueue).not.toHaveBeenCalled();
  });

  it('does not allow dropping onto starter track position (index 0)', () => {
    render(<QueueColumn
      queueIds={['track-a', 'track-b', 'track-c']}
      libraryTracks={libraryTracks}
      onAddToQueue={mockOnAddToQueue}
      onRemoveFromQueue={mockOnRemoveFromQueue}
      onReorderQueue={mockOnReorderQueue}
      onSetStarterTrack={mockOnSetStarterTrack}
    />);

    // Drag track-b (index 1)
    const dragStartEvent = new DragEvent('dragstart', {
      dataTransfer: new DataTransfer()
    });
    dragStartEvent.dataTransfer.setData('text/plain', 'track-b');
    fireEvent.dragStart(screen.getByTestId('queue-row-track-b'), dragStartEvent);

    // Try to drop onto starter track (track-a at index 0)
    const dropEvent = new DragEvent('drop', {
      dataTransfer: new DataTransfer()
    });
    dropEvent.dataTransfer.setData('text/plain', 'track-b');
    fireEvent.drop(screen.getByTestId('queue-row-track-a'), dropEvent);

    expect(mockOnReorderQueue).not.toHaveBeenCalled();
  });

  describe('export format selector', () => {
    const playable = { 'track-a': createTrack({ trackId: 'track-a', url: '/audio/a.mp3' }) };
    const base = {
      queueIds: ['track-a'],
      libraryTracks: playable,
      onAddToQueue: mockOnAddToQueue,
      onRemoveFromQueue: mockOnRemoveFromQueue,
      onReorderQueue: mockOnReorderQueue,
      onSetStarterTrack: mockOnSetStarterTrack,
      onExportMix: vi.fn(async () => {}),
    };

    it('(f) lists WAV, FLAC and MP3 as selectable, none disabled', () => {
      render(<QueueColumn {...base} onExportFormatChange={vi.fn()} />);
      const options = Array.from((screen.getByLabelText('Export format') as HTMLSelectElement).options);

      expect(options.map((option) => [option.value, option.disabled])).toEqual([
        ['wav', false],
        ['flac', false],
        ['mp3', false],
      ]);
      expect(options[2]!.textContent).toBe('MP3');
      expect(options[2]!.textContent).not.toContain('unavailable');
    });

    it('(f) selecting MP3 changes the format', () => {
      const onExportFormatChange = vi.fn();
      render(<QueueColumn {...base} onExportFormatChange={onExportFormatChange} />);
      const select = screen.getByLabelText('Export format');

      fireEvent.change(select, { target: { value: 'mp3' } });
      expect(onExportFormatChange).toHaveBeenCalledWith('mp3');

      fireEvent.change(select, { target: { value: 'flac' } });
      expect(onExportFormatChange).toHaveBeenLastCalledWith('flac');
    });

    it('shows the export stage and locks the selector while exporting', () => {
      const onCancelExport = vi.fn();
      render(
        <QueueColumn
          {...base}
          onExportFormatChange={vi.fn()}
          isExporting
          exportStage="rendering"
          exportProgress={40}
          exportElapsedMs={61_000}
          onCancelExport={onCancelExport}
        />
      );

      expect(document.querySelector('.export-stage')).toHaveTextContent('Rendering mix...');
      expect(screen.getByTestId('export-progress')).toHaveTextContent('Export Progress: 40%');
      expect((screen.getByLabelText('Export progress') as HTMLProgressElement).value).toBe(40);
      expect(screen.getByTestId('export-elapsed')).toHaveTextContent('Elapsed: 1:01');
      expect(screen.getByText('The file appears empty until the export completes. This is normal.')).toBeInTheDocument();
      expect(screen.getByRole('button', { name: 'Cancel export' })).toBeEnabled();
      expect(screen.getByLabelText('Export format')).toBeDisabled();
      expect(screen.getByRole('button', { name: /Exporting/ })).toBeDisabled();
    });

    it('keeps loading and pre-encoder progress indeterminate, then displays encoder progress', () => {
      const { rerender } = render(
        <QueueColumn {...base} isExporting exportStage="loading" exportProgress={null} />
      );
      expect(screen.getByLabelText('Export progress')).not.toHaveAttribute('value');
      expect(screen.getByTestId('export-progress')).not.toHaveTextContent('0%');

      rerender(<QueueColumn {...base} isExporting exportStage="encoding" exportProgress={null} />);
      expect(screen.getByLabelText('Export progress')).not.toHaveAttribute('value');

      rerender(<QueueColumn {...base} isExporting exportStage="encoding" exportProgress={40} />);
      expect(screen.getByLabelText('Export progress')).toHaveValue(40);
      expect(screen.getByTestId('export-progress')).toHaveTextContent('Export Progress: 40%');
    });

    it('shows Cancel during loading and encoding, but not while saving', () => {
      const onCancelExport = vi.fn();
      const { rerender } = render(
        <QueueColumn {...base} isExporting exportStage="loading" onCancelExport={onCancelExport} />
      );
      fireEvent.click(screen.getByRole('button', { name: 'Cancel export' }));
      expect(onCancelExport).toHaveBeenCalledOnce();

      rerender(<QueueColumn {...base} isExporting exportStage="encoding" onCancelExport={onCancelExport} />);
      expect(screen.getByRole('button', { name: 'Cancel export' })).toBeInTheDocument();

      rerender(<QueueColumn {...base} isExporting exportStage="saving" onCancelExport={onCancelExport} />);
      expect(screen.queryByRole('button', { name: 'Cancel export' })).not.toBeInTheDocument();
    });

    it('keeps the cancelled stage visible after the export button is re-enabled', () => {
      render(<QueueColumn {...base} exportStage="cancelled" />);
      expect(document.querySelector('.export-stage')).toHaveTextContent('Export cancelled');
      expect(screen.queryByTestId('export-progress')).not.toBeInTheDocument();
      expect(screen.getByRole('button', { name: 'Export Mix' })).toBeEnabled();
    });

    it('hides the export progress bar when idle', () => {
      render(<QueueColumn {...base} onExportFormatChange={vi.fn()} exportProgress={0} />);
      expect(screen.queryByTestId('export-progress')).not.toBeInTheDocument();
    });
  });

  describe('preview controls (P08-T06-S01-M01)', () => {
    const base = {
      libraryTracks: {
        'track-a': createTrack({ trackId: 'track-a', localUrl: 'blob:a' }),
        'track-b': createTrack({ trackId: 'track-b', localUrl: 'blob:b' }),
      },
      onAddToQueue: mockOnAddToQueue,
      onRemoveFromQueue: mockOnRemoveFromQueue,
      onReorderQueue: mockOnReorderQueue,
      onSetStarterTrack: mockOnSetStarterTrack,
    };

    it('enables Play Mix for local-first tracks that only have a blob URL', () => {
      const onPlayMix = vi.fn(async () => {});
      render(<QueueColumn {...base} queueIds={['track-a', 'track-b']} onPlayMix={onPlayMix} />);
      const button = screen.getByRole('button', { name: 'Play Mix' });
      expect(button).toBeEnabled();
      fireEvent.click(button);
      expect(onPlayMix).toHaveBeenCalledOnce();
    });

    it('disables mix actions when a queued track has no audio source', () => {
      const tracksWithoutAudio = {
        'track-a': createTrack({ trackId: 'track-a' }),
        'track-b': createTrack({ trackId: 'track-b' }),
      };
      render(
        <QueueColumn
          {...base}
          libraryTracks={tracksWithoutAudio}
          queueIds={['track-a', 'track-b']}
          onPlayMix={vi.fn(async () => {})}
          onExportMix={vi.fn(async () => {})}
        />
      );

      expect(screen.getByRole('button', { name: 'Play Mix' })).toBeDisabled();
      expect(screen.getByRole('button', { name: 'Export Mix' })).toBeDisabled();
    });

    it('(f) shows a degraded marker only while a preview is running without the AudioWorklet', () => {
      const { rerender } = render(<QueueColumn {...base} queueIds={['track-a']} isPreviewing previewDegraded />);
      expect(screen.getByTestId('preview-degraded')).toHaveTextContent(/chop windows skipped/);

      rerender(<QueueColumn {...base} queueIds={['track-a']} isPreviewing previewDegraded={false} />);
      expect(screen.queryByTestId('preview-degraded')).toBeNull();

      rerender(<QueueColumn {...base} queueIds={['track-a']} previewDegraded />);
      expect(screen.queryByTestId('preview-degraded')).toBeNull();
    });

    it('keeps Stop available while a preview is still preparing', () => {
      const { rerender } = render(<QueueColumn {...base} queueIds={['track-a']} onStopAudio={vi.fn()} />);
      expect(document.querySelector('.stop-audio')).toBeDisabled();
      rerender(<QueueColumn {...base} queueIds={['track-a']} onStopAudio={vi.fn()} isPreviewing />);
      expect(document.querySelector('.stop-audio')).toBeEnabled();
    });
  });
});