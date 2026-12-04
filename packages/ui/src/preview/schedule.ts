import { DEFAULT_ADMIN_TUNING, DSP_PARAM_IDS, STATIC_GRID_BPM, compileTransitionSchedule, planSafetyNetCrossfade } from '@otomix/core';
import type { AudioParamAutomation, GainSegment, TransitionPlan } from '@otomix/core';
import { beatsToSeconds } from '../audio/beat-time';
import type { PlaybackGainRamp } from '../audio/playback-schedule';

export interface PreviewTrackTiming {
  readonly bpm: number;
  /** Length of the track in its own beats (`seconds * bpm / 60`, derived once by the probe). */
  readonly durationBeats: number;
}

export interface PreviewTransition {
  readonly fromIndex: number;
  readonly toIndex: number;
  /** `windowBeats` is the crossfade length in timeline beats. */
  readonly plan: TransitionPlan;
  /** Automations for `DspPort.scheduleTransition`. Empty until chop placement exists (KI-A16). */
  readonly automations: readonly AudioParamAutomation[];
  /** Beats from the start of the mix to beat 0 of the transition (start of the crossfade). */
  readonly offsetBeats: number;
  /** Crossfade length in beats (equals `plan.windowBeats`). */
  readonly fadeBeats: number;
  /** Compiled worklet-side gain segments in absolute frames (`compileTransitionSchedule`). */
  readonly outgoing: GainSegment;
  readonly incoming: GainSegment;
}

export interface PreviewSchedule {
  readonly sampleRate: number;
  /** Tempo of the timeline beats: every position below is in beats of this grid. */
  readonly bpm: number;
  readonly totalBeats: number;
  readonly trackStartsBeats: readonly number[];
  readonly transitions: readonly PreviewTransition[];
  readonly gainRamps: readonly PlaybackGainRamp[];
}

/** Timeline tempo: the safety-net rung maps every transition onto the static grid. */
export const PREVIEW_TIMELINE_BPM = STATIC_GRID_BPM;

function requirePositive(value: number, what: string): void {
  if (!Number.isFinite(value) || value <= 0) throw new RangeError(`${what} must be a positive number`);
}

/**
 * Builds the preview timeline for a queue, in beats: one crossfade per adjacent pair, compiled with
 * `compileTransitionSchedule` so frames match what the DSP port would produce.
 *
 * Tracks carry no T0 or hasKick yet (KI-A15), so every pair uses the grid-independent
 * RUNG_FOUR_BAR_CROSSFADE plan (16 beats). Tracks play at their native rate (no tempo glide yet), so
 * a track of `n` own beats at `bpm` occupies `n * PREVIEW_TIMELINE_BPM / bpm` timeline beats. Each
 * fade is at most half of the shorter track, so a track's fade-in and fade-out never overlap.
 */
export function buildPreviewSchedule(timings: readonly PreviewTrackTiming[], sampleRate: number): PreviewSchedule {
  if (timings.length === 0) throw new RangeError('A preview needs at least one track');
  requirePositive(sampleRate, 'sampleRate');
  for (const [index, timing] of timings.entries()) {
    requirePositive(timing.durationBeats, `Track ${index + 1} duration`);
    requirePositive(timing.bpm, `Track ${index + 1} bpm`);
  }

  const bpm = PREVIEW_TIMELINE_BPM;
  const lengthsBeats = timings.map((timing) => (timing.durationBeats * bpm) / timing.bpm);
  const framesPerBeat = beatsToSeconds(1, bpm) * sampleRate;
  const trackStartsBeats: number[] = [0];
  const transitions: PreviewTransition[] = [];
  const gainRamps: PlaybackGainRamp[] = [];
  let totalBeats = lengthsBeats[0]!;

  for (let toIndex = 1; toIndex < timings.length; toIndex++) {
    const fromIndex = toIndex - 1;
    const outgoing = timings[fromIndex]!;
    const incoming = timings[toIndex]!;
    // M01: T0 unknown; safety-net rung only
    // TrackGridParams.duration is seconds (analysis boundary); the safety net ignores it.
    const base = planSafetyNetCrossfade(
      { T0: 0, bpmSeed: incoming.bpm, duration: beatsToSeconds(incoming.durationBeats, incoming.bpm) },
      { T0: 0, bpmSeed: outgoing.bpm, duration: beatsToSeconds(outgoing.durationBeats, outgoing.bpm) }
    );
    if (base.mappedBpm !== bpm) throw new RangeError(`plan.mappedBpm ${base.mappedBpm} does not match the preview timeline ${bpm}`);

    const fadeBeats = Math.min(base.windowBeats, Math.min(lengthsBeats[fromIndex]!, lengthsBeats[toIndex]!) / 2);
    const plan: TransitionPlan = { ...base, windowBeats: fadeBeats };

    const offsetBeats = trackStartsBeats[fromIndex]! + lengthsBeats[fromIndex]! - fadeBeats;
    const options = {
      sampleRate,
      // unit boundary: beats -> frames (the compiled worklet segments are absolute frames)
      originFrame: Math.round(offsetBeats * framesPerBeat),
      chopGrid: DEFAULT_ADMIN_TUNING.chopGrid,
      crossfadeBeats: DEFAULT_ADMIN_TUNING.crossfadeBeats,
    };
    const out = compileTransitionSchedule(
      plan,
      [{ paramId: DSP_PARAM_IDS.gain, targetValue: 0, time: fadeBeats, curve: 'linear' }],
      options
    ).schedule.gain[0]!;
    // The leading zero-length step parks the incoming track at silence; segment [1] is the fade-in.
    const inc = compileTransitionSchedule(
      plan,
      [
        { paramId: DSP_PARAM_IDS.gain, targetValue: 0, time: 0, curve: 'step' },
        { paramId: DSP_PARAM_IDS.gain, targetValue: 1, time: fadeBeats, curve: 'linear' },
      ],
      options
    ).schedule.gain[1]!;

    for (const [trackIndex, segment] of [[fromIndex, out], [toIndex, inc]] as const) {
      gainRamps.push({
        trackIndex,
        startBeat: offsetBeats,
        endBeat: offsetBeats + fadeBeats,
        startGain: segment.startGain,
        endGain: segment.endGain,
      });
    }

    trackStartsBeats.push(offsetBeats);
    transitions.push({ fromIndex, toIndex, plan, automations: [], offsetBeats, fadeBeats, outgoing: out, incoming: inc });
    totalBeats = Math.max(totalBeats, offsetBeats + lengthsBeats[toIndex]!);
  }

  return { sampleRate, bpm, totalBeats, trackStartsBeats, transitions, gainRamps };
}
