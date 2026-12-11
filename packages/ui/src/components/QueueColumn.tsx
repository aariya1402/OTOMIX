// OTOMIX §4.9 · Queue Column Component (P08-T02-S01-M02)
//
// Renders the right column queue with drag-and-drop add/reorder
// and an explicit empty state.

import React, { useState, useCallback } from 'react';
import { EXPORT_FORMATS } from '@otomix/core';
import type { ExportFormatId } from '@otomix/core';
import type { LibraryTrack } from '../state/library';
import { isPartial } from '../state/library';
import type { AudioTrackSource, ExportStage } from '../audio/AudioPlayerContext';
import { hasAudioSource } from '../audio/audio-source';

const EXPORT_STAGE_LABELS: Record<ExportStage, string> = {
  loading: 'Loading tracks...',
  rendering: 'Rendering mix...',
  encoding: 'Encoding...',
  saving: 'Saving...',
};

export interface QueueColumnProps {
  readonly queueIds: readonly string[];
  readonly libraryTracks: Readonly<Record<string, LibraryTrack>>;
  readonly onAddToQueue: (trackId: string) => void;
  readonly onRemoveFromQueue: (trackId: string) => void;
  readonly onReorderQueue: (fromIndex: number, toIndex: number) => void;
  readonly onSetStarterTrack: (trackId: string) => void;
  readonly onGenerateMixPlan?: () => void;
  readonly onPlayTrack?: (track: AudioTrackSource) => Promise<void>;
  readonly onStopAudio?: () => void;
  readonly onPlayMix?: () => Promise<void>;
  readonly onExportMix?: () => Promise<void>;
  readonly exportFormat?: ExportFormatId;
  /** When provided, a format selector is shown next to Export Mix. */
  readonly onExportFormatChange?: (format: ExportFormatId) => void;
  readonly exportStage?: ExportStage | null;
  readonly currentTrackId?: string | null;
  readonly isPlayingMix?: boolean;
  readonly isExporting?: boolean;
  /** True while a preview is preparing or playing (keeps Stop available before the first sample). */
  readonly isPreviewing?: boolean;
  /** True when the preview runs without the AudioWorklet DSP (chop windows skipped). */
  readonly previewDegraded?: boolean;
}

function EmptyState({ onDrop, onDragOver }: { readonly onDrop: (e: React.DragEvent) => void; readonly onDragOver: (e: React.DragEvent) => void }): React.ReactElement {
  return (
    <div
      className="queue-empty-state"
      data-testid="queue-empty-state"
      onDrop={onDrop}
      onDragOver={onDragOver}
    >
      <div className="empty-icon" aria-hidden="true">🎵</div>
      <h3 data-testid="empty-title">Drop tracks here to start your mix</h3>
      <p data-testid="empty-subtitle">Drag tracks from the library to build your queue</p>
    </div>
  );
}

function QueueRow({
  track,
  index,
  isStarter,
  onDragStart,
  onDragOver,
  onDrop,
  onDragEnd,
  onRemove,
  onSetAsStarter,
  onPlayTrack,
  onStopAudio,
  currentTrackId,
}: {
  readonly track: LibraryTrack;
  readonly index: number;
  readonly isStarter: boolean;
  readonly onDragStart: (e: React.DragEvent, trackId: string, index: number) => void;
  readonly onDragOver: (e: React.DragEvent) => void;
  readonly onDrop: (e: React.DragEvent, targetIndex: number) => void;
  readonly onDragEnd: (e: React.DragEvent) => void;
  readonly onRemove: (trackId: string) => void;
  readonly onSetAsStarter: (trackId: string) => void;
  readonly onPlayTrack?: (track: AudioTrackSource) => Promise<void>;
  readonly onStopAudio?: () => void;
  readonly currentTrackId?: string | null;
}): React.ReactElement {
  const energyStars = '★'.repeat(track.energyStars) + '☆'.repeat(5 - track.energyStars);
  const mixabilityPercent = Math.round(track.mixability * 100);
  const slotNumber = index + 1;

  return (
    <div
      className={`queue-row ${isStarter ? 'starter' : ''} track`}
      data-testid={`queue-row-${track.trackId}`}
      draggable={true}
      onDragStart={(e) => onDragStart(e, track.trackId, index)}
      onDragOver={onDragOver}
      onDrop={(e) => onDrop(e, index)}
      onDragEnd={onDragEnd}
    >
      <div className="slot-number" data-testid={`slot-${slotNumber}`}>
        {slotNumber}
        {isStarter && <span className="starter-badge" data-testid={`starter-badge-${track.trackId}`}>★</span>}
      </div>
      <div className="track-info">
        <div className="track-main">
          <span className="bpm" data-testid={`queue-bpm-${track.trackId}`}>
            {track.bpm.toFixed(1)} BPM
          </span>
          <span className="key" data-testid={`queue-key-${track.trackId}`}>
            {track.camelotKey}
          </span>
        </div>
        <div className="track-meta">
          <span className="energy-stars" data-testid={`queue-energy-${track.trackId}`} aria-label={`${track.energyStars} out of 5 energy`}>
            {energyStars}
          </span>
          <span className="mixability" data-testid={`queue-mixability-${track.trackId}`}>
            {isPartial(track, 'mixability') ? 'partial' : `${mixabilityPercent}%`}
          </span>
          {isPartial(track, 'energy') && (
            <span className="partial-badge" data-testid={`queue-energy-partial-${track.trackId}`}>
              partial energy
            </span>
          )}
          {isPartial(track, 'fileQc') && (
            <span
              className="partial-badge"
              data-testid={`queue-qc-badge-${track.trackId}`}
              title={`File QC: ${track.qcIssueCodes?.join(', ') ?? 'issues found'}`}
            >
              QC
            </span>
          )}
        </div>
      </div>
      <div className="track-actions">
        <button
          className="action-btn play-track"
          type="button"
          aria-label={`${currentTrackId === track.trackId ? 'Pause' : 'Play'} ${track.title}`}
          aria-pressed={currentTrackId === track.trackId}
          disabled={!track.url || !onPlayTrack}
          onClick={(event) => {
            event.stopPropagation();
            if (currentTrackId === track.trackId && onStopAudio) {
              onStopAudio();
            } else if (track.url && onPlayTrack) {
              void onPlayTrack(track);
            }
          }}
        >
          {currentTrackId === track.trackId ? 'Pause' : 'Play'}
        </button>
        {isStarter ? (
          <span className="starter-locked" data-testid={`starter-locked-${track.trackId}`} title="Starter track (Slot 1)">
            🔒
          </span>
        ) : (
          <>
            <button
              className="action-btn set-starter"
              data-testid={`set-starter-${track.trackId}`}
              onClick={(e) => {
                e.stopPropagation();
                onSetAsStarter(track.trackId);
              }}
              title="Set as Starter Track"
            >
              ⭐
            </button>
            <button
              className="action-btn remove"
              data-testid={`remove-${track.trackId}`}
              onClick={(e) => {
                e.stopPropagation();
                onRemove(track.trackId);
              }}
              title="Remove from queue"
            >
              ✕
            </button>
          </>
        )}
      </div>
    </div>
  );
}

export function QueueColumn({
  queueIds,
  libraryTracks,
  onAddToQueue,
  onRemoveFromQueue,
  onReorderQueue,
  onSetStarterTrack,
  onGenerateMixPlan,
  onPlayTrack,
  onStopAudio,
  onPlayMix,
  onExportMix,
  exportFormat = 'wav',
  onExportFormatChange,
  exportStage = null,
  currentTrackId,
  isPlayingMix = false,
  isExporting = false,
  isPreviewing = false,
  previewDegraded = false,
}: QueueColumnProps): React.ReactElement {
  const [draggedIndex, setDraggedIndex] = useState<number | null>(null);
  const canPlayMix = queueIds.length > 0 && queueIds.every((trackId) => {
    const track = libraryTracks[trackId];
    return Boolean(track && hasAudioSource(track));
  });

  const playbackControls = (
    <div className="queue-playback-controls">
      <button
        className="play-mix"
        type="button"
        disabled={!canPlayMix || !onPlayMix}
        onClick={() => {
          if (onPlayMix) void onPlayMix();
        }}
      >
        {isPlayingMix ? 'Playing Mix…' : 'Play Mix'}
      </button>
      {onExportFormatChange && (
        <select
          className="export-format"
          aria-label="Export format"
          value={exportFormat}
          disabled={isExporting}
          onChange={(event) => {
            const chosen = EXPORT_FORMATS.find((format) => format.id === event.target.value);
            if (chosen?.available) onExportFormatChange(chosen.id);
          }}
        >
          {EXPORT_FORMATS.map((format) => (
            <option
              key={format.id}
              value={format.id}
              disabled={!format.available}
              {...(format.unavailableReason ? { title: format.unavailableReason } : {})}
            >
              {format.available ? format.label : `${format.label} (unavailable)`}
            </option>
          ))}
        </select>
      )}
      <button
        className="export-mix"
        type="button"
        disabled={!canPlayMix || !onExportMix || isExporting}
        onClick={() => {
          if (onExportMix) void onExportMix();
        }}
      >
        {isExporting ? 'Exporting…' : 'Export Mix'}
      </button>
      {isExporting && exportStage && (
        <span className="export-stage" role="status">
          {EXPORT_STAGE_LABELS[exportStage]}
        </span>
      )}
      {isPreviewing && previewDegraded && (
        <span className="preview-degraded" role="status" data-testid="preview-degraded">
          Degraded preview: AudioWorklet unavailable, chop windows skipped
        </span>
      )}
      <button
        className="stop-audio"
        type="button"
        disabled={!currentTrackId && !isPreviewing}
        onClick={onStopAudio}
      >
        Stop
      </button>
    </div>
  );

  const handleDragStart = useCallback((e: React.DragEvent, trackId: string, index: number) => {
    // Don't allow dragging the starter track (index 0)
    if (index === 0) {
      e.preventDefault();
      return;
    }
    setDraggedIndex(index);
    e.dataTransfer.setData('text/plain', trackId);
    e.dataTransfer.effectAllowed = 'move';
  }, []);

  const handleDragOver = useCallback((e: React.DragEvent) => {
    e.preventDefault();
    e.dataTransfer.dropEffect = 'move';
  }, []);

  const handleDrop = useCallback((e: React.DragEvent, targetIndex: number) => {
    e.preventDefault();
    e.stopPropagation();
    
    if (draggedIndex === null) return;
    
    // Don't allow dropping onto the starter track position (index 0)
    if (targetIndex === 0) return;
    
    // Don't allow dropping onto itself
    if (draggedIndex === targetIndex) return;
    
    onReorderQueue(draggedIndex, targetIndex);
    setDraggedIndex(null);
  }, [draggedIndex, onReorderQueue]);

  const handleDragEnd = useCallback(() => {
    setDraggedIndex(null);
  }, []);

  const handleDropFromLibrary = useCallback((e: React.DragEvent) => {
    e.preventDefault();
    e.stopPropagation();
    const trackId = e.dataTransfer.getData('text/plain');
    if (trackId && !queueIds.includes(trackId)) {
      onAddToQueue(trackId);
    }
  }, [queueIds, onAddToQueue]);

  const handleDropOnQueueRow = useCallback((e: React.DragEvent, targetIndex: number) => {
    if (draggedIndex === null) {
      handleDropFromLibrary(e);
      return;
    }
    handleDrop(e, targetIndex);
  }, [draggedIndex, handleDrop, handleDropFromLibrary]);

  const handleDragOverFromLibrary = useCallback((e: React.DragEvent) => {
    e.preventDefault();
    e.dataTransfer.dropEffect = 'copy';
  }, []);

  if (queueIds.length === 0) {
    return (
      <div className="queue-column" data-testid="queue-column">
        <button
          className="generate-mixplan"
          type="button"
          onClick={onGenerateMixPlan}
          disabled={!onGenerateMixPlan}
        >
          Generate MixPlan
        </button>
        {playbackControls}
        <div className="queue-header">
          <h2 data-testid="queue-title">Queue</h2>
          <span className="track-count" data-testid="queue-count">0 tracks</span>
        </div>
        <div className="queue-rows" data-testid="queue-rows">
          <EmptyState
            onDrop={handleDropFromLibrary}
            onDragOver={handleDragOverFromLibrary}
          />
        </div>
      </div>
    );
  }

  return (
    <div className="queue-column" data-testid="queue-column">
      <button
        className="generate-mixplan"
        type="button"
        onClick={onGenerateMixPlan}
        disabled={!onGenerateMixPlan}
      >
        Generate MixPlan
      </button>
      {playbackControls}
      <div className="queue-header">
        <h2 data-testid="queue-title">Queue</h2>
        <span className="track-count" data-testid="queue-count">
          {queueIds.length} track{queueIds.length !== 1 ? 's' : ''}
        </span>
      </div>
      <div
        className="queue-rows"
        data-testid="queue-rows"
        onDrop={handleDropFromLibrary}
        onDragOver={handleDragOverFromLibrary}
      >
        {queueIds.map((trackId, index) => {
          const track = libraryTracks[trackId];
          if (!track) return null;
          
          return (
            <QueueRow
              key={trackId}
              track={track}
              index={index}
              isStarter={index === 0}
              onDragStart={handleDragStart}
              onDragOver={handleDragOver}
              onDrop={handleDropOnQueueRow}
              onDragEnd={handleDragEnd}
              onRemove={onRemoveFromQueue}
              onSetAsStarter={onSetStarterTrack}
              {...(onPlayTrack ? { onPlayTrack } : {})}
              {...(onStopAudio ? { onStopAudio } : {})}
              {...(currentTrackId !== undefined ? { currentTrackId } : {})}
            />
          );
        })}
      </div>
    </div>
  );
}