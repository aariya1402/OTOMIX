import { describe, expect, it, vi } from 'vitest';
import { gainSegmentValue } from '@otomix/core';
import { createPreviewController } from '../../src/preview/controller';
import type { PreviewPlayer, PreviewTrack } from '../../src/preview/controller';
import { buildPreviewSchedule } from '../../src/preview/schedule';

const SAMPLE_RATE = 48000;
const NOW = 10;
const LEAD = 0.5;

const tracks: PreviewTrack[] = [
  { trackId: 'a', title: 'Track A', localUrl: 'blob:a', bpm: 120 },
  { trackId: 'b', title: 'Track B', localUrl: 'blob:b', bpm: 128 },
];
const durations: Record<string, number> = { a: 100, b: 80 };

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
  it('(a) probes both tracks, schedules one transition at the right time, then plays with the schedule', async () => {
    const { player, calls, finish } = createFakePlayer();
    const controller = createPreviewController({ player, probeDuration, leadSeconds: LEAD });

    const running = controller.preview(tracks);
    await flush();

    expect(probeDuration).toHaveBeenCalledTimes(2);
    expect(calls).toEqual(['prepare', 'schedule', 'play']);
    expect(player.scheduleTransition).toHaveBeenCalledOnce();

    const schedule = controller.getState().schedule!;
    const [transition] = schedule.transitions;
    expect(transition!.plan.rung).toBe('RUNG_FOUR_BAR_CROSSFADE');
    expect(transition!.automations).toEqual([]);
    expect(transition!.fade).toBeGreaterThan(0);

    // Length = sum of playable durations minus the crossfade overlap.
    expect(schedule.totalDuration).toBeCloseTo(100 + 80 - transition!.fade, 9);
    expect(schedule.trackStarts).toEqual([0, 100 - transition!.fade]);

    const request = player.scheduleTransition.mock.calls[0]![0] as { startDelay: number; plan: unknown };
    expect(request.plan).toBe(transition!.plan);
    expect(request.startDelay).toBeCloseTo(LEAD + 100 - transition!.fade, 9);

    const [playedTracks, options] = player.playMix.mock.calls[0] as unknown as [PreviewTrack[], { schedule: { startAt: number; trackStarts: number[] } }];
    expect(playedTracks).toBe(tracks);
    expect(options.schedule.startAt).toBe(NOW + LEAD);
    expect(options.schedule.trackStarts).toEqual(schedule.trackStarts);
    expect(controller.getState().status).toBe('playing');

    finish();
    await running;
    expect(controller.getState()).toMatchObject({ status: 'idle', error: null, schedule: null });
  });

  it('(b) the crossfade ramps match gainSegmentValue across the overlap window and sum to unity', () => {
    const schedule = buildPreviewSchedule(
      [
        { bpm: 120, duration: 100 },
        { bpm: 128, duration: 80 },
      ],
      SAMPLE_RATE
    );
    const { outgoing, incoming, fade, offset } = schedule.transitions[0]!;
    expect(outgoing.startFrame).toBe(Math.round(offset * SAMPLE_RATE));
    expect(outgoing.endFrame - outgoing.startFrame).toBe(Math.round(fade * SAMPLE_RATE));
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
      { trackIndex: 0, startTime: outgoing.startFrame / SAMPLE_RATE, endTime: outgoing.endFrame / SAMPLE_RATE, startGain: 1, endGain: 0 },
      { trackIndex: 1, startTime: incoming.startFrame / SAMPLE_RATE, endTime: incoming.endFrame / SAMPLE_RATE, startGain: 0, endGain: 1 },
    ]);
  });

  it('(b) a fade never exceeds half of the shorter track, so fade-in and fade-out cannot overlap', () => {
    const schedule = buildPreviewSchedule(
      [
        { bpm: 120, duration: 6 },
        { bpm: 120, duration: 4 },
        { bpm: 120, duration: 30 },
      ],
      SAMPLE_RATE
    );
    const [first, second] = schedule.transitions;
    expect(first!.fade).toBeLessThanOrEqual(2);
    expect(second!.fade).toBeLessThanOrEqual(2);
    // Track 1 fades in over `first.fade` and out starting at its own offset into the mix.
    expect(schedule.trackStarts[1]! + first!.fade).toBeLessThanOrEqual(second!.offset);
  });

  it('(c) chop is deferred (KI-A16): no chop.mute automation is produced, only the crossfade gain ramps', () => {
    const schedule = buildPreviewSchedule(
      [
        { bpm: 120, duration: 100 },
        { bpm: 120, duration: 100 },
      ],
      SAMPLE_RATE
    );
    expect(schedule.transitions.flatMap((transition) => transition.automations)).toEqual([]);
    expect(schedule.gainRamps).toHaveLength(2);
  });

  it('(d) a track that cannot be probed shows the error, schedules nothing and starts nothing', async () => {
    const { player } = createFakePlayer();
    const failing = vi.fn(async (track: { trackId: string }) => {
      if (track.trackId === 'b') throw new Error('Track B could not be decoded');
      return 100;
    });
    const controller = createPreviewController({ player, probeDuration: failing, leadSeconds: LEAD });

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
    const controller = createPreviewController({ player, probeDuration, leadSeconds: LEAD });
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
    for (const release of releases) release(100);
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
