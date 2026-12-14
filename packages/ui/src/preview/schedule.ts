import { DEFAULT_ADMIN_TUNING, DSP_PARAM_IDS, buildChopSchedule, compileTransitionSchedule, planSafetyNetCrossfade, planTransition } from '@otomix/core';
import type { AudioParamAutomation, GainSegment, TransitionPlan } from '@otomix/core';
import { beatsToSeconds } from '../audio/beat-time';
import type {
  EqAutomationEvent,
  PlaybackGainRamp,
  SliceEvent,
  TempoMapPoint,
  TrackTiming,
  TransitionSchedule,
} from '../audio/playback-schedule';

export type PreviewTrackTiming = TrackTiming & {
  readonly downbeatPositions?: readonly number[];
};

export interface PreviewTransition {
  readonly fromIndex: number;
  readonly toIndex: number;
  /** `windowBeats` is the crossfade length in timeline beats. */
  readonly plan: TransitionPlan;
  /** Transition-relative per-track EQ automations for `DspPort.scheduleTransition`. */
  readonly automations: readonly AudioParamAutomation[];
  /** Beats from the start of the mix to beat 0 of the transition (start of the crossfade). */
  readonly offsetBeats: number;
  /** Crossfade length in beats (equals `plan.windowBeats`). */
  readonly fadeBeats: number;
  /** Compiled worklet-side gain segments in absolute frames (`compileTransitionSchedule`). */
  readonly outgoing: GainSegment;
  readonly incoming: GainSegment;
}

export interface PreviewSchedule extends TransitionSchedule {
  readonly transitions: readonly PreviewTransition[];
  readonly bufferTrackIds: readonly string[];
}

const EQ_BANDS = ['low', 'mid', 'high'] as const;
type EqBand = typeof EQ_BANDS[number];
type EqBandOffsets = { readonly low: number; readonly mid: number; readonly high: number };

// MT-15a: hardcoded defaults for the staggered EQ offsets.
// MT-G5 (Phase G) will inject these from admin config.
const DEFAULT_EQ_BAND_OFFSETS: EqBandOffsets = { low: 0, mid: 4, high: 8 };

function buildTempoMap(
  transitions: readonly PreviewTransition[],
  startingBpm: number
): readonly TempoMapPoint[] | undefined {
  if (transitions.length === 0) return [{ beat: 0, bpm: startingBpm }];

  const points: TempoMapPoint[] = [{ beat: 0, bpm: startingBpm }];
  for (const transition of transitions) {
    const curve = transition.plan.tempoCurve;
    if (!curve?.length) return undefined;
    const curveEndBeat = curve[curve.length - 1]!.beat;
    if (!Number.isFinite(curveEndBeat) || curveEndBeat <= 0) return undefined;

    for (const point of curve) {
      points.push({
        beat: transition.offsetBeats + (point.beat * transition.fadeBeats) / curveEndBeat,
        bpm: point.bpm,
      });
    }
  }

  points.sort((left, right) => left.beat - right.beat);
  const tempoMap: TempoMapPoint[] = [];
  for (const point of points) {
    const previous = tempoMap[tempoMap.length - 1];
    if (previous && Math.abs(previous.beat - point.beat) < 1e-9) {
      if (Math.abs(previous.bpm - point.bpm) >= 1e-9) {
        throw new RangeError('tempo map contains conflicting BPM values at the same beat');
      }
      continue;
    }
    tempoMap.push(point);
  }
  return tempoMap;
}

function requirePositive(value: number, what: string): void {
  if (!Number.isFinite(value) || value <= 0) throw new RangeError(`${what} must be a positive number`);
}

function buildEqSweep(
  outgoingTrackId: string,
  incomingTrackId: string,
  fadeBeats: number,
  transitionStartBeat: number,
  offsets: EqBandOffsets = DEFAULT_EQ_BAND_OFFSETS
): { events: EqAutomationEvent[]; automations: AudioParamAutomation[] } {
  const minimumSweepBeats = Math.min(1, fadeBeats);
  const latestStartBeat = Math.max(0, fadeBeats - minimumSweepBeats);
  const safeStart = (startBeat: number): number =>
    Math.min(
      Number.isFinite(startBeat) ? Math.max(0, startBeat) : 0,
      latestStartBeat
    );
  const bandStarts = {
    low: safeStart(offsets.low),
    mid: safeStart(offsets.mid),
    high: safeStart(offsets.high),
  };
  const points: Array<{ trackId: string; band: EqBand; time: number; targetGainDb: number }> = [
    ...EQ_BANDS.flatMap((band) => [
      { trackId: outgoingTrackId, band, time: bandStarts[band], targetGainDb: 0 },
      { trackId: outgoingTrackId, band, time: fadeBeats, targetGainDb: -24 },
    ]),
    ...EQ_BANDS.flatMap((band) => [
      { trackId: incomingTrackId, band, time: bandStarts[band], targetGainDb: -24 },
      { trackId: incomingTrackId, band, time: fadeBeats, targetGainDb: 0 },
    ]),
  ];
  points.sort((left, right) =>
    left.time - right.time ||
    left.trackId.localeCompare(right.trackId) ||
    EQ_BANDS.indexOf(left.band) - EQ_BANDS.indexOf(right.band)
  );
  return {
    events: points.map((point) => ({ ...point, transitionStartBeat })),
    automations: points.map((point) => ({
      paramId: `eq.${point.trackId}.${point.band}.gainDb`,
      targetValue: point.targetGainDb,
      time: point.time,
      curve: point.time === 0 ? 'step' as const : 'linear' as const,
    })),
  };
}

/**
 * Builds the preview timeline for a queue, in beats: one crossfade per adjacent pair, compiled with
 * `compileTransitionSchedule` so frames match what the DSP port would produce.
 *
 * Tracks with measured T0/hasKick use planTransition; incomplete legacy records use the
 * grid-independent safety net. Tracks play at their native rate (no tempo glide yet), so
 * a track of `n` own beats at `bpm` occupies `n * timelineBpm / bpm` timeline beats. Each
 * fade is at most half of the shorter track, so a track's fade-in and fade-out never overlap.
 */
export function buildPreviewSchedule(
  timings: readonly PreviewTrackTiming[],
  sampleRate: number,
  preferredWindowBars?: number
): PreviewSchedule {
  if (timings.length === 0) throw new RangeError('A preview needs at least one track');
  requirePositive(sampleRate, 'sampleRate');
  for (const [index, timing] of timings.entries()) {
    requirePositive(timing.durationBeats, `Track ${index + 1} duration`);
    requirePositive(timing.bpm, `Track ${index + 1} bpm`);
  }

  const bpm = timings[0]!.bpm;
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
  const slices: SliceEvent[] = [];
  const eqAutomations: EqAutomationEvent[] = [];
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
        ...(incoming.kickPositions ? { kickPositions: incoming.kickPositions } : {}),
        ...(incoming.downbeatPositions ? { downbeatPositions: incoming.downbeatPositions } : {}),
        ...(incoming.vocalRegions ? { vocalRegions: incoming.vocalRegions } : {}),
      };
      const outgoingParams = {
        T0: beatsToSeconds(outgoingT0Beats, outgoing.bpm),
        bpmSeed: outgoing.bpm,
        duration: beatsToSeconds(outgoing.durationBeats, outgoing.bpm),
        hasKick: outgoing.hasKick,
        ...(outgoing.kickPositions ? { kickPositions: outgoing.kickPositions } : {}),
        ...(outgoing.downbeatPositions ? { downbeatPositions: outgoing.downbeatPositions } : {}),
        ...(outgoing.vocalRegions ? { vocalRegions: outgoing.vocalRegions } : {}),
      };
      const planned = planTransition(
        incomingParams,
        outgoingParams,
        preferredWindowBars !== undefined ? { preferredWindowBars } : undefined
      );
      if (planned.rung === 'RUNG_SILENT_LOOP') {
        // A silent-loop plan cannot be represented by this preview schedule's live audio sources.
        base = planSafetyNetCrossfade(incomingParams, outgoingParams);
      } else {
        // Preview keeps native source rates; planner BPM mapping is not a time-stretch command.
        base = { ...planned, mappedBpm: bpm };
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

    const anchoredWindowStartBeat = plan.windowStartBeat;
    const offsetBeats = typeof anchoredWindowStartBeat === 'number' &&
      Number.isFinite(anchoredWindowStartBeat)
      ? trackStartsBeats[fromIndex]! +
        ((anchoredWindowStartBeat - startOffsetsBeats[fromIndex]!) * bpm) / outgoing.bpm
      : trackStartsBeats[fromIndex]! + lengthsBeats[fromIndex]! - fadeBeats;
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
    const eq = outgoing.trackId && incoming.trackId
      ? buildEqSweep(outgoing.trackId, incoming.trackId, fadeBeats, offsetBeats)
      : { events: [], automations: [] };
    eqAutomations.push(...eq.events);
    if (
      outgoing.trackId &&
      incoming.trackId &&
      outgoing.kickPositions?.length &&
      incoming.kickPositions?.length
    ) {
      const transitionSlices = buildChopSchedule(
        { trackId: outgoing.trackId, bpm: outgoing.bpm, grid: outgoing.kickPositions },
        { trackId: incoming.trackId, bpm: incoming.bpm, grid: incoming.kickPositions },
        fadeBeats,
        {
          tempoCurve: [
            { beat: 0, bpm: outgoing.bpm },
            { beat: fadeBeats, bpm: incoming.bpm },
          ],
        }
      );
      slices.push(...transitionSlices.map((slice) => ({
        trackId: slice.trackId,
        transitionStartBeat: offsetBeats,
        startBeat: slice.startBeat,
        sourceStartBeat: slice.sourceStartBeat,
        durationBeats: slice.durationBeats,
        timelineDurationBeats: slice.timelineDurationBeats,
        playbackRateStart: slice.playbackRateStart,
        playbackRateEnd: slice.playbackRateEnd,
        crossfadeBeats: slice.crossfadeBeats,
      })));
    }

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
    transitions.push({
      fromIndex,
      toIndex,
      plan,
      automations: eq.automations,
      offsetBeats,
      fadeBeats,
      outgoing: out,
      incoming: inc,
    });
    totalBeats = Math.max(totalBeats, offsetBeats + lengthsBeats[toIndex]!);
  }

  const bufferTrackIds = new Set<string>();
  for (const transition of transitions) {
    const incomingTrackId = timings[transition.toIndex]!.trackId;
    if (!incomingTrackId || !slices.some((slice) => slice.trackId === incomingTrackId)) continue;
    const outgoingTrackId = timings[transition.fromIndex]!.trackId;
    if (outgoingTrackId) bufferTrackIds.add(outgoingTrackId);
    bufferTrackIds.add(incomingTrackId);
  }

  const tempoMap = buildTempoMap(transitions, bpm);
  return {
    windowBeats: transitions.length === 0
      ? 64
      : transitions.reduce((maximum, transition) => Math.max(maximum, transition.fadeBeats), 0),
    sampleRate,
    bpm,
    ...(tempoMap ? { tempoMap } : {}),
    totalBeats,
    trackStartsBeats,
    trackStartOffsetsSeconds,
    transitions,
    bufferTrackIds: [...bufferTrackIds],
    gainRamps,
    slices,
    eqAutomations: eqAutomations.sort((left, right) =>
      left.transitionStartBeat + left.time - (right.transitionStartBeat + right.time)
    ),
  };
}
