import type { AudioParamAutomation, AutomationCurve } from './port.js';
import type { TempoCurvePoint, TransitionPlan } from '../transition/types.js';
import type { ChopWindow } from './chop-window.js';
import type { GainSegment } from './gain-envelope.js';
import { MAX_CHOP_WINDOWS, MAX_GAIN_SEGMENTS } from './transition-schedule.js';
import type { TransitionSchedule } from './transition-schedule.js';
import type { ChopGrid, ChopPatternConfig } from '../config/transition-config.js';

/**
 * Parameter ids understood by the real DSP driver.
 * Worklet: `gain` (master gain ramp, arrives at `time`), `chop.mute` (mute window starting at
 * `time` and lasting `targetValue` beats). Native nodes: the EQ gains and the filter cutoff.
 * `time` is always in beats from the transition origin. Any other id (e.g. `rate`, handled by the
 * glide engine) is returned in `ignored`, not an error.
 */
export const DSP_PARAM_IDS = {
  gain: 'gain',
  chopMute: 'chop.mute',
  eqLowGainDb: 'eq.low.gainDb',
  eqMidGainDb: 'eq.mid.gainDb',
  eqHighGainDb: 'eq.high.gainDb',
  filterCutoffHz: 'filter.cutoffHz',
} as const;

export type NativeParamId =
  | typeof DSP_PARAM_IDS.eqLowGainDb
  | typeof DSP_PARAM_IDS.eqMidGainDb
  | typeof DSP_PARAM_IDS.eqHighGainDb
  | typeof DSP_PARAM_IDS.filterCutoffHz
  | `eq.${string}.low.gainDb`
  | `eq.${string}.mid.gainDb`
  | `eq.${string}.high.gainDb`;

const NATIVE_PARAM_IDS: ReadonlySet<string> = new Set<string>([
  DSP_PARAM_IDS.eqLowGainDb,
  DSP_PARAM_IDS.eqMidGainDb,
  DSP_PARAM_IDS.eqHighGainDb,
  DSP_PARAM_IDS.filterCutoffHz,
]);

/** A native-node automation; `atTime` is relative to the transition origin (context-clock units). */
export interface NativeAutomation {
  readonly paramId: NativeParamId;
  readonly value: number;
  readonly atTime: number;
  readonly curve: AutomationCurve;
}

export interface CompileOptions {
  readonly sampleRate: number;
  /** Absolute context frame of beat 0 of the transition. */
  readonly originFrame: number;
  readonly chopGrid: ChopGrid;
  readonly chopPattern: ChopPatternConfig;
  readonly crossfadeBeats: number;
  /** Degraded mode runs a plain crossfade: chop windows are dropped. */
  readonly degraded?: boolean;
}

export interface CompiledTransition {
  readonly schedule: TransitionSchedule;
  readonly native: readonly NativeAutomation[];
  readonly ignored: readonly string[];
}

function isNativeParam(paramId: string): paramId is NativeParamId {
  return NATIVE_PARAM_IDS.has(paramId) ||
    /^eq\..+\.(low|mid|high)\.gainDb$/.test(paramId);
}

function requireFinite(value: number, what: string): void {
  if (!Number.isFinite(value)) throw new RangeError(`${what} must be a finite number`);
}

function secondsBetweenBeats(
  points: readonly TempoCurvePoint[] | undefined,
  startBeat: number,
  endBeat: number,
  fallbackBpm: number
): number {
  requireFinite(startBeat, 'startBeat');
  requireFinite(endBeat, 'endBeat');
  if (endBeat < startBeat) {
    return -secondsBetweenBeats(points, endBeat, startBeat, fallbackBpm);
  }
  if (endBeat === startBeat) return 0;
  if (!points || points.length < 2) {
    return ((endBeat - startBeat) * 60) / fallbackBpm;
  }
  if (points[0]!.beat > startBeat || points[points.length - 1]!.beat < endBeat) {
    throw new RangeError('tempoCurve must cover the requested beat range');
  }

  let seconds = 0;
  for (let index = 0; index < points.length - 1; index += 1) {
    const start = points[index]!;
    const end = points[index + 1]!;
    requireFinite(start.beat, 'tempoCurve beat');
    requireFinite(end.beat, 'tempoCurve beat');
    requireFinite(start.bpm, 'tempoCurve bpm');
    requireFinite(end.bpm, 'tempoCurve bpm');
    if (end.beat <= start.beat || start.bpm <= 0 || end.bpm <= 0) {
      throw new RangeError('tempoCurve points must have increasing beats and positive BPM');
    }

    const segmentStart = Math.max(startBeat, start.beat);
    const segmentEnd = Math.min(endBeat, end.beat);
    if (segmentEnd <= segmentStart) continue;

    const beatSpan = end.beat - start.beat;
    const bpmAt = (beat: number) =>
      start.bpm + ((end.bpm - start.bpm) * (beat - start.beat)) / beatSpan;
    const bpmStart = bpmAt(segmentStart);
    const bpmEnd = bpmAt(segmentEnd);
    const relativeChange = (bpmEnd - bpmStart) / bpmStart;
    const segmentBeats = segmentEnd - segmentStart;
    seconds += Math.abs(relativeChange) < 1e-12
      ? (60 * segmentBeats) / bpmStart
      : ((60 * segmentBeats) / bpmStart) * (Math.log1p(relativeChange) / relativeChange);
  }
  return seconds;
}

function gridDenominator(grid: ChopGrid): number {
  if (grid !== '1/8' && grid !== '1/16' && grid !== '1/32') {
    throw new RangeError(`CHOP_GRID_UNSUPPORTED: ${grid}`);
  }
  return Number(grid.slice(2));
}

function validateChopPattern(pattern: ChopPatternConfig): number | null {
  if (pattern.applyTo !== 'both') throw new RangeError('CHOP_APPLY_TO_UNSUPPORTED');
  if (typeof pattern.enabled !== 'boolean') throw new RangeError('CHOP_PATTERN_ENABLED_INVALID');
  if (!pattern.enabled) return null;
  if (!Number.isFinite(pattern.windowBeats) || pattern.windowBeats < 0 || pattern.windowBeats > 64) {
    throw new RangeError('CHOP_PATTERN_WINDOW_INVALID');
  }
  if (pattern.density !== 2 && pattern.density !== 3 && pattern.density !== 4) {
    throw new RangeError('CHOP_PATTERN_DENSITY_INVALID');
  }

  const beatPerSlice = 4 / gridDenominator(pattern.grid);
  const muteWindowCount = pattern.windowBeats / beatPerSlice / pattern.density;
  if (muteWindowCount > MAX_CHOP_WINDOWS) {
    throw new RangeError(`CHOP_PATTERN_OVER_CAPACITY: ${muteWindowCount}`);
  }
  return beatPerSlice;
}

/**
 * Turns a plan and its automations into worklet events (absolute frames) and native-node
 * automations (seconds). Pure and deterministic: beats become frames only here.
 */
export function compileTransitionSchedule(
  plan: TransitionPlan,
  automations: readonly AudioParamAutomation[],
  options: CompileOptions
): CompiledTransition {
  const { sampleRate, originFrame, chopGrid, chopPattern, crossfadeBeats } = options;
  if (!(sampleRate > 0)) throw new RangeError('sampleRate must be > 0');
  if (!(plan.mappedBpm > 0)) throw new RangeError('plan.mappedBpm must be > 0');
  const beatPerSlice = 4 / gridDenominator(chopGrid);
  requireFinite(originFrame, 'originFrame');

  const secondsFromBeatZero = (beat: number) =>
    secondsBetweenBeats(plan.tempoCurve, 0, beat, plan.mappedBpm);
  const frameAtBeat = (beat: number) =>
    originFrame + Math.round(secondsFromBeatZero(beat) * sampleRate);
  const framesBetweenBeats = (startBeat: number, endBeat: number) =>
    Math.round(secondsBetweenBeats(plan.tempoCurve, startBeat, endBeat, plan.mappedBpm) * sampleRate);

  const gainAutomations: AudioParamAutomation[] = [];
  const chops: ChopWindow[] = [];
  const native: NativeAutomation[] = [];
  const ignored: string[] = [];

  const patternBeatPerSlice = validateChopPattern(chopPattern);
  if (!options.degraded && patternBeatPerSlice !== null) {
    const windowBeats = Math.min(chopPattern.windowBeats, plan.windowBeats);
    const sliceCount = Math.ceil(windowBeats / patternBeatPerSlice);
    for (let sliceIndex = chopPattern.density - 1; sliceIndex < sliceCount; sliceIndex += chopPattern.density) {
      const startBeat = sliceIndex * patternBeatPerSlice;
      const endBeat = Math.min(startBeat + patternBeatPerSlice, windowBeats);
      if (endBeat <= startBeat) continue;

      const startFrame = frameAtBeat(startBeat);
      const endFrame = frameAtBeat(endBeat);
      const ramp = Math.min(
        framesBetweenBeats(startBeat, startBeat + crossfadeBeats),
        Math.floor((endFrame - startFrame) / 2)
      );
      chops.push({ startFrame, endFrame, rampFrames: Math.max(0, ramp) });
    }
  }

  for (const automation of automations) {
    requireFinite(automation.time, `${automation.paramId} time`);
    requireFinite(automation.targetValue, `${automation.paramId} targetValue`);
    if (automation.time < 0) throw new RangeError(`${automation.paramId} time must be >= 0`);

    if (automation.paramId === DSP_PARAM_IDS.gain) {
      if (automation.targetValue < 0) throw new RangeError('gain targetValue must be >= 0');
      gainAutomations.push(automation);
    } else if (automation.paramId === DSP_PARAM_IDS.chopMute) {
      if (options.degraded) continue;
      if (!(automation.targetValue > 0)) throw new RangeError('chop.mute length must be > 0 beats');
      const startBeat = Math.round(automation.time / beatPerSlice) * beatPerSlice;
      const lengthBeats = Math.max(1, Math.round(automation.targetValue / beatPerSlice)) * beatPerSlice;
      const startFrame = frameAtBeat(startBeat);
      const endFrame = frameAtBeat(startBeat + lengthBeats);
      const ramp = Math.min(
        framesBetweenBeats(startBeat, startBeat + crossfadeBeats),
        Math.floor((endFrame - startFrame) / 2)
      );
      chops.push({ startFrame, endFrame, rampFrames: Math.max(0, ramp) });
    } else if (isNativeParam(automation.paramId)) {
      native.push({
        paramId: automation.paramId,
        value: automation.targetValue,
        atTime: secondsFromBeatZero(automation.time),
        curve: automation.curve,
      });
    } else {
      ignored.push(automation.paramId);
    }
  }

  gainAutomations.sort((a, b) => a.time - b.time);
  const gain: GainSegment[] = [];
  let previousFrame = originFrame;
  let previousGain = 1;
  for (const automation of gainAutomations) {
    const endFrame = Math.max(previousFrame, frameAtBeat(automation.time));
    gain.push({
      startFrame: previousFrame,
      endFrame,
      startGain: previousGain,
      endGain: automation.targetValue,
      curve: automation.curve,
    });
    previousFrame = endFrame;
    previousGain = automation.targetValue;
  }

  if (gain.length > MAX_GAIN_SEGMENTS || chops.length > MAX_CHOP_WINDOWS) {
    throw new RangeError('transition has more events than the worklet can hold');
  }
  chops.sort((a, b) => a.startFrame - b.startFrame);

  return { schedule: { gain, chops }, native, ignored };
}
