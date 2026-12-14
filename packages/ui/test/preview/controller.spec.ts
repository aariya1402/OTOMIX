import { describe, expect, it, vi } from 'vitest';
import { SAFETY_XFADE_BEATS, gainSegmentValue, planSafetyNetCrossfade, planTransition } from '@otomix/core';
import { createPreviewController } from '../../src/preview/controller';
import type { PreviewPlayer, PreviewTrack } from '../../src/preview/controller';
import { buildPreviewSchedule } from '../../src/preview/schedule';

const SAMPLE_RATE = 48000;
const NOW = 10;
const LEAD_BEATS = 1;
const BPM = 120;

const tracks: PreviewTrack[] = [
  { trackId: 'a', title: 'Track A', localUrl: 'blob:a', bpm: BPM },
  { trackId: 'b', title: 'Track B', localUrl: 'blob:b', bpm: BPM },
];
// Lengths in beats.
const durations: Record<string, number> = { a: 200, b: 160 };

function createFakePlayer(overrides: Partial<PreviewPlayer> = {}) {
  const calls: string[] = [];
  let finish: () => void = () => {};
  const player = {
    preparePreview: vi.fn(async () => {
      calls.push('prepare');
      return { sampleRate: SAMPLE_RATE, isDegraded: false, now: () => NOW };
    }),
    scheduleTransition: vi.fn(() => {
      calls.push('schedule');
    }),
    playMix: vi.fn(
      () =>
        new Promise<void>((resolve) => {
          calls.push('play');
          finish = resolve;
        })
    ),
    stop: vi.fn(() => {
      calls.push('stop');
      finish();
    }),
    clearSchedule: vi.fn(() => {
      calls.push('clear');
    }),
    ...overrides,
  } satisfies PreviewPlayer;
  return { player, calls, finish: () => finish() };
}

const probeDuration = vi.fn(async (track: { trackId: string }) => durations[track.trackId]!);

async function flush(): Promise<void> {
  for (let i = 0; i < 10; i++) await Promise.resolve();
}

describe('preview controller (P08-T06-S01-M01)', () => {
  it('returns the baseline 64-beat transition schedule contract', () => {
    const schedule = buildPreviewSchedule([{ bpm: BPM, durationBeats: 200 }], SAMPLE_RATE);

    expect(schedule.windowBeats).toBe(64);
    expect(schedule.slices).toEqual([]);
    expect(schedule.eqAutomations).toEqual([]);
  });

  it('schedules the exact outgoing/incoming EQ sweep in transition-relative beats', () => {
    const schedule = buildPreviewSchedule(
      [
        { trackId: 'outgoing', bpm: BPM, durationBeats: 240, T0Beats: 0, hasKick: true },
        { trackId: 'incoming', bpm: BPM, durationBeats: 240, T0Beats: 0, hasKick: true },
      ],
      SAMPLE_RATE
    );
    const transition = schedule.transitions[0]!;
    const outgoingEvents = schedule.eqAutomations
      .filter((event) => event.trackId === 'outgoing')
      .map(({ band, time, targetGainDb }) => [band, time, targetGainDb]);
    const incomingEvents = schedule.eqAutomations
      .filter((event) => event.trackId === 'incoming')
      .map(({ band, time, targetGainDb }) => [band, time, targetGainDb]);

    expect(transition.fadeBeats).toBe(64);
    expect(schedule.eqAutomations.length).toBeGreaterThan(0);
    expect(schedule.eqAutomations.every((event) => event.transitionStartBeat === transition.offsetBeats)).toBe(true);
    expect(schedule.eqAutomations.every((event) => event.time >= 0 && event.time <= transition.fadeBeats)).toBe(true);
    // MT-15a: EQ bands are staggered (low@+0, mid@+4, high@+8 from
    // offsetBeats) and all converge at offsetBeats + fadeBeats.
    // Values and per-band event counts are unchanged from pre-stagger.
    expect(outgoingEvents).toEqual([
      ['low', 0, 0],
      ['mid', 4, 0],
      ['high', 8, 0],
      ['low', 64, -24],
      ['mid', 64, -24],
      ['high', 64, -24],
    ]);
    expect(incomingEvents).toEqual([
      ['low', 0, -24],
      ['mid', 4, -24],
      ['high', 8, -24],
      ['low', 64, 0],
      ['mid', 64, 0],
      ['high', 64, 0],
    ]);
    expect(transition.automations.map((event) => event.paramId)).toContain('eq.outgoing.low.gainDb');
    expect(transition.automations.map((event) => event.paramId)).toContain('eq.incoming.low.gainDb');
  });

  it('staggered EQ bands converge at window end', () => {
    const schedule = buildPreviewSchedule(
      [
        {
          trackId: 'outgoing',
          bpm: BPM,
          durationBeats: 240,
          T0Beats: 0,
          hasKick: true,
          kickPositions: [96, 160],
          downbeatPositions: [96],
        },
        {
          trackId: 'incoming',
          bpm: BPM,
          durationBeats: 240,
          T0Beats: 0,
          hasKick: true,
          kickPositions: [0, 64],
        },
      ],
      SAMPLE_RATE
    );
    const transition = schedule.transitions[0]!;
    const trackIds = ['outgoing', 'incoming'] as const;
    const bands = ['low', 'mid', 'high'] as const;
    const firstBeat = (trackId: string, band: (typeof bands)[number]) => {
      const event = schedule.eqAutomations.find((item) => item.trackId === trackId && item.band === band)!;
      return event.transitionStartBeat + event.time;
    };
    const lastBeat = (trackId: string, band: (typeof bands)[number]) => {
      const events = schedule.eqAutomations.filter((item) => item.trackId === trackId && item.band === band);
      const event = events[events.length - 1]!;
      return event.transitionStartBeat + event.time;
    };
    const windowEndBeat = transition.offsetBeats + transition.fadeBeats;

    expect(transition.plan.windowStartBeat).toBe(96);
    expect(transition.fadeBeats).toBe(64);
    expect(transition.offsetBeats).toBe(96);
    for (const trackId of trackIds) {
      expect(firstBeat(trackId, 'low')).toBe(96);
      expect(firstBeat(trackId, 'mid')).toBe(100);
      expect(firstBeat(trackId, 'high')).toBe(104);
      for (const band of bands) expect(lastBeat(trackId, band)).toBe(windowEndBeat);
    }
    expect(firstBeat('outgoing', 'low')).toBeLessThan(firstBeat('outgoing', 'mid'));
    expect(firstBeat('outgoing', 'mid')).toBeLessThan(firstBeat('outgoing', 'high'));
  });

  it('EQ and gain begin at the anchored windowStartBeat', () => {
    const schedule = buildPreviewSchedule(
      [
        {
          trackId: 'outgoing',
          bpm: BPM,
          durationBeats: 240,
          T0Beats: 0,
          hasKick: true,
          kickPositions: [96, 160],
          downbeatPositions: [96],
        },
        {
          trackId: 'incoming',
          bpm: BPM,
          durationBeats: 240,
          T0Beats: 0,
          hasKick: true,
          kickPositions: [0, 64],
        },
      ],
      SAMPLE_RATE
    );
    const transition = schedule.transitions[0]!;
    const firstEqEvent = schedule.eqAutomations[0]!;
    const firstGainRamp = schedule.gainRamps[0]!;

    expect(transition.plan.windowStartBeat).toBe(96);
    expect(transition.offsetBeats).toBeCloseTo(96, 8);
    expect(firstEqEvent.transitionStartBeat + firstEqEvent.time).toBeCloseTo(transition.offsetBeats, 8);
    expect(firstGainRamp.startBeat).toBeCloseTo(transition.offsetBeats, 8);
  });

  it('creates bounded source slices from both tracks kick grids', () => {
    const kickPositions = Array.from({ length: 240 }, (_, beat) => beat);
    const schedule = buildPreviewSchedule(
      [
        { trackId: 'outgoing', bpm: BPM, durationBeats: 240, T0Beats: 0, hasKick: true, kickPositions },
        { trackId: 'incoming', bpm: BPM, durationBeats: 240, T0Beats: 0, hasKick: true, kickPositions },
      ],
      SAMPLE_RATE
    );

    expect(schedule.slices).toHaveLength(128);
    expect(schedule.slices.filter((slice) => slice.trackId === 'outgoing')).toHaveLength(64);
    expect(schedule.slices.filter((slice) => slice.trackId === 'incoming')).toHaveLength(64);
    expect(schedule.slices.every((slice) => slice.transitionStartBeat === schedule.transitions[0]!.offsetBeats)).toBe(true);
    expect(schedule.slices.every((slice) =>
      Number.isFinite(slice.startBeat) &&
      Number.isFinite(slice.sourceStartBeat) &&
      slice.durationBeats > 0
    )).toBe(true);
  });

  it('(a) probes both tracks, schedules one transition at the right beat, then plays with the schedule', async () => {
    const { player, calls, finish } = createFakePlayer();
    const controller = createPreviewController({ player, probeDuration, leadBeats: LEAD_BEATS });

    const running = controller.preview(tracks);
    await flush();

    expect(probeDuration).toHaveBeenCalledTimes(2);
    expect(calls).toEqual(['prepare', 'schedule', 'play']);
    expect(player.scheduleTransition).toHaveBeenCalledOnce();

    const schedule = controller.getState().schedule!;
    const [transition] = schedule.transitions;
    expect(transition!.plan.rung).toBe('RUNG_FOUR_BAR_CROSSFADE');
    expect(transition!.automations).toHaveLength(12);
    expect(transition!.automations.some((automation) => automation.paramId.startsWith('eq.a.'))).toBe(true);
    expect(transition!.automations.some((automation) => automation.paramId.startsWith('eq.b.'))).toBe(true);
    // 4 bars = 16 beats (the safety net), not the 64-beat main transition window.
    expect(transition!.fadeBeats).toBe(16);
    expect(transition!.plan.windowBeats).toBe(16);

    // Length = sum of playable beats minus the crossfade overlap.
    expect(schedule.bpm).toBe(120);
    expect(schedule.totalBeats).toBe(200 + 160 - 16);
    expect(schedule.trackStartsBeats).toEqual([0, 200 - 16]);

    const request = player.scheduleTransition.mock.calls[0]![0] as { startDelayBeats: number; plan: unknown };
    expect(request.plan).toBe(transition!.plan);
    expect(request.startDelayBeats).toBe(LEAD_BEATS + 200 - 16);

    const [playedTracks, options] = player.playMix.mock.calls[0] as unknown as [
      PreviewTrack[],
      { schedule: { startAt: number; bpm: number; trackStartsBeats: number[] } },
    ];
    expect(playedTracks).toBe(tracks);
    // The one seconds value: the AudioContext clock plus the lead (1 beat at 120 BPM = 0.5 s).
    expect(options.schedule.startAt).toBe(NOW + 0.5);
    expect(options.schedule.bpm).toBe(120);
    expect(options.schedule.trackStartsBeats).toEqual(schedule.trackStartsBeats);
    expect(controller.getState().status).toBe('playing');

    finish();
    await running;
    expect(controller.getState()).toMatchObject({ status: 'idle', error: null, schedule: null });
  });

  it('prepares sliced audio before scheduling its EQ automations for live playback', async () => {
    const calls: string[] = [];
    let finishPlayback: () => void = () => {};
    const { player } = createFakePlayer({
      prepareSlicePlayback: vi.fn(async () => { calls.push('prepare-slices'); }),
      scheduleTransition: vi.fn(() => { calls.push('schedule'); }),
      playMix: vi.fn(() => new Promise<void>((resolve) => {
        calls.push('play');
        finishPlayback = resolve;
      })),
    });
    const controller = createPreviewController({ player, probeDuration: async () => 240 });
    const kickPositions = Array.from({ length: 240 }, (_, beat) => beat);
    const running = controller.preview([
      { trackId: 'outgoing', title: 'Outgoing', localUrl: 'blob:out', bpm: BPM, T0Beats: 0, hasKick: true, kickPositions },
      { trackId: 'incoming', title: 'Incoming', localUrl: 'blob:in', bpm: BPM, T0Beats: 0, hasKick: true, kickPositions },
    ]);
    await flush();

    expect(player.prepareSlicePlayback).toHaveBeenCalledOnce();
    expect(calls.indexOf('prepare-slices')).toBeLessThan(calls.indexOf('schedule'));
    expect(calls).toEqual(['prepare-slices', 'schedule', 'play']);
    expect(player.scheduleTransition.mock.calls[0]?.[0].automations.some((automation) =>
      automation.paramId === 'eq.incoming.low.gainDb'
    )).toBe(true);

    finishPlayback();
    await running;
  });

  it('(b) the crossfade ramps are whole beats and match gainSegmentValue across the overlap window', () => {
    const schedule = buildPreviewSchedule(
      [
        { bpm: BPM, durationBeats: 200 },
        { bpm: BPM, durationBeats: 160 },
      ],
      SAMPLE_RATE
    );
    const { outgoing, incoming, fadeBeats, offsetBeats } = schedule.transitions[0]!;
    const framesPerBeat = (SAMPLE_RATE * 60) / BPM;
    expect(outgoing.startFrame).toBe(offsetBeats * framesPerBeat);
    expect(outgoing.endFrame - outgoing.startFrame).toBe(fadeBeats * framesPerBeat);
    expect(incoming.startFrame).toBe(outgoing.startFrame);
    expect(incoming.endFrame).toBe(outgoing.endFrame);
    expect(outgoing).toMatchObject({ startGain: 1, endGain: 0, curve: 'linear' });
    expect(incoming).toMatchObject({ startGain: 0, endGain: 1, curve: 'linear' });

    const span = outgoing.endFrame - outgoing.startFrame;
    for (const fraction of [0, 0.25, 0.5, 0.75, 1]) {
      const frame = outgoing.startFrame + Math.round(span * fraction);
      const out = gainSegmentValue(outgoing.startFrame, outgoing.endFrame, outgoing.startGain, outgoing.endGain, outgoing.curve, frame);
      const inc = gainSegmentValue(incoming.startFrame, incoming.endFrame, incoming.startGain, incoming.endGain, incoming.curve, frame);
      expect(out).toBeCloseTo(1 - fraction, 6);
      expect(inc).toBeCloseTo(fraction, 6);
      expect(out + inc).toBeCloseTo(1, 6);
    }

    expect(schedule.gainRamps).toEqual([
      { trackIndex: 0, startBeat: 184, endBeat: 200, startGain: 1, endGain: 0 },
      { trackIndex: 1, startBeat: 184, endBeat: 200, startGain: 0, endGain: 1 },
    ]);
    for (const ramp of schedule.gainRamps) {
      expect(Number.isInteger(ramp.startBeat)).toBe(true);
      expect(Number.isInteger(ramp.endBeat)).toBe(true);
    }
  });

  it('(b) a track whose BPM differs occupies its length scaled onto the first track timeline', () => {
    // The first track sets the 128 BPM timeline; the incoming 120 BPM track is scaled onto it.
    const schedule = buildPreviewSchedule(
      [
        { bpm: 128, durationBeats: 240 },
        { bpm: 120, durationBeats: 160 },
      ],
      SAMPLE_RATE
    );
    expect(schedule.bpm).toBe(128);
    expect(schedule.trackStartsBeats).toEqual([0, 240 - 16]);
    expect(schedule.totalBeats).toBe(240 - 16 + (160 * 128) / 120);
  });

  it('uses outgoing BPM at timeline beat zero', () => {
    const schedule = buildPreviewSchedule(
      [
        {
          trackId: 'outgoing',
          bpm: 122,
          durationBeats: 240,
          T0Beats: 0,
          hasKick: true,
          kickPositions: [0, 1, 2, 3],
        },
        { trackId: 'incoming', bpm: 120, durationBeats: 160, T0Beats: 0, hasKick: true },
      ],
      SAMPLE_RATE
    );
    const transition = schedule.transitions[0]!;

    expect(schedule.bpm).toBe(122);
    // MT-15: offset now derives from plan.windowStartBeat (anchored
    // downbeat), not the pre-anchor nominal totalBeats - windowBeats.
    expect(schedule.totalBeats).toBeCloseTo(
      Math.max(240, (transition.plan.windowStartBeat! * schedule.bpm) / 122 + (160 * 122) / 120),
      8
    );
    expect(transition.outgoing.startFrame).toBe(
      Math.round(transition.offsetBeats * SAMPLE_RATE * 60 / 122)
    );
  });

  it('slices expose both track IDs, rates, and symmetric overlap', () => {
    const kickPositions = Array.from({ length: 21 }, (_, beat) => beat);
    const outgoing = {
      trackId: 'outgoing',
      bpm: 122,
      durationBeats: 20,
      T0Beats: 0,
      hasKick: true,
      kickPositions,
    };
    const incoming = {
      trackId: 'incoming',
      bpm: 120,
      durationBeats: 20,
      T0Beats: 0,
      hasKick: true,
      kickPositions,
    };
    const schedule = buildPreviewSchedule([outgoing, incoming], SAMPLE_RATE);
    const outgoingSlices = schedule.slices.filter(slice => slice.trackId === outgoing.trackId);
    const incomingSlices = schedule.slices.filter(slice => slice.trackId === incoming.trackId);

    expect(outgoingSlices.length).toBeGreaterThan(0);
    expect(incomingSlices.length).toBeGreaterThan(0);
    expect(schedule.slices.every(slice =>
      Number.isFinite(slice.playbackRateStart) &&
      Number.isFinite(slice.playbackRateEnd) &&
      slice.playbackRateStart >= 0.9 &&
      slice.playbackRateStart <= 1.1 &&
      slice.playbackRateEnd >= 0.9 &&
      slice.playbackRateEnd <= 1.1
    )).toBe(true);
    expect(outgoingSlices[0]!.playbackRateStart).toBeCloseTo(1, 6);
    expect(incomingSlices[incomingSlices.length - 1]!.playbackRateEnd).toBeCloseTo(1, 6);
    expect(schedule.slices.every(slice =>
      slice.timelineDurationBeats > 0 && slice.crossfadeBeats >= 0
    )).toBe(true);
  });

  it('end-to-end: 122 to 120 transition produces anchored, curve-based slices', () => {
    const outgoing = {
      trackId: 'outgoing',
      bpm: 122,
      durationBeats: 240,
      T0Beats: 0,
      hasKick: true,
      kickPositions: Array.from({ length: 65 }, (_, index) => 176 + index),
      downbeatPositions: Array.from({ length: 17 }, (_, index) => 176 + index * 4),
    };
    const incoming = {
      trackId: 'incoming',
      bpm: 120,
      durationBeats: 240,
      T0Beats: 0,
      hasKick: true,
      kickPositions: Array.from({ length: 65 }, (_, index) => index),
      downbeatPositions: Array.from({ length: 17 }, (_, index) => index * 4),
    };

    const schedule = buildPreviewSchedule([outgoing, incoming], SAMPLE_RATE);
    const transition = schedule.transitions[0]!;
    const outgoingSlices = schedule.slices.filter(slice => slice.trackId === outgoing.trackId);
    const incomingSlices = schedule.slices.filter(slice => slice.trackId === incoming.trackId);
    const tempoMap = schedule.tempoMap!;

    expect(tempoMap).toBeDefined();
    // MT-18: tempoMap may contain more than 2 points — the timeline
    // starts at beat 0 and the transition starts at offsetBeats, so a
    // flat segment precedes the transition. Assert semantic invariants:
    expect(tempoMap.length).toBeGreaterThanOrEqual(2);

    const bpmAtBeat = (beat: number): number => {
      const points = schedule.tempoMap!;
      for (let index = 0; index < points.length - 1; index += 1) {
        const start = points[index]!;
        const end = points[index + 1]!;
        if (beat >= start.beat && beat <= end.beat) {
          const progress = (beat - start.beat) / (end.beat - start.beat);
          return start.bpm + progress * (end.bpm - start.bpm);
        }
      }
      return beat <= points[0]!.beat ? points[0]!.bpm : points[points.length - 1]!.bpm;
    };

    expect(bpmAtBeat(0)).toBeCloseTo(122, 3);
    expect(bpmAtBeat(transition.offsetBeats)).toBeCloseTo(122, 3);
    expect(bpmAtBeat(transition.offsetBeats + transition.fadeBeats)).toBeCloseTo(120, 3);
    expect(schedule.windowBeats).toBe(64);
    expect(outgoingSlices.length).toBeGreaterThan(0);
    expect(incomingSlices.length).toBeGreaterThan(0);
    expect(outgoingSlices[0]!.startBeat).toBe(0);
    expect(outgoingSlices[0]!.playbackRateStart).toBeCloseTo(1, 3);
    expect(incomingSlices[incomingSlices.length - 1]!.playbackRateEnd).toBeCloseTo(1, 3);
    expect(schedule.slices.every(slice => slice.timelineDurationBeats > 0)).toBe(true);

    const firstOutgoingLow = schedule.eqAutomations.find(
      event => event.trackId === outgoing.trackId && event.band === 'low'
    )!;
    expect(firstOutgoingLow.transitionStartBeat + firstOutgoingLow.time).toBeCloseTo(
      transition.offsetBeats + 0,
      8
    );
    for (const trackId of [outgoing.trackId, incoming.trackId]) {
      for (const band of ['low', 'mid', 'high'] as const) {
        const events = schedule.eqAutomations.filter(
          event => event.trackId === trackId && event.band === band
        );
        const lastEvent = events[events.length - 1]!;
        expect(lastEvent.transitionStartBeat + lastEvent.time).toBeCloseTo(
          transition.offsetBeats + transition.fadeBeats,
          8
        );
      }
    }
  });

  it('(b) a fade never exceeds half of the shorter track, so fade-in and fade-out cannot overlap', () => {
    const schedule = buildPreviewSchedule(
      [
        { bpm: BPM, durationBeats: 12 },
        { bpm: BPM, durationBeats: 8 },
        { bpm: BPM, durationBeats: 60 },
      ],
      SAMPLE_RATE
    );
    const [first, second] = schedule.transitions;
    expect(first!.fadeBeats).toBe(4);
    expect(second!.fadeBeats).toBe(4);
    // Track 1 fades in over `first.fadeBeats` and out starting at its own offset into the mix.
    expect(schedule.trackStartsBeats[1]! + first!.fadeBeats).toBeLessThanOrEqual(second!.offsetBeats);
  });

  it('(c) chop is deferred (KI-A16): no chop.mute automation is produced', () => {
    const schedule = buildPreviewSchedule(
      [
        { bpm: BPM, durationBeats: 200 },
        { bpm: BPM, durationBeats: 200 },
      ],
      SAMPLE_RATE
    );
    expect(schedule.transitions.flatMap((transition) => transition.automations)).toEqual([]);
    expect(schedule.gainRamps).toHaveLength(2);
  });

  it('(d) the safety-net window is 16 beats (4 bars), not the 64-beat main window', () => {
    expect(planSafetyNetCrossfade({ T0: 0, bpmSeed: 120, duration: 100 }, { T0: 0, bpmSeed: 120, duration: 100 }).windowBeats).toBe(16);
    expect(SAFETY_XFADE_BEATS).toBe(16);
  });

  it('(d)(e) sends measured beat grids to planTransition at its seconds boundary', () => {
    const schedule = buildPreviewSchedule(
      [
        { bpm: 120, durationBeats: 200, T0Beats: 4, hasKick: true },
        { bpm: 120, durationBeats: 200, T0Beats: 2, hasKick: false },
      ],
      SAMPLE_RATE
    );
    const transition = schedule.transitions[0]!;
    const planned = planTransition(
      { T0: 1, bpmSeed: 120, duration: 100, hasKick: false },
      { T0: 2, bpmSeed: 120, duration: 100, hasKick: true }
    );

    expect(transition.plan.rung).toBe(planned.rung);
    expect(transition.plan.rung).toBe('RUNG_STATIC_120_GRID');
    expect(transition.plan.reason).toContain('Incoming track has no kick');
    expect(transition.plan.tInSeconds).toBe(1);
    expect(transition.plan.tOutSeconds).toBe(70);
    expect(schedule.trackStartOffsetsSeconds).toEqual([2, 1]);
    expect(schedule.trackStartsBeats).toEqual([0, 132]);
    expect(transition.fadeBeats).toBe(64);
    expect(schedule.totalBeats).toBe(330);
  });

  it('(d) preserves the planned main window for a measured kick-present pair', () => {
    const incoming = { T0: 1.5, bpmSeed: 120, duration: 100, hasKick: true };
    const outgoing = { T0: 0.5, bpmSeed: 120, duration: 100, hasKick: true };
    expect(planTransition(incoming, outgoing).rung).toBe('RUNG_NONE');

    const schedule = buildPreviewSchedule(
      [
        { bpm: 120, durationBeats: 200, T0Beats: 1, hasKick: true },
        { bpm: 120, durationBeats: 200, T0Beats: 3, hasKick: true },
      ],
      SAMPLE_RATE
    );
    expect(schedule.transitions[0]?.plan.rung).toBe('RUNG_NONE');
    expect(schedule.transitions[0]?.fadeBeats).toBe(64);
    expect(schedule.trackStartsBeats).toEqual([0, 135]);
    expect(schedule.totalBeats).toBe(332);
  });

  it('uses the beat-preserving safety net when a short-track planner rung maps a non-120 BPM', () => {
    const schedule = buildPreviewSchedule(
      [
        { bpm: 120, durationBeats: 16, T0Beats: 0, hasKick: true },
        { bpm: 128, durationBeats: 80, T0Beats: 1, hasKick: false },
      ],
      SAMPLE_RATE
    );

    expect(schedule.transitions[0]?.plan.rung).toBe('RUNG_FOUR_BAR_CROSSFADE');
    expect(schedule.transitions[0]?.fadeBeats).toBe(8);
    expect(schedule.bpm).toBe(120);
    expect(schedule.trackStartsBeats).toHaveLength(2);
    expect(Number.isFinite(schedule.totalBeats)).toBe(true);
  });

  it('uses a track-provided durationBeats instead of probing', async () => {
    const { player, finish } = createFakePlayer();
    const probe = vi.fn(async () => 999);
    const controller = createPreviewController({ player, probeDuration: probe });
    const running = controller.preview(tracks.map((track) => ({ ...track, durationBeats: 100 })));
    await flush();
    expect(probe).not.toHaveBeenCalled();
    expect(controller.getState().schedule!.totalBeats).toBe(100 + 100 - 16);
    finish();
    await running;
  });

  it('(d) a track that cannot be probed shows the error, schedules nothing and starts nothing', async () => {
    const { player } = createFakePlayer();
    const failing = vi.fn(async (track: { trackId: string }) => {
      if (track.trackId === 'b') throw new Error('Track B could not be decoded');
      return 200;
    });
    const controller = createPreviewController({ player, probeDuration: failing, leadBeats: LEAD_BEATS });

    await controller.preview(tracks);

    expect(player.scheduleTransition).not.toHaveBeenCalled();
    expect(player.playMix).not.toHaveBeenCalled();
    expect(player.clearSchedule).not.toHaveBeenCalled();
    expect(controller.getState()).toMatchObject({ status: 'idle', error: 'Track B could not be decoded', schedule: null });
  });

  it('(d) a track without a handle surfaces the probe error and never reaches the player', async () => {
    const { player } = createFakePlayer();
    const noHandle = vi.fn(async (track: { title: string }) => {
      throw new Error(`${track.title} has no local audio file`);
    });
    const controller = createPreviewController({ player, probeDuration: noHandle });

    await controller.preview([{ trackId: 'x', title: 'Ghost', bpm: 120 }]);

    expect(player.playMix).not.toHaveBeenCalled();
    expect(controller.getState().error).toBe('Ghost has no local audio file');
  });

  it('(d) a schedule that fails to compile is reported without partial playback', async () => {
    const { player } = createFakePlayer();
    const controller = createPreviewController({ player, probeDuration: async () => 0 });

    await controller.preview(tracks);

    expect(player.scheduleTransition).not.toHaveBeenCalled();
    expect(player.playMix).not.toHaveBeenCalled();
    expect(controller.getState().error).toMatch(/duration must be a positive number/);
  });

  it('(d) an empty queue explains what to do', async () => {
    const { player } = createFakePlayer();
    const controller = createPreviewController({ player, probeDuration });
    await controller.preview([]);
    expect(controller.getState().error).toBe('Add audio tracks to the Queue before previewing a mix');
    expect(player.preparePreview).not.toHaveBeenCalled();
  });

  it('(d) a failure after the schedule was applied clears it', async () => {
    const { player } = createFakePlayer({
      playMix: vi.fn(async () => {
        throw new Error('Unable to load audio track');
      }),
    });
    const controller = createPreviewController({ player, probeDuration });
    await controller.preview(tracks);
    expect(player.scheduleTransition).toHaveBeenCalledOnce();
    expect(player.clearSchedule).toHaveBeenCalledOnce();
    expect(controller.getState()).toMatchObject({ status: 'idle', error: 'Unable to load audio track' });
  });

  it('(e) stop mid-preview halts playback, clears the schedule and settles the preview', async () => {
    const { player } = createFakePlayer();
    const controller = createPreviewController({ player, probeDuration, leadBeats: LEAD_BEATS });
    const running = controller.preview(tracks);
    await flush();
    expect(controller.getState().status).toBe('playing');

    controller.stop();
    await running;

    expect(player.stop).toHaveBeenCalledOnce();
    expect(player.clearSchedule).toHaveBeenCalledOnce();
    expect(controller.getState()).toMatchObject({ status: 'idle', schedule: null, error: null });
  });

  it('(e) stop while durations are still being probed prevents any scheduling', async () => {
    const { player } = createFakePlayer();
    const releases: ((value: number) => void)[] = [];
    const slow = vi.fn(() => new Promise<number>((resolve) => releases.push(resolve)));
    const controller = createPreviewController({ player, probeDuration: slow });
    const running = controller.preview(tracks);
    await flush();
    expect(controller.getState().status).toBe('preparing');

    controller.stop();
    for (const release of releases) release(200);
    await running;

    expect(player.scheduleTransition).not.toHaveBeenCalled();
    expect(player.playMix).not.toHaveBeenCalled();
    expect(controller.getState().status).toBe('idle');
  });

  it('(f) reports degraded mode from the player handle while still playing', async () => {
    const { player, finish } = createFakePlayer({
      preparePreview: vi.fn(async () => ({ sampleRate: SAMPLE_RATE, isDegraded: true, now: () => NOW })),
    });
    const controller = createPreviewController({ player, probeDuration });
    const running = controller.preview(tracks);
    await flush();
    expect(controller.getState()).toMatchObject({ status: 'playing', degraded: true });
    expect(player.playMix).toHaveBeenCalledOnce();
    finish();
    await running;
  });

  it('pressing Preview again restarts cleanly', async () => {
    const { player } = createFakePlayer();
    const controller = createPreviewController({ player, probeDuration });
    void controller.preview(tracks);
    await flush();
    const second = controller.preview(tracks);
    await flush();
    expect(player.stop).toHaveBeenCalledOnce();
    expect(player.playMix).toHaveBeenCalledTimes(2);
    controller.stop();
    await second;
  });

  it('notifies subscribers of state changes', async () => {
    const { player, finish } = createFakePlayer();
    const controller = createPreviewController({ player, probeDuration });
    const listener = vi.fn();
    const unsubscribe = controller.subscribe(listener);
    const running = controller.preview(tracks);
    await flush();
    expect(listener).toHaveBeenCalled();
    unsubscribe();
    const seen = listener.mock.calls.length;
    finish();
    await running;
    expect(listener).toHaveBeenCalledTimes(seen);
  });
});
