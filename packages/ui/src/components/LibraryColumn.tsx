// OTOMIX §4.9 · Library Column Component (P08-T02-S01-M01)
//
// Renders the left column library with track titles, BPM, Key, Energy Stars and Mixability,
// showing skeleton placeholders during WASM extraction.

import React, { useState } from 'react';
import type { LibraryTrack } from '../state/library';
import { isPartial } from '../state/library';
import type { AudioTrackSource } from '../audio/AudioPlayerContext';
import { collectDroppedHandles, supportsFileSystemAccess } from '../storage/file-handles';
import type { FileHandleLike } from '../storage/file-handles';

export interface LibraryColumnProps {
  readonly tracks: readonly LibraryTrack[];
  readonly loading: boolean;
  readonly selectableIds: readonly string[];
  readonly onTrackClick: (trackId: string) => void;
  readonly onPlayTrack?: (track: AudioTrackSource) => Promise<void>;
  readonly onStopAudio?: () => void;
  readonly analyzingTrackIds?: ReadonlySet<string>;
  readonly analysisErrors?: Readonly<Record<string, string>>;
  readonly onReAnalyzeTrack?: (trackId: string) => Promise<void>;
  readonly onRepickFile?: (trackId: string) => void;
  readonly currentTrackId?: string | null;
  readonly qcProgress?: { readonly completed: number; readonly total: number };
  /** `handles` (File System Access) is only passed when the browser produced at least one. */
  readonly onUploadFiles?: (
    files: readonly File[],
    handles?: readonly (FileHandleLike | undefined)[]
  ) => Promise<void>;
}

function SkeletonRow(): React.ReactElement {
  return (
    <div className="library-row skeleton" data-testid="skeleton-row">
      <div className="skeleton-cell skeleton-title" />
      <div className="skeleton-cell skeleton-bpm" />
      <div className="skeleton-cell skeleton-key" />
      <div className="skeleton-cell skeleton-energy" />
      <div className="skeleton-cell skeleton-mixability" />
    </div>
  );
}

function QcStatusIndicator({ track }: { readonly track: LibraryTrack }): React.ReactElement | null {
  const status = track.qcStatus ?? 'not-checked';
  const issueCodes = track.qcIssueCodes?.join(', ');
  const statusDetails = status === 'pending'
    ? 'Pending'
    : status === 'not-checked'
      ? 'Not checked'
      : issueCodes || 'No issues found';
  const icon = status === 'pending'
    ? '⏳'
    : status === 'clean'
      ? '✅'
      : status === 'warning'
        ? '⚠️'
        : '❌';
  const label = status === 'pending'
    ? 'QC pending'
    : status === 'clean'
      ? 'QC passed'
      : status === 'warning'
        ? 'QC warning'
        : status === 'rejected'
          ? 'QC rejected'
          : 'QC not checked';
  return (
    <span
      className={`qc-status-indicator ${status}`}
      data-testid={`qc-status-${track.trackId}`}
      role="img"
      aria-label={label}
      title={`QC: ${statusDetails}`}
    >
      {icon}
    </span>
  );
}

function DeepAnalysisStatusIndicator({
  track,
  isAnalyzing,
}: {
  readonly track: LibraryTrack;
  readonly isAnalyzing: boolean;
}): React.ReactElement {
  const isComplete =
    track.analysisStage === 'deep' && (track.deepAnalysis?.downbeatPositions?.length ?? 0) > 0;
  const status = isAnalyzing ? 'analyzing' : isComplete ? 'complete' : 'missing';
  const icon = isAnalyzing ? '⏳' : isComplete ? '✓' : '✗';
  const label = isAnalyzing
    ? 'Deep analysis in progress'
    : isComplete
      ? 'Deep analysis complete'
      : 'Deep analysis not complete';

  return (
    <span
      className={`deep-analysis-status ${status}`}
      data-testid={`deep-analysis-status-${track.trackId}`}
      role="img"
      aria-label={label}
      title={label}
    >
      {icon}
    </span>
  );
}

function TrackRow({
  track,
  isSelectable,
  isPlaying,
  isExternallyControlled,
  onClick,
  onPlay,
  onDragStart,
  onPlayTrack,
  onStopAudio,
  isAnalyzing,
  analysisError,
  onReAnalyzeTrack,
  onRepickFile,
}: {
  readonly track: LibraryTrack;
  readonly isSelectable: boolean;
  readonly isPlaying: boolean;
  readonly isExternallyControlled: boolean;
  readonly isAnalyzing: boolean;
  readonly analysisError?: string;
  readonly onClick: () => void;
  readonly onPlay: () => void;
  readonly onDragStart: (event: React.DragEvent, trackId: string) => void;
  readonly onPlayTrack?: (track: AudioTrackSource) => Promise<void>;
  readonly onStopAudio?: () => void;
  readonly onReAnalyzeTrack?: (trackId: string) => Promise<void>;
  readonly onRepickFile?: (trackId: string) => void;
}): React.ReactElement {
  const energyStars = '★'.repeat(track.energyStars) + '☆'.repeat(5 - track.energyStars);
  const mixabilityPercent = Math.round(track.mixability * 100);
  const hasAudioSource = Boolean(track.localUrl || track.url);
  const missingAudioSourceMessage = 'No local audio source — re-pick file to enable deep analysis';

  const handleClick = () => {
    if (isSelectable) {
      onClick();
    }
  };

  return (
    <div
      className={`library-row ${isSelectable ? 'selectable' : 'unmixable'} ${track.isWildcard ? 'wildcard' : ''}`}
      data-testid={`track-row-${track.trackId}`}
      data-analysis-stage={track.analysisStage}
      draggable={isSelectable}
      onClick={handleClick}
      onDragStart={(event) => onDragStart(event, track.trackId)}
      style={{ opacity: isSelectable ? 1 : 0.5, cursor: isSelectable ? 'pointer' : 'not-allowed' }}
    >
      <div className="cell title" data-testid={`title-${track.trackId}`} title={track.title}>
        <span className="track-title-text">{track.title}</span>
        <DeepAnalysisStatusIndicator track={track} isAnalyzing={isAnalyzing} />
        <QcStatusIndicator track={track} />
        {isPartial(track, 'fileQc') && (
          <span
            className="partial-badge"
            data-testid={`qc-badge-${track.trackId}`}
            title={`File QC: ${track.qcIssueCodes?.join(', ') ?? 'issues found'}`}
          >
            QC
          </span>
        )}
        {isPartial(track, 'needsFile') && (
          <span
            className="partial-badge"
            data-testid={`needs-file-badge-${track.trackId}`}
            title="The original audio file could not be re-opened. Click to restore it."
          >
            needs file
          </span>
        )}
        {isPartial(track, 'staleAnalysis') && (
          <span
            className="partial-badge"
            data-testid={`stale-badge-${track.trackId}`}
            title="Analysis settings changed since this track was analysed. Re-analysis recommended."
          >
            re-analysis recommended
          </span>
        )}
        {isPartial(track, 'syncPending') && (
          <span
            className="partial-badge"
            data-testid={`sync-pending-badge-${track.trackId}`}
            title="Saved on this device. Backup to the server is waiting for a connection."
          >
            sync pending
          </span>
        )}
        {isPartial(track, 'syncFailed') && (
          <span
            className="partial-badge"
            data-testid={`sync-failed-badge-${track.trackId}`}
            title="The server rejected the metadata backup. The track is kept on this device."
          >
            sync failed
          </span>
        )}
        {analysisError && (
          <span
            className="track-analysis-error"
            data-testid={`analysis-error-${track.trackId}`}
            role="alert"
            title={analysisError}
          >
            {analysisError}
          </span>
        )}
      </div>
      <div className="cell bpm" data-testid={`bpm-${track.trackId}`}>
        {track.bpm.toFixed(1)} BPM
      </div>
      <div className="cell key" data-testid={`key-${track.trackId}`}>
        {track.camelotKey}
      </div>
      <div className="cell energy" data-testid={`energy-${track.trackId}`}>
        <span className="energy-stars" aria-label={`${track.energyStars} out of 5 energy`}>
          {energyStars}
        </span>
        {isPartial(track, 'energy') && (
          <span
            className="partial-badge"
            data-testid={`energy-partial-${track.trackId}`}
            title="Energy uses 4 of 9 factors"
          >
            partial
          </span>
        )}
      </div>
      <div className="cell mixability" data-testid={`mixability-${track.trackId}`}>
        {isPartial(track, 'mixability') ? (
          <span
            className="partial-badge"
            data-testid={`mixability-partial-${track.trackId}`}
            title="Mixability not measured yet"
          >
            partial
          </span>
        ) : (
          <>
            <span className="mixability-bar">
              <span
                className="mixability-fill"
                style={{ width: `${mixabilityPercent}%` }}
              />
            </span>
            <span className="mixability-value">{mixabilityPercent}%</span>
          </>
        )}
      </div>
      <div className="library-actions" data-testid={`track-actions-${track.trackId}`}>
        {isAnalyzing && (
          <progress
            className="track-analysis-progress"
            data-testid={`analysis-progress-${track.trackId}`}
            aria-label={`Analyzing ${track.title}`}
          />
        )}
        {onReAnalyzeTrack && (
          <button
            className="deep-analyze"
            type="button"
            data-testid={`deep-analyze-${track.trackId}`}
            aria-label={
              hasAudioSource
                ? `Deep Analyze ${track.title}`
                : `Deep Analyze ${track.title} unavailable: ${missingAudioSourceMessage}`
            }
            title={!hasAudioSource ? missingAudioSourceMessage : undefined}
            disabled={isAnalyzing || !hasAudioSource}
            onClick={(event) => {
              event.stopPropagation();
              void onReAnalyzeTrack(track.trackId);
            }}
          >
            Deep Analyze
          </button>
        )}
        {!hasAudioSource && onRepickFile && (
          <button
            className="repick-file"
            type="button"
            data-testid={`repick-file-${track.trackId}`}
            aria-label={`Re-pick file for ${track.title}`}
            onClick={(event) => {
              event.stopPropagation();
              onRepickFile(track.trackId);
            }}
          >
            Re-pick file
          </button>
        )}
        <button
          className="library-play"
          type="button"
          data-testid={`play-${track.trackId}`}
          aria-label={`${isPlaying ? 'Pause' : 'Play'} ${track.title}`}
          aria-pressed={isPlaying}
          disabled={!track.url || !onPlayTrack}
          onClick={(event) => {
            event.stopPropagation();
            if (isPlaying && onStopAudio) {
              onStopAudio();
            } else if (track.url && onPlayTrack) {
              void onPlayTrack(track).then(() => {
                if (!isExternallyControlled) onPlay();
              }, () => undefined);
            }
          }}
        >
          {isPlaying ? 'Pause' : 'Play'}
        </button>
      </div>
      {track.isWildcard && (
        <span className="wildcard-badge" data-testid={`wildcard-badge-${track.trackId}`}>
          Wildcard
        </span>
      )}
    </div>
  );
}

export function LibraryColumn({
  tracks,
  loading,
  selectableIds,
  onTrackClick,
  onPlayTrack,
  onStopAudio,
  analyzingTrackIds = new Set(),
  analysisErrors = {},
  currentTrackId,
  qcProgress = { completed: 0, total: 0 },
  onUploadFiles,
  onReAnalyzeTrack,
  onRepickFile,
}: LibraryColumnProps): React.ReactElement {
  const [sortBy, setSortBy] = useState<'default' | 'bpm' | 'key'>('default');
  const [playingTrackId, setPlayingTrackId] = useState<string | null>(null);
  const [isDragOver, setIsDragOver] = useState(false);
  const [isUploading, setIsUploading] = useState(false);
  const [uploadError, setUploadError] = useState<string | null>(null);
  const selectableSet = new Set(selectableIds);
  const sortedTracks = tracks.slice().sort((first, second) => {
    if (sortBy === 'bpm') return first.bpm - second.bpm;
    if (sortBy === 'key') {
      return first.camelotKey.localeCompare(second.camelotKey, undefined, {
        numeric: true,
        sensitivity: 'base',
      });
    }
    return 0;
  });
  const qcProgressBar = qcProgress.completed < qcProgress.total ? (
    <div className="qc-progress" data-testid="qc-progress">
      <label htmlFor="qc-progress-bar">
        QC Progress: {qcProgress.completed} / {qcProgress.total} completed
      </label>
      <progress
        id="qc-progress-bar"
        aria-label="QC progress"
        max={qcProgress.total}
        value={qcProgress.completed}
      />
    </div>
  ) : null;

  const handleDragStart = (event: React.DragEvent, trackId: string) => {
    event.dataTransfer.setData('text/plain', trackId);
    event.dataTransfer.effectAllowed = 'copy';
  };

  const handleUpload = async (
    files: readonly File[],
    handles?: readonly (FileHandleLike | undefined)[]
  ) => {
    const audioIndexes = files.flatMap((file, index) => (/\.(mp3|wav|flac)$/i.test(file.name) ? [index] : []));
    const audioFiles = audioIndexes.map((index) => files[index] as File);
    if (audioFiles.length === 0) {
      setUploadError('Choose MP3, WAV, or FLAC audio files');
      return;
    }
    if (!onUploadFiles) return;
    const audioHandles = handles?.some((handle) => handle !== undefined)
      ? audioIndexes.map((index) => handles[index])
      : undefined;

    setUploadError(null);
    setIsUploading(true);
    try {
      await (audioHandles ? onUploadFiles(audioFiles, audioHandles) : onUploadFiles(audioFiles));
    } catch (error) {
      setUploadError(error instanceof Error ? error.message : 'Audio upload failed');
    } finally {
      setIsUploading(false);
    }
  };

  // File System Access picker: the only path that yields a persistable handle for each file.
  const handleOpenPicker = async () => {
    const picker = (window as {
      showOpenFilePicker?: (options: object) => Promise<FileHandleLike[]>;
    }).showOpenFilePicker;
    if (!picker) return;
    try {
      const handles = await picker.call(window, {
        multiple: true,
        types: [{ description: 'Audio', accept: { 'audio/*': ['.mp3', '.wav', '.flac'] } }],
      });
      const files = await Promise.all(handles.map((handle) => handle.getFile()));
      await handleUpload(files, handles);
    } catch (error) {
      if (error instanceof DOMException && error.name === 'AbortError') return;
      setUploadError(error instanceof Error ? error.message : 'Could not open the file picker');
    }
  };

  const uploadDropzone = onUploadFiles ? (
    <>
      <div
        className={`upload-dropzone ${isDragOver ? 'drag-over' : ''}`}
        data-testid="audio-upload-dropzone"
        onDragOver={(event) => {
          event.preventDefault();
          setIsDragOver(true);
        }}
        onDragLeave={() => setIsDragOver(false)}
        onDrop={(event) => {
          event.preventDefault();
          setIsDragOver(false);
          const files = Array.from(event.dataTransfer.files);
          const droppedHandles = collectDroppedHandles(event.dataTransfer.items);
          if (droppedHandles) {
            void droppedHandles.then((handles) => handleUpload(files, handles));
          } else {
            void handleUpload(files);
          }
        }}
      >
        <p>{isUploading ? 'Uploading audio…' : 'Drop MP3, WAV, or FLAC files here'}</p>
        <label className="upload-browse">
          Browse files
          <input
            id="library-upload-input"
            name="library-upload"
            type="file"
            accept=".mp3,.wav,.flac,audio/mpeg,audio/wav,audio/flac,audio/x-flac"
            multiple
            disabled={isUploading}
            aria-label="Browse audio files"
            onChange={(event) => {
              const input = event.currentTarget;
              const files = Array.from(input.files ?? []);
              void handleUpload(files).finally(() => {
                input.value = '';
              });
            }}
          />
        </label>
        {supportsFileSystemAccess() && (
          <button
            type="button"
            className="upload-browse"
            data-testid="audio-open-picker"
            disabled={isUploading}
            onClick={() => void handleOpenPicker()}
          >
            Open and remember files
          </button>
        )}
      </div>
      {uploadError && <p className="upload-error" role="alert">{uploadError}</p>}
    </>
  ) : null;

  if (loading) {
    return (
      <div className="library-column" data-testid="library-column">
        <div className="library-header">
          <h2 data-testid="library-title">Library</h2>
          <span className="track-count" data-testid="library-count">Loading...</span>
        </div>
        {uploadDropzone}
        {qcProgressBar}
        <div className="library-rows" data-testid="library-rows">
          {Array.from({ length: 5 }, (_, i) => (
            <SkeletonRow key={`skeleton-${i}`} />
          ))}
        </div>
      </div>
    );
  }

  return (
    <div className="library-column" data-testid="library-column">
      <div className="library-header">
        <h2 data-testid="library-title">Library</h2>
        <span className="track-count" data-testid="library-count">
          {tracks.length} track{tracks.length !== 1 ? 's' : ''}
        </span>
      </div>
      <label className="library-sort">
        Sort by
        <select
          aria-label="Sort tracks"
          value={sortBy}
          onChange={(event) => {
            const value = event.target.value;
            if (value === 'default' || value === 'bpm' || value === 'key') {
              setSortBy(value);
            }
          }}
        >
          <option value="default">Default order</option>
          <option value="bpm">BPM</option>
          <option value="key">Key</option>
        </select>
      </label>
      {uploadDropzone}
      {qcProgressBar}
      <div className="library-rows" data-testid="library-rows">
        {tracks.length === 0 ? (
          <div className="empty-state" data-testid="library-empty">
            No tracks in library
          </div>
        ) : (
          sortedTracks.map(track => (
            <TrackRow
              key={track.trackId}
              track={track}
              isSelectable={selectableSet.has(track.trackId)}
              isPlaying={currentTrackId !== undefined ? currentTrackId === track.trackId : playingTrackId === track.trackId}
              isExternallyControlled={currentTrackId !== undefined}
              isAnalyzing={analyzingTrackIds.has(track.trackId)}
              {...(analysisErrors[track.trackId]
                ? { analysisError: analysisErrors[track.trackId] }
                : {})}
              onClick={() => onTrackClick(track.trackId)}
              onPlay={() => setPlayingTrackId(playingTrackId === track.trackId ? null : track.trackId)}
              onDragStart={handleDragStart}
              {...(onPlayTrack ? { onPlayTrack } : {})}
              {...(onStopAudio ? { onStopAudio } : {})}
              {...(onReAnalyzeTrack ? { onReAnalyzeTrack } : {})}
              {...(onRepickFile ? { onRepickFile } : {})}
            />
          ))
        )}
      </div>
    </div>
  );
}