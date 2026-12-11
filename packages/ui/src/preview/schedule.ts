import { DEFAULT_ADMIN_TUNING, DSP_PARAM_IDS, STATIC_GRID_BPM, compileTransitionSchedule, planSafetyNetCrossfade, planTransition } from '@otomix/core';
import type { AudioParamAutomation, GainSegment, TransitionPlan } from '@otomix/core';
import { beatsToSeconds } from '../audio/beat-time';
import type { PlaybackGainRamp } from '../audio/playback-schedule';

export interface PreviewTrackTiming {
  readonly bpm: number;
  /** Length of the track in its own beats (`seconds * bpm / 60`, derived once by the probe). */
  readonly durationBeats: number;
  /** First downbeat in beats of the track's own tempo. */
  readonly T0Beats?: number;
  /** Low-frequency kick presence measured by Essentia/PCM analysis. */
  readonly hasKick?: boolean;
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
  /** Source position (seconds) to seek to before each track starts. */
  readonly trackStartOffsetsSeconds: readonly number[];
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
 * Tracks with measured T0/hasKick use planTransition; incomplete legacy records and RUNG_NONE
 * results fall back to the grid-independent safety net. Tracks play at their native rate (no tempo glide yet), so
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
  const startOffsetsBeats = timings.map((timing) =>
    typeof timing.T0Beats === 'number' &&
    Number.isFinite(timing.T0Beats) &&
    timing.T0Beats >= 0 &&
    timing.T0Beats < timing.durationBeats
      ? timing.T0Beats
      : 0
  );
  const trackStartOffsetsSeconds = timings.map((timing, index) =>
    beatsToSeconds(startOffsetsBeats[index]!, timing.bpm)
  );
  const lengthsBeats = timings.map((timing, index) =>
    ((timing.durationBeats - startOffsetsBeats[index]!) * bpm) / timing.bpm
  );
  const framesPerBeat = beatsToSeconds(1, bpm) * sampleRate;
  const trackStartsBeats: number[] = [0];
  const transitions: PreviewTransition[] = [];
  const gainRamps: PlaybackGainRamp[] = [];
  let totalBeats = lengthsBeats[0]!;

  for (let toIndex = 1; toIndex < timings.length; toIndex++) {
    const fromIndex = toIndex - 1;
    const outgoing = timings[fromIndex]!;
    const incoming = timings[toIndex]!;
    const incomingT0Beats = incoming.T0Beats;
    const outgoingT0Beats = outgoing.T0Beats;
    const gridDataComplete =
      typeof incomingT0Beats === 'number' && Number.isFinite(incomingT0Beats) && incomingT0Beats >= 0 &&
      incomingT0Beats < incoming.durationBeats &&
      typeof outgoingT0Beats === 'number' && Number.isFinite(outgoingT0Beats) && outgoingT0Beats >= 0 &&
      outgoingT0Beats < outgoing.durationBeats &&
      typeof incoming.hasKick === 'boolean' &&
      typeof outgoing.hasKick === 'boolean';

    let base: TransitionPlan;
    if (gridDataComplete) {
      // unit boundary: beats -> seconds (TrackGridParams.T0 and duration are core physical-time inputs)
      const incomingParams = {
        T0: beatsToSeconds(incomingT0Beats, incoming.bpm),
        bpmSeed: incoming.bpm,
        duration: beatsToSeconds(incoming.durationBeats, incoming.bpm),
        hasKick: incoming.hasKick,
      };
      const outgoingParams = {
        T0: beatsToSeconds(outgoingT0Beats, outgoing.bpm),
        bpmSeed: outgoing.bpm,
        duration: beatsToSeconds(outgoing.durationBeats, outgoing.bpm),
        hasKick: outgoing.hasKick,
      };
      const planned = planTransition(incomingParams, outgoingParams);
      if (planned.rung === 'RUNG_NONE') {
        // Kick-present long pairs remain RUNG_NONE until the core has a concrete locked rung.
        base = planSafetyNetCrossfade(incomingParams, outgoingParams);
      } else if (planned.mappedBpm !== bpm) {
        // RUNG_SILENT_LOOP keeps the incoming BPM; this preview timeline is fixed at 120 BPM.
        base = planSafetyNetCrossfade(incomingParams, outgoingParams);
      } else {
        base = planned;
      }
    } else {
      // KI-A15 migration/legacy tracks have no measured T0 or hasKick; use the 4-bar safety net.
      base = planSafetyNetCrossfade(
        { T0: Number.NaN, bpmSeed: incoming.bpm, duration: beatsToSeconds(incoming.durationBeats, incoming.bpm) },
        { T0: Number.NaN, bpmSeed: outgoing.bpm, duration: beatsToSeconds(outgoing.durationBeats, outgoing.bpm) }
      );
    }
    if (base.mappedBpm !== bpm) throw new RangeError(`plan.mappedBpm ${base.mappedBpm} does not match the preview timeline ${bpm}`);

    const fadeBeats = Math.min(base.windowBeats, Math.min(lengthsBeats[fromIndex]!, lengthsBeats[toIndex]!) / 2);
    const plan: TransitionPlan = { ...base, windowBeats: fadeBeats };

    const offsetBeats = trackStartsBeats[fromIndex]! + lengthsBeats[fromIndex]! - fadeBeats;
    const options = {
      sampleRate,
      // unit boundary: beats -> frames (the compiled worklet segments are absolute frames)
      originFrame: Math.round(offsetBeats * framesPerBeat),
      chopGrid: DEFAULT_ADMIN_TUNING.chopGrid,
      chopPattern: { ...DEFAULT_ADMIN_TUNING.chopPattern, enabled: false },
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

  return { sampleRate, bpm, totalBeats, trackStartsBeats, trackStartOffsetsSeconds, transitions, gainRamps };
}
