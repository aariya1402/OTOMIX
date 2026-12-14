import { useEffect, useMemo, useRef, useSyncExternalStore } from 'react';
import type { AudioTrackSource, ScheduleTransitionRequest } from '../audio/AudioPlayerContext';
import { BUFFER_NORMAL, computeBufferSize } from '@otomix/core';
import { beatsToSeconds } from '../audio/beat-time';
import type { PlaybackSchedule, PlayMixOptions, PreviewHandle } from '../audio/playback-schedule';
import { probeTrackDurationBeats } from './probe';
import { buildPreviewSchedule } from './schedule';
import type { PreviewSchedule } from './schedule';
import { logger } from '../utils/logger';

export interface PreviewTrack extends AudioTrackSource {
  readonly bpm: number;
  /** First downbeat in beats of the track's own tempo. */
  readonly T0Beats?: number;
  /** Low-frequency kick presence measured by Essentia/PCM analysis. */
  readonly hasKick?: boolean;
  /** Track-relative kick positions in beats, used to create chop slices. */
  readonly kickPositions?: readonly number[];
  /** Track-relative beat intervals containing vocals, when measured. */
  readonly vocalRegions?: readonly { readonly startBeat: number; readonly endBeat: number }[];
  /** True when vocal analysis used the explicit zero-map fallback instead of inference. */
  readonly vocalMapAssumedZero?: boolean;
  /** Length in the track's own beats. When absent the controller probes it from the file. */
  readonly durationBeats?: number;
}

/** The slice of the audio player the preview drives (all of it exists on `useAudioPlayer()`). */
export interface PreviewPlayer {
  preparePreview(): Promise<PreviewHandle>;
  prepareSlicePlayback?(
    tracks: readonly AudioTrackSource[],
    bufferTrackIds: PreviewSchedule['bufferTrackIds'],
    signal: AbortSignal
  ): Promise<void>;
  scheduleTransition(request: ScheduleTransitionRequest): void;
  playMix(tracks: readonly AudioTrackSource[], options?: PlayMixOptions): Promise<void>;
  stop(): void;
  clearSchedule(): void;
}

export type PreviewStatus = 'idle' | 'preparing' | 'playing';

export interface PreviewState {
  readonly status: PreviewStatus;
  /** True when the AudioWorklet is unavailable or injected frame timing reports starvation. */
  readonly degraded: boolean;
  readonly error: string | null;
  readonly schedule: PreviewSchedule | null;
}

export interface PreviewControllerDeps {
  readonly player: PreviewPlayer;
  /** Resolves a track's length in beats (default: read from the file's metadata). */
  readonly probeDuration?: (track: PreviewTrack, signal: AbortSignal) => Promise<number>;
  /** Head start between pressing Preview and beat 0, so the schedule is in place first. */
  readonly leadBeats?: number;
  /** Optional per-preview override for the configured default window. */
  readonly transitionWindowBars?: number;
}

export interface PreviewController {
  /** Resolves when the preview ends, is stopped, or fails. */
  preview(tracks: readonly PreviewTrack[]): Promise<void>;
  stop(): void;
  injectFrameTiming(frameTimeMs: number): void;
  getCurrentBeat(): number | null;
  /** Aborts a pending preview without touching the player (unmount). */
  dispose(): void;
  getState(): PreviewState;
  subscribe(listener: () => void): () => void;
}

const DEFAULT_LEAD_BEATS = 1;
const IDLE_STATE: PreviewState = { status: 'idle', degraded: false, error: null, schedule: null };

function messageOf(error: unknown): string {
  return error instanceof Error && error.message ? error.message : 'Preview failed';
}

export function toPlaybackSchedule(schedule: PreviewSchedule, startAt: number): PlaybackSchedule {
  const playbackSchedule: PlaybackSchedule = {
    startAt,
    bpm: schedule.bpm,
    windowBeats: schedule.windowBeats,
    trackStartsBeats: schedule.trackStartsBeats,
    trackStartOffsetsSeconds: schedule.trackStartOffsetsSeconds,
    gainRamps: schedule.gainRamps,
    slices: schedule.slices,
    bufferTrackIds: schedule.bufferTrackIds,
  };
  return schedule.tempoMap
    ? { ...playbackSchedule, tempoMap: schedule.tempoMap }
    : playbackSchedule;
}

/**
 * Plays the queue with its transitions: probe durations, compile the crossfade schedule, apply it
 * to the DSP port (`scheduleTransition`), then start playback on the same clock. Any failure
 * before playback leaves nothing scheduled and nothing playing.
 */
export function createPreviewController(deps: PreviewControllerDeps): PreviewController {
  const { player } = deps;
  const probeDuration = deps.probeDuration ?? probeTrackDurationBeats;
  const leadBeats = deps.leadBeats ?? DEFAULT_LEAD_BEATS;
  const listeners = new Set<() => void>();
  let state: PreviewState = IDLE_STATE;
  let current: AbortController | null = null;
  let previewHandle: PreviewHandle | null = null;
  let playbackStartAt: number | null = null;
  let currentBufferSize = BUFFER_NORMAL;

  function setState(next: Partial<PreviewState>): void {
    state = { ...state, ...next };
    for (const listener of listeners) listener();
  }

  function resetPlaybackTiming(): void {
    previewHandle = null;
    playbackStartAt = null;
    currentBufferSize = BUFFER_NORMAL;
  }

  function getCurrentBeat(): number | null {
    const schedule = state.schedule;
    if (state.status !== 'playing' || !previewHandle || playbackStartAt === null || !schedule) return null;

    // PreviewSchedule has no startAt; retain the PlaybackSchedule origin privately.
    const beat = ((previewHandle.now() - playbackStartAt) * schedule.bpm) / 60;
    return Math.max(0, Math.min(schedule.totalBeats, beat));
  }

  function stop(): void {
    const run = current;
    current = null;
    run?.abort();
    player.stop();
    player.clearSchedule();
    resetPlaybackTiming();
    setState({ status: 'idle', schedule: null });
  }

  async function preview(tracks: readonly PreviewTrack[]): Promise<void> {
    if (current) stop();
    resetPlaybackTiming();
    if (tracks.length === 0) {
      setState({ ...IDLE_STATE, error: 'Add audio tracks to the Queue before previewing a mix' });
      return;
    }

    const run = new AbortController();
    current = run;
    const isCurrent = () => current === run && !run.signal.aborted;
    let scheduled = false;
    logger.info('[PREVIEW] Mix requested', {
      trackCount: tracks.length,
      tracks: tracks.map((track) => ({
        trackId: track.trackId,
        hasLocalUrl: Boolean(track.localUrl),
        hasServerUrl: Boolean(track.url),
        bpm: track.bpm,
      })),
    });
    setState({ status: 'preparing', degraded: false, error: null, schedule: null });

    try {
      const handle = await player.preparePreview();
      if (!isCurrent()) return;
      previewHandle = handle;
      logger.info('[PREVIEW] Audio engine prepared', {
        sampleRate: handle.sampleRate,
        degraded: handle.isDegraded,
      });
      const durationsBeats = await Promise.all(
        tracks.map((track) => track.durationBeats ?? probeDuration(track, run.signal))
      );
      if (!isCurrent()) return;
      logger.info('[PREVIEW] Track durations probed', {
        durationsBeats,
      });

      const schedule = buildPreviewSchedule(
        tracks.map((track, index) => ({
          bpm: track.bpm,
          durationBeats: durationsBeats[index]!,
          trackId: track.trackId,
          ...(track.T0Beats !== undefined ? { T0Beats: track.T0Beats } : {}),
          ...(track.hasKick !== undefined ? { hasKick: track.hasKick } : {}),
          ...(track.downbeatPositions !== undefined
            ? { downbeatPositions: track.downbeatPositions }
            : {}),
          ...(track.kickPositions !== undefined ? { kickPositions: track.kickPositions } : {}),
          ...(track.vocalRegions !== undefined ? { vocalRegions: track.vocalRegions } : {}),
          ...(track.vocalMapAssumedZero !== undefined
            ? { vocalMapAssumedZero: track.vocalMapAssumedZero }
            : {}),
        })),
        handle.sampleRate,
        deps.transitionWindowBars
      );
      await player.prepareSlicePlayback?.(tracks, schedule.bufferTrackIds, run.signal);
      if (!isCurrent()) return;
      // unit boundary: beats -> seconds (the AudioContext clock)
      const startAt = handle.now() + beatsToSeconds(leadBeats, schedule.bpm);
      playbackStartAt = startAt;
      scheduled = true;
      logger.info('[PREVIEW] Schedule built', {
        bpm: schedule.bpm,
        transitionCount: schedule.transitions.length,
        trackStartsBeats: schedule.trackStartsBeats,
      });
      for (const transition of schedule.transitions) {
        player.scheduleTransition({
          plan: transition.plan,
          automations: transition.automations,
          startDelayBeats: leadBeats + transition.offsetBeats,
        });
      }

      setState({ status: 'playing', degraded: handle.isDegraded, schedule });
      await player.playMix(tracks, {
        schedule: toPlaybackSchedule(schedule, startAt),
      });
    } catch (previewError) {
      run.abort();
      if (current === run) {
        logger.error('[PREVIEW] Mix failed', {
          trackIds: tracks.map((track) => track.trackId),
          error: messageOf(previewError),
        });
        current = null;
        resetPlaybackTiming();
        if (scheduled) player.clearSchedule();
        setState({ status: 'idle', schedule: null, error: messageOf(previewError) });
      }
    } finally {
      if (current === run) {
        current = null;
        resetPlaybackTiming();
        setState({ status: 'idle', schedule: null });
      }
    }
  }

  return {
    preview,
    stop,
    injectFrameTiming: (frameTimeMs) => {
      if (!Number.isFinite(frameTimeMs) || frameTimeMs < 0) {
        throw new RangeError('frameTimeMs must be a non-negative finite number');
      }
      const result = computeBufferSize(currentBufferSize, frameTimeMs);
      currentBufferSize = result.bufferSize;
      if (result.starvation && state.status === 'playing' && !state.degraded) {
        setState({ degraded: true });
      }
    },
    getCurrentBeat,
    dispose: () => {
      current?.abort();
      current = null;
      resetPlaybackTiming();
    },
    getState: () => state,
    subscribe: (listener) => {
      listeners.add(listener);
      return () => listeners.delete(listener);
    },
  };
}

export interface UsePreviewController {
  readonly preview: PreviewController['preview'];
  readonly stop: PreviewController['stop'];
  readonly state: PreviewState;
  readonly controller: PreviewController;
}

/** React binding. `player` may change identity every render; the controller keeps a stable facade. */
export function usePreviewController(player: PreviewPlayer): UsePreviewController {
  const playerRef = useRef(player);
  useEffect(() => {
    playerRef.current = player;
  });
  const controller = useMemo(
    () =>
      createPreviewController({
        player: {
          preparePreview: () => playerRef.current.preparePreview(),
          scheduleTransition: (request) => playerRef.current.scheduleTransition(request),
          playMix: (tracks, options) => playerRef.current.playMix(tracks, options),
          stop: () => playerRef.current.stop(),
          clearSchedule: () => playerRef.current.clearSchedule(),
        },
      }),
    []
  );
  const state = useSyncExternalStore(controller.subscribe, controller.getState);
  useEffect(() => () => controller.dispose(), [controller]);
  return { preview: controller.preview, stop: controller.stop, state, controller };
}
