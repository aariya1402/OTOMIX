// @rt-safe
import type { ChopWindow } from './chop-window.js';
import { chopWindowGain } from './chop-window.js';
import type { GainCurve, GainSegment } from './gain-envelope.js';
import { gainSegmentValue } from './gain-envelope.js';

export const MAX_GAIN_SEGMENTS = 64;
export const MAX_CHOP_WINDOWS = 64;

/** Sample-accurate events for the worklet, in absolute context frames. Structured-cloneable. */
export interface TransitionSchedule {
  readonly gain: readonly GainSegment[];
  readonly chops: readonly ChopWindow[];
}

export type DspWorkletMessage =
  | { readonly type: 'schedule'; readonly schedule: TransitionSchedule }
  | { readonly type: 'clear' };

const CURVE_CODES: readonly GainCurve[] = ['linear', 'exponential', 'step'];

function curveCode(curve: GainCurve): number {
  return CURVE_CODES.indexOf(curve);
}

/**
 * Fixed-capacity, pre-allocated storage for a schedule (Rule 23). `load` runs on the message
 * handler, `renderScheduleBlock` runs in `process()` and never allocates.
 */
export class ScheduleBuffers {
  readonly gainStart = new Float64Array(MAX_GAIN_SEGMENTS);
  readonly gainEnd = new Float64Array(MAX_GAIN_SEGMENTS);
  readonly gainFrom = new Float64Array(MAX_GAIN_SEGMENTS);
  readonly gainTo = new Float64Array(MAX_GAIN_SEGMENTS);
  readonly gainCurve = new Uint8Array(MAX_GAIN_SEGMENTS);
  readonly chopStart = new Float64Array(MAX_CHOP_WINDOWS);
  readonly chopEnd = new Float64Array(MAX_CHOP_WINDOWS);
  readonly chopRamp = new Float64Array(MAX_CHOP_WINDOWS);
  gainCount = 0;
  chopCount = 0;

  load(schedule: TransitionSchedule): void {
    if (schedule.gain.length > MAX_GAIN_SEGMENTS || schedule.chops.length > MAX_CHOP_WINDOWS) {
      throw new RangeError('transition schedule exceeds worklet capacity');
    }
    for (let i = 0; i < schedule.gain.length; i++) {
      const s = schedule.gain[i]!;
      this.gainStart[i] = s.startFrame;
      this.gainEnd[i] = s.endFrame;
      this.gainFrom[i] = s.startGain;
      this.gainTo[i] = s.endGain;
      this.gainCurve[i] = Math.max(0, curveCode(s.curve));
    }
    for (let i = 0; i < schedule.chops.length; i++) {
      const w = schedule.chops[i]!;
      this.chopStart[i] = w.startFrame;
      this.chopEnd[i] = w.endFrame;
      this.chopRamp[i] = w.rampFrames;
    }
    this.gainCount = schedule.gain.length;
    this.chopCount = schedule.chops.length;
  }

  clear(): void {
    this.gainCount = 0;
    this.chopCount = 0;
  }

  /** True when no event can change a sample in `[startFrame, endFrame)`. */
  isIdleFor(startFrame: number, endFrame: number): boolean {
    if (this.gainCount > 0 && this.gainStart[0]! < endFrame) return false;
    for (let i = 0; i < this.chopCount; i++) {
      if (this.chopStart[i]! < endFrame && this.chopEnd[i]! > startFrame) return false;
    }
    return true;
  }

  gainAt(frame: number): number {
    let index = -1;
    for (let i = 0; i < this.gainCount; i++) {
      if (this.gainStart[i]! > frame) break;
      index = i;
    }
    if (index < 0) return 1;
    return gainSegmentValue(
      this.gainStart[index]!,
      this.gainEnd[index]!,
      this.gainFrom[index]!,
      this.gainTo[index]!,
      CURVE_CODES[this.gainCurve[index]!] ?? 'linear',
      frame
    );
  }

  chopAt(frame: number): number {
    let gain = 1;
    for (let i = 0; i < this.chopCount; i++) {
      gain *= chopWindowGain(this.chopStart[i]!, this.chopEnd[i]!, this.chopRamp[i]!, frame);
    }
    return gain;
  }
}

/**
 * Applies the schedule to one render block. `startFrame` is the absolute context frame of the
 * first sample. Blocks no event touches are copied unchanged, so an empty schedule is bit-exact.
 * A mono input feeds every output channel.
 */
export function renderScheduleBlock(
  buffers: ScheduleBuffers,
  startFrame: number,
  inputs: readonly Float32Array[],
  outputs: readonly Float32Array[],
  frames: number
): void {
  const inputChannels = inputs.length;
  if (inputChannels === 0) return;
  const idle = buffers.isIdleFor(startFrame, startFrame + frames);

  if (idle) {
    for (let ch = 0; ch < outputs.length; ch++) {
      const out = outputs[ch]!;
      const input = inputs[ch < inputChannels ? ch : 0]!;
      for (let i = 0; i < frames; i++) out[i] = input[i]!;
    }
    return;
  }

  for (let i = 0; i < frames; i++) {
    const frame = startFrame + i;
    const g = buffers.gainAt(frame) * buffers.chopAt(frame);
    for (let ch = 0; ch < outputs.length; ch++) {
      outputs[ch]![i] = inputs[ch < inputChannels ? ch : 0]![i]! * g;
    }
  }
}
