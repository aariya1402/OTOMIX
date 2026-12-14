import { describe, expect, it } from 'vitest';
import { CHOP_CROSSFADE_BEATS, MAX_CHOP_WINDOWS, buildChopSchedule, pairKicks } from '../src/index';
import type { ChopTrackGrid } from '../src/chop/transition-scheduler';

function kicks(count: number): number[] {
  return Array.from({ length: count }, (_, index) => index);
}

function track(trackId: string, bpm: number, grid: number[]): ChopTrackGrid {
  return { trackId, bpm, grid };
}

describe('buildChopSchedule', () => {
  it('maps equal-BPM attack grids one-to-one in beats', () => {
    const schedule = buildChopSchedule(
      track('outgoing', 120, kicks(65)),
      track('incoming', 120, kicks(65)),
      64
    );

    expect(schedule).toHaveLength(64);
    expect(schedule[0]).toMatchObject({
      trackId: 'incoming',
      startBeat: 0,
      sourceStartBeat: 0,
      durationBeats: 1,
      crossfadeBeats: CHOP_CROSSFADE_BEATS,
    });
    expect(schedule[63]).toMatchObject({
      startBeat: 63,
      sourceStartBeat: 63,
      durationBeats: 1,
    });
  });

  it('drops faster incoming attacks and repeats slower ones without stretching', () => {
    const outgoing = track('outgoing', 120, kicks(65));
    const incomingFast = track('incoming-fast', 128, kicks(81));
    const fasterSchedule = buildChopSchedule(outgoing, incomingFast, 64);

    expect(fasterSchedule[15]).toMatchObject({
      startBeat: 15,
      sourceStartBeat: 16,
      durationBeats: 16 / 15,
    });
    expect(fasterSchedule[22]!.sourceStartBeat).toBe(23);
    expect(fasterSchedule[23]!.sourceStartBeat).toBe(25);
    expect(fasterSchedule[23]!.sourceStartBeat - fasterSchedule[22]!.sourceStartBeat).toBe(2);

    const incomingSlow = track('incoming-slow', 112, kicks(81));
    const slowerSchedule = buildChopSchedule(outgoing, incomingSlow, 64);
    expect(slowerSchedule[7]!.sourceStartBeat).toBe(7);
    expect(slowerSchedule[8]!.sourceStartBeat).toBe(7);
    expect(slowerSchedule[8]!.durationBeats).toBeCloseTo(14 / 15);
  });

  it('locks first downbeats to beat zero', () => {
    const outgoing = {
      ...track('outgoing', 120, [176, 177, 178]),
      downbeatPositions: [176],
    };
    const incoming = {
      ...track('incoming', 120, [10, 11, 12]),
      downbeatPositions: [10],
    };
    const slices = buildChopSchedule(outgoing, incoming, 2, { windowStartBeat: 176 });

    expect(slices[0]!.startBeat).toBe(0);
    expect(slices[0]!.sourceStartBeat).toBe(10);
    expect(slices[0]!.trackId).toBe(incoming.trackId);
  });

  it('matches every kick across the full window', () => {
    const outgoing = [176, 177.1, 178.2, 179.3];
    const incoming = [10, 11.05, 12.1, 13.15];
    const pairs = pairKicks(outgoing, incoming, 176, 10);

    expect(pairs).toHaveLength(4);
    expect(pairs.map(({ outgoingBeat, incomingBeat }) => [outgoingBeat, incomingBeat])).toEqual([
      [176, 10],
      [177.1, 11.05],
      [178.2, 12.1],
      [179.3, 13.15],
    ]);
    expect(pairs.every(pair => Number.isFinite(pair.requiredRate))).toBe(true);
    expect(pairs.every(pair => Math.abs(pair.requiredRate - 1) < 0.1)).toBe(true);
  });

  it('122 to 120 shared M(t) phase-locks both grids across the window', () => {
    const outgoing = {
      ...track('outgoing', 122, kicks(17)),
      downbeatPositions: [0],
    };
    const incoming = {
      ...track('incoming', 120, kicks(17)),
      downbeatPositions: [0],
    };
    const slices = buildChopSchedule(outgoing, incoming, 4, {
      windowStartBeat: 0,
      tempoCurve: [
        { beat: 0, bpm: 122 },
        { beat: 4, bpm: 120 },
      ],
    });
    const outgoingSlices = slices.filter(slice => slice.trackId === outgoing.trackId);
    const incomingSlices = slices.filter(slice => slice.trackId === incoming.trackId);
    const midpointIncoming = incomingSlices[8]!;

    expect(outgoingSlices.length).toBeGreaterThan(0);
    expect(slices.some(slice => slice.trackId === incoming.trackId)).toBe(true);
    expect(outgoingSlices[0]!.playbackRateStart).toBe(1);
    expect(incomingSlices[incomingSlices.length - 1]!.playbackRateEnd).toBe(1);
    expect(midpointIncoming.playbackRateStart).toBeGreaterThan(1);
    expect(midpointIncoming.playbackRateStart).toBeLessThan(122 / 120);
    expect(slices[0]!.timelineDurationBeats).toBe(0.25);
  });

  it('precomputes source offsets for every dual-track slice', () => {
    const windowBeats = 4;
    const outgoing = {
      ...track('outgoing', 122, kicks(17)),
      downbeatPositions: [0],
    };
    const incoming = {
      ...track('incoming', 120, Array.from({ length: 17 }, (_, index) => 10 + index)),
      downbeatPositions: [10],
    };
    const options = {
      windowStartBeat: 0,
      tempoCurve: [
        { beat: 0, bpm: 122 },
        { beat: windowBeats, bpm: 120 },
      ],
    };
    const slices = buildChopSchedule(outgoing, incoming, windowBeats, options);
    const repeatedSlices = buildChopSchedule(outgoing, incoming, windowBeats, options);
    const expectedSourceAt = (sourceStartBeat: number, trackBpm: number, timelineBeat: number) =>
      sourceStartBeat +
      (
        122 * timelineBeat +
        ((120 - 122) * timelineBeat * timelineBeat) / (2 * windowBeats)
      ) / trackBpm;

    for (const [trackId, trackBpm, sourceStartBeat] of [
      [outgoing.trackId, outgoing.bpm, 0],
      [incoming.trackId, incoming.bpm, 10],
    ] as const) {
      const trackSlices = slices.filter(slice => slice.trackId === trackId);
      expect(trackSlices.length).toBeGreaterThan(1);
      expect(trackSlices.every(slice => Number.isFinite(slice.sourceStartBeat))).toBe(true);
      for (let index = 1; index < trackSlices.length; index += 1) {
        expect(trackSlices[index]!.sourceStartBeat).toBeGreaterThan(
          trackSlices[index - 1]!.sourceStartBeat
        );
      }

      const lastSlice = trackSlices[trackSlices.length - 1]!;
      expect(lastSlice.sourceStartBeat).toBeCloseTo(
        expectedSourceAt(sourceStartBeat, trackBpm, lastSlice.startBeat)
      );
      expect(lastSlice.sourceStartBeat + lastSlice.durationBeats).toBeCloseTo(
        expectedSourceAt(sourceStartBeat, trackBpm, windowBeats)
      );
    }

    const outgoingSlices = repeatedSlices.filter(slice => slice.trackId === outgoing.trackId);
    const originalLaterStarts = outgoingSlices.slice(1).map(slice => slice.sourceStartBeat);
    expect(Reflect.set(
      outgoingSlices[0]!,
      'playbackRateEnd',
      outgoingSlices[0]!.playbackRateEnd * 2
    )).toBe(true);
    expect(outgoingSlices.slice(1).map(slice => slice.sourceStartBeat)).toEqual(originalLaterStarts);
  });

  it('creates 512 paired slices for a 16-bar window on the default 1/16 grid', () => {
    const grid = kicks(65);
    const schedule = buildChopSchedule(
      { ...track('outgoing', 120, grid), downbeatPositions: [0] },
      { ...track('incoming', 120, grid), downbeatPositions: [0] },
      64,
      {
        windowStartBeat: 0,
        tempoCurve: [
          { beat: 0, bpm: 120 },
          { beat: 64, bpm: 120 },
        ],
      }
    );
    const outgoingSlices = schedule.filter(slice => slice.trackId === 'outgoing');
    const incomingSlices = schedule.filter(slice => slice.trackId === 'incoming');

    expect(outgoingSlices).toHaveLength(256);
    expect(incomingSlices).toHaveLength(256);
    expect(schedule).toHaveLength(512);
  });

  it('keeps 122 and 120 irregular grids phase locked', () => {
    const windowStartBeat = 176;
    const windowBeats = 8;
    const outgoing = {
      ...track('outgoing', 122, [176, 176.99, 178.01, 179.02, 180, 181, 182.03, 183, 184]),
      downbeatPositions: [176],
    };
    const incoming = {
      ...track('incoming', 120, [0, 1.01, 2, 3.02, 4, 5, 6.01, 7, 8]),
      downbeatPositions: [0],
    };
    const slices = buildChopSchedule(outgoing, incoming, windowBeats, {
      windowStartBeat,
      tempoCurve: [
        { beat: 0, bpm: 122 },
        { beat: windowBeats, bpm: 120 },
      ],
    });
    const outgoingSlices = slices.filter(slice => slice.trackId === outgoing.trackId);
    const incomingSlices = slices.filter(slice => slice.trackId === incoming.trackId);
    const outgoingKicksInWindow = outgoing.grid.filter(
      beat => beat >= windowStartBeat && beat < windowStartBeat + windowBeats
    );
    const incomingKicksInWindow = incoming.grid.filter(beat => beat >= 0 && beat < windowBeats);
    const sourceBeatAt = (
      slice: (typeof slices)[number],
      timelineBeat: number
    ): number => {
      const elapsed = timelineBeat - slice.startBeat;
      return slice.sourceStartBeat +
        slice.playbackRateStart * elapsed +
        ((slice.playbackRateEnd - slice.playbackRateStart) * elapsed * elapsed) /
          (2 * slice.timelineDurationBeats);
    };
    const phaseErrors = outgoingKicksInWindow.map(outgoingKick => {
      const timelineBeat = outgoingKick - windowStartBeat;
      const outgoingSlice = outgoingSlices.find(slice =>
        timelineBeat >= slice.startBeat &&
        timelineBeat < slice.startBeat + slice.timelineDurationBeats
      )!;
      const incomingSlice = incomingSlices.find(slice =>
        timelineBeat >= slice.startBeat &&
        timelineBeat < slice.startBeat + slice.timelineDurationBeats
      )!;
      expect(Math.abs(sourceBeatAt(outgoingSlice, timelineBeat) - outgoingKick)).toBeLessThan(0.1);
      const incomingBeat = sourceBeatAt(incomingSlice, timelineBeat);
      return Math.min(...incomingKicksInWindow.map(kick => Math.abs(incomingBeat - kick)));
    });

    expect(outgoingSlices.length).toBeGreaterThan(0);
    expect(incomingSlices.length).toBeGreaterThan(0);
    expect(outgoingKicksInWindow).toHaveLength(8);
    expect(incomingKicksInWindow).toHaveLength(8);
    expect(phaseErrors.filter(error => error < 0.15)).toHaveLength(
      Math.min(outgoingKicksInWindow.length, incomingKicksInWindow.length)
    );
    expect(Math.max(...phaseErrors)).toBeLessThan(0.15);
  });

  it('rejects schedules above the worklet capacity and has no playback-rate controls', () => {
    const denseGrid = Array.from({ length: MAX_CHOP_WINDOWS + 1 }, (_, index) => index / 2);
    expect(() =>
      buildChopSchedule(
        track('outgoing', 120, denseGrid),
        track('incoming', 120, kicks(81)),
        64
      )
    ).toThrow(/exceeds worklet capacity/);

    const schedule = buildChopSchedule(
      track('outgoing', 120, kicks(65)),
      track('incoming', 128, kicks(81)),
      64
    );
    expect(schedule.length).toBeLessThanOrEqual(MAX_CHOP_WINDOWS);
    expect(schedule.every((event) => !('playbackRate' in event))).toBe(true);
  });
});
