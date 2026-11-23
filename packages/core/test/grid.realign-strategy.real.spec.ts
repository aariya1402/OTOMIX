import { describe, expect, it } from 'vitest';
import { getAnalysisConfig } from '../src/config/analysis';
import { BEATS_PER_BAR, DRIFT_MAX_QUANTA } from '../src/constants/grid';
import { resolveRealignmentStrategy } from '../src/grid/realign-strategy';

describe('resolveRealignmentStrategy (P12-T06-S01-M01)', () => {
  it('scales the realignment window from measured drift', () => {
    const windows = [
      resolveRealignmentStrategy(undefined, 0),
      resolveRealignmentStrategy(undefined, DRIFT_MAX_QUANTA / 2),
      resolveRealignmentStrategy(undefined, DRIFT_MAX_QUANTA),
    ];

    expect(new Set(windows.map(({ windowBars }) => windowBars)).size).toBeGreaterThanOrEqual(2);
    for (const window of windows) {
      expect(window.windowBeats).toBe(window.windowBars * BEATS_PER_BAR);
    }
    expect(resolveRealignmentStrategy(undefined, -DRIFT_MAX_QUANTA / 2)).toEqual(windows[1]);
  });

  it('uses the configured default only when measured drift is unavailable', () => {
    const defaultWindowBars = getAnalysisConfig().transition.defaultWindowBars;
    expect(resolveRealignmentStrategy()).toEqual({
      windowBars: defaultWindowBars,
      windowBeats: defaultWindowBars * BEATS_PER_BAR,
    });
    expect(resolveRealignmentStrategy(3, DRIFT_MAX_QUANTA)).toEqual({
      windowBars: 3,
      windowBeats: 3 * BEATS_PER_BAR,
    });
  });

  it('rejects invalid measured drift and explicit windows', () => {
    expect(() => resolveRealignmentStrategy(undefined, Number.NaN)).toThrow(RangeError);
    expect(() => resolveRealignmentStrategy(0, DRIFT_MAX_QUANTA)).toThrow(RangeError);
  });
});
