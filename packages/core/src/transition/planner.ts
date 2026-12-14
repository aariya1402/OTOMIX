// OTOMIX §3.9 · Mother §2.9
import { computeTransitionAnchors } from './anchors.js';
import type { TrackGridParams, TransitionAnchors } from './anchors.js';
import type { TempoCurvePoint, TransitionPlan, TransitionRung } from './types.js';
import {
  BEATS_PER_BAR,
  FALLBACK_WINDOW_BEATS_8,
  KICK_EPSILON,
  SAFETY_XFADE_BEATS,
  STATIC_GRID_BPM,
} from '../constants/grid.js';
import { resolveTransitionWindow } from './window.js';

type TrackGridInput = Omit<TrackGridParams, 'T0' | 'duration'> & {
  T0?: number;
  duration?: number;
};

export interface TransitionWindowOptions {
  /** Preferred transition length in bars; defaults to AnalysisConfig.transition.defaultWindowBars. */
  readonly preferredWindowBars?: number;
}

interface WindowSelection {
  readonly windowBeats: number;
  readonly anchors: TransitionAnchors;
  readonly reason?: string;
  readonly windowFallbackReason?: string;
}

function createTempoCurve(
  outgoingBpm: number,
  incomingBpm: number,
  windowBeats: number
): [TempoCurvePoint, TempoCurvePoint] {
  const validBpm = (bpm: number): number =>
    Number.isFinite(bpm) && bpm > 0 ? bpm : STATIC_GRID_BPM;

  return [
    { beat: 0, bpm: validBpm(outgoingBpm) },
    { beat: windowBeats, bpm: validBpm(incomingBpm) },
  ];
}

function overlapsVocal(
  regions: TrackGridParams['vocalRegions'],
  startBeat: number,
  endBeat: number
): boolean {
  if (!Number.isFinite(startBeat) || !Number.isFinite(endBeat)) return true;
  return regions?.some((region) =>
    !Number.isFinite(region.startBeat) ||
    !Number.isFinite(region.endBeat) ||
    region.endBeat <= region.startBeat ||
    (region.startBeat < endBeat && region.endBeat > startBeat)
  ) ?? false;
}

function fitsInTrackWindows(
  incoming: TrackGridParams,
  outgoing: TrackGridParams,
  windowBeats: number
): boolean {
  const beatPeriod = 60 / outgoing.bpmSeed;
  const totalBeatsOut = Math.floor(outgoing.duration / beatPeriod);
  const windowSeconds = windowBeats * beatPeriod;
  return Number.isFinite(totalBeatsOut) &&
    totalBeatsOut >= windowBeats &&
    Number.isFinite(incoming.T0) &&
    Number.isFinite(incoming.duration) &&
    incoming.duration - incoming.T0 >= windowSeconds;
}

function isVocalFree(
  incoming: TrackGridParams,
  outgoing: TrackGridParams,
  windowBeats: number,
  outgoingWindowStartBeat: number
): boolean {
  const incomingStartBeat = incoming.T0 * incoming.bpmSeed / 60;
  const incomingWindowBeats = windowBeats * incoming.bpmSeed / outgoing.bpmSeed;
  const outgoingVocalRegions = outgoing.vocalMapAssumedZero ? undefined : outgoing.vocalRegions;
  const incomingVocalRegions = incoming.vocalMapAssumedZero ? undefined : incoming.vocalRegions;
  return !overlapsVocal(
    outgoingVocalRegions,
    outgoingWindowStartBeat,
    outgoingWindowStartBeat + windowBeats
  ) &&
    !overlapsVocal(incomingVocalRegions, incomingStartBeat, incomingStartBeat + incomingWindowBeats);
}

function chooseWindow(
  incoming: TrackGridParams,
  outgoing: TrackGridParams,
  preferredWindowBeats: number
): WindowSelection | null {
  const candidates = [...new Set([preferredWindowBeats, FALLBACK_WINDOW_BEATS_8, SAFETY_XFADE_BEATS])]
    .filter((windowBeats) => windowBeats > 0 && windowBeats <= preferredWindowBeats)
    .sort((left, right) => right - left);

  for (const windowBeats of candidates) {
    if (!fitsInTrackWindows(incoming, outgoing, windowBeats)) continue;

    const anchors = computeTransitionAnchors(incoming, outgoing, windowBeats);
    const downbeats = outgoing.downbeatPositions;
    // Both arrays absent is legacy/unknown; an explicit empty array means no downbeat was found.
    const hasDownbeatAnchor =
      (downbeats === undefined && outgoing.kickPositions === undefined) ||
      (downbeats?.some(
        downbeat => Math.abs(downbeat - anchors.windowStartBeat) <= KICK_EPSILON
      ) ?? false);
    if (!hasDownbeatAnchor) continue;
    if (!isVocalFree(incoming, outgoing, windowBeats, anchors.windowStartBeat)) continue;

    return {
      windowBeats,
      anchors,
      ...(windowBeats === preferredWindowBeats
        ? {}
        : { reason: `Preferred window unavailable; selected ${windowBeats / BEATS_PER_BAR} bars` }),
    };
  }

  if (
    candidates.includes(SAFETY_XFADE_BEATS) &&
    fitsInTrackWindows(incoming, outgoing, SAFETY_XFADE_BEATS)
  ) {
    const anchors = computeTransitionAnchors(incoming, outgoing, SAFETY_XFADE_BEATS);
    if (!isVocalFree(incoming, outgoing, SAFETY_XFADE_BEATS, anchors.windowStartBeat)) {
      return null;
    }

    return {
      windowBeats: SAFETY_XFADE_BEATS,
      anchors,
      windowFallbackReason:
        anchors.fallbackReason ?? 'no-downbeat-in-any-candidate',
    };
  }

  return null;
}

function planSilentLoop(
  incoming: TrackGridParams,
  outgoing: TrackGridParams,
  windowBeats: number
): TransitionPlan {
  const beatPeriod = 60 / outgoing.bpmSeed;
  const totalBeatsOut = Number.isFinite(outgoing.duration) && beatPeriod > 0
    ? Math.floor(outgoing.duration / beatPeriod)
    : 0;
  const paddingBeats = Math.max(0, windowBeats - totalBeatsOut);
  const tempoCurve = createTempoCurve(outgoing.bpmSeed, incoming.bpmSeed, windowBeats);

  const plan: TransitionPlan = {
    rung: 'RUNG_SILENT_LOOP',
    reason: `Outgoing track has ${totalBeatsOut} beats; padded with ${paddingBeats} beats of silence`,
    tInSeconds: incoming.T0,
    tOutSeconds: outgoing.T0,
    inBeatIndex: 1,
    outBeatIndex: 1,
    alignToSeconds: outgoing.T0,
    mappedBpm: tempoCurve[0].bpm,
    windowBeats,
    tempoCurve,
    paddingBeats,
  };

  if (
    !Number.isFinite(plan.tInSeconds) ||
    !Number.isFinite(plan.tOutSeconds) ||
    !Number.isFinite(plan.alignToSeconds) ||
    !Number.isFinite(plan.mappedBpm) ||
    !Number.isFinite(plan.windowBeats) ||
    !Number.isFinite(plan.paddingBeats) ||
    !tempoCurve.every((point) => Number.isFinite(point.beat) && Number.isFinite(point.bpm))
  ) {
    return planSafetyNetCrossfade(incoming, outgoing);
  }

  return plan;
}

/**
 * Ultimate safety net: 4-bar volume crossfade independent of grid locks.
 *
 * This rung is evaluated LAST in the fallback chain (after RUNG_NONE,
 * RUNG_STATIC_120_GRID, and RUNG_SILENT_LOOP). It MUST NEVER throw and
 * MUST ALWAYS return a valid plan for ANY input, including NaN BPM,
 * negative T0, zero/negative duration, etc.
 */
export function planSafetyNetCrossfade(
  _incoming: TrackGridInput,
  _outgoing: TrackGridInput
): TransitionPlan {
  const tempoCurve = createTempoCurve(
    _outgoing.bpmSeed,
    _incoming.bpmSeed,
    SAFETY_XFADE_BEATS
  );

  return {
    rung: 'RUNG_FOUR_BAR_CROSSFADE',
    reason: 'Safety net: grid-independent 4-bar crossfade',
    tInSeconds: 0,
    tOutSeconds: 0,
    inBeatIndex: 1,
    outBeatIndex: 1,
    alignToSeconds: 0,
    tInBeats: 0,
    tOutBeats: 0,
    alignToBeat: 0,
    mappedBpm: tempoCurve[0].bpm,
    // 4 bars, not the 16-bar main window (resolveTransitionWindow): this rung is a short fallback fade.
    windowBeats: SAFETY_XFADE_BEATS,
    tempoCurve,
  };
}

export function planTransition(
  incomingInput: TrackGridInput,
  outgoingInput: TrackGridInput,
  windowOptions: TransitionWindowOptions = {}
): TransitionPlan {
  const incoming: TrackGridParams = {
    ...incomingInput,
    T0:
      incomingInput.T0 ??
      (incomingInput.T0Beats !== undefined
        ? (incomingInput.T0Beats * 60) / incomingInput.bpmSeed
        : Number.NaN),
    duration:
      incomingInput.duration ??
      (incomingInput.durationBeats !== undefined
        ? (incomingInput.durationBeats * 60) / incomingInput.bpmSeed
        : Number.NaN),
  };
  const outgoing: TrackGridParams = {
    ...outgoingInput,
    T0:
      outgoingInput.T0 ??
      (outgoingInput.T0Beats !== undefined
        ? (outgoingInput.T0Beats * 60) / outgoingInput.bpmSeed
        : Number.NaN),
    duration:
      outgoingInput.duration ??
      (outgoingInput.durationBeats !== undefined
        ? (outgoingInput.durationBeats * 60) / outgoingInput.bpmSeed
        : Number.NaN),
  };

  const configuredBeats = Number.isInteger(windowOptions.preferredWindowBars) &&
    windowOptions.preferredWindowBars! > 0
    ? windowOptions.preferredWindowBars! * BEATS_PER_BAR
    : undefined;
  const preferredWindowBeats = resolveTransitionWindow(configuredBeats);
  if (
    !Number.isFinite(incoming.bpmSeed) ||
    incoming.bpmSeed <= 0 ||
    !Number.isFinite(outgoing.bpmSeed) ||
    outgoing.bpmSeed <= 0
  ) {
    return planSafetyNetCrossfade(incoming, outgoing);
  }
  let plan: TransitionPlan;
  try {
    const selection = chooseWindow(incoming, outgoing, preferredWindowBeats);
    if (!selection) {
      return planSilentLoop(incoming, outgoing, preferredWindowBeats);
    }
    const anchors = selection.anchors;
    const isKickLess = incoming.hasKick === false;
    const isSafetyFallback = selection.windowBeats === SAFETY_XFADE_BEATS;
    const rung: TransitionRung = isSafetyFallback
      ? 'RUNG_FOUR_BAR_CROSSFADE'
      : isKickLess
        ? 'RUNG_STATIC_120_GRID'
        : 'RUNG_NONE';
    const reason = selection.reason ??
      (isKickLess
        ? `Incoming track has no kick; mapped to outgoing ${outgoing.bpmSeed} BPM grid`
        : '');
    const tempoCurve = createTempoCurve(
      outgoing.bpmSeed,
      incoming.bpmSeed,
      selection.windowBeats
    );
    plan = {
      rung,
      reason,
      tInSeconds: anchors.tInSeconds,
      tOutSeconds: anchors.tOutSeconds,
      inBeatIndex: anchors.inBeatIndex,
      outBeatIndex: anchors.outBeatIndex,
      alignToSeconds: anchors.tOutSeconds,
      mappedBpm: tempoCurve[0].bpm,
      windowBeats: selection.windowBeats,
      windowStartBeat: anchors.windowStartBeat,
      windowEndBeat: anchors.windowStartBeat + selection.windowBeats,
      tempoCurve,
      ...(selection.windowFallbackReason === undefined
        ? {}
        : { windowFallbackReason: selection.windowFallbackReason }),
    };
  } catch {
    return planSafetyNetCrossfade(incoming, outgoing);
  }

  // Final safety check: if plan fields are unusable, fall back to safety net
  if (!Number.isFinite(plan.alignToSeconds) || !Number.isFinite(plan.mappedBpm)) {
    return planSafetyNetCrossfade(incoming, outgoing);
  }

  const tInBeats = (plan.tInSeconds * outgoing.bpmSeed) / 60;
  const tOutBeats = (plan.tOutSeconds * outgoing.bpmSeed) / 60;
  const alignToBeat = (plan.alignToSeconds * outgoing.bpmSeed) / 60;
  if (
    !Number.isFinite(tInBeats) ||
    !Number.isFinite(tOutBeats) ||
    !Number.isFinite(alignToBeat)
  ) {
    return planSafetyNetCrossfade(incoming, outgoing);
  }

  return { ...plan, tInBeats, tOutBeats, alignToBeat };
}
