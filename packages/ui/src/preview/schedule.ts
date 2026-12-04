import { DEFAULT_ADMIN_TUNING, DSP_PARAM_IDS, compileTransitionSchedule, planSafetyNetCrossfade } from '@otomix/core';
import type { AudioParamAutomation, GainSegment, TransitionPlan } from '@otomix/core';
import type { PlaybackGainRamp } from '../audio/playback-schedule';

export interface PreviewTrackTiming {
  readonly bpm: number;
  /** Seconds. */
  readonly duration: number;
}

export interface PreviewTransition {
  readonly fromIndex: number;
  readonly toIndex: number;
  readonly plan: TransitionPlan;
  /** Automations for `DspPort.scheduleTransition`. Empty until chop placement exists (KI-A16). */
  readonly automations: readonly AudioParamAutomation[];
  /** Seconds from the start of the mix to beat 0 of the transition (start of the crossfade). */
  readonly offset: number;
  /** Crossfade length in seconds. */
  readonly fade: number;
  /** Compiled gain ramps (absolute frames from the start of the mix) for the two tracks. */
  readonly outgoing: GainSegment;
  readonly incoming: GainSegment;
}

export interface PreviewSchedule {
  readonly sampleRate: number;
  readonly totalDuration: number;
  readonly trackStarts: readonly number[];
  readonly transitions: readonly PreviewTransition[];
  readonly gainRamps: readonly PlaybackGainRamp[];
}

const SECONDS_PER_MINUTE = 60;

function requirePositive(value: number, what: string): void {
  if (!Number.isFinite(value) || value <= 0) throw new RangeError(`${what} must be a positive number`);
}

/**
 * Builds the preview timeline for a queue: one crossfade per adjacent pair, compiled with
 * `compileTransitionSchedule` so frames match what the DSP port would produce.
 *
 * Tracks carry no T0 or hasKick yet (KI-A15), so every pair uses the grid-independent
 * RUNG_FOUR_BAR_CROSSFADE plan. Each fade is at most half of the shorter track, so the fade-in and
 * fade-out of a track never overlap.
 */
export function buildPreviewSchedule(timings: readonly PreviewTrackTiming[], sampleRate: number): PreviewSchedule {
  if (timings.length === 0) throw new RangeError('A preview needs at least one track');
  requirePositive(sampleRate, 'sampleRate');
  for (const [index, timing] of timings.entries()) requirePositive(timing.duration, `Track ${index + 1} duration`);

  const trackStarts: number[] = [0];
  const transitions: PreviewTransition[] = [];
  const gainRamps: PlaybackGainRamp[] = [];
  let totalDuration = timings[0]!.duration;

  for (let toIndex = 1; toIndex < timings.length; toIndex++) {
    const fromIndex = toIndex - 1;
    const outgoing = timings[fromIndex]!;
    const incoming = timings[toIndex]!;
    // M01: T0 unknown; safety-net rung only
    const base = planSafetyNetCrossfade(
      { T0: 0, bpmSeed: incoming.bpm, duration: incoming.duration },
      { T0: 0, bpmSeed: outgoing.bpm, duration: outgoing.duration }
    );
    const baseFade = (base.windowBeats * SECONDS_PER_MINUTE) / base.mappedBpm;
    const fade = Math.min(baseFade, Math.min(outgoing.duration, incoming.duration) / 2);
    const plan: TransitionPlan = { ...base, windowBeats: (fade * base.mappedBpm) / SECONDS_PER_MINUTE };

    const offset = trackStarts[fromIndex]! + outgoing.duration - fade;
    const options = {
      sampleRate,
      originFrame: Math.round(offset * sampleRate),
      chopGrid: DEFAULT_ADMIN_TUNING.chopGrid,
      crossfadeBeats: DEFAULT_ADMIN_TUNING.crossfadeBeats,
    };
    const out = compileTransitionSchedule(
      plan,
      [{ paramId: DSP_PARAM_IDS.gain, targetValue: 0, time: plan.windowBeats, curve: 'linear' }],
      options
    ).schedule.gain[0]!;
    // The leading zero-length step parks the incoming track at silence; segment [1] is the fade-in.
    const inc = compileTransitionSchedule(
      plan,
      [
        { paramId: DSP_PARAM_IDS.gain, targetValue: 0, time: 0, curve: 'step' },
        { paramId: DSP_PARAM_IDS.gain, targetValue: 1, time: plan.windowBeats, curve: 'linear' },
      ],
      options
    ).schedule.gain[1]!;

    for (const [trackIndex, segment] of [[fromIndex, out], [toIndex, inc]] as const) {
      gainRamps.push({
        trackIndex,
        startTime: segment.startFrame / sampleRate,
        endTime: segment.endFrame / sampleRate,
        startGain: segment.startGain,
        endGain: segment.endGain,
      });
    }

    trackStarts.push(offset);
    transitions.push({ fromIndex, toIndex, plan, automations: [], offset, fade, outgoing: out, incoming: inc });
    totalDuration = Math.max(totalDuration, offset + incoming.duration);
  }

  return { sampleRate, totalDuration, trackStarts, transitions, gainRamps };
}
