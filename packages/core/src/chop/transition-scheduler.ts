import { BEATS_PER_BAR, CHOP_CROSSFADE_BEATS, TRANSITION_WINDOW_BEATS } from '../constants/grid.js';
import { MAX_CHOP_WINDOWS } from '../dsp/transition-schedule.js';
import type { TempoCurvePoint } from '../transition/types.js';

export interface ChopTrackGrid {
  readonly trackId: string;
  readonly bpm: number;
  /** Attack positions in beats from the start of this track. */
  readonly grid: readonly number[];
  /** Optional downbeat positions in beats from the start of this track. */
  readonly downbeatPositions?: readonly number[];
}

export interface ChopScheduleOptions {
  /** Beat position in the outgoing track where the transition window starts. */
  readonly windowStartBeat?: number;
  /** Shared transition-relative BPM curve; enables paired fixed-grid slicing. */
  readonly tempoCurve?: readonly TempoCurvePoint[];
  /** Number of subdivisions per bar; defaults to sixteenth notes. */
  readonly sliceGridDenominator?: number;
  /** Intended overlap between adjacent slices in milliseconds; defaults to 3 ms. */
  readonly sliceOverlapMs?: number;
}

export interface KickPair {
  readonly outgoingBeat: number;
  readonly incomingBeat: number;
  /** Incoming source beats per outgoing timeline beat across the paired window. */
  readonly requiredRate: number;
}

/** Incoming slice placement with all time values expressed in beats. */
export interface ChopSliceEvent {
  readonly trackId: string;
  /** Position on the transition timeline, measured on the outgoing track's beat grid. */
  readonly startBeat: number;
  /** Source position on this track's own beat grid. */
  readonly sourceStartBeat: number;
  /** Source duration in this track's own beats. */
  readonly durationBeats: number;
  /** Duration of the slice on the transition timeline. */
  readonly timelineDurationBeats: number;
  /** Source beats per timeline beat at the slice start. */
  readonly playbackRateStart: number;
  /** Source beats per timeline beat at the slice end. */
  readonly playbackRateEnd: number;
  /** Raised-cosine edge crossfade in this track's own beats. */
  readonly crossfadeBeats: number;
}

function validateTrack(track: ChopTrackGrid, name: string): void {
  if (typeof track.trackId !== 'string' || track.trackId.trim().length === 0) {
    throw new RangeError(`${name}.trackId must not be empty`);
  }
  if (!Number.isFinite(track.bpm) || track.bpm <= 0) {
    throw new RangeError(`${name}.bpm must be positive`);
  }
  if (track.grid.length === 0) {
    throw new RangeError(`${name}.grid must contain at least one attack`);
  }

  let previousBeat = -1;
  for (const beat of track.grid) {
    if (!Number.isFinite(beat) || beat < 0 || beat <= previousBeat) {
      throw new RangeError(`${name}.grid must contain finite, strictly increasing beat positions`);
    }
    previousBeat = beat;
  }

  if (track.downbeatPositions !== undefined) {
    let previousDownbeat = -1;
    for (const beat of track.downbeatPositions) {
      if (!Number.isFinite(beat) || beat < 0 || beat <= previousDownbeat) {
        throw new RangeError(
          `${name}.downbeatPositions must contain finite, strictly increasing beat positions`
        );
      }
      previousDownbeat = beat;
    }
  }
}

function lowerBound(values: readonly number[], target: number): number {
  let low = 0;
  let high = values.length;
  while (low < high) {
    const middle = Math.floor((low + high) / 2);
    if (values[middle]! < target) low = middle + 1;
    else high = middle;
  }
  return low;
}

function nearestBeat(grid: readonly number[], target: number): number {
  const afterIndex = lowerBound(grid, target);
  if (afterIndex === 0) return grid[0]!;
  if (afterIndex === grid.length) return grid[grid.length - 1]!;

  const before = grid[afterIndex - 1]!;
  const after = grid[afterIndex]!;
  return target - before <= after - target ? before : after;
}

function medianKickSpacing(grid: readonly number[]): number | undefined {
  if (grid.length < 2) return undefined;
  const intervals = grid.slice(1).map((beat, index) => beat - grid[index]!);
  intervals.sort((left, right) => left - right);
  const middle = Math.floor(intervals.length / 2);
  return intervals.length % 2 === 0
    ? (intervals[middle - 1]! + intervals[middle]!) / 2
    : intervals[middle]!;
}

function validateTempoCurve(
  tempoCurve: readonly TempoCurvePoint[],
  windowBeats: number
): void {
  if (tempoCurve.length !== 2) {
    throw new RangeError('tempoCurve must contain exactly two points');
  }
  const [start, end] = tempoCurve;
  if (
    !Number.isFinite(start!.beat) ||
    start!.beat !== 0 ||
    !Number.isFinite(start!.bpm) ||
    start!.bpm <= 0 ||
    !Number.isFinite(end!.beat) ||
    Math.abs(end!.beat - windowBeats) > 1e-9 ||
    !Number.isFinite(end!.bpm) ||
    end!.bpm <= 0
  ) {
    throw new RangeError('tempoCurve must span beat 0 to windowBeats with positive BPM values');
  }
}

function buildPairedChopSchedule(
  outgoing: ChopTrackGrid,
  incoming: ChopTrackGrid,
  windowBeats: number,
  windowStartBeat: number,
  tempoCurve: readonly TempoCurvePoint[],
  sliceGridDenominator: number,
  sliceOverlapMs: number
): ChopSliceEvent[] {
  validateTempoCurve(tempoCurve, windowBeats);

  const sliceBeatSpan = BEATS_PER_BAR / sliceGridDenominator;
  const sliceCount = Math.ceil(windowBeats / sliceBeatSpan);
  const incomingStartBeat = incoming.downbeatPositions?.[0] ?? incoming.grid[0]!;
  const startBpm = tempoCurve[0]!.bpm;
  const bpmChange = tempoCurve[1]!.bpm - startBpm;
  const bpmAt = (beat: number): number => startBpm + bpmChange * (beat / windowBeats);
  const rateAt = (beat: number, track: ChopTrackGrid): number => bpmAt(beat) / track.bpm;
  const sourceBeatAt = (
    startSourceBeat: number,
    timelineBeat: number,
    track: ChopTrackGrid
  ): number => startSourceBeat + (
    startBpm * timelineBeat +
    (bpmChange * timelineBeat * timelineBeat) / (2 * windowBeats)
  ) / track.bpm;
  const slices: ChopSliceEvent[] = [];

  for (let index = 0; index < sliceCount; index += 1) {
    const startBeat = index * sliceBeatSpan;
    const endBeat = Math.min(windowBeats, startBeat + sliceBeatSpan);
    const timelineDurationBeats = endBeat - startBeat;
    // Compute source positions absolutely from timeline beat zero to prevent cursor drift.
    const outgoingSourceStartBeat = sourceBeatAt(windowStartBeat, startBeat, outgoing);
    const outgoingSourceEndBeat = sourceBeatAt(windowStartBeat, endBeat, outgoing);
    const incomingSourceStartBeat = sourceBeatAt(incomingStartBeat, startBeat, incoming);
    const incomingSourceEndBeat = sourceBeatAt(incomingStartBeat, endBeat, incoming);
    const outgoingRateStart = rateAt(startBeat, outgoing);
    const outgoingRateEnd = rateAt(endBeat, outgoing);
    const incomingRateStart = rateAt(startBeat, incoming);
    const incomingRateEnd = rateAt(endBeat, incoming);
    const outgoingDurationBeats = outgoingSourceEndBeat - outgoingSourceStartBeat;
    const incomingDurationBeats = incomingSourceEndBeat - incomingSourceStartBeat;

    slices.push(
      {
        trackId: outgoing.trackId,
        startBeat,
        sourceStartBeat: outgoingSourceStartBeat,
        durationBeats: outgoingDurationBeats,
        timelineDurationBeats,
        playbackRateStart: outgoingRateStart,
        playbackRateEnd: outgoingRateEnd,
        crossfadeBeats: (sliceOverlapMs * outgoing.bpm) / 60_000,
      },
      {
        trackId: incoming.trackId,
        startBeat,
        sourceStartBeat: incomingSourceStartBeat,
        durationBeats: incomingDurationBeats,
        timelineDurationBeats,
        playbackRateStart: incomingRateStart,
        playbackRateEnd: incomingRateEnd,
        crossfadeBeats: (sliceOverlapMs * incoming.bpm) / 60_000,
      }
    );
  }

  return slices;
}

/**
 * Pairs every outgoing kick from the transition start with the nearest incoming kick under a
 * whole-window rate estimate, then refits that rate across all selected pairs.
 */
export function pairKicks(
  outgoingGrid: readonly number[],
  incomingGrid: readonly number[],
  windowStartBeat: number,
  incomingStartBeat: number
): KickPair[] {
  for (const [grid, name] of [[outgoingGrid, 'outgoingGrid'], [incomingGrid, 'incomingGrid']] as const) {
    let previousBeat = -1;
    for (const beat of grid) {
      if (!Number.isFinite(beat) || beat < 0 || beat <= previousBeat) {
        throw new RangeError(`${name} must contain finite, strictly increasing beat positions`);
      }
      previousBeat = beat;
    }
  }
  if (!Number.isFinite(windowStartBeat) || windowStartBeat < 0) {
    throw new RangeError('windowStartBeat must be a non-negative finite number');
  }
  if (!Number.isFinite(incomingStartBeat) || incomingStartBeat < 0) {
    throw new RangeError('incomingStartBeat must be a non-negative finite number');
  }

  const outgoingKicks = outgoingGrid.filter(beat => beat >= windowStartBeat);
  if (outgoingKicks.length === 0) return [];

  const firstIncomingIndex = lowerBound(incomingGrid, incomingStartBeat);
  const incomingKicks = incomingGrid.slice(firstIncomingIndex);
  if (incomingKicks.length === 0) {
    throw new RangeError('incomingGrid has no kicks at or after incomingStartBeat');
  }

  const outgoingSpacing = medianKickSpacing(outgoingKicks);
  const incomingSpacing = medianKickSpacing(incomingKicks);
  let requiredRate = outgoingSpacing !== undefined && incomingSpacing !== undefined
    ? incomingSpacing / outgoingSpacing
    : 1;
  if (!Number.isFinite(requiredRate) || requiredRate <= 0) requiredRate = 1;

  const matchAtRate = (rate: number): number[] =>
    outgoingKicks.map(beat =>
      nearestBeat(incomingKicks, incomingStartBeat + (beat - windowStartBeat) * rate)
    );
  const fitRate = (matchedIncoming: readonly number[]): number => {
    let numerator = 0;
    let denominator = 0;
    for (let index = 0; index < outgoingKicks.length; index += 1) {
      const outgoingOffset = outgoingKicks[index]! - windowStartBeat;
      numerator += outgoingOffset * (matchedIncoming[index]! - incomingStartBeat);
      denominator += outgoingOffset * outgoingOffset;
    }
    if (denominator === 0) return requiredRate;
    const fittedRate = numerator / denominator;
    return Number.isFinite(fittedRate) && fittedRate > 0 ? fittedRate : requiredRate;
  };

  let matchedIncoming: number[] = [];
  for (let iteration = 0; iteration < 8; iteration += 1) {
    matchedIncoming = matchAtRate(requiredRate);
    const fittedRate = fitRate(matchedIncoming);
    if (Math.abs(fittedRate - requiredRate) < 1e-9) {
      requiredRate = fittedRate;
      break;
    }
    requiredRate = fittedRate;
  }
  matchedIncoming = matchAtRate(requiredRate);
  requiredRate = fitRate(matchedIncoming);

  return outgoingKicks.map((outgoingBeat, index) => ({
    outgoingBeat,
    incomingBeat: matchedIncoming[index]!,
    requiredRate,
  }));
}

/**
 * Schedules slices in the outgoing track's final transition window. A supplied
 * tempo curve enables paired fixed-grid slices; calls without one retain legacy
 * incoming-only kick-grid scheduling.
 */
export function buildChopSchedule(
  outgoing: ChopTrackGrid,
  incoming: ChopTrackGrid,
  windowBeats: number,
  options: ChopScheduleOptions = {}
): ChopSliceEvent[] {
  validateTrack(outgoing, 'outgoing');
  validateTrack(incoming, 'incoming');
  if (!Number.isFinite(windowBeats) || windowBeats <= 0 || windowBeats > TRANSITION_WINDOW_BEATS) {
    throw new RangeError(`windowBeats must be in (0, ${TRANSITION_WINDOW_BEATS}]`);
  }
  if (
    options.windowStartBeat !== undefined &&
    (!Number.isFinite(options.windowStartBeat) || options.windowStartBeat < 0)
  ) {
    throw new RangeError('windowStartBeat must be a non-negative finite number');
  }
  const sliceGridDenominator = options.sliceGridDenominator ?? 16;
  if (!Number.isInteger(sliceGridDenominator) || sliceGridDenominator <= 0) {
    throw new RangeError('sliceGridDenominator must be a positive integer');
  }
  const sliceOverlapMs = options.sliceOverlapMs ?? 3;
  if (!Number.isFinite(sliceOverlapMs) || sliceOverlapMs < 0) {
    throw new RangeError('sliceOverlapMs must be a non-negative finite number');
  }

  const outgoingEndBeat = outgoing.grid[outgoing.grid.length - 1]!;
  const windowStartBeat = options.windowStartBeat ??
    Math.max(outgoing.grid[0]!, outgoingEndBeat - windowBeats);
  if (options.tempoCurve !== undefined) {
    return buildPairedChopSchedule(
      outgoing,
      incoming,
      windowBeats,
      windowStartBeat,
      options.tempoCurve,
      sliceGridDenominator,
      sliceOverlapMs
    );
  }

  const windowEndBeat = windowStartBeat + windowBeats;
  const firstIndex = lowerBound(outgoing.grid, windowStartBeat);
  let endIndex = firstIndex;
  while (endIndex < outgoing.grid.length && outgoing.grid[endIndex]! < windowEndBeat) {
    endIndex += 1;
    if (endIndex - firstIndex > MAX_CHOP_WINDOWS) {
      throw new RangeError(`chop schedule exceeds worklet capacity (${MAX_CHOP_WINDOWS})`);
    }
  }
  if (firstIndex === endIndex) {
    throw new RangeError('outgoing.grid has no attacks in the transition window');
  }

  const sourceBeatsPerTimelineBeat = incoming.bpm / outgoing.bpm;
  const incomingStartBeat = incoming.downbeatPositions?.[0] ?? incoming.grid[0]!;
  const events: ChopSliceEvent[] = [];
  for (let index = firstIndex; index < endIndex; index += 1) {
    const outgoingBeat = outgoing.grid[index]!;
    const startBeat = index === firstIndex ? 0 : outgoingBeat - windowStartBeat;
    const nextStartBeat = index + 1 < endIndex
      ? outgoing.grid[index + 1]! - windowStartBeat
      : windowBeats;
    const timelineDurationBeats = nextStartBeat - startBeat;

    events.push({
      trackId: incoming.trackId,
      startBeat,
      sourceStartBeat: index === firstIndex
        ? incomingStartBeat
        : nearestBeat(incoming.grid, incomingStartBeat + startBeat * sourceBeatsPerTimelineBeat),
      durationBeats: timelineDurationBeats * sourceBeatsPerTimelineBeat,
      timelineDurationBeats,
      playbackRateStart: sourceBeatsPerTimelineBeat,
      playbackRateEnd: sourceBeatsPerTimelineBeat,
      crossfadeBeats: CHOP_CROSSFADE_BEATS,
    });
  }

  return events;
}
