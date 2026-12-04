// @rt-safe
export type GainCurve = 'linear' | 'exponential' | 'step';

/** A ramp from `startGain` to `endGain` between two absolute frames. */
export interface GainSegment {
  readonly startFrame: number;
  readonly endFrame: number;
  readonly startGain: number;
  readonly endGain: number;
  readonly curve: GainCurve;
}

/**
 * Value of one segment at `frame`. Before the segment it is `startGain`; from `endFrame` on it
 * holds `endGain`. `step` holds `startGain` until `endFrame`, then jumps.
 * Primitive arguments only, so the worklet can call it per sample without allocating.
 */
export function gainSegmentValue(
  startFrame: number,
  endFrame: number,
  startGain: number,
  endGain: number,
  curve: GainCurve,
  frame: number
): number {
  if (frame >= endFrame) return endGain;
  if (frame <= startFrame) return startGain;
  if (curve === 'step') return startGain;
  const t = (frame - startFrame) / (endFrame - startFrame);
  if (curve === 'exponential' && startGain > 0 && endGain > 0) {
    return startGain * Math.pow(endGain / startGain, t);
  }
  return startGain + (endGain - startGain) * t;
}

/**
 * Gain at `frame` for segments sorted by `startFrame`. Before the first segment the gain is 1;
 * between and after segments it holds the previous segment's end value.
 */
export function sampleGainEnvelope(segments: readonly GainSegment[], frame: number): number {
  let active: GainSegment | null = null;
  for (let i = 0; i < segments.length; i++) {
    const seg = segments[i]!;
    if (seg.startFrame > frame) break;
    active = seg;
  }
  if (!active) return 1;
  return gainSegmentValue(
    active.startFrame,
    active.endFrame,
    active.startGain,
    active.endGain,
    active.curve,
    frame
  );
}
