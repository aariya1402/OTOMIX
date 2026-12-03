// OTOMIX §4.9 · MixPlan App Component (P08-T02-S02-M01)
//
// Main two-column layout combining LibraryColumn and QueueColumn.
// Connects to Redux-style state slices for library and queue.

import React, { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { LibraryColumn } from './LibraryColumn';
import { QueueColumn } from './QueueColumn';
import type { LibraryTrack } from '../state/library';
import type { QueueState } from '../state/queue';
import type { LibraryState } from '../state/library';
import { addTracks, emptyLibraryState, selectAllTracks, selectSelectableIds } from '../state/library';
import { selectQueueIds, selectStarterTrack } from '../state/queue';
import { fetchTracks, ingestAudioMetadata } from '../api/client';
import { AudioPlayerProvider, useAudioPlayer } from '../audio/AudioPlayerContext';
import type { AudioTrackSource } from '../audio/AudioPlayerContext';

export interface MixPlanAppProps {
  readonly libraryState: LibraryState;
  readonly queueState: QueueState;
  readonly onAddToQueue: (trackId: string) => void;
  readonly onRemoveFromQueue: (trackId: string) => void;
  readonly onReorderQueue: (fromIndex: number, toIndex: number) => void;
  readonly onSetStarterTrack: (trackId: string) => void;
  readonly onTrackSelect: (trackId: string) => void;
  readonly loading?: boolean;
}

function camelotDistance(firstKey: string, secondKey: string): number {
  const first = /^([1-9]|1[0-2])([AB])$/i.exec(firstKey);
  const second = /^([1-9]|1[0-2])([AB])$/i.exec(secondKey);
  if (!first || !second) return 6;

  const firstNumber = Number(first[1]);
  const secondNumber = Number(second[1]);
  const wheelDistance = Math.min(
    Math.abs(firstNumber - secondNumber),
    12 - Math.abs(firstNumber - secondNumber)
  );
  const sameMode = first[2]?.toUpperCase() === second[2]?.toUpperCase();

  if (sameMode) return wheelDistance;
  if (firstNumber === secondNumber) return 0.5;
  return Math.min(6, wheelDistance + 1.5);
}

function getAudioDuration(localUrl: string): Promise<number> {
  return new Promise((resolve) => {
    let audio: HTMLAudioElement;
    try {
      audio = new Audio();
    } catch {
      resolve(1);
      return;
    }

    let finished = false;
    const timeout = window.setTimeout(() => finish(1), 3000);
    const finish = (duration: number) => {
      if (finished) return;
      finished = true;
      window.clearTimeout(timeout);
      audio.removeEventListener('loadedmetadata', onLoadedMetadata);
      audio.removeEventListener('error', onError);
      audio.removeAttribute('src');
      audio.load();
      resolve(Number.isFinite(duration) && duration > 0 ? duration : 1);
    };
    const onLoadedMetadata = () => finish(audio.duration);
    const onError = () => finish(1);

    audio.preload = 'metadata';
    audio.addEventListener('loadedmetadata', onLoadedMetadata);
    audio.addEventListener('error', onError);
    audio.src = localUrl;
    audio.load();
  });
}

function createLocalTrackId(): string {
  return typeof crypto !== 'undefined' && typeof crypto.randomUUID === 'function'
    ? `local-${crypto.randomUUID()}`
    : `local-${Date.now()}-${Math.random().toString(36).slice(2)}`;
}

export function MixPlanApp({
  ...props
}: MixPlanAppProps): React.ReactElement {
  return (
    <AudioPlayerProvider>
      <MixPlanAppContent {...props} />
    </AudioPlayerProvider>
  );
}

function MixPlanAppContent({
  libraryState,
  queueState,
  onAddToQueue,
  onRemoveFromQueue,
  onReorderQueue,
  onSetStarterTrack,
  onTrackSelect,
  loading = false
}: MixPlanAppProps): React.ReactElement {
  const audioPlayer = useAudioPlayer();
  const [apiTracks, setApiTracks] = useState<readonly LibraryTrack[]>([]);
  const [localTracks, setLocalTracks] = useState<readonly LibraryTrack[]>([]);
  const [apiLoading, setApiLoading] = useState(true);
  const [apiError, setApiError] = useState<string | null>(null);
  const [metadataError, setMetadataError] = useState<string | null>(null);
  const localUrls = useRef(new Set<string>());

  useEffect(() => {
    const controller = new AbortController();
    let active = true;

    void fetchTracks(200, undefined, controller.signal)
      .then(({ items }) => {
        if (!active) return;
        const tracksById = new Map<string, LibraryTrack>();
        for (const track of items) {
          tracksById.set(track.track_id, {
            trackId: track.track_id,
            title: track.title,
            url: track.url,
            bpm: track.bpm,
            camelotKey: track.camelot_key,
            energyStars: track.energy_stars,
            mixability: track.mixability,
            isWildcard: false,
          });
        }
        setApiTracks([...tracksById.values()]);
        setApiError(null);
      })
      .catch((error: unknown) => {
        if (!active || controller.signal.aborted) return;
        setApiError(error instanceof Error ? error.message : 'Unable to load tracks');
      })
      .finally(() => {
        if (active) setApiLoading(false);
      });

    return () => {
      active = false;
      controller.abort();
    };
  }, []);

  useEffect(() => () => {
    for (const localUrl of localUrls.current) {
      URL.revokeObjectURL(localUrl);
    }
    localUrls.current.clear();
  }, []);

  const displayedApiTracks = useMemo(
    () => apiTracks.map((track) => ({
      ...track,
      isWildcard: libraryState.byId[track.trackId]?.isWildcard ?? track.isWildcard,
    })),
    [apiTracks, libraryState]
  );
  const displayedLibraryState = useMemo(
    () => addTracks(emptyLibraryState(), [...displayedApiTracks, ...localTracks]),
    [displayedApiTracks, localTracks]
  );
  const selectableIds = useMemo(
    () => selectSelectableIds(displayedLibraryState),
    [displayedLibraryState]
  );
  
  // Derive queue IDs from queue state
  const queueIds = useMemo(() => selectQueueIds(queueState), [queueState]);
  
  // Derive starter track
  const starterTrack = useMemo(() => selectStarterTrack(queueState), [queueState]);

  const libraryTracks = useMemo(() => selectAllTracks(displayedLibraryState), [displayedLibraryState]);

  // Convert library byId to record for QueueColumn
  const libraryTracksRecord = useMemo(() => displayedLibraryState.byId, [displayedLibraryState]);
  const queuedTracks = useMemo(
    () => queueIds
      .map((trackId) => libraryTracksRecord[trackId])
      .filter((track): track is LibraryTrack => track !== undefined)
      .map((track): AudioTrackSource => ({
        trackId: track.trackId,
        title: track.title,
        ...(track.url !== undefined ? { url: track.url } : {}),
        ...(track.localUrl ? { localUrl: track.localUrl } : {}),
      })),
    [libraryTracksRecord, queueIds]
  );

  const bestMixPlanTrackId = useMemo(() => {
    const candidates = selectableIds
      .filter(trackId => !queueIds.includes(trackId))
      .map(trackId => libraryTracksRecord[trackId])
      .filter((track): track is LibraryTrack => track !== undefined);
    if (candidates.length === 0) return undefined;

    const referenceTrackId = queueIds[queueIds.length - 1];
    const referenceTrack = referenceTrackId ? libraryTracksRecord[referenceTrackId] : undefined;
    if (!referenceTrack) {
      return [...candidates].sort((first, second) => second.mixability - first.mixability)[0]?.trackId;
    }

    return candidates.reduce<LibraryTrack | undefined>((best, candidate) => {
      const candidateDistance =
        (Math.abs(candidate.bpm - referenceTrack.bpm) / Math.max(referenceTrack.bpm, 1)) * 0.7 +
        (camelotDistance(candidate.camelotKey, referenceTrack.camelotKey) / 6) * 0.3;
      if (!best) return candidate;

      const bestDistance =
        (Math.abs(best.bpm - referenceTrack.bpm) / Math.max(referenceTrack.bpm, 1)) * 0.7 +
        (camelotDistance(best.camelotKey, referenceTrack.camelotKey) / 6) * 0.3;
      if (candidateDistance < bestDistance) return candidate;
      if (candidateDistance === bestDistance && candidate.mixability > best.mixability) return candidate;
      return best;
    }, undefined)?.trackId;
  }, [libraryTracksRecord, queueIds, selectableIds]);

  const handleTrackClick = useCallback((trackId: string) => {
    onTrackSelect(trackId);
  }, [onTrackSelect]);

  const handleGenerateMixPlan = useCallback(() => {
    // MIXPLAN_AUTOFILL: add up to 10 compatible tracks to the queue
    const MIXPLAN_MAX = 10;
    const candidates = selectableIds
      .filter((trackId) => !queueIds.includes(trackId))
      .slice(0, MIXPLAN_MAX);
    for (const trackId of candidates) {
      onAddToQueue(trackId);
    }
  }, [selectableIds, queueIds, onAddToQueue]);

  const handleUploadFiles = useCallback(async (files: readonly File[]) => {
    setMetadataError(null);
    for (const file of files) {
      const localUrl = URL.createObjectURL(file);
      localUrls.current.add(localUrl);
      const trackId = createLocalTrackId();
      const localTrack: LibraryTrack = {
        trackId,
        title: file.name,
        localUrl,
        bpm: 100 + Math.floor(Math.random() * 51),
        camelotKey: `${1 + Math.floor(Math.random() * 12)}${Math.random() < 0.5 ? 'A' : 'B'}`,
        energyStars: 3,
        mixability: 0.75,
        isWildcard: false,
      };
      setLocalTracks((current) => [...current, localTrack]);

      void getAudioDuration(localUrl)
        .then((duration) => ingestAudioMetadata({
          filename: file.name,
          duration_ms: Math.round(duration * 1000),
          size_bytes: file.size,
          title: file.name,
          bpm: localTrack.bpm,
          camelot_key: localTrack.camelotKey,
          energy: localTrack.energyStars / 5,
        }))
        .then(({ bpm, camelot_key: camelotKey }) => {
          setLocalTracks((current) => current.map((track) =>
            track.trackId === trackId ? { ...track, bpm, camelotKey } : track
          ));
        })
        .catch((error: unknown) => {
          setMetadataError(
            error instanceof Error ? error.message : 'Unable to save audio metadata'
          );
        });
    }
  }, []);

  const handlePlayMix = useCallback(
    () => audioPlayer.playMix(queuedTracks),
    [audioPlayer, queuedTracks]
  );
  const handleExportMix = useCallback(
    () => audioPlayer.exportMix(queuedTracks),
    [audioPlayer, queuedTracks]
  );

  return (
    <div className="mixplan-app" data-testid="mixplan-app">
      <header className="mixplan-header" data-testid="mixplan-header">
        <h1 data-testid="app-title">OTOMIX MixPlan</h1>
        {starterTrack && (
          <div className="starter-indicator" data-testid="starter-indicator">
            Starter: <strong>{starterTrack}</strong>
          </div>
        )}
      </header>
      <div className="mixplan-columns" data-testid="mixplan-columns">
        <div className="column-wrapper library-wrapper" data-testid="library-wrapper">
          {apiError && (
            <p className="api-error" role="alert">
              Unable to load tracks: {apiError}
            </p>
          )}
          {metadataError && (
            <p className="api-error" role="alert">
              Unable to save audio metadata: {metadataError}
            </p>
          )}
          <LibraryColumn
            tracks={libraryTracks}
            loading={loading || (apiLoading && localTracks.length === 0)}
            selectableIds={selectableIds}
            onTrackClick={handleTrackClick}
            onPlayTrack={audioPlayer.playTrack}
            onStopAudio={audioPlayer.stop}
            currentTrackId={audioPlayer.currentTrackId}
            onUploadFiles={handleUploadFiles}
          />
        </div>
        <div className="column-wrapper queue-wrapper" data-testid="queue-wrapper">
          <QueueColumn
            queueIds={queueIds}
            libraryTracks={libraryTracksRecord}
            onAddToQueue={onAddToQueue}
            onRemoveFromQueue={onRemoveFromQueue}
            onReorderQueue={onReorderQueue}
            onSetStarterTrack={onSetStarterTrack}
            {...(bestMixPlanTrackId ? { onGenerateMixPlan: handleGenerateMixPlan } : {})}
            onPlayTrack={audioPlayer.playTrack}
            onStopAudio={audioPlayer.stop}
            onPlayMix={handlePlayMix}
            onExportMix={handleExportMix}
            currentTrackId={audioPlayer.currentTrackId}
            isPlayingMix={audioPlayer.isPlayingMix}
            isExporting={audioPlayer.isExporting}
          />
        </div>
      </div>
      {audioPlayer.error && <p className="audio-error" role="alert">{audioPlayer.error}</p>}
    </div>
  );
}