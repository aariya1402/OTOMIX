// OTOMIX §3.4 · Owner decision D7 (2026-11-12)
//
// Rule: "Grid locks to kick. NOT kick to grid."
// During analysis, if drift exists between the detected kick and the
// current grid, the GRID is shifted to match the kick. Never the other
// way around. Runtime realignment (cut / stretch / playbackRate
// micro-adjust to chase the kick) is FORBIDDEN — see
// RUNTIME_REALIGNMENT_ALLOWED below.
//
// Rule 26: grid alignment is computed entirely in beat indices. Seconds
// are allowed only when a result crosses the audio-file boundary.
//
// D9: toleranceBeats comes from AnalysisConfig.grid.lockToleranceBeats.

import { getAnalysisConfig } from '../config/analysis.js';

/**
 * HARD-CODED CONTRACT: runtime realignment is never allowed.
 * Any future code that sets this to true is a red-line violation.
 * This constant exists so that a grep in CI can detect violations.
 */
export const RUNTIME_REALIGNMENT_ALLOWED = false as const;

export interface GridLockInput {
  /** Grid's reference position in beat indices. */
  readonly referenceBeat: number;
  /** Detected kick positions in beat indices. */
  readonly kickBeats: readonly number[];
}

export interface GridLockResult {
  /** Signed shift in beat units (Rule 26). Zero if no kick was found. */
  readonly shiftBeats: number;
  /** Locked reference beat after the shift. */
  readonly lockedBeat: number;
  /** True if |shiftBeats| <= toleranceBeats; false otherwise. */
  readonly withinTolerance: boolean;
}

export function lockGridToKick(input: GridLockInput): GridLockResult {
  const { referenceBeat, kickBeats } = input;

  if (!Number.isFinite(referenceBeat) || !Array.isArray(kickBeats) || kickBeats.length === 0) {
    return { shiftBeats: 0, lockedBeat: referenceBeat, withinTolerance: true };
  }

  const toleranceBeats = getAnalysisConfig().grid.lockToleranceBeats;
  const firstKick = kickBeats[0];
  if (!Number.isFinite(firstKick)) {
    return { shiftBeats: 0, lockedBeat: referenceBeat, withinTolerance: true };
  }

  const shiftBeats = firstKick - referenceBeat;
  const lockedBeat = firstKick;
  const withinTolerance = Math.abs(shiftBeats) <= toleranceBeats;

  return { shiftBeats, lockedBeat, withinTolerance };
}