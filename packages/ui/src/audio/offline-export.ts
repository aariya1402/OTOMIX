import { ExportFormatUnavailableError, encodeExport, getExportFormat, planMixLayout } from '@otomix/core';
import type { AudioParamAutomation, ExportFormatId, TransitionPlan } from '@otomix/core';
import { createDspChain } from './dsp-chain';
import { encodeMp3 } from './mp3-encoder';

export const EXPORT_SAMPLE_RATE = 44100;
export const EXPORT_CHANNELS = 2;
/** Rendering and encoding are fully in memory, so the mix length is capped. */
export const MAX_EXPORT_DURATION = 30 * 60;
const DEFAULT_SETTLE_DELAY_MS = 50;

export type ExportStage = 'loading' | 'rendering' | 'encoding' | 'saving';

export interface MixTransition {
  readonly plan: TransitionPlan;
  readonly automations: readonly AudioParamAutomation[];
  /** Offset from the start of the mix to beat 0 of the transition. */
  readonly startDelay?: number;
}

export type OfflineContextFactory = (channels: number, frames: number, sampleRate: number) => OfflineAudioContext;

export interface RenderMixOptions {
  /** Encoded audio files in queue order. Their buffers are consumed (detached) by decoding. */
  readonly sources: readonly ArrayBuffer[];
  readonly sampleRate?: number;
  readonly transitions?: readonly MixTransition[];
  readonly createContext?: OfflineContextFactory;
  readonly workletUrl?: string;
  /** Time given to the worklet to receive its schedule before rendering starts. */
  readonly settleDelayMs?: number;
  readonly signal?: AbortSignal;
  readonly onStage?: (stage: ExportStage) => void;
}

export interface RenderedMix {
  readonly channels: Float32Array[];
  readonly sampleRate: number;
  readonly duration: number;
  /** True when the AudioWorklet was unavailable, so chop windows were not applied. */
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
  if (signal?.aborted) throw new DOMException('Export was cancelled', 'AbortError');
}

function pause(milliseconds: number): Promise<void> {
  return new Promise((resolve) => setTimeout(resolve, milliseconds));
}

/**
 * Renders the queued tracks into one stereo buffer with the same graph the live player uses:
 * per-track crossfade gains -> EQ -> optional filter -> DSP worklet. Transitions are scheduled on
 * the very same driver (`scheduleTransition`) as during playback.
 */
export async function renderMixOffline(options: RenderMixOptions): Promise<RenderedMix> {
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
      const reason = error instanceof Error && error.message ? `: ${error.message}` : '';
      throw new Error(`Track ${index + 1} could not be decoded${reason}`);
    }
  }
  throwIfAborted(signal);

  const layout = planMixLayout(buffers.map((buffer) => buffer.duration));
  if (layout.totalDuration > MAX_EXPORT_DURATION) {
    throw new RangeError(`Mix is ${Math.ceil(layout.totalDuration / 60)} min long; export supports up to ${MAX_EXPORT_DURATION / 60} min`);
  }
  const frames = Math.max(1, Math.ceil(layout.totalDuration * sampleRate));

  options.onStage?.('rendering');
  const context = createContext(EXPORT_CHANNELS, frames, sampleRate);
  const masterGain = context.createGain();
  masterGain.connect(context.destination);
  const chain = await createDspChain(context, masterGain, options.workletUrl ? { workletUrl: options.workletUrl } : {});
  try {
    buffers.forEach((buffer, index) => {
      const source = context.createBufferSource();
      source.buffer = buffer;
      const gain = context.createGain();
      const [first, ...rest] = layout.gains[index]!;
      gain.gain.setValueAtTime(first!.value, first!.time);
      for (const point of rest) gain.gain.linearRampToValueAtTime(point.value, point.time);
      source.connect(gain);
      gain.connect(chain.input);
      source.start(layout.starts[index]!);
    });

    const transitions = options.transitions ?? [];
    for (const transition of transitions) {
      chain.driver.scheduleTransition(transition.plan, transition.automations, transition.startDelay);
    }
    const settle = options.settleDelayMs ?? DEFAULT_SETTLE_DELAY_MS;
    if (transitions.length > 0 && settle > 0) await pause(settle);
    throwIfAborted(signal);

    console.log('[EXPORT] Rendering started');
    const rendered = await context.startRendering();
    console.log('[EXPORT] Rendering finished, frames:', rendered.length);
    throwIfAborted(signal);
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
export async function exportMixToBytes(options: ExportMixOptions): Promise<ExportedMix> {
  const format = getExportFormat(options.format);
  if (!format.available) throw new ExportFormatUnavailableError(format);
  const rendered = await renderMixOffline(options);
  options.onStage?.('encoding');
  const bytes =
    options.format === 'mp3'
      ? await encodeMp3(rendered.channels, rendered.sampleRate)
      : encodeExport(options.format, rendered.channels, rendered.sampleRate);
  console.log('[EXPORT] encoded bytes:', bytes.byteLength, 'format:', options.format);
  if (bytes.byteLength === 0) throw new Error('Audio encoder produced an empty file');
  return { bytes, sampleRate: rendered.sampleRate, duration: rendered.duration, dspDegraded: rendered.dspDegraded };
}
