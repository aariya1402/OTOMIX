// OTOMIX §3.9 · Mother §2.9
import { computeTransitionAnchors } from './anchors.js';
import type { TrackGridParams } from './anchors.js';
import type { TransitionPlan, TransitionRung } from './types.js';
import { SAFETY_XFADE_BEATS, STATIC_GRID_BPM } from '../constants/grid.js';
import { resolveTransitionWindow } from './window.js';

type TrackGridInput = Omit<TrackGridParams, 'T0' | 'duration'> & {
  T0?: number;
  duration?: number;
};

function isOutgoingShort(outgoing: TrackGridParams): boolean {
  const beatPeriod = 60 / outgoing.bpmSeed;
  const totalBeatsOut = Math.floor(outgoing.duration / beatPeriod);
  return totalBeatsOut < resolveTransitionWindow();
}

function planSilentLoop(incoming: TrackGridParams, outgoing: TrackGridParams): TransitionPlan {
  const beatPeriod = 60 / outgoing.bpmSeed;
  const totalBeatsOut = Math.floor(outgoing.duration / beatPeriod);
  const paddingBeats = resolveTransitionWindow() - totalBeatsOut;

  return {
    rung: 'RUNG_SILENT_LOOP',
    reason: `Outgoing track has ${totalBeatsOut} beats (< ${resolveTransitionWindow()}); padded with ${paddingBeats} beats of silence`,
    tInSeconds: incoming.T0,
    tOutSeconds: outgoing.T0,
    inBeatIndex: 1,
    outBeatIndex: 1,
    alignToSeconds: outgoing.T0,
    mappedBpm: incoming.bpmSeed,
    windowBeats: resolveTransitionWindow(),
    paddingBeats,
  };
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
    mappedBpm: STATIC_GRID_BPM,
    // 4 bars, not the 16-bar main window (resolveTransitionWindow): this rung is a short fallback fade.
    windowBeats: SAFETY_XFADE_BEATS,
  };
}

export function planTransition(
  incomingInput: TrackGridInput,
  outgoingInput: TrackGridInput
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

  let plan: TransitionPlan;
  try {
    if (isOutgoingShort(outgoing)) {
      plan = planSilentLoop(incoming, outgoing);
    } else {
      const anchors = computeTransitionAnchors(incoming, outgoing);
      const alignToSeconds = anchors.tOutSeconds;
      const isKickLess = incoming.hasKick === false;
      const rung: TransitionRung = isKickLess ? 'RUNG_STATIC_120_GRID' : 'RUNG_NONE';
      const mappedBpm = isKickLess ? STATIC_GRID_BPM : incoming.bpmSeed;
      const reason = isKickLess ? 'Incoming track has no kick; mapped to static 120 BPM grid' : '';
      plan = {
        rung,
        reason,
        tInSeconds: anchors.tInSeconds,
        tOutSeconds: anchors.tOutSeconds,
        inBeatIndex: anchors.inBeatIndex,
        outBeatIndex: anchors.outBeatIndex,
        alignToSeconds,
        mappedBpm,
        windowBeats: resolveTransitionWindow(),
      };
    }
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
