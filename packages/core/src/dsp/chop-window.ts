// @rt-safe
/** A span of frames `[startFrame, endFrame)` that is muted. */
export interface ChopWindow {
  readonly startFrame: number;
  readonly endFrame: number;
  /** Raised-cosine edge length, inside the window, so the mute does not click. 0 = hard edge. */
  readonly rampFrames: number;
}

/**
 * Gain of one chop window at `frame`: 1 outside, 0 in the interior, and a raised-cosine fade
 * over the first and last `rampFrames` frames inside the window. The ramp is capped at half the
 * window so the two edges never overlap.
 */
export function chopWindowGain(
  startFrame: number,
  endFrame: number,
  rampFrames: number,
  frame: number
): number {
  if (frame < startFrame || frame >= endFrame) return 1;
  const half = Math.floor((endFrame - startFrame) / 2);
  const ramp = rampFrames < half ? rampFrames : half;
  if (ramp <= 0) return 0;
  const fromStart = frame - startFrame;
  if (fromStart < ramp) return 0.5 * (1 + Math.cos((Math.PI * fromStart) / ramp));
  const toEnd = endFrame - frame;
  if (toEnd <= ramp) return 0.5 * (1 - Math.cos((Math.PI * (ramp - toEnd)) / ramp));
  return 0;
}

/** Combined chop gain at `frame`; overlapping windows multiply. */
export function sampleChopWindows(windows: readonly ChopWindow[], frame: number): number {
  let gain = 1;
  for (let i = 0; i < windows.length; i++) {
    const w = windows[i]!;
    gain *= chopWindowGain(w.startFrame, w.endFrame, w.rampFrames, frame);
  }
  return gain;
}
