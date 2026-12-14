import React, { createContext, useCallback, useContext, useEffect, useRef, useState } from 'react';
import {
  DEFAULT_EXPORT_FORMAT,
  ExportFormatUnavailableError,
  getExportFormat,
} from '@otomix/core';
import type { AudioParamAutomation, ExportFormatId, TransitionPlan } from '@otomix/core';
import { fetchAudioBlob } from '../api/client';
import { createDspChain } from './dsp-chain';
import { beatsToSeconds } from './beat-time';
import type { DspChain } from './dsp-chain';
import { exportMixToBytes } from './offline-export';
import type { ExportProgressUpdate, ExportStage, MixTransition } from './offline-export';
import {
  createExportTraceContext,
  logExportError,
  logExportStage,
} from './export-telemetry';
import type { ExportTraceContext } from './export-telemetry';
import { openSaveTarget } from './save-target';
import { PREVIEW_TIMELINE_FALLBACK_BPM } from './playback-schedule';
import type { PlaybackSchedule, PlayMixOptions, PreviewHandle, SliceEvent } from './playback-schedule';
import { scheduleBufferSlices } from './slice-scheduler';
import { fileTimestamp } from '../utils/file-timestamp';
import { logger } from '../utils/logger';

export type { ExportStage, MixTransition } from './offline-export';
export type { PlaybackGainRamp, PlaybackSchedule, PlayMixOptions, PreviewHandle } from './playback-schedule';

export interface AudioTrackSource {
  readonly trackId: string;
  readonly title: string;
  readonly url?: string | null;
  readonly localUrl?: string;
  readonly bpm?: number;
  /** First downbeat in beats of the track's own tempo. */
  readonly T0Beats?: number;
  /** Track-relative beat-1 positions in beats, used to anchor full transition windows. */
  readonly downbeatPositions?: readonly number[];
  readonly hasKick?: boolean;
  /** Track-relative kick positions in beats, used to create chop slices. */
  readonly kickPositions?: readonly number[];
  /** Track-relative vocal intervals from deep analysis. */
  readonly vocalRegions?: readonly { readonly startBeat: number; readonly endBeat: number }[];
  readonly vocalMapAssumedZero?: boolean;
}

export interface ScheduleTransitionRequest {
  readonly plan: TransitionPlan;
  readonly automations: readonly AudioParamAutomation[];
  /** Beats from now to beat 0 of the transition (at `plan.mappedBpm`); defaults to 0. */
  readonly startDelayBeats?: number;
}

export interface ExportMixRequest {
  readonly format?: ExportFormatId;
  /** Compiled transitions to render into the file, offset from the start of the mix. */
  readonly transitions?: readonly MixTransition[];
}

interface AudioPlayerValue {
  readonly currentTrackId: string | null;
  readonly isPlayingMix: boolean;
  readonly isExporting: boolean;
  /** Current phase of a running export (null when idle or while the save dialog is open). */
  readonly exportStage: ExportStage | null;
  readonly exportProgress: number | null;
  readonly exportElapsedMs: number;
  readonly error: string | null;
  /** True when AudioWorklet effects are unavailable; buffer-scheduled slices and native EQ still apply. */
  readonly isDspDegraded: boolean;
  readonly playTrack: (track: AudioTrackSource) => Promise<void>;
  /** With `options.schedule` the schedule owns track starts and gains; the promise resolves on end or `stop()`. */
  readonly playMix: (tracks: readonly AudioTrackSource[], options?: PlayMixOptions) => Promise<void>;
  /** Creates the audio engine without starting playback, so a transition can be scheduled first. */
  readonly preparePreview: () => Promise<PreviewHandle>;
  readonly prepareSlicePlayback: (
    tracks: readonly AudioTrackSource[],
    bufferTrackIds: readonly string[],
    signal: AbortSignal
  ) => Promise<void>;
  /** Drops scheduled worklet events and resets native EQ/filter automation. */
  readonly clearSchedule: () => void;
  /** Renders the queue offline, encodes it and saves it to disk. Call directly from a click handler. */
  readonly exportMix: (tracks: readonly AudioTrackSource[], request?: ExportMixRequest) => Promise<void>;
  readonly cancelExport: () => void;
  readonly stop: () => void;
  /** Applies a compiled transition (DspPort.scheduleTransition) to the live playback chain. */
  readonly scheduleTransition: (request: ScheduleTransitionRequest) => void;
}

interface AudioEngine {
  readonly context: AudioContext;
  readonly masterGain: GainNode;
  readonly dsp: DspChain;
}

interface AudioSession {
  readonly controller: AbortController;
  readonly audios: Set<HTMLAudioElement>;
  readonly sources: Set<MediaElementAudioSourceNode>;
  readonly bufferSources: Set<AudioBufferSourceNode>;
  readonly gains: Set<GainNode>;
  readonly objectUrls: Set<string>;
}

interface PreparedAudio {
  readonly track: AudioTrackSource;
  readonly audio: HTMLAudioElement;
  readonly gain: GainNode;
}

interface ScheduledTrackAudio {
  readonly gain: GainNode;
  readonly slices: readonly SliceEvent[];
  readonly media?: PreparedAudio;
  readonly buffer?: AudioBuffer;
}

const AudioPlayerContext = createContext<AudioPlayerValue | null>(null);
const CROSSFADE_SECONDS = 4;

function messageOf(error: unknown): string {
  return error instanceof Error ? error.message : 'Audio playback failed';
}

async function loadTrackBytes(
  track: AudioTrackSource,
  signal: AbortSignal,
  trace?: ExportTraceContext
): Promise<ArrayBuffer> {
  if (trace) {
    logExportStage(trace, 'track-load-started', {
      trackId: track.trackId,
      hasLocalUrl: Boolean(track.localUrl),
      hasServerUrl: Boolean(track.url),
    });
  }
  if (track.localUrl?.startsWith('blob:')) {
    const response = await fetch(track.localUrl, { signal });
    if (!response.ok) throw new Error(`${track.title} could not be read from local storage`);
    const bytes = await response.arrayBuffer();
    if (trace) {
      logExportStage(trace, 'track-load-completed', {
        trackId: track.trackId,
        sourceKind: 'local',
        byteLength: bytes.byteLength,
      });
    }
    return bytes;
  }
  if (!track.url) throw new Error(`${track.title} has no local audio file`);
  const blob = await fetchAudioBlob(track.url, signal);
  const bytes = await blob.arrayBuffer();
  if (trace) {
    logExportStage(trace, 'track-load-completed', {
      trackId: track.trackId,
      sourceKind: 'server',
      byteLength: bytes.byteLength,
    });
  }
  return bytes;
}

function waitForMetadata(audio: HTMLAudioElement, signal: AbortSignal): Promise<void> {
  if (audio.readyState >= HTMLMediaElement.HAVE_METADATA && Number.isFinite(audio.duration)) {
    return Promise.resolve();
  }
  return new Promise((resolve, reject) => {
    const cleanup = () => {
      audio.removeEventListener('loadedmetadata', onLoaded);
      audio.removeEventListener('error', onError);
      signal.removeEventListener('abort', onAbort);
    };
    const onLoaded = () => {
      cleanup();
      resolve();
    };
    const onError = () => {
      cleanup();
      reject(new Error(`Unable to load audio track: ${audio.currentSrc || audio.src}`));
    };
    const onAbort = () => {
      cleanup();
      reject(new DOMException('Playback was stopped', 'AbortError'));
    };
    audio.addEventListener('loadedmetadata', onLoaded);
    audio.addEventListener('error', onError);
    signal.addEventListener('abort', onAbort, { once: true });
    if (signal.aborted) onAbort();
  });
}

function seekTo(audio: HTMLAudioElement, seconds: number, signal: AbortSignal): Promise<void> {
  if (!Number.isFinite(seconds) || seconds < 0 || seconds >= audio.duration) {
    return Promise.reject(new RangeError('Preview track start offset is outside the audio duration'));
  }
  if (seconds === 0 || audio.currentTime === seconds) return Promise.resolve();

  return new Promise((resolve, reject) => {
    const cleanup = () => {
      audio.removeEventListener('seeked', onSeeked);
      audio.removeEventListener('error', onError);
      signal.removeEventListener('abort', onAbort);
    };
    const onSeeked = () => {
      cleanup();
      resolve();
    };
    const onError = () => {
      cleanup();
      reject(new Error(`Audio seek failed: ${audio.currentSrc || audio.src}`));
    };
    const onAbort = () => {
      cleanup();
      reject(new DOMException('Playback was stopped', 'AbortError'));
    };
    audio.addEventListener('seeked', onSeeked);
    audio.addEventListener('error', onError);
    signal.addEventListener('abort', onAbort, { once: true });
    if (signal.aborted) {
      onAbort();
      return;
    }
    audio.currentTime = seconds;
  });
}

function waitForEnded(audio: HTMLAudioElement, signal: AbortSignal): Promise<void> {
  if (audio.ended) return Promise.resolve();
  return new Promise((resolve, reject) => {
    const cleanup = () => {
      audio.removeEventListener('ended', onEnded);
      audio.removeEventListener('error', onError);
      signal.removeEventListener('abort', onAbort);
    };
    const onEnded = () => {
      cleanup();
      resolve();
    };
    const onError = () => {
      cleanup();
      reject(new Error(`Audio playback failed: ${audio.currentSrc || audio.src}`));
    };
    const onAbort = () => {
      cleanup();
      reject(new DOMException('Playback was stopped', 'AbortError'));
    };
    audio.addEventListener('ended', onEnded);
    audio.addEventListener('error', onError);
    signal.addEventListener('abort', onAbort, { once: true });
    if (signal.aborted) onAbort();
  });
}

function waitForSourceEnded(source: AudioBufferSourceNode, signal: AbortSignal): Promise<void> {
  return new Promise((resolve, reject) => {
    const cleanup = () => {
      source.removeEventListener('ended', onEnded);
      signal.removeEventListener('abort', onAbort);
    };
    const onEnded = () => {
      cleanup();
      resolve();
    };
    const onAbort = () => {
      cleanup();
      reject(new DOMException('Playback was stopped', 'AbortError'));
    };
    source.addEventListener('ended', onEnded, { once: true });
    signal.addEventListener('abort', onAbort, { once: true });
    if (signal.aborted) onAbort();
  });
}

function waitFor(seconds: number, signal: AbortSignal): Promise<void> {
  if (seconds <= 0) return Promise.resolve();
  return new Promise((resolve, reject) => {
    const timer = window.setTimeout(() => {
      signal.removeEventListener('abort', onAbort);
      resolve();
    }, seconds * 1000);
    const onAbort = () => {
      window.clearTimeout(timer);
      reject(new DOMException('Playback was stopped', 'AbortError'));
    };
    signal.addEventListener('abort', onAbort, { once: true });
    if (signal.aborted) onAbort();
  });
}

export function AudioPlayerProvider({ children }: { readonly children: React.ReactNode }): React.ReactElement {
  const engineRef = useRef<AudioEngine | null>(null);
  const enginePromiseRef = useRef<Promise<AudioEngine> | null>(null);
  const unmountedRef = useRef(false);
  const sessionRef = useRef<AudioSession | null>(null);
  const exportRef = useRef<AbortController | null>(null);
  const renderStartedAtRef = useRef<number | null>(null);
  const preparedBuffersRef = useRef(new Map<string, AudioBuffer>());
  const [currentTrackId, setCurrentTrackId] = useState<string | null>(null);
  const [isPlayingMix, setIsPlayingMix] = useState(false);
  const [isExporting, setIsExporting] = useState(false);
  const [exportStage, setExportStage] = useState<ExportStage | null>(null);
  const [exportProgress, setExportProgress] = useState<number | null>(null);
  const [exportElapsedMs, setExportElapsedMs] = useState(0);
  const [error, setError] = useState<string | null>(null);
  const [isDspDegraded, setIsDspDegraded] = useState(false);

  const getEngine = useCallback((): Promise<AudioEngine> => {
    if (engineRef.current) return Promise.resolve(engineRef.current);
    if (enginePromiseRef.current) return enginePromiseRef.current;
    if (typeof window.AudioContext !== 'function') {
      return Promise.reject(new Error('This browser does not support Web Audio'));
    }
    const context = new window.AudioContext();
    const masterGain = context.createGain();
    masterGain.connect(context.destination);
    const pending = createDspChain(context, masterGain, {
      onWorkletError: (message) => setError(`DSP worklet rejected a schedule: ${message}`),
    }).then((dsp) => {
      const engine: AudioEngine = { context, masterGain, dsp };
      if (unmountedRef.current) {
        dsp.dispose();
        void context.close().catch(() => undefined);
        throw new DOMException('Audio player was unmounted', 'AbortError');
      }
      engineRef.current = engine;
      setIsDspDegraded(dsp.driver.isDegraded());
      return engine;
    });
    enginePromiseRef.current = pending;
    pending.catch(() => {
      if (enginePromiseRef.current === pending) enginePromiseRef.current = null;
    });
    return pending;
  }, []);

  const disposeSession = useCallback((session: AudioSession) => {
    // A disposed session is already flushed; flushing again could wipe a schedule applied since.
    const alreadyDisposed = session.controller.signal.aborted;
    session.controller.abort();
    for (const audio of session.audios) {
      audio.pause();
      audio.removeAttribute('src');
      audio.load();
    }
    for (const source of session.bufferSources) {
      source.stop();
      source.disconnect();
    }
    for (const source of session.sources) source.disconnect();
    for (const gain of session.gains) gain.disconnect();
    for (const objectUrl of session.objectUrls) URL.revokeObjectURL(objectUrl);
    session.audios.clear();
    session.sources.clear();
    session.bufferSources.clear();
    session.gains.clear();
    session.objectUrls.clear();
    if (!alreadyDisposed) engineRef.current?.dsp.driver.flush();
  }, []);

  const prepareAudio = useCallback(async (
    track: AudioTrackSource,
    session: AudioSession,
    engine: AudioEngine,
    initialGain: number
  ): Promise<PreparedAudio> => {
    logger.info('[PLAYBACK] Preparing track source', {
      trackId: track.trackId,
      hasLocalUrl: Boolean(track.localUrl),
      hasServerUrl: Boolean(track.url),
    });
    let sourceUrl = track.localUrl;
    if (!sourceUrl?.startsWith('blob:')) {
      if (!track.url) throw new Error(`${track.title} has no local audio file`);
      const blob = await fetchAudioBlob(track.url, session.controller.signal);
      if (session.controller.signal.aborted) {
        throw new DOMException('Playback was stopped', 'AbortError');
      }

      sourceUrl = URL.createObjectURL(blob);
      session.objectUrls.add(sourceUrl);
    }

    const audio = new Audio();
    audio.preload = 'auto';
    audio.src = sourceUrl;
    session.audios.add(audio);
    audio.load();
    await waitForMetadata(audio, session.controller.signal);
    logger.info('[PLAYBACK] Track metadata ready', {
      trackId: track.trackId,
      durationSeconds: audio.duration,
      readyState: audio.readyState,
    });

    const source = engine.context.createMediaElementSource(audio);
    const gain = engine.context.createGain();
    gain.gain.setValueAtTime(initialGain, engine.context.currentTime);
    source.connect(gain);
    gain.connect(engine.dsp.inputForTrack(track.trackId));
    session.sources.add(source);
    session.gains.add(gain);
    return { track, audio, gain };
  }, []);

  const playPrepared = useCallback(async (prepared: PreparedAudio): Promise<void> => {
    logger.info('[PLAYBACK] Starting audio element', { trackId: prepared.track.trackId });
    await prepared.audio.play();
    setCurrentTrackId(prepared.track.trackId);
  }, []);

  /** Starts each track at its scheduled context time; per-track gain ramps come from the schedule only. */
  const playScheduled = useCallback(async (
    tracks: readonly AudioTrackSource[],
    schedule: PlaybackSchedule,
    session: AudioSession,
    engine: AudioEngine
  ): Promise<void> => {
    if (schedule.trackStartsBeats.length !== tracks.length) {
      throw new Error('Preview schedule does not match the queued tracks');
    }
    if (
      schedule.trackStartOffsetsSeconds !== undefined &&
      schedule.trackStartOffsetsSeconds.length !== tracks.length
    ) {
      throw new Error('Preview source offsets do not match the queued tracks');
    }
    const { context } = engine;
    const legacyBpm = typeof schedule.bpm === 'number' &&
      Number.isFinite(schedule.bpm) &&
      schedule.bpm > 0
      ? schedule.bpm
      : PREVIEW_TIMELINE_FALLBACK_BPM;
    const tempoMap = schedule.tempoMap ?? [
      { beat: 0, bpm: legacyBpm },
    ];
    const timelineBpm = tempoMap[0]?.bpm ?? PREVIEW_TIMELINE_FALLBACK_BPM;
    // unit boundary: beats -> seconds (all AudioParam times below)
    const at = (beats: number) => schedule.startAt + beatsToSeconds(beats, timelineBpm);
    const bufferTrackIds = new Set(schedule.bufferTrackIds ?? schedule.slices?.map((slice) => slice.trackId) ?? []);
    const preparedTracks: ScheduledTrackAudio[] = await Promise.all(tracks.map(async (track, index) => {
      const trackSlices = schedule.slices?.filter((slice) => slice.trackId === track.trackId) ?? [];
      if (!bufferTrackIds.has(track.trackId)) {
        const media = await prepareAudio(track, session, engine, index === 0 ? 1 : 0);
        return {
          gain: media.gain,
          media,
          slices: trackSlices,
        };
      }

      let buffer = preparedBuffersRef.current.get(track.trackId);
      if (!buffer) {
        const bytes = await loadTrackBytes(track, session.controller.signal);
        buffer = await context.decodeAudioData(bytes);
      }
      preparedBuffersRef.current.delete(track.trackId);
      const gain = context.createGain();
      gain.gain.setValueAtTime(index === 0 ? 1 : 0, context.currentTime);
      gain.connect(engine.dsp.inputForTrack(track.trackId));
      session.gains.add(gain);
      return { gain, buffer, slices: trackSlices };
    }));

    await Promise.all(preparedTracks.map((prepared, index) =>
      prepared.media
        ? seekTo(
            prepared.media.audio,
            schedule.trackStartOffsetsSeconds?.[index] ?? 0,
            session.controller.signal
          )
        : Promise.resolve()
    ));

    for (const [index, prepared] of preparedTracks.entries()) {
      for (const ramp of schedule.gainRamps) {
        if (ramp.trackIndex !== index) continue;
        prepared.gain.gain.setValueAtTime(ramp.startGain, at(ramp.startBeat));
        prepared.gain.gain.linearRampToValueAtTime(ramp.endGain, at(ramp.endBeat));
      }
    }

    let lastEnded: Promise<void> = Promise.resolve();
    for (const [index, prepared] of preparedTracks.entries()) {
      if (prepared.buffer) {
        let terminalSource: AudioBufferSourceNode;
        if (prepared.slices.length > 0) {
          const track = tracks[index]!;
          if (typeof track.bpm !== 'number' || !Number.isFinite(track.bpm) || track.bpm <= 0) {
            throw new RangeError(`Track ${track.trackId} needs a positive BPM for slice playback`);
          }
          const scheduled = scheduleBufferSlices(
            context,
            prepared.buffer,
            prepared.gain,
            prepared.slices,
            track.bpm,
            timelineBpm,
            schedule.startAt,
            {
              stopAtWindowEnd: schedule.trackStartsBeats[index + 1] !== undefined &&
                prepared.slices.some((slice) =>
                  Math.abs(slice.transitionStartBeat - schedule.trackStartsBeats[index + 1]!) < 1e-9
                ),
            }
          );
          terminalSource = scheduled.finalSource;
          for (const source of scheduled.sources) {
            session.bufferSources.add(source);
            source.addEventListener('ended', () => session.bufferSources.delete(source), { once: true });
          }
        } else {
          const source = context.createBufferSource();
          source.buffer = prepared.buffer;
          source.connect(prepared.gain);
          source.start(at(schedule.trackStartsBeats[index]!), schedule.trackStartOffsetsSeconds?.[index] ?? 0);
          terminalSource = source;
          session.bufferSources.add(source);
          source.addEventListener('ended', () => session.bufferSources.delete(source), { once: true });
        }
        if (index === tracks.length - 1) {
          lastEnded = waitForSourceEnded(terminalSource, session.controller.signal);
        }
      }
    }

    for (const [index, prepared] of preparedTracks.entries()) {
      if (!prepared.media) continue;
      await waitFor(at(schedule.trackStartsBeats[index]!) - context.currentTime, session.controller.signal);
      await playPrepared(prepared.media);
      if (index === tracks.length - 1) {
        lastEnded = waitForEnded(prepared.media.audio, session.controller.signal);
      }
    }
    await lastEnded;
  }, [playPrepared, prepareAudio]);

  const runPlayback = useCallback(async (
    tracks: readonly AudioTrackSource[],
    schedule?: PlaybackSchedule
  ): Promise<void> => {
    setError(null);
    logger.info('[PLAYBACK] Mix requested', {
      trackCount: tracks.length,
      tracks: tracks.map((track) => ({
        trackId: track.trackId,
        hasLocalUrl: Boolean(track.localUrl),
        hasServerUrl: Boolean(track.url),
      })),
      scheduled: Boolean(schedule),
    });
    if (tracks.length === 0) {
      setError('Add audio tracks to the Queue before playing a mix');
      return;
    }

    if (sessionRef.current) disposeSession(sessionRef.current);
    const session: AudioSession = {
      controller: new AbortController(),
      audios: new Set(),
      sources: new Set(),
      bufferSources: new Set(),
      gains: new Set(),
      objectUrls: new Set(),
    };
    sessionRef.current = session;
    setIsPlayingMix(tracks.length > 1);

    try {
      const engine = await getEngine();
      await engine.context.resume();
      logger.info('[PLAYBACK] Audio engine ready', { state: engine.context.state });

      if (schedule) {
        await playScheduled(tracks, schedule, session, engine);
        return;
      }

      let current = await prepareAudio(tracks[0]!, session, engine, 1);
      await playPrepared(current);
      let currentEnded = waitForEnded(current.audio, session.controller.signal);

      for (const track of tracks.slice(1)) {
        const next = await prepareAudio(track, session, engine, 0);
        const fadeDuration = Math.min(CROSSFADE_SECONDS, current.audio.duration, next.audio.duration);
        const untilFade = Math.max(0, current.audio.duration - fadeDuration);
        await Promise.race([waitFor(untilFade, session.controller.signal), currentEnded]);
        if (session.controller.signal.aborted) return;

        await playPrepared(next);
        const now = engine.context.currentTime;
        current.gain.gain.cancelScheduledValues(now);
        current.gain.gain.setValueAtTime(current.gain.gain.value, now);
        current.gain.gain.linearRampToValueAtTime(0, now + fadeDuration);
        next.gain.gain.cancelScheduledValues(now);
        next.gain.gain.setValueAtTime(0, now);
        next.gain.gain.linearRampToValueAtTime(1, now + fadeDuration);

        await currentEnded;
        current.audio.pause();
        current = next;
        currentEnded = waitForEnded(current.audio, session.controller.signal);
      }

      await currentEnded;
    } catch (playbackError) {
      if (!session.controller.signal.aborted) {
        logger.error('[PLAYBACK] Mix failed', {
          trackIds: tracks.map((track) => track.trackId),
          error: messageOf(playbackError),
        });
        setError(messageOf(playbackError));
      }
    } finally {
      disposeSession(session);
      preparedBuffersRef.current.clear();
      if (sessionRef.current === session) {
        sessionRef.current = null;
        setCurrentTrackId(null);
        setIsPlayingMix(false);
      }
    }
  }, [disposeSession, getEngine, playPrepared, playScheduled, prepareAudio]);

  const playTrack = useCallback((track: AudioTrackSource) => runPlayback([track]), [runPlayback]);
  const playMix = useCallback(
    (tracks: readonly AudioTrackSource[], options: PlayMixOptions = {}) => runPlayback(tracks, options.schedule),
    [runPlayback]
  );

  const preparePreview = useCallback(async (): Promise<PreviewHandle> => {
    setError(null);
    const engine = await getEngine();
    await engine.context.resume();
    return {
      sampleRate: engine.context.sampleRate,
      isDegraded: engine.dsp.driver.isDegraded(),
      now: () => engine.context.currentTime,
    };
  }, [getEngine]);

  const prepareSlicePlayback = useCallback(async (
    tracks: readonly AudioTrackSource[],
    bufferTrackIds: readonly string[],
    signal: AbortSignal
  ): Promise<void> => {
    if (bufferTrackIds.length === 0) return;
    const engine = await getEngine();
    await engine.context.resume();
    const trackIds = new Set(bufferTrackIds);
    const newlyPrepared: string[] = [];
    try {
      for (const track of tracks) {
        if (!trackIds.has(track.trackId) || preparedBuffersRef.current.has(track.trackId)) continue;
        if (signal.aborted) throw new DOMException('Playback was stopped', 'AbortError');
        const bytes = await loadTrackBytes(track, signal);
        const buffer = await engine.context.decodeAudioData(bytes);
        if (signal.aborted) throw new DOMException('Playback was stopped', 'AbortError');
        preparedBuffersRef.current.set(track.trackId, buffer);
        newlyPrepared.push(track.trackId);
      }
    } catch (error) {
      for (const trackId of newlyPrepared) preparedBuffersRef.current.delete(trackId);
      throw error;
    }
  }, [getEngine]);

  const clearSchedule = useCallback(() => {
    engineRef.current?.dsp.driver.flush();
    preparedBuffersRef.current.clear();
  }, []);

  const abortExport = useCallback((reason: string) => {
    const controller = exportRef.current;
    if (controller && !controller.signal.aborted) controller.abort(reason);
  }, []);

  const cancelExport = useCallback(() => {
    abortExport('Export cancelled by user');
  }, [abortExport]);

  const exportMix = useCallback(
    async (tracks: readonly AudioTrackSource[], request: ExportMixRequest = {}): Promise<void> => {
      setError(null);
      if (exportRef.current) {
        setError('An export is already running');
        return;
      }
      const formatId = request.format ?? DEFAULT_EXPORT_FORMAT;
      const format = getExportFormat(formatId);
      const fileName = `otomix-mix-${fileTimestamp()}${format.extension}`;
      const trace = createExportTraceContext(formatId, tracks.length);
      setExportStage(null);
      setExportProgress(null);
      setExportElapsedMs(0);
      logExportStage(trace, 'mix-requested', {
        format: formatId,
        fileName,
        tracks: tracks.map((track) => ({
          trackId: track.trackId,
          hasLocalUrl: Boolean(track.localUrl),
          hasServerUrl: Boolean(track.url),
        })),
      });
      if (!format.available) {
        setError(new ExportFormatUnavailableError(format).message);
        return;
      }
      if (tracks.length === 0) {
        setError('Add audio tracks to the Queue before exporting a mix');
        return;
      }

      const controller = new AbortController();
      exportRef.current = controller;
      const onAbort = () => {
        const reason = controller.signal.reason;
        logExportStage(trace, 'cancelled', {
          reason: reason instanceof Error ? reason.message : String(reason ?? 'Export aborted'),
        });
        if (!unmountedRef.current) {
          setExportStage('cancelled');
          setExportProgress(null);
          setExportElapsedMs(0);
        }
      };
      controller.signal.addEventListener('abort', onAbort, { once: true });
      setIsExporting(true);
      try {
        // First await on purpose: the save dialog needs the click's user activation, a render outlives it.
        const target = await openSaveTarget(format, fileName, trace);
        if (!target) return;
        logExportStage(trace, 'save-target-ready', { targetKind: target.kind });

        setExportStage('loading');
        const sources: ArrayBuffer[] = [];
        for (const track of tracks) {
          const bytes = await loadTrackBytes(track, controller.signal, trace);
          if (bytes.byteLength === 0) throw new Error(`${track.title} audio source is empty`);
          sources.push(bytes);
        }

        const exported = await exportMixToBytes({
          sources,
          trackTimings: tracks,
          format: formatId,
          ...(request.transitions ? { transitions: request.transitions } : {}),
          signal: controller.signal,
          onStage: (stage) => {
            setExportStage(stage);
            setExportProgress(null);
            if (stage === 'rendering') {
              renderStartedAtRef.current = Date.now();
              setExportElapsedMs(0);
            } else {
              renderStartedAtRef.current = null;
            }
          },
          onProgress: (progress: ExportProgressUpdate) => {
            setExportProgress(progress.percent);
            if (progress.stage === 'rendering') setExportElapsedMs(progress.elapsedMs);
          },
        }, trace);
        if (controller.signal.aborted) return;
        logExportStage(trace, 'mix-ready-to-save', {
          encodedByteLength: exported.bytes.byteLength,
          sampleRate: exported.sampleRate,
          durationSeconds: exported.duration,
          format: formatId,
        });
        if (exported.bytes.byteLength === 0) throw new Error('Export produced an empty audio file');

        setExportStage('saving');
        await target.write(exported.bytes);
        if (exported.dspDegraded && request.transitions?.length) {
          setError('Exported without AudioWorklet effects; buffer-scheduled slices and native EQ were retained');
        }
      } catch (exportError) {
        if (!controller.signal.aborted) {
          logExportError(trace, 'mix-failed', exportError);
          setError(messageOf(exportError));
        }
      } finally {
        controller.signal.removeEventListener('abort', onAbort);
        if (exportRef.current === controller) exportRef.current = null;
        renderStartedAtRef.current = null;
        setIsExporting(false);
        if (!controller.signal.aborted) {
          setExportStage(null);
          setExportProgress(null);
          setExportElapsedMs(0);
        }
      }
    },
    []
  );

  const stop = useCallback(() => {
    if (sessionRef.current) {
      disposeSession(sessionRef.current);
      sessionRef.current = null;
    }
    abortExport('Export stopped');
    setCurrentTrackId(null);
    setIsPlayingMix(false);
  }, [abortExport, disposeSession]);

  const scheduleTransition = useCallback((request: ScheduleTransitionRequest) => {
    const engine = engineRef.current;
    if (!engine) {
      setError('Start playback before scheduling a transition');
      return;
    }
    try {
      // unit boundary: beats -> seconds (the driver takes its start delay in seconds)
      const startDelay =
        request.startDelayBeats === undefined ? undefined : beatsToSeconds(request.startDelayBeats, request.plan.mappedBpm);
      engine.dsp.driver.scheduleTransition(request.plan, request.automations, startDelay);
      setError(null);
    } catch (scheduleError) {
      setError(messageOf(scheduleError));
    }
  }, []);

  useEffect(() => {
    if (!isExporting || exportStage !== 'rendering') return;
    const updateElapsed = () => {
      const startedAt = renderStartedAtRef.current;
      if (startedAt !== null) setExportElapsedMs(Date.now() - startedAt);
    };
    updateElapsed();
    const timer = window.setInterval(updateElapsed, 1000);
    return () => window.clearInterval(timer);
  }, [exportStage, isExporting]);

  useEffect(() => {
    unmountedRef.current = false;
    return () => {
      unmountedRef.current = true;
      abortExport('Audio player unmounted');
      if (sessionRef.current) disposeSession(sessionRef.current);
      const engine = engineRef.current;
      if (engine) {
        engine.dsp.dispose();
        if (engine.context.state !== 'closed') {
          void engine.context.close().catch((closeError: unknown) => {
            console.error('Failed to close audio context', closeError);
          });
        }
      }
    };
  }, [abortExport, disposeSession]);

  const value: AudioPlayerValue = {
    currentTrackId,
    isPlayingMix,
    isExporting,
    exportStage,
    exportProgress,
    exportElapsedMs,
    error,
    isDspDegraded,
    playTrack,
    playMix,
    preparePreview,
    prepareSlicePlayback,
    clearSchedule,
    exportMix,
    cancelExport,
    stop,
    scheduleTransition,
  };

  return <AudioPlayerContext.Provider value={value}>{children}</AudioPlayerContext.Provider>;
}

export function useAudioPlayer(): AudioPlayerValue {
  const context = useContext(AudioPlayerContext);
  if (!context) throw new Error('useAudioPlayer must be used within AudioPlayerProvider');
  return context;
}
