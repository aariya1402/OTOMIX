import { MAX_CHOP_WINDOWS } from '@otomix/core';
import { beatsToSeconds } from './beat-time';
import type { SliceEvent } from './playback-schedule';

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
  originTimeSeconds = 0
): ScheduledSliceSources {
  if (slices.length === 0 || slices.length > MAX_CHOP_WINDOWS) {
    throw new RangeError(`slice count must be between 1 and ${MAX_CHOP_WINDOWS}`);
  }
  if (!Number.isFinite(trackBpm) || trackBpm <= 0 || !Number.isFinite(timelineBpm) || timelineBpm <= 0) {
    throw new RangeError('slice BPM values must be positive');
  }

  const orderedSlices = [...slices].sort((left, right) =>
    left.transitionStartBeat + left.startBeat - (right.transitionStartBeat + right.startBeat)
  );
  const sources: AudioBufferSourceNode[] = [];
  let continuationStartSeconds = 0;
  let continuationOffsetSeconds = 0;
  let continuationFadeSeconds = 0;
  let finalSource: AudioBufferSourceNode | null = null;
  let finalEndSeconds = -1;

  for (const slice of orderedSlices) {
    const when = originTimeSeconds + beatsToSeconds(slice.transitionStartBeat + slice.startBeat, timelineBpm);
    const offsetSeconds = beatsToSeconds(slice.sourceStartBeat, trackBpm);
    const requestedDuration = beatsToSeconds(slice.durationBeats, trackBpm);
    if (
      !Number.isFinite(when) ||
      !Number.isFinite(offsetSeconds) ||
      !Number.isFinite(requestedDuration) ||
      requestedDuration <= 0 ||
      offsetSeconds < 0 ||
      offsetSeconds >= buffer.duration
    ) {
      throw new RangeError(`invalid source range for slice on track ${slice.trackId}`);
    }

    const durationSeconds = Math.min(requestedDuration, buffer.duration - offsetSeconds);
    const source = context.createBufferSource();
    source.buffer = buffer;
    const sliceGain = context.createGain();
    source.connect(sliceGain);
    sliceGain.connect(trackGain);

    const fadeSeconds = Math.min(
      beatsToSeconds(slice.crossfadeBeats, trackBpm),
      durationSeconds / 2
    );
    if (fadeSeconds > 0) {
      sliceGain.gain.setValueCurveAtTime(raisedCosine(16), when, fadeSeconds);
      sliceGain.gain.setValueCurveAtTime(
        raisedCosine(16, true),
        when + durationSeconds - fadeSeconds,
        fadeSeconds
      );
    } else {
      sliceGain.gain.setValueAtTime(1, when);
    }

    source.start(when, offsetSeconds, durationSeconds);
    sources.push(source);
    const endSeconds = when + durationSeconds;
    if (endSeconds > finalEndSeconds) {
      finalEndSeconds = endSeconds;
      finalSource = source;
      continuationStartSeconds = endSeconds;
      continuationOffsetSeconds = offsetSeconds + durationSeconds;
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
    continuation.start(fadeStart, sourceOffset);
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
