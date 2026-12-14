import { beatsToSeconds } from './beat-time';
import type { SliceEvent } from './playback-schedule';

const DEFAULT_CROSSFADE_SECONDS = 0.005;
/** A middle track can span two 64-beat transitions at the default 1/16 grid (256 slices each). */
export const MAX_BUFFER_SLICES_PER_TRACK = 512;

export interface ScheduledSliceSources {
  readonly sources: readonly AudioBufferSourceNode[];
  readonly continuationStartSeconds: number;
  readonly continuationOffsetSeconds: number;
  readonly finalSource: AudioBufferSourceNode;
}

function raisedCosine(length: number, reverse = false): Float32Array {
  const curve = new Float32Array(length);
  for (let index = 0; index < length; index += 1) {
    const position = index / (length - 1);
    curve[index] = reverse
      ? 0.5 + 0.5 * Math.cos(Math.PI * position)
      : 0.5 - 0.5 * Math.cos(Math.PI * position);
  }
  return curve;
}

export function scheduleBufferSlices(
  context: BaseAudioContext,
  buffer: AudioBuffer,
  trackGain: GainNode,
  slices: readonly SliceEvent[],
  trackBpm: number,
  timelineBpm: number,
  originTimeSeconds = 0,
  options: { readonly stopAtWindowEnd?: boolean } = {}
): ScheduledSliceSources {
  if (slices.length === 0 || slices.length > MAX_BUFFER_SLICES_PER_TRACK) {
    throw new RangeError(`slice count must be between 1 and ${MAX_BUFFER_SLICES_PER_TRACK} per track`);
  }
  if (!Number.isFinite(trackBpm) || trackBpm <= 0 || !Number.isFinite(timelineBpm) || timelineBpm <= 0) {
    throw new RangeError('slice BPM values must be positive');
  }

  const orderedSlices = [...slices].sort((left, right) =>
    left.transitionStartBeat + left.startBeat - (right.transitionStartBeat + right.startBeat)
  );
  const windowEndSeconds = options.stopAtWindowEnd
    ? Math.max(...orderedSlices.map((slice) => {
      const startSeconds = originTimeSeconds +
        beatsToSeconds(slice.transitionStartBeat + slice.startBeat, timelineBpm);
      const durationSeconds = slice.timelineDurationBeats === undefined
        ? beatsToSeconds(slice.durationBeats, trackBpm)
        : beatsToSeconds(slice.timelineDurationBeats, timelineBpm);
      return startSeconds + durationSeconds;
    }))
    : undefined;
  if (windowEndSeconds !== undefined && !Number.isFinite(windowEndSeconds)) {
    throw new RangeError('slice window end must be finite');
  }
  const sources: AudioBufferSourceNode[] = [];
  let continuationStartSeconds = 0;
  let continuationOffsetSeconds = 0;
  let continuationFadeSeconds = 0;
  let finalSource: AudioBufferSourceNode | null = null;
  let finalEndSeconds = -1;

  for (const [index, slice] of orderedSlices.entries()) {
    const nominalWhen = originTimeSeconds +
      beatsToSeconds(slice.transitionStartBeat + slice.startBeat, timelineBpm);
    const nominalOffsetSeconds = beatsToSeconds(slice.sourceStartBeat, trackBpm);
    const nominalSourceDurationSeconds = beatsToSeconds(slice.durationBeats, trackBpm);
    const nominalDurationSeconds = slice.timelineDurationBeats === undefined
      ? nominalSourceDurationSeconds
      : beatsToSeconds(slice.timelineDurationBeats, timelineBpm);
    const playbackRateStart = slice.playbackRateStart ?? 1;
    const playbackRateEnd = slice.playbackRateEnd ?? 1;
    const requestedFadeSeconds = slice.crossfadeBeats === undefined
      ? DEFAULT_CROSSFADE_SECONDS
      : beatsToSeconds(slice.crossfadeBeats, timelineBpm);
    if (
      !Number.isFinite(nominalWhen) ||
      !Number.isFinite(nominalOffsetSeconds) ||
      !Number.isFinite(nominalSourceDurationSeconds) ||
      !Number.isFinite(nominalDurationSeconds) ||
      !Number.isFinite(playbackRateStart) ||
      !Number.isFinite(playbackRateEnd) ||
      !Number.isFinite(requestedFadeSeconds) ||
      nominalSourceDurationSeconds <= 0 ||
      nominalDurationSeconds <= 0 ||
      playbackRateStart <= 0 ||
      playbackRateEnd <= 0 ||
      requestedFadeSeconds < 0 ||
      nominalOffsetSeconds < 0 ||
      nominalOffsetSeconds >= buffer.duration
    ) {
      throw new RangeError(`invalid source range for slice on track ${slice.trackId}`);
    }

    const fadeSeconds = Math.min(requestedFadeSeconds, nominalDurationSeconds / 2);
    const preRollSeconds = index === 0 ? 0 : fadeSeconds / 2;
    const postRollSeconds = index === orderedSlices.length - 1 ? 0 : fadeSeconds / 2;
    const when = nominalWhen - preRollSeconds;
    const offsetSeconds = Math.max(0, nominalOffsetSeconds - preRollSeconds);
    const requestedDuration = nominalDurationSeconds + preRollSeconds + postRollSeconds;
    const durationSeconds = Math.min(requestedDuration, buffer.duration - offsetSeconds);
    const source = context.createBufferSource();
    source.buffer = buffer;
    source.playbackRate.setValueAtTime(playbackRateStart, when);
    source.playbackRate.linearRampToValueAtTime(playbackRateEnd, when + durationSeconds);
    const sliceGain = context.createGain();
    source.connect(sliceGain);
    sliceGain.connect(trackGain);

    if (fadeSeconds > 0) {
      sliceGain.gain.setValueAtTime(0, when);
      sliceGain.gain.linearRampToValueAtTime(1, when + fadeSeconds);
      sliceGain.gain.setValueAtTime(1, when + durationSeconds - fadeSeconds);
      sliceGain.gain.linearRampToValueAtTime(0, when + durationSeconds);
    } else {
      sliceGain.gain.setValueAtTime(1, when);
    }

    source.start(when, offsetSeconds, durationSeconds);
    const endSeconds = when + durationSeconds;
    if (windowEndSeconds !== undefined) {
      source.stop(Math.min(endSeconds, windowEndSeconds));
    }
    sources.push(source);
    if (endSeconds > finalEndSeconds) {
      finalEndSeconds = endSeconds;
      finalSource = source;
      continuationStartSeconds = endSeconds;
      continuationOffsetSeconds = Math.min(
        buffer.duration,
        nominalOffsetSeconds + nominalSourceDurationSeconds
      );
      continuationFadeSeconds = Math.min(fadeSeconds, durationSeconds / 2);
    }
  }

  if (continuationOffsetSeconds < buffer.duration) {
    const continuation = context.createBufferSource();
    continuation.buffer = buffer;
    const continuationGain = context.createGain();
    continuation.connect(continuationGain);
    continuationGain.connect(trackGain);
    const fadeStart = Math.max(0, continuationStartSeconds - continuationFadeSeconds);
    const sourceOffset = Math.max(0, continuationOffsetSeconds - continuationFadeSeconds);
    if (continuationFadeSeconds > 0) {
      continuationGain.gain.setValueCurveAtTime(raisedCosine(16), fadeStart, continuationFadeSeconds);
    } else {
      continuationGain.gain.setValueAtTime(1, continuationStartSeconds);
    }
    if (!options.stopAtWindowEnd) {
      continuation.playbackRate.setValueAtTime(1, fadeStart);
    }
    continuation.start(fadeStart, sourceOffset);
    if (windowEndSeconds !== undefined) continuation.stop(windowEndSeconds);
    sources.push(continuation);
    finalSource = continuation;
  }

  return {
    sources,
    continuationStartSeconds,
    continuationOffsetSeconds,
    finalSource: finalSource!,
  };
}
