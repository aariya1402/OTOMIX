export interface GainPoint {
  readonly time: number;
  readonly value: number;
}

export interface MixLayout {
  /** Start time of each track on the mix timeline. */
  readonly starts: readonly number[];
  /** Overlap with the previous track (0 for the first track). */
  readonly overlaps: readonly number[];
  readonly totalDuration: number;
  /** Piecewise-linear gain envelope per track, in time order. */
  readonly gains: readonly (readonly GainPoint[])[];
}

/** Same crossfade cap the live player uses between queued tracks. */
export const DEFAULT_MAX_CROSSFADE = 4;

function valueAt(points: readonly GainPoint[], time: number): number {
  let previous = points[0]!;
  for (const point of points) {
    if (point.time >= time) {
      if (point.time === previous.time) return point.value;
      const ratio = (time - previous.time) / (point.time - previous.time);
      return previous.value + (point.value - previous.value) * ratio;
    }
    previous = point;
  }
  return previous.value;
}

function pushPoint(points: GainPoint[], point: GainPoint): void {
  const last = points[points.length - 1];
  if (last && last.time === point.time) points[points.length - 1] = point;
  else points.push(point);
}

/**
 * Lays tracks out exactly like the live player: each next track starts `overlap` before the
 * current one ends, where overlap = min(maxCrossfade, both durations), with linear gain ramps.
 */
export function planMixLayout(durations: readonly number[], maxCrossfade: number = DEFAULT_MAX_CROSSFADE): MixLayout {
  for (const duration of durations) {
    if (!Number.isFinite(duration) || duration <= 0) throw new RangeError(`Invalid track duration: ${duration}`);
  }
  const starts: number[] = [];
  const overlaps: number[] = [];
  let totalDuration = 0;
  durations.forEach((duration, index) => {
    const previous = durations[index - 1];
    const overlap = previous === undefined ? 0 : Math.min(maxCrossfade, previous, duration);
    const start = previous === undefined ? 0 : starts[index - 1]! + previous - overlap;
    starts.push(start);
    overlaps.push(overlap);
    totalDuration = Math.max(totalDuration, start + duration);
  });

  const gains = durations.map((_, index) => {
    const points: GainPoint[] = [{ time: 0, value: index === 0 ? 1 : 0 }];
    if (index > 0) {
      pushPoint(points, { time: starts[index]!, value: 0 });
      pushPoint(points, { time: starts[index]! + overlaps[index]!, value: 1 });
    }
    if (index < durations.length - 1) {
      const fadeStart = starts[index + 1]!;
      const level = valueAt(points, fadeStart);
      while (points.length > 1 && points[points.length - 1]!.time >= fadeStart) points.pop();
      pushPoint(points, { time: fadeStart, value: level });
      pushPoint(points, { time: fadeStart + overlaps[index + 1]!, value: 0 });
    }
    return points;
  });

  return { starts, overlaps, totalDuration, gains };
}
