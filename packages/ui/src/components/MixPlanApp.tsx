// OTOMIX Â§4.9 Â· MixPlan App Component (P08-T02-S02-M01)
//
// Main two-column layout combining LibraryColumn and QueueColumn.
// Connects to Redux-style state slices for library and queue.

import React, { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { LibraryColumn } from './LibraryColumn';
import { QueueColumn } from './QueueColumn';
import type { LibraryTrack } from '../state/library';
import type { QueueState } from '../state/queue';
import type { LibraryState } from '../state/library';
import { addTracks, emptyLibraryState, isPartial, selectAllTracks, selectSelectableIds } from '../state/library';
import { selectQueueIds, selectStarterTrack } from '../state/queue';
import { fetchAudioBlob, fetchTrackByHash, fetchTracks, ingestAudioMetadata } from '../api/client';
import type { AudioMetadataPayload, CatalogFeature } from '../api/client';
import { AudioPlayerProvider, useAudioPlayer } from '../audio/AudioPlayerContext';
import type { AudioTrackSource } from '../audio/AudioPlayerContext';
import { usePreviewController } from '../preview/controller';
import type { PreviewTrack } from '../preview/controller';
import { usePreviewObserver } from '../preview/usePreviewObserver';
import { DEFAULT_BPM_TOLERANCE, DEFAULT_EXPORT_FORMAT, computeStars, getAnalysisConfig } from '@otomix/core';
import type { ExportFormatId, UserFacingConfig } from '@otomix/core';
import { checkLimitsForLocal } from '../../../adapter/src/ingest/limits';
import { extractTagsForLocal } from '../../../adapter/src/ingest/tags';
import { sniffForLocal } from '../../../adapter/src/ingest/sniff';
import { ingestLocal, LocalIngestError } from '../../../adapter/src/ingest/ingest-local';
import { runAnalysisWorkerLocal, runDeepAnalysisWorkerLocal, runDecodeWorkerLocal, runQcWorkerLocal } from '../../../adapter/src/ingest/decode-worker';
import { logger, autoMountLogButton } from '../utils/logger';
import type { AnalysisFeatures, DecodeFormat } from '../../../adapter/src/ingest/decode-worker';
import decodeWorkerUrl from '../../../workers/src/browser.ts?worker&url';
import { usePersistentLibrary } from '../storage/usePersistentLibrary';
import type { LibraryStore, PersistedTrack } from '../storage/library-store';
import type { FileHandleLike } from '../storage/file-handles';
import { beatsToSeconds, secondsToBeats } from '../audio/beat-time';
import { hasAudioSource } from '../audio/audio-source';

const FILE_SIZE_LIMIT_MESSAGE = 'File is too large. Please select a file under 100MB.';

export interface MixPlanAppProps {
  readonly libraryState: LibraryState;
  readonly queueState: QueueState;
  readonly onAddToQueue: (trackId: string) => void;
  readonly onRemoveFromQueue: (trackId: string) => void;
  readonly onReorderQueue: (fromIndex: number, toIndex: number) => void;
  readonly onSetStarterTrack: (trackId: string) => void;
  readonly onTrackSelect: (trackId: string) => void;
  readonly loading?: boolean;
  readonly userConfig?: Partial<UserFacingConfig>;
  /** Local-first persistence. Omit to use the browser's IndexedDB when available; null disables it. */
  readonly store?: LibraryStore | null;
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

async function hashFileBytes(bytes: ArrayBuffer): Promise<string> {
  const digest = await crypto.subtle.digest('SHA-256', bytes);
  return Array.from(new Uint8Array(digest), (byte) => byte.toString(16).padStart(2, '0')).join('');
}

function persistedToLibraryTrack(track: PersistedTrack, localUrl: string): LibraryTrack {
  return {
    trackId: track.trackId,
    title: track.title,
    localUrl,
    bpm: track.bpm,
    camelotKey: track.camelotKey,
    energyStars: track.energyStars,
    mixability: track.mixability,
    isWildcard: false,
    T0Beats: track.T0Beats,
    hasKick: track.hasKick,
    partialFactors: track.partialFactors,
    qcIssueCodes: track.qcIssueCodes,
    analysisStage: track.analysisStage,
    ...(track.deepAnalysis ? { deepAnalysis: track.deepAnalysis } : {}),
  };
}

function catalogToLibraryTrack(track: CatalogFeature, localUrl: string): LibraryTrack {
  const gridAnalysis = catalogGridAnalysis(track);
  const deepAnalysis = track.deep_analysis;
  return {
    trackId: track.track_id,
    title: track.title,
    localUrl,
    bpm: track.bpm,
    camelotKey: track.camelot_key,
    energyStars: track.energy_stars,
    mixability: track.mixability,
    isWildcard: false,
    T0Beats: deepAnalysis?.T0Beats ?? gridAnalysis.T0Beats,
    hasKick: deepAnalysis?.hasKick ?? gridAnalysis.hasKick,
    analysisStage: deepAnalysis ? 'deep' : 'fast',
    ...(deepAnalysis ? { deepAnalysis } : {}),
    ...(gridAnalysis.partialFactors ? { partialFactors: gridAnalysis.partialFactors } : {}),
  };
}

function catalogGridAnalysis(track: CatalogFeature): { T0Beats: number; hasKick: boolean; partialFactors?: readonly ('T0' | 'hasKick')[] } {
  const grid = track.registry_json.grid;
  if (typeof grid !== 'object' || grid === null || Array.isArray(grid)) {
    return { T0Beats: Number.NaN, hasKick: false, partialFactors: ['T0', 'hasKick'] };
  }
  const record = grid as Record<string, unknown>;
  const t0Seconds = record.t0_seconds;
  const hasKick = record.has_kick;
  const missing: ('T0' | 'hasKick')[] = [];
  // unit boundary: seconds -> beats (the registry stores physical T0 in seconds)
  const T0Beats = typeof t0Seconds === 'number' && Number.isFinite(t0Seconds) && t0Seconds >= 0
    ? secondsToBeats(t0Seconds, track.bpm)
    : (missing.push('T0'), Number.NaN);
  const measuredKick = typeof hasKick === 'boolean';
  if (!measuredKick) missing.push('hasKick');
  return {
    T0Beats,
    hasKick: typeof hasKick === 'boolean' ? hasKick : false,
    ...(missing.length > 0 ? { partialFactors: missing } : {}),
  };
}

function getDecodeFormat(format: string): Exclude<DecodeFormat, 'unknown'> {
  if (format === 'mp3' || format === 'wav' || format === 'flac') {
    return format;
  }
  throw new LocalIngestError('INVALID_ARGUMENT', `Unsupported audio format: ${format}`);
}

function getLocalIngestErrorMessage(error: unknown): string {
  if (error instanceof LocalIngestError) {
    return `${error.code}: ${error.message}`;
  }
  if (error instanceof Error) {
    return error.message;
  }
  return 'Unknown local audio processing error';
}

// Metadata is only published when every analysis value satisfies the gateway contract.
function isPublishableAnalysis(features: AnalysisFeatures): boolean {
  return (
    Number.isFinite(features.bpm) &&
    features.bpm > 0 &&
    /^([1-9]|1[0-2])[AB]$/.test(features.camelotKey) &&
    Number.isFinite(features.energy) &&
    features.energy >= 0 &&
    features.energy <= 1 &&
    Number.isFinite(features.T0Beats) &&
    features.T0Beats >= 0 &&
    typeof features.hasKick === 'boolean'
  );
}

export function MixPlanApp({
  ...props
}: MixPlanAppProps): React.ReactElement {
  // Initialize logger and mount download button
  useEffect(() => {
    logger.init();
    autoMountLogButton();
  }, []);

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
  loading = false,
  userConfig,
  store
}: MixPlanAppProps): React.ReactElement {
  const configuredBpmTolerance = userConfig?.bpmTolerance;
  const bpmTolerance =
    typeof configuredBpmTolerance === 'number' &&
    Number.isFinite(configuredBpmTolerance) &&
    configuredBpmTolerance >= 0 &&
    configuredBpmTolerance <= 1
      ? configuredBpmTolerance
      : DEFAULT_BPM_TOLERANCE;
  const audioPlayer = useAudioPlayer();
  const preview = usePreviewController(audioPlayer);
  const previewObserver = usePreviewObserver(preview.controller);
  const [exportFormat, setExportFormat] = useState<ExportFormatId>(DEFAULT_EXPORT_FORMAT);
  const [apiTracks, setApiTracks] = useState<readonly LibraryTrack[]>([]);
  const [localTracks, setLocalTracks] = useState<readonly LibraryTrack[]>([]);
  const [analyzingTrackIds, setAnalyzingTrackIds] = useState<ReadonlySet<string>>(() => new Set());
  const [apiLoading, setApiLoading] = useState(true);
  const [apiError, setApiError] = useState<string | null>(null);
  const [localIngestError, setLocalIngestError] = useState<string | null>(null);
  const [skippedFilesError, setSkippedFilesError] = useState<string | null>(null);
  const [analysisError, setAnalysisError] = useState<string | null>(null);
  const [deepAnalysisErrors, setDeepAnalysisErrors] = useState<Readonly<Record<string, string>>>({});
  const [syncError, setSyncError] = useState<string | null>(null);
  const [storageError, setStorageError] = useState<string | null>(null);
  const [queueError, setQueueError] = useState<string | null>(null);
  const [repickTrackId, setRepickTrackId] = useState<string | null>(null);
  const [repickError, setRepickError] = useState<string | null>(null);
  const localUrls = useRef(new Set<string>());
  const analyzingTrackIdsRef = useRef(new Set<string>());
  const skippedFiles = useRef<Array<{ fileName: string; reason: string }>>([]);

  const beginTrackAnalysis = useCallback((trackId: string): boolean => {
    if (analyzingTrackIdsRef.current.has(trackId)) return false;
    analyzingTrackIdsRef.current.add(trackId);
    setAnalyzingTrackIds(new Set(analyzingTrackIdsRef.current));
    setDeepAnalysisErrors((current) => {
      if (!(trackId in current)) return current;
      const next = { ...current };
      delete next[trackId];
      return next;
    });
    return true;
  }, []);

  const finishTrackAnalysis = useCallback((trackId: string): void => {
    if (!analyzingTrackIdsRef.current.delete(trackId)) return;
    setAnalyzingTrackIds(new Set(analyzingTrackIdsRef.current));
  }, []);

  const reportSkippedFile = useCallback((fileName: string, reason: string) => {
    const nextSkippedFiles = [...skippedFiles.current, { fileName, reason }];
    skippedFiles.current = nextSkippedFiles;
    const fileLabel = nextSkippedFiles.length === 1 ? 'file' : 'files';
    const details = nextSkippedFiles.map((item) => `${item.fileName} (${item.reason})`).join('; ');
    setSkippedFilesError(`Skipped ${nextSkippedFiles.length} ${fileLabel}: ${details}`);
  }, []);

  const createObjectUrl = useCallback((file: File): string => {
    const url = URL.createObjectURL(file);
    localUrls.current.add(url);
    return url;
  }, []);
  const persistence = usePersistentLibrary({
    ...(store !== undefined ? { store } : {}),
    createObjectUrl,
    onStorageError: setStorageError,
    sendMetadata: (payload) => ingestAudioMetadata(payload),
    onSyncFailure: setSyncError,
  });
  const {
    serverTrackIds,
    markersFor,
    persistAnalyzed,
    findTrackByContentHash,
    persistFetchedTrack,
    persistTrackAnalysis,
    restoreAccess,
    attachPickedFile,
  } = persistence;

  // Upload queue for batch processing (max 2 concurrent)
  const uploadQueue = useRef<Array<{
    file: File;
    handle?: FileHandleLike;
    resolve: (value: void) => void;
    reject: (reason: unknown) => void;
  }>>([]);
  const activeUploads = useRef(0);
  const processSingleUploadRef = useRef<(file: File, handle?: FileHandleLike) => Promise<void>>(async () => undefined);
  const MAX_CONCURRENT_UPLOADS = 2;

  const processUploadQueue = useCallback(async () => {
    if (activeUploads.current >= MAX_CONCURRENT_UPLOADS || uploadQueue.current.length === 0) {
      return;
    }

    const next = uploadQueue.current.shift();
    if (!next) return;

    activeUploads.current++;
    try {
      await processSingleUploadRef.current(next.file, next.handle);
      next.resolve();
    } catch (error) {
      next.reject(error);
    } finally {
      activeUploads.current--;
      processUploadQueue();
    }
  }, []);

  const queueUpload = useCallback((file: File, handle?: FileHandleLike): Promise<void> => {
    return new Promise((resolve, reject) => {
      uploadQueue.current.push({ file, ...(handle ? { handle } : {}), resolve, reject });
      processUploadQueue();
    });
  }, [processUploadQueue]);

  useEffect(() => {
    if (window.localStorage.getItem('library-cleared') === 'true') {
      setApiTracks([]);
      setApiLoading(false);
      return;
    }

    const controller = new AbortController();
    let active = true;

    void fetchTracks(200, undefined, controller.signal)
      .then(({ items }) => {
        if (!active) return;
        if (window.localStorage.getItem('library-cleared') === 'true') {
          setApiTracks([]);
          return;
        }
        const tracksById = new Map<string, LibraryTrack>();
        for (const track of items) {
          const gridAnalysis = catalogGridAnalysis(track);
          tracksById.set(track.track_id, {
            trackId: track.track_id,
            title: track.title,
            url: track.url,
            bpm: track.bpm,
            camelotKey: track.camelot_key,
            energyStars: track.energy_stars,
            mixability: track.mixability,
            isWildcard: false,
            T0Beats: gridAnalysis.T0Beats,
            hasKick: gridAnalysis.hasKick,
            analysisStage: 'deep',
            ...(gridAnalysis.partialFactors ? { partialFactors: gridAnalysis.partialFactors } : {}),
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
    () => apiTracks
      .filter((track) => !serverTrackIds.has(track.trackId))
      .map((track) => ({
        ...track,
        isWildcard: libraryState.byId[track.trackId]?.isWildcard ?? track.isWildcard,
      })),
    [apiTracks, libraryState, serverTrackIds]
  );
  const displayedLocalTracks = useMemo(
    () => localTracks.map((track) => {
      const markers = markersFor(track.trackId);
      return markers.length > 0
        ? { ...track, partialFactors: [...(track.partialFactors ?? []), ...markers] }
        : track;
    }),
    [localTracks, markersFor]
  );
  const displayedLibraryState = useMemo(
    () => addTracks(emptyLibraryState(), [...displayedApiTracks, ...displayedLocalTracks]),
    [displayedApiTracks, displayedLocalTracks]
  );
  const selectableIds = useMemo(
    () => selectSelectableIds(displayedLibraryState),
    [displayedLibraryState]
  );
  
  // Derive queue IDs from queue state
  const queueIds = useMemo(() => selectQueueIds(queueState), [queueState]);

  const handleClearLocalLibrary = useCallback(async () => {
    for (const localUrl of localUrls.current) {
      URL.revokeObjectURL(localUrl);
    }
    localUrls.current.clear();
    setLocalTracks([]);
    setApiTracks([]);
    analyzingTrackIdsRef.current.clear();
    setAnalyzingTrackIds(new Set());
    setStorageError(null);
    setLocalIngestError(null);
    setSkippedFilesError(null);
    skippedFiles.current = [];
    setAnalysisError(null);
    setDeepAnalysisErrors({});
    setSyncError(null);
    setRepickTrackId(null);
    setRepickError(null);
    for (const trackId of queueIds) onRemoveFromQueue(trackId);
    logger.clear();
    window.localStorage.setItem('library-cleared', 'true');
  }, [onRemoveFromQueue, queueIds]);
  
  // Derive starter track
  const starterTrack = useMemo(() => selectStarterTrack(queueState), [queueState]);

  const libraryTracks = useMemo(() => selectAllTracks(displayedLibraryState), [displayedLibraryState]);

  // Convert library byId to record for QueueColumn
  const libraryTracksRecord = useMemo(() => displayedLibraryState.byId, [displayedLibraryState]);
  const handleAddTrackToQueue = useCallback((trackId: string) => {
    const track = libraryTracksRecord[trackId];
    if (!track || !hasAudioSource(track)) {
      setQueueError('This track has no audio file and cannot be mixed');
      return;
    }
    setQueueError(null);
    onAddToQueue(trackId);
  }, [libraryTracksRecord, onAddToQueue]);
  const queuedTracks = useMemo(
    () => queueIds
      .map((trackId) => libraryTracksRecord[trackId])
      .filter((track): track is LibraryTrack => track !== undefined)
      .map((track): AudioTrackSource => ({
        trackId: track.trackId,
        title: track.title,
        bpm: track.bpm,
        ...(!isPartial(track, 'T0') ? { T0Beats: track.T0Beats } : {}),
        ...(!isPartial(track, 'hasKick') ? { hasKick: track.hasKick } : {}),
        ...(track.deepAnalysis?.downbeatPositions
          ? { downbeatPositions: track.deepAnalysis.downbeatPositions }
          : {}),
        ...(track.deepAnalysis?.kickPositions
          ? { kickPositions: track.deepAnalysis.kickPositions }
          : {}),
        ...(track.deepAnalysis?.vocalRegions
          ? { vocalRegions: track.deepAnalysis.vocalRegions }
          : {}),
        ...(track.deepAnalysis?.vocalMapAssumedZero !== undefined
          ? { vocalMapAssumedZero: track.deepAnalysis.vocalMapAssumedZero }
          : {}),
        ...(track.url !== undefined ? { url: track.url } : {}),
        ...(track.localUrl ? { localUrl: track.localUrl } : {}),
      })),
    [libraryTracksRecord, queueIds]
  );
  const previewTracks = useMemo(
    () => queueIds
      .map((trackId) => libraryTracksRecord[trackId])
      .filter((track): track is LibraryTrack => track !== undefined)
      .map((track): PreviewTrack => ({
        trackId: track.trackId,
        title: track.title,
        bpm: track.bpm,
        ...(!isPartial(track, 'T0') && !isPartial(track, 'hasKick')
          ? { T0Beats: track.T0Beats, hasKick: track.hasKick }
          : {}),
        ...(track.deepAnalysis?.downbeatPositions
          ? { downbeatPositions: track.deepAnalysis.downbeatPositions }
          : {}),
        ...(track.deepAnalysis?.kickPositions
          ? { kickPositions: track.deepAnalysis.kickPositions }
          : {}),
        ...(track.deepAnalysis?.vocalRegions
          ? { vocalRegions: track.deepAnalysis.vocalRegions }
          : {}),
        ...(track.deepAnalysis?.vocalMapAssumedZero !== undefined
          ? { vocalMapAssumedZero: track.deepAnalysis.vocalMapAssumedZero }
          : {}),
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

  const attachLocalUrl = useCallback((trackId: string, url: string) => {
    localUrls.current.add(url);
    setLocalTracks((current) =>
      current.map((track) => (track.trackId === trackId ? { ...track, localUrl: url } : track))
    );
    setApiTracks((current) =>
      current.map((track) => (track.trackId === trackId ? { ...track, localUrl: url } : track))
    );
    setRepickTrackId((current) => (current === trackId ? null : current));
    setRepickError(null);
  }, []);

  const requestRepickFile = useCallback((trackId: string) => {
    setRepickTrackId(trackId);
    setRepickError(null);
  }, []);

  const handleTrackClick = useCallback((trackId: string) => {
    onTrackSelect(trackId);
    if (!persistence.needsFileIds.has(trackId)) return;
    // The click is the user gesture the browser needs to re-grant access to a stored handle;
    // only when that fails is the user asked to pick the file again.
    void restoreAccess(trackId).then((url) => {
      if (url) attachLocalUrl(trackId, url);
      else requestRepickFile(trackId);
    });
  }, [onTrackSelect, persistence.needsFileIds, restoreAccess, attachLocalUrl, requestRepickFile]);

  const handleRepickFile = useCallback((file: File | undefined) => {
    if (!file || !repickTrackId) return;
    const result = attachPickedFile(repickTrackId, file);
    if (result.ok) attachLocalUrl(repickTrackId, result.url);
    else setRepickError(result.message);
  }, [repickTrackId, attachPickedFile, attachLocalUrl]);

  const runDeepAnalysis = useCallback((
    trackId: string,
    pcm: Float32Array,
    sampleRate: number
  ) => {
    logger.info('[DEEP_ANALYSIS] Starting bounded deep analysis', { trackId });
    return logger.measure(
      'runDeepAnalysisWorkerLocal',
      () => runDeepAnalysisWorkerLocal(pcm, sampleRate, decodeWorkerUrl),
      { pcmLength: pcm.length, sampleRate }
    );
  }, []);

  const reAnalyzeTrack = useCallback(async (trackId: string): Promise<void> => {
    const track = libraryTracksRecord[trackId];
    if (!track) {
      logger.error('[DEEP_ANALYSIS] Cannot re-analyze a missing track', { trackId });
      return;
    }
    if (!track.localUrl && !track.url) {
      const message = 'No audio source is available for deep analysis';
      setDeepAnalysisErrors((current) => ({ ...current, [trackId]: message }));
      logger.error('[DEEP_ANALYSIS] Manual analysis has no audio source', { trackId });
      return;
    }
    if (!beginTrackAnalysis(trackId)) return;

    try {
      let bytes: Uint8Array;
      if (track.localUrl) {
        const response = await fetch(track.localUrl);
        if (!response.ok) throw new Error(`${track.title} could not be read from its local file`);
        bytes = new Uint8Array(await response.arrayBuffer());
      } else if (track.url) {
        const blob = await fetchAudioBlob(track.url);
        bytes = new Uint8Array(await blob.arrayBuffer());
      } else {
        throw new Error(`${track.title} has no audio source`);
      }

      const format = getDecodeFormat(sniffForLocal(bytes, track.title).format);
      const decoded = await logger.measure(
        'runDecodeWorkerLocal (deep re-analysis)',
        () => runDecodeWorkerLocal(bytes, format, decodeWorkerUrl),
        { format, byteLength: bytes.length, trackId }
      );
      if (!decoded.ok) throw new Error(`${decoded.error}: ${decoded.message}`);

      const deep = await runDeepAnalysis(trackId, decoded.value.pcm, decoded.value.sampleRate);
      if (!deep.ok) throw new Error(`${deep.error.code}: ${deep.error.message}`);
      if (!isPublishableAnalysis(deep.value)) {
        throw new Error('Deep analysis returned values outside the metadata contract');
      }

      const updatedTrack: LibraryTrack = {
        ...track,
        bpm: deep.value.bpm,
        camelotKey: deep.value.camelotKey,
        energyStars: computeStars(deep.value.energy, getAnalysisConfig().energy.stars),
        T0Beats: deep.value.T0Beats,
        hasKick: deep.value.hasKick,
        analysisStage: 'deep',
        deepAnalysis: deep.value,
        ...(track.partialFactors
          ? {
              partialFactors: track.partialFactors.filter(
                (factor) => factor !== 'T0' && factor !== 'hasKick'
              ),
            }
          : {}),
      };
      setLocalTracks((current) =>
        current.map((item) => item.trackId === trackId ? updatedTrack : item)
      );
      setApiTracks((current) =>
        current.map((item) => item.trackId === trackId ? updatedTrack : item)
      );
      if (await persistTrackAnalysis(updatedTrack)) setStorageError(null);
    } catch (error: unknown) {
      const message = error instanceof Error ? error.message : 'Deep analysis failed';
      setDeepAnalysisErrors((current) => ({ ...current, [trackId]: message }));
      logger.error('[DEEP_ANALYSIS] Manual analysis failed', { trackId, error: message });
    } finally {
      finishTrackAnalysis(trackId);
    }
  }, [
    beginTrackAnalysis,
    finishTrackAnalysis,
    libraryTracksRecord,
    persistTrackAnalysis,
    runDeepAnalysis,
  ]);

  const handleGenerateMixPlan = useCallback(() => {
    // MIXPLAN_AUTOFILL: add up to 10 compatible tracks to the queue
    const MIXPLAN_MAX = 10;
    const reportFailure = (reason: string): void => {
      setQueueError(reason);
      logger.error('[MIXPLAN] Generate MixPlan failed', { reason });
      console.error('[MIXPLAN] Generate MixPlan failed:', reason);
    };

    setQueueError(null);
    try {
      if (!bestMixPlanTrackId) {
        const remainingCount = selectableIds.filter((trackId) => !queueIds.includes(trackId)).length;
        reportFailure(
          selectableIds.length === 0
            ? 'No tracks meet the current MixPlan selection filters.'
            : remainingCount === 0
              ? 'All selectable tracks are already in the queue. Add more tracks or remove one from the queue.'
              : 'No eligible tracks are available under the current MixPlan constraints.'
        );
        return;
      }

      const tracksWithoutAudio = queueIds.filter((trackId) => {
        const track = libraryTracksRecord[trackId];
        return !track || !hasAudioSource(track);
      });
      if (tracksWithoutAudio.length > 0) {
        reportFailure('A queued track has no audio source. Re-pick its file before generating a MixPlan.');
        return;
      }

      const candidateIds = selectableIds.filter((trackId) => !queueIds.includes(trackId));
      const candidates = candidateIds
        .map((trackId) => libraryTracksRecord[trackId])
        .filter((track): track is LibraryTrack => track !== undefined);
      const audioCandidates = candidates.filter(hasAudioSource);
      if (audioCandidates.length === 0) {
        reportFailure(
          candidates.length > 0
            ? 'No available tracks have an audio source. Re-pick a file or upload audio before generating a MixPlan.'
            : 'No unqueued selectable tracks are available to add to this MixPlan.'
        );
        return;
      }

      const compatibleCandidates: string[] = [];
      let previousTrack: LibraryTrack | undefined;
      for (const track of audioCandidates) {
        if (!previousTrack) {
          compatibleCandidates.push(track.trackId);
          previousTrack = track;
          continue;
        }

        const bpmDifference =
          Number.isFinite(track.bpm) &&
          track.bpm > 0 &&
          Number.isFinite(previousTrack.bpm) &&
          previousTrack.bpm > 0
            ? Math.abs(track.bpm - previousTrack.bpm) / previousTrack.bpm
            : Number.POSITIVE_INFINITY;
        if (!Number.isFinite(bpmDifference) || bpmDifference > bpmTolerance) {
          logger.warn('[MIXPLAN] Skipping candidate outside BPM tolerance', {
            trackId: track.trackId,
            bpm: track.bpm,
            previousTrackId: previousTrack.trackId,
            previousBpm: previousTrack.bpm,
            tolerance: bpmTolerance,
          });
          continue;
        }

        compatibleCandidates.push(track.trackId);
        previousTrack = track;
        if (compatibleCandidates.length >= MIXPLAN_MAX) break;
      }

      for (const trackId of compatibleCandidates) {
        handleAddTrackToQueue(trackId);
      }
    } catch (error: unknown) {
      const reason = error instanceof Error ? error.message : String(error);
      reportFailure(`Could not generate a MixPlan: ${reason}`);
    }
  }, [
    bestMixPlanTrackId,
    bpmTolerance,
    selectableIds,
    queueIds,
    libraryTracksRecord,
    handleAddTrackToQueue,
  ]);

  const handleUploadFiles = useCallback(async (
    files: readonly File[],
    handles?: readonly (FileHandleLike | undefined)[]
  ) => {
    setLocalIngestError(null);
    setSkippedFilesError(null);
    skippedFiles.current = [];
    setAnalysisError(null);
    setSyncError(null);
    setStorageError(null);
    for (const [fileIndex, file] of files.entries()) {
      await queueUpload(file, handles?.[fileIndex]);
    }
  }, [queueUpload]);

  const processSingleUpload = useCallback(async (
    file: File,
    handle?: FileHandleLike
  ) => {
    window.localStorage.removeItem('library-cleared');
    let localUrl: string | undefined;
    let contentHash: string;
    let localTrack: LibraryTrack;
    let qcFlags: { qcIssueCodes: string[] } | undefined;
    let analysisInput: { pcm: Float32Array; sampleRate: number; durationMs: number };
    try {
      logger.info('[UPLOAD] Starting upload for file', { filename: file.name, size: file.size, type: file.type });
      localUrl = URL.createObjectURL(file);
      const durationSeconds = await getAudioDuration(localUrl);
      logger.info('[UPLOAD] Audio duration', { durationSeconds });
      const limits = checkLimitsForLocal(file, durationSeconds);
      if (!limits.ok) {
        if (limits.reason === 'SIZE' && limits.limit !== undefined) {
          logger.error('[UPLOAD] File size limit exceeded', {
            filename: file.name,
            size: file.size,
            limit: limits.limit,
          });
          reportSkippedFile(file.name, FILE_SIZE_LIMIT_MESSAGE);
          URL.revokeObjectURL(localUrl);
          localUrl = undefined;
          return;
        }
        if (limits.reason === 'DURATION' && limits.limit !== undefined) {
          throw new LocalIngestError('INVALID_ARGUMENT', `Audio exceeds the ${limits.limit}-second duration limit`);
        }
        throw new Error('Local audio limit check returned incomplete failure details');
      }

      const fileBytes = await file.arrayBuffer();
      const bytes = new Uint8Array(fileBytes);
      logger.info('[UPLOAD] File read into bytes', { byteLength: bytes.length });

      contentHash = await hashFileBytes(fileBytes);
      let cachedTrack: PersistedTrack | undefined;
      try {
        cachedTrack = await findTrackByContentHash(contentHash);
      } catch (error: unknown) {
        logger.warn('[UPLOAD] Local metadata lookup failed; continuing with server lookup', {
          filename: file.name,
          error: error instanceof Error ? error.message : String(error),
        });
      }
      if (cachedTrack) {
        localUrls.current.add(localUrl);
        const restoredTrack = persistedToLibraryTrack(cachedTrack, localUrl);
        setLocalTracks((current) => [...current, restoredTrack]);
        logger.info('[UPLOAD] Reused local analysis metadata', {
          trackId: cachedTrack.trackId,
          contentHash,
        });
        return;
      }

      let serverTrack: CatalogFeature | null = null;
      try {
        serverTrack = await fetchTrackByHash(contentHash);
      } catch (error: unknown) {
        logger.warn('[UPLOAD] Server metadata lookup failed; continuing with analysis', {
          filename: file.name,
          error: error instanceof Error ? error.message : String(error),
        });
      }
      if (serverTrack) {
        const restoredTrack = catalogToLibraryTrack(serverTrack, localUrl);
        localUrls.current.add(localUrl);
        await persistFetchedTrack({
          track: restoredTrack,
          contentHash,
          fileName: file.name,
          sizeBytes: file.size,
          durationMs: Math.round(durationSeconds * 1000),
          serverTrackId: serverTrack.track_id,
        });
        setLocalTracks((current) => [...current, restoredTrack]);
        logger.info('[UPLOAD] Reused server analysis metadata', {
          trackId: serverTrack.track_id,
          contentHash,
        });
        return;
      }

      const result = await ingestLocal(
        { bytes, filename: file.name, durationSeconds },
        {
          sniff: (audioBytes, filename) => {
            logger.info('[SNIFF] Sniffing audio format', { filename });
            const sniffed = sniffForLocal(audioBytes, filename);
            logger.info('[SNIFF] Format detected', { format: sniffed.format });
            return sniffed;
          },
          checkLimits: ({ durationSeconds: declaredDuration }) => {
            logger.info('[LIMITS] Checking limits', { durationSeconds: declaredDuration });
            const limits = checkLimitsForLocal(file, declaredDuration ?? 0);
            if (!limits.ok) {
              if (limits.reason === 'SIZE' && limits.limit !== undefined) {
                logger.error('[UPLOAD] File size limit exceeded', {
                  filename: file.name,
                  size: file.size,
                  limit: limits.limit,
                });
                throw new LocalIngestError('INVALID_ARGUMENT', FILE_SIZE_LIMIT_MESSAGE);
              }
              if (limits.reason === 'DURATION' && limits.limit !== undefined) {
                throw new LocalIngestError(
                  'INVALID_ARGUMENT',
                  `Audio exceeds the ${limits.limit}-second duration limit`
                );
              }
              throw new Error('Local audio limit check returned incomplete failure details');
            }
            logger.info('[LIMITS] Limits check passed');
          },
          decode: async (audioBytes, format) => {
            const decoded = await logger.measure(
              'runDecodeWorkerLocal',
              () => runDecodeWorkerLocal(
                audioBytes,
                getDecodeFormat(format),
                decodeWorkerUrl
              ),
              { format, byteLength: audioBytes.length }
            );
            if (!decoded.ok) {
              logger.error('[DECODE] Decode failed', { error: decoded.error, message: decoded.message });
              throw new LocalIngestError(decoded.error, decoded.message);
            }
            logger.info('[DECODE] Decode successful', { sampleRate: decoded.value.sampleRate, pcmLength: decoded.value.pcm.length, sha256: decoded.value.sha256 });
            return { ok: true, value: decoded.value };
          },
          // QC runs before the track exists. Reject-severity issues are limited to hard ingest
          // failures; QC quality warnings keep the track and expose their issue codes below.
          qc: async (pcm, sampleRate) => {
            const report = await logger.measure(
              'runQcWorkerLocal',
              () => runQcWorkerLocal(pcm, sampleRate, decodeWorkerUrl),
              { pcmLength: pcm.length, sampleRate }
            );
            if (!report.ok) {
              logger.error('[QC] QC failed', { error: report.error });
              throw new LocalIngestError('QC_FAILED', report.error.message);
            }
            logger.info('[QC] QC passed', { issues: report.value.issues.length });
            return report.value;
          },
          extractTags: (audioBytes, format) => {
            logger.info('[TAGS] Extracting tags', { format });
            const tags = extractTagsForLocal(audioBytes, getDecodeFormat(format));
            logger.info('[TAGS] Tags extracted', { displayMetadata: tags.displayMetadata });
            return { displayMetadata: Object.fromEntries(Object.entries(tags.displayMetadata)) };
          },
        }
      );

      const taggedTitle = result.displayMetadata.title;
      const qcIssueCodes = result.qc?.issues.map((issue) => issue.code) ?? [];
      qcFlags = qcIssueCodes.length > 0 ? { qcIssueCodes } : undefined;
      localTrack = {
        trackId: createLocalTrackId(),
        title: typeof taggedTitle === 'string' && taggedTitle.length > 0 ? taggedTitle : file.name,
        localUrl,
        bpm: 0,
        camelotKey: '--',
        energyStars: 0,
        mixability: 0,
        isWildcard: false,
        T0Beats: Number.NaN,
        hasKick: false,
        analysisStage: 'fast' as const,
        qcStatus: qcIssueCodes.length > 0 ? 'warning' as const : 'clean' as const,
        ...(qcFlags
          ? { partialFactors: ['fileQc', 'T0', 'hasKick'] as const, qcIssueCodes: qcFlags.qcIssueCodes }
          : { partialFactors: ['T0', 'hasKick'] as const }),
      };
      analysisInput = {
        pcm: result.pcm,
        sampleRate: result.sampleRate,
        durationMs: result.durationMs,
      };
      localUrls.current.add(localUrl);
      setLocalTracks((current) => [...current, localTrack]);
      beginTrackAnalysis(localTrack.trackId);
      logger.info('[UPLOAD] Local track added to UI', { trackId: localTrack.trackId, title: localTrack.title });
      if (qcIssueCodes.length > 0) {
        logger.info('[UPLOAD] Track added with QC warnings', {
          trackId: localTrack.trackId,
          issueCodes: qcIssueCodes,
        });
      }
    } catch (error: unknown) {
      if (localUrl) URL.revokeObjectURL(localUrl);
      const errorMsg = getLocalIngestErrorMessage(error);
      logger.error('[UPLOAD] Ingest failed', { error: errorMsg });
      setLocalIngestError(errorMsg);
      return;
    }

    // The local track is already playable; analysis and sync failures never remove it.
    logger.info('[ANALYSIS] Starting analysis', { trackId: localTrack.trackId });
    let analysis: Awaited<ReturnType<typeof runAnalysisWorkerLocal>>;
    try {
      analysis = await logger.measure(
        'runAnalysisWorkerLocal (fast)',
        () => runAnalysisWorkerLocal(
          analysisInput.pcm,
          analysisInput.sampleRate,
          decodeWorkerUrl
        ),
        { pcmLength: analysisInput.pcm.length, sampleRate: analysisInput.sampleRate }
      );
    } catch (error: unknown) {
      const errorMsg = `${file.name}: ${error instanceof Error ? error.message : 'analysis failed'}`;
      logger.error('[ANALYSIS] Analysis threw', { error: errorMsg });
      setAnalysisError(errorMsg);
      analysisInput.pcm = new Float32Array(0);
      finishTrackAnalysis(localTrack.trackId);
      return;
    }
    if (!analysis.ok || !isPublishableAnalysis(analysis.value)) {
      const errorMsg = analysis.ok
        ? `${file.name}: analysis returned values outside the metadata contract`
        : `${file.name}: ${analysis.error.code}: ${analysis.error.message}`;
      logger.error('[ANALYSIS] Analysis failed', { error: errorMsg, ok: analysis.ok });
      setAnalysisError(errorMsg);
      // Clear PCM to free memory
      analysisInput.pcm = new Float32Array(0);
      finishTrackAnalysis(localTrack.trackId);
      return;
    }
    logger.info('[ANALYSIS] Analysis successful', { trackId: localTrack.trackId, bpm: analysis.value.bpm, key: analysis.value.camelotKey, energy: analysis.value.energy });

    const { bpm, camelotKey, energy, T0Beats, hasKick } = analysis.value;
    const analyzedTrack: LibraryTrack = {
      ...localTrack,
      bpm,
      camelotKey,
      energyStars: computeStars(energy, getAnalysisConfig().energy.stars),
      T0Beats,
      hasKick,
      // Item 4 measures BPM, key and 4 of 9 energy factors; the six mixability
      // factors need grid/kick/vocal analysis that is not built yet (KI-A8, KI-A9).
      partialFactors: qcFlags ? ['mixability', 'energy', 'fileQc'] : ['mixability', 'energy'],
    };
    setLocalTracks((current) =>
      current.map((track) => (track.trackId === analyzedTrack.trackId ? analyzedTrack : track))
    );
    logger.info('[UPLOAD] Track updated with analysis', { trackId: analyzedTrack.trackId, bpm, camelotKey, energyStars: analyzedTrack.energyStars });

    const payload: AudioMetadataPayload = {
      content_hash: contentHash,
      filename: file.name,
      duration_ms: analysisInput.durationMs,
      size_bytes: file.size,
      title: localTrack.title,
      bpm,
      camelot_key: camelotKey,
      energy,
      // unit boundary: beats -> seconds (server registry stores the core's physical T0)
      t0_seconds: beatsToSeconds(T0Beats, bpm),
      has_kick: hasKick,
    };

    // IndexedDB is the source of truth: the track is saved and queued before any gateway sync.
    // A failed sync leaves it queued (badge) and never removes the track.
    logger.info('[PERSIST] Persisting analyzed track', { trackId: analyzedTrack.trackId });
    const persisted = await persistAnalyzed({
      track: analyzedTrack,
      contentHash,
      fileName: file.name,
      sizeBytes: file.size,
      durationMs: analysisInput.durationMs,
      ...(handle ? { handle } : {}),
      payload,
    });
    if (persisted) logger.info('[PERSIST] Track persisted to IndexedDB', { trackId: analyzedTrack.trackId });

    if (!persisted) {
      logger.info('[SYNC] Syncing metadata to gateway', { trackId: analyzedTrack.trackId });
      try {
        await ingestAudioMetadata(payload);
        logger.info('[SYNC] Metadata synced successfully', { trackId: analyzedTrack.trackId });
      } catch (error: unknown) {
        const errorMsg = `${file.name}: ${error instanceof Error ? error.message : String(error)}`;
        logger.error('[SYNC] Metadata sync failed', { error: errorMsg });
        setSyncError(errorMsg);
      }
    }

    try {
      const deep = await runDeepAnalysis(
        localTrack.trackId,
        analysisInput.pcm,
        analysisInput.sampleRate
      );
      if (deep.ok) {
        const updatedTrack: LibraryTrack = {
          ...analyzedTrack,
          analysisStage: 'deep',
          deepAnalysis: deep.value,
        };
        try {
          const persisted = await persistTrackAnalysis(updatedTrack);
          if (persisted) {
            setLocalTracks((current) => current.map((track) => track.trackId === localTrack.trackId
              ? updatedTrack
              : track));
            setStorageError(null);
            logger.info('[DEEP_ANALYSIS] Deep analysis complete', { trackId: localTrack.trackId });
          } else {
            setStorageError('Failed to save deep analysis');
            logger.error('[DEEP_ANALYSIS] Deep analysis persistence failed', { trackId: localTrack.trackId });
          }
        } catch (error: unknown) {
          setStorageError('Failed to save deep analysis');
          logger.error('[DEEP_ANALYSIS] Deep analysis persistence threw', {
            trackId: localTrack.trackId,
            error: error instanceof Error ? error.message : String(error),
          });
        }
      } else {
        logger.error('[DEEP_ANALYSIS] Deep analysis failed', { trackId: localTrack.trackId, error: deep.error });
      }
    } catch (error: unknown) {
      logger.error('[DEEP_ANALYSIS] Deep analysis threw', {
        trackId: localTrack.trackId,
        error: error instanceof Error ? error.message : String(error),
      });
    } finally {
      analysisInput.pcm = new Float32Array(0);
      console.log('[PIPELINE] Freed PCM memory for trackId:', localTrack.trackId);
      finishTrackAnalysis(localTrack.trackId);
    }
  }, [
    beginTrackAnalysis,
    finishTrackAnalysis,
    persistAnalyzed,
    persistTrackAnalysis,
    reportSkippedFile,
    runDeepAnalysis,
  ]);
  processSingleUploadRef.current = processSingleUpload;

  const handlePlayMix = useCallback(
    () => preview.preview(previewTracks),
    [preview, previewTracks]
  );
  const handleExportMix = useCallback(
    () => audioPlayer.exportMix(queuedTracks, { format: exportFormat }),
    [audioPlayer, queuedTracks, exportFormat]
  );

  return (
    <div className="mixplan-app" data-testid="mixplan-app">
      <header className="mixplan-header" data-testid="mixplan-header">
        <h1 data-testid="app-title">OTOMIX MixPlan</h1>
        <button
          type="button"
          data-testid="clear-local-library"
          onClick={() => void handleClearLocalLibrary()}
          disabled={persistence.hydrating}
        >
          Clear local library
        </button>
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
          {localIngestError && (
            <p className="api-error" role="alert">
              Unable to process local audio: {localIngestError}
            </p>
          )}
          {skippedFilesError && (
            <p className="api-error" role="alert" data-testid="skipped-files-error">
              {skippedFilesError}
            </p>
          )}
          {analysisError && (
            <p className="api-error" role="alert" data-testid="analysis-error">
              Analysis failed (track kept locally, not synced): {analysisError}
            </p>
          )}
          {syncError && (
            <p className="api-error" role="alert" data-testid="sync-error">
              Metadata sync failed (track kept locally): {syncError}
            </p>
          )}
          {storageError && (
            <p className="api-error" role="alert" data-testid="storage-error">
              Local storage unavailable (track kept for this session only): {storageError}
            </p>
          )}
          {repickTrackId && (
            <div className="repick-prompt" role="alert" data-testid="repick-prompt">
              <span>
                The original file for this track could not be re-opened. Pick it again to restore playback.
              </span>
              <input
                id="repick-upload-input"
                name="repick-upload"
                type="file"
                accept=".mp3,.wav,.flac,audio/*"
                aria-label="Re-pick audio file"
                data-testid="repick-input"
                onChange={(event) => {
                  handleRepickFile(event.target.files?.[0]);
                  event.target.value = '';
                }}
              />
              <button
                type="button"
                data-testid="repick-dismiss"
                onClick={() => {
                  setRepickTrackId(null);
                  setRepickError(null);
                }}
              >
                Dismiss
              </button>
              {repickError && <span data-testid="repick-error">{repickError}</span>}
            </div>
          )}
          <LibraryColumn
            tracks={libraryTracks}
            loading={loading || ((apiLoading || persistence.hydrating) && localTracks.length === 0)}
            selectableIds={selectableIds}
            onTrackClick={handleTrackClick}
            onPlayTrack={audioPlayer.playTrack}
            onStopAudio={audioPlayer.stop}
            analyzingTrackIds={analyzingTrackIds}
            analysisErrors={deepAnalysisErrors}
            currentTrackId={audioPlayer.currentTrackId}
            onUploadFiles={handleUploadFiles}
            onReAnalyzeTrack={reAnalyzeTrack}
            onRepickFile={requestRepickFile}
          />
        </div>
        <div className="column-wrapper queue-wrapper" data-testid="queue-wrapper">
          <QueueColumn
            queueIds={queueIds}
            libraryTracks={libraryTracksRecord}
            onAddToQueue={handleAddTrackToQueue}
            onRemoveFromQueue={onRemoveFromQueue}
            onReorderQueue={onReorderQueue}
            onSetStarterTrack={onSetStarterTrack}
            onGenerateMixPlan={handleGenerateMixPlan}
            onPlayTrack={audioPlayer.playTrack}
            onStopAudio={preview.stop}
            onPlayMix={handlePlayMix}
            onExportMix={handleExportMix}
            exportFormat={exportFormat}
            onExportFormatChange={setExportFormat}
            exportStage={audioPlayer.exportStage}
            exportProgress={audioPlayer.exportProgress}
            exportElapsedMs={audioPlayer.exportElapsedMs}
            onCancelExport={audioPlayer.cancelExport}
            currentTrackId={audioPlayer.currentTrackId}
            isPlayingMix={audioPlayer.isPlayingMix || previewObserver.status !== 'idle'}
            isExporting={audioPlayer.isExporting}
            isPreviewing={previewObserver.status !== 'idle'}
            previewDegraded={false}
          />
          {queueError && (
            <p className="api-error" role="alert" data-testid="queue-error">
              {queueError}
            </p>
          )}
        </div>
      </div>
      {previewObserver.status === 'playing' &&
        previewObserver.currentBeat !== null &&
        previewObserver.totalBeats !== null && (
          <p className="preview-progress" role="status" data-testid="preview-progress">
            {previewObserver.currentBeat.toFixed(1)} / {previewObserver.totalBeats.toFixed(1)} beats
          </p>
        )}
      {previewObserver.status === 'playing' && previewObserver.degraded && (
        <p className="preview-degraded" role="status" data-testid="preview-degraded">
          Degraded preview: AudioWorklet unavailable or frame timing exceeded; chop windows skipped when AudioWorklet is unavailable.
        </p>
      )}
      {previewObserver.error && <p className="audio-error" role="alert" data-testid="preview-error">{previewObserver.error}</p>}
      {audioPlayer.error && <p className="audio-error" role="alert">{audioPlayer.error}</p>}
    </div>
  );
}