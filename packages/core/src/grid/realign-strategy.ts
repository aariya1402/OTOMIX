// OTOMIX §3.9 — Realignment strategy resolution.
import {
  BEATS_PER_BAR,
  DRIFT_MAX_QUANTA,
  REALIGN_BARS,
} from '../constants/grid.js';
import { getAnalysisConfig } from '../config/analysis.js';

export interface RealignmentStrategyResult {
  windowBars: number;
  windowBeats: number;
}

export function resolveRealignmentStrategy(
  windowBarsOverride?: number,
  deltaQuanta?: number,
): RealignmentStrategyResult {
  let windowBars: number;

  if (windowBarsOverride !== undefined) {
    if (!Number.isSafeInteger(windowBarsOverride) || windowBarsOverride <= 0) {
      throw new RangeError('windowBarsOverride must be a positive integer');
    }
    windowBars = windowBarsOverride;
  } else if (deltaQuanta !== undefined) {
    if (!Number.isFinite(deltaQuanta)) {
      throw new RangeError('deltaQuanta must be finite when provided');
    }
    const boundedDrift = Math.min(Math.abs(deltaQuanta), DRIFT_MAX_QUANTA);
    windowBars = Math.max(1, Math.ceil((boundedDrift / DRIFT_MAX_QUANTA) * REALIGN_BARS));
  } else {
    windowBars = getAnalysisConfig().transition.defaultWindowBars;
  }

  return { windowBars, windowBeats: windowBars * BEATS_PER_BAR };
}
