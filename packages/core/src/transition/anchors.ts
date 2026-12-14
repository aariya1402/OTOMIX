// OTOMIX §3.9 · Mother §2.9
import { tOfI } from '../grid/t-of-i.js';
import { TRANSITION_WINDOW_BEATS } from '../constants/grid.js';
import { BeatIndex } from '../types/beat-index.js';
import type { BPM } from '../types/bpm.js';

export interface TransitionAnchors {
  /** Absolute time (seconds) of incoming track's Beat 1 */
  tInSeconds: number;
  /** Absolute time (seconds) of the outgoing track's selected transition window start */
  tOutSeconds: number;
  /** Beat index of incoming anchor (always 1) */
  inBeatIndex: number;
  /** Beat index of the outgoing anchor for the selected window */
  outBeatIndex: number;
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

  if (totalBeatsOut < windowBeats) {
    return {
      tInSeconds,
      tOutSeconds: outgoing.T0,
      inBeatIndex,
      outBeatIndex: 1,
    };
  }

  const outBeatIndex = totalBeatsOut - windowBeats + 1;
  const beatIndexResult = BeatIndex.parse(outBeatIndex);
  if (!beatIndexResult.ok) {
    throw new Error(`Invalid outgoing beat index: ${outBeatIndex}`);
  }

  const tOutSeconds = tOfI(
    beatIndexResult.value,
    outgoing.T0,
    outgoing.bpmSeed as unknown as BPM,
    0
  );

  return { tInSeconds, tOutSeconds, inBeatIndex, outBeatIndex };
}
