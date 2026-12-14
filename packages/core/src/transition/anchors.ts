// OTOMIX §3.9 · Mother §2.9
import { KICK_EPSILON, TRANSITION_WINDOW_BEATS } from '../constants/grid.js';

export interface TransitionAnchors {
  /** Absolute time (seconds) of incoming track's Beat 1 */
  tInSeconds: number;
  /** Absolute time (seconds) of the outgoing track's selected transition window start */
  tOutSeconds: number;
  /** Beat index of incoming anchor (always 1) */
  inBeatIndex: number;
  /** Beat index of the outgoing anchor for the selected window */
  outBeatIndex: number;
  /** Track-relative beat where the outgoing transition window starts. */
  windowStartBeat: number;
  hasKickInWindow: boolean;
  fallbackReason?: 'no-kick-grid' | 'no-kick-in-window';
}

export interface VocalRegion {
  /** Start of the vocal interval in beats from this track's start. */
  readonly startBeat: number;
  /** End of the vocal interval in beats from this track's start. */
  readonly endBeat: number;
}

export interface TrackGridParams {
  T0: number;
  bpmSeed: number;
  duration: number;
  preKickBeats?: number;
  vocalRegions?: readonly VocalRegion[];
  /** True when vocal analysis used the explicit zero-map fallback instead of inference. */
  vocalMapAssumedZero?: boolean;
  /** If false, incoming track is kick-less; escalate to STATIC_120_GRID. */
  hasKick?: boolean;
  /** Track-relative kick positions in beats. Not seconds. */
  kickPositions?: readonly number[];
  /** Track-relative downbeat positions (beat 1 of a 4/4 bar) in beats. */
  downbeatPositions?: readonly number[];
}

export function computeTransitionAnchors(
  incoming: TrackGridParams,
  outgoing: TrackGridParams,
  windowBeats = TRANSITION_WINDOW_BEATS
): TransitionAnchors {
  const inBeatIndex = 1;
  const tInSeconds = incoming.T0;

  const beatPeriodOut = 60 / outgoing.bpmSeed;
  const totalBeatsOut = Math.floor(outgoing.duration / beatPeriodOut);
  const durationWindowStartBeat = totalBeatsOut < windowBeats
    ? 0
    : totalBeatsOut - windowBeats;

  const lastKickBeat = outgoing.kickPositions?.at(-1);
  let windowStartBeat = durationWindowStartBeat;
  let hasKickInWindow = false;
  let fallbackReason: TransitionAnchors['fallbackReason'];

  if (lastKickBeat === undefined) {
    fallbackReason = 'no-kick-grid';
  } else {
    const regionStart = lastKickBeat - windowBeats;
    const inRegion = (beat: number): boolean =>
      beat >= regionStart - KICK_EPSILON && beat <= lastKickBeat + KICK_EPSILON;
    const anchor = (outgoing.downbeatPositions ?? []).find(inRegion);

    if (anchor !== undefined) {
      windowStartBeat = anchor;
      hasKickInWindow = true;
    } else {
      const kick = (outgoing.kickPositions ?? []).find(inRegion);
      if (kick !== undefined) {
        windowStartBeat = kick;
        hasKickInWindow = true;
      } else {
        windowStartBeat = regionStart;
        fallbackReason = 'no-kick-in-window';
      }
    }
  }

  const outBeatIndex = Math.floor(windowStartBeat) + 1;
  const tOutSeconds = outgoing.T0 + windowStartBeat * beatPeriodOut;

  return {
    tInSeconds,
    tOutSeconds,
    inBeatIndex,
    outBeatIndex,
    windowStartBeat,
    hasKickInWindow,
    ...(fallbackReason === undefined ? {} : { fallbackReason }),
  };
}
