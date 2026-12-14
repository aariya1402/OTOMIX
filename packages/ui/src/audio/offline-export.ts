import { ExportFormatUnavailableError, encodeExport, getExportFormat, planMixLayout } from '@otomix/core';
import type { MixLayout } from '@otomix/core';
import type { AudioParamAutomation, ExportFormatId, TransitionPlan } from '@otomix/core';
import { createDspChain } from './dsp-chain';
import { encodeMp3 } from './mp3-encoder';
import { beatsToSeconds } from './beat-time';
import { buildPreviewSchedule } from '../preview/schedule';
import { scheduleBufferSlices } from './slice-scheduler';
import { PREVIEW_TIMELINE_FALLBACK_BPM } from './playback-schedule';
import {
  createExportTraceContext,
  logExportError,
  logExportStage,
} from './export-telemetry';
import type { SliceEvent } from './playback-schedule';

export const EXPORT_SAMPLE_RATE = 44100;
export const EXPORT_CHANNELS = 2;
const DEFAULT_SETTLE_DELAY_MS = 50;

export type ExportStage = 'loading' | 'rendering' | 'encoding' | 'saving' | 'cancelled';

export interface ExportProgressUpdate {
  readonly stage: 'rendering' | 'encoding';
  readonly percent: number | null;
  readonly elapsedMs: number;
}

export type ExportProgressCallback = (progress: ExportProgressUpdate) => void;

export interface MixTransition {
  readonly plan: TransitionPlan;
  readonly automations: readonly AudioParamAutomation[];
  /** Offset from the start of the mix to beat 0 of the transition. */
  readonly startDelay?: number;
}

export interface TrackTimingMetadata {
  readonly trackId?: string;
  readonly bpm?: number;
  readonly T0Beats?: number;
  readonly downbeatPositions?: readonly number[];
  readonly hasKick?: boolean;
  readonly kickPositions?: readonly number[];
  readonly vocalRegions?: readonly { readonly startBeat: number; readonly endBeat: number }[];
  readonly vocalMapAssumedZero?: boolean;
}

export type OfflineContextFactory = (channels: number, frames: number, sampleRate: number) => OfflineAudioContext;

export interface RenderMixOptions {
  /** Encoded audio files in queue order. Their buffers are consumed (detached) by decoding. */
  readonly sources: readonly ArrayBuffer[];
  /** Optional per-track grid metadata in the same order as `sources`. */
  readonly trackTimings?: readonly TrackTimingMetadata[];
  readonly sampleRate?: number;
  readonly transitions?: readonly MixTransition[];
  readonly createContext?: OfflineContextFactory;
  readonly workletUrl?: string;
  /** Time given to the worklet to receive its schedule before rendering starts. */
  readonly settleDelayMs?: number;
  readonly signal?: AbortSignal;
  readonly onStage?: (stage: ExportStage) => void;
  readonly onProgress?: ExportProgressCallback;
}

export interface RenderedMix {
  readonly channels: Float32Array[];
  readonly sampleRate: number;
  readonly duration: number;
  /** True when AudioWorklet effects were unavailable; buffer slices and native EQ still apply. */
  readonly dspDegraded: boolean;
}

export interface ExportMixOptions extends RenderMixOptions {
  readonly format: ExportFormatId;
}

export interface ExportedMix {
  readonly bytes: Uint8Array;
  readonly sampleRate: number;
  readonly duration: number;
  readonly dspDegraded: boolean;
}

function defaultCreateContext(channels: number, frames: number, sampleRate: number): OfflineAudioContext {
  if (typeof OfflineAudioContext !== 'function') {
    throw new Error('This browser does not support offline audio rendering');
  }
  return new OfflineAudioContext(channels, frames, sampleRate);
}

function throwIfAborted(signal: AbortSignal | undefined): void {
  if (signal?.aborted) {
    const reason = signal.reason;
    throw reason instanceof Error
      ? reason
      : new DOMException(typeof reason === 'string' ? reason : 'Export was cancelled', 'AbortError');
  }
}

function pause(milliseconds: number): Promise<void> {
  return new Promise((resolve) => setTimeout(resolve, milliseconds));
}

function getRenderSuspensionTimes(durationSeconds: number): number[] {
  const suspensionCount = Math.min(100, Math.max(1, Math.ceil(durationSeconds / 3)));
  return Array.from(
    { length: suspensionCount },
    (_, index) => (durationSeconds * (index + 1)) / (suspensionCount + 1)
  );
}

interface ScheduledMixLayout extends MixLayout {
  readonly sourceOffsets: readonly number[];
  readonly slices: readonly SliceEvent[];
  readonly transitions: readonly MixTransition[];
  readonly bpm: number;
}

function pushGainPoint(points: { time: number; value: number }[], point: { time: number; value: number }): void {
  const last = points[points.length - 1];
  if (last?.time === point.time) points[points.length - 1] = point;
  else points.push(point);
}

function buildMixLayout(
  durations: readonly number[],
  trackTimings: readonly TrackTimingMetadata[] | undefined,
  sampleRate: number
): ScheduledMixLayout {
  if (trackTimings && trackTimings.length !== durations.length) {
    throw new RangeError('Track timing metadata does not match the audio sources');
  }

  const hasCompleteGrid = trackTimings?.every((timing, index) => {
    const bpm = timing.bpm;
    const T0Beats = timing.T0Beats;
    const durationBeats = durations[index]! * (bpm ?? 0) / 60;
    return (
      typeof bpm === 'number' && Number.isFinite(bpm) && bpm > 0 &&
      typeof T0Beats === 'number' && Number.isFinite(T0Beats) &&
      T0Beats >= 0 && T0Beats < durationBeats
    );
  }) ?? false;

  if (!trackTimings || !hasCompleteGrid) {
    return {
      ...planMixLayout(durations),
      sourceOffsets: durations.map(() => 0),
      slices: [],
      transitions: [],
      bpm: PREVIEW_TIMELINE_FALLBACK_BPM,
    };
  }

  const schedule = buildPreviewSchedule(
    trackTimings.map((timing, index) => ({
      ...(timing.trackId ? { trackId: timing.trackId } : {}),
      bpm: timing.bpm!,
      ...(timing.T0Beats !== undefined ? { T0Beats: timing.T0Beats } : {}),
      ...(timing.downbeatPositions ? { downbeatPositions: timing.downbeatPositions } : {}),
      ...(timing.hasKick !== undefined ? { hasKick: timing.hasKick } : {}),
      ...(timing.kickPositions ? { kickPositions: timing.kickPositions } : {}),
      ...(timing.vocalRegions ? { vocalRegions: timing.vocalRegions } : {}),
      ...(timing.vocalMapAssumedZero !== undefined
        ? { vocalMapAssumedZero: timing.vocalMapAssumedZero }
        : {}),
      durationBeats: durations[index]! * timing.bpm! / 60,
    })),
    sampleRate
  );
  const tempoMap = schedule.tempoMap ?? [
    { beat: 0, bpm: schedule.bpm || PREVIEW_TIMELINE_FALLBACK_BPM },
  ];
  const timelineBpm = tempoMap[0]?.bpm ?? PREVIEW_TIMELINE_FALLBACK_BPM;
  const starts = schedule.trackStartsBeats.map((beat) => beatsToSeconds(beat, timelineBpm));
  const gains = durations.map((_, index) => [{ time: 0, value: index === 0 ? 1 : 0 }]);
  for (const ramp of schedule.gainRamps) {
    const points = gains[ramp.trackIndex]!;
    pushGainPoint(points, {
      time: beatsToSeconds(ramp.startBeat, timelineBpm),
      value: ramp.startGain,
    });
    pushGainPoint(points, {
      time: beatsToSeconds(ramp.endBeat, timelineBpm),
      value: ramp.endGain,
    });
  }

  return {
    starts,
    overlaps: starts.map((start, index) =>
      index === 0
        ? 0
        : starts[index - 1]! + durations[index - 1]! - schedule.trackStartOffsetsSeconds[index - 1]! - start
    ),
    totalDuration: beatsToSeconds(schedule.totalBeats, timelineBpm),
    gains,
    sourceOffsets: schedule.trackStartOffsetsSeconds,
    slices: schedule.slices,
    transitions: schedule.transitions.map((transition) => ({
      plan: transition.plan,
      automations: transition.automations,
      startDelay: beatsToSeconds(transition.offsetBeats, timelineBpm),
    })),
    bpm: timelineBpm,
  };
}

/**
 * Renders the queued tracks into one stereo buffer with the same graph the live player uses:
 * per-track crossfade gains -> EQ -> optional filter -> DSP worklet. Transitions are scheduled on
 * the very same driver (`scheduleTransition`) as during playback.
 */
export async function renderMixOffline(
  options: RenderMixOptions,
  trace = createExportTraceContext('unknown', options.sources.length)
): Promise<RenderedMix> {
  const sampleRate = options.sampleRate ?? EXPORT_SAMPLE_RATE;
  const createContext = options.createContext ?? defaultCreateContext;
  const { signal } = options;
  if (options.sources.length === 0) throw new RangeError('Add audio tracks to the Queue before exporting');

  options.onStage?.('loading');
  const decoder = createContext(EXPORT_CHANNELS, 1, sampleRate);
  const buffers: AudioBuffer[] = [];
  for (const [index, source] of options.sources.entries()) {
    throwIfAborted(signal);
    try {
      const decoded = await decoder.decodeAudioData(source);
      if (!Number.isFinite(decoded.duration) || decoded.duration <= 0 || decoded.length <= 0) {
        throw new Error('decoded audio has no samples');
      }
      buffers.push(decoded);
    } catch (error) {
      logExportError(trace, 'track-decode-failed', error, { trackIndex: index });
      const reason = error instanceof Error && error.message ? `: ${error.message}` : '';
      throw new Error(`Track ${index + 1} could not be decoded${reason}`);
    }
  }
  throwIfAborted(signal);

  const layout = buildMixLayout(
    buffers.map((buffer) => buffer.duration),
    options.trackTimings,
    sampleRate
  );
  const frames = Math.max(1, Math.ceil(layout.totalDuration * sampleRate));

  options.onStage?.('rendering');
  const context = createContext(EXPORT_CHANNELS, frames, sampleRate);
  const masterGain = context.createGain();
  masterGain.connect(context.destination);
  const chain = await createDspChain(context, masterGain, options.workletUrl ? { workletUrl: options.workletUrl } : {});
  try {
    buffers.forEach((buffer, index) => {
      const gain = context.createGain();
      const [first, ...rest] = layout.gains[index]!;
      gain.gain.setValueAtTime(first!.value, first!.time);
      for (const point of rest) gain.gain.linearRampToValueAtTime(point.value, point.time);
      gain.connect(chain.inputForTrack(options.trackTimings?.[index]?.trackId ?? `track-${index}`));
      const trackId = options.trackTimings?.[index]?.trackId;
      const trackSlices = trackId ? layout.slices.filter((slice) => slice.trackId === trackId) : [];
      if (trackSlices.length > 0) {
        const nextTrackStartSeconds = layout.starts[index + 1];
        scheduleBufferSlices(
          context,
          buffer,
          gain,
          trackSlices,
          options.trackTimings?.[index]?.bpm ?? layout.bpm,
          layout.bpm,
          0,
          {
            stopAtWindowEnd: nextTrackStartSeconds !== undefined &&
              trackSlices.some((slice) =>
                Math.abs(beatsToSeconds(slice.transitionStartBeat, layout.bpm) - nextTrackStartSeconds) < 1e-9
              ),
          }
        );
      } else {
        const source = context.createBufferSource();
        source.buffer = buffer;
        source.connect(gain);
        source.start(layout.starts[index]!, layout.sourceOffsets[index]!);
      }
    });

    const transitions = options.transitions ?? layout.transitions;
    for (const transition of transitions) {
      chain.driver.scheduleTransition(transition.plan, transition.automations, transition.startDelay);
    }
    const settle = options.settleDelayMs ?? DEFAULT_SETTLE_DELAY_MS;
    if (transitions.length > 0 && settle > 0) await pause(settle);
    throwIfAborted(signal);

    const renderStartedAtMs = Date.now();
    logExportStage(trace, 'render-started', {
      frames,
      sampleRate,
      durationSeconds: layout.totalDuration,
    });
    options.onProgress?.({ stage: 'rendering', percent: 0, elapsedMs: 0 });
    const progressTimer = setInterval(() => {
      logExportStage(trace, 'render-progress', {
        progressKind: 'heartbeat',
        stageElapsedMs: Date.now() - renderStartedAtMs,
        durationSeconds: layout.totalDuration,
      });
    }, 30_000);
    let rendered: AudioBuffer;
    let removeAbortListener = () => {};
    try {
      const aborted = signal
        ? new Promise<never>((_resolve, reject) => {
            const onAbort = () => {
              try {
                throwIfAborted(signal);
              } catch (error) {
                reject(error);
              }
            };
            signal.addEventListener('abort', onAbort, { once: true });
            removeAbortListener = () => signal.removeEventListener('abort', onAbort);
            if (signal.aborted) onAbort();
          })
        : new Promise<never>(() => {});
      if (typeof context.suspend === 'function' && typeof context.resume === 'function') {
        const suspensionPromises = getRenderSuspensionTimes(layout.totalDuration)
          .map((time) => context.suspend(time));
        const renderPromise = context.startRendering();
        const progressPromise = (async () => {
          for (const suspensionPromise of suspensionPromises) {
            await suspensionPromise;
            if (signal?.aborted) return;
            options.onProgress?.({
              stage: 'rendering',
              percent: Math.min(99, Math.max(0, (context.currentTime / layout.totalDuration) * 100)),
              elapsedMs: Date.now() - renderStartedAtMs,
            });
            await context.resume();
          }
        })();
        const allProgressAndRender = Promise.all([renderPromise, progressPromise]).then(([audio]) => audio);
        rendered = await Promise.race([allProgressAndRender, aborted]);
      } else {
        rendered = await Promise.race([context.startRendering(), aborted]);
        throwIfAborted(signal);
      }
    } catch (error) {
      if (!signal?.aborted) {
        logExportError(trace, 'render-failed', error, {
          stageElapsedMs: Date.now() - renderStartedAtMs,
        });
      }
      throw error;
    } finally {
      removeAbortListener();
      clearInterval(progressTimer);
    }
    logExportStage(trace, 'render-completed', {
      stageElapsedMs: Date.now() - renderStartedAtMs,
      frames: rendered.length,
      durationSeconds: rendered.duration,
    });
    throwIfAborted(signal);
    options.onProgress?.({
      stage: 'rendering',
      percent: 100,
      elapsedMs: Date.now() - renderStartedAtMs,
    });
    if (rendered.length === 0 || rendered.duration === 0) {
      throw new Error('Export failed: The generated mix is empty. Check if the queued tracks have valid audio.');
    }
    const channels = Array.from({ length: rendered.numberOfChannels }, (_, channel) => rendered.getChannelData(channel));
    if (channels.length === 0 || channels.some((channel) => channel.length === 0)) {
      throw new Error('Offline render produced an empty audio buffer');
    }
    return { channels, sampleRate, duration: layout.totalDuration, dspDegraded: chain.driver.isDegraded() };
  } finally {
    chain.dispose();
  }
}

/** Renders the mix offline and encodes it. MP3 is encoded here (lazy WASM); WAV and FLAC come from core. */
export async function exportMixToBytes(
  options: ExportMixOptions,
  trace = createExportTraceContext(options.format, options.sources.length)
): Promise<ExportedMix> {
  const format = getExportFormat(options.format);
  if (!format.available) throw new ExportFormatUnavailableError(format);
  const rendered = await renderMixOffline(options, trace);
  options.onStage?.('encoding');
  const encodeStartedAtMs = Date.now();
  logExportStage(trace, 'encode-started', {
    frames: rendered.channels[0]?.length ?? 0,
    sampleRate: rendered.sampleRate,
  });
  const reportEncodeProgress = (progressPercent: number) => {
    throwIfAborted(options.signal);
    logExportStage(trace, 'encode-progress', {
      progressPercent,
      stageElapsedMs: Date.now() - encodeStartedAtMs,
    });
    options.onProgress?.({
      stage: 'encoding',
      percent: progressPercent,
      elapsedMs: Date.now() - encodeStartedAtMs,
    });
  };
  const bytes =
    options.format === 'mp3'
      ? await encodeMp3(rendered.channels, rendered.sampleRate, reportEncodeProgress)
      : encodeExport(options.format, rendered.channels, rendered.sampleRate, reportEncodeProgress);
  throwIfAborted(options.signal);
  logExportStage(trace, 'encode-completed', {
    stageElapsedMs: Date.now() - encodeStartedAtMs,
    encodedByteLength: bytes.byteLength,
  });
  if (bytes.byteLength === 0) throw new Error('Audio encoder produced an empty file');
  return { bytes, sampleRate: rendered.sampleRate, duration: rendered.duration, dspDegraded: rendered.dspDegraded };
}
