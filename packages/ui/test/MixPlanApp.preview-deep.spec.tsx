import { describe, expect, it, vi } from 'vitest';
import { createPreviewController } from '../src/preview/controller';
import type { PreviewPlayer, PreviewTrack } from '../src/preview/controller';

const SAMPLE_RATE = 48000;
const NOW = 10;

async function flush(): Promise<void> {
  for (let i = 0; i < 10; i++) await Promise.resolve();
}

function createFakePlayer() {
  let finish: () => void = () => {};
  const player = {
    preparePreview: vi.fn(async () => ({
      sampleRate: SAMPLE_RATE,
      isDegraded: false,
      now: () => NOW,
    })),
    scheduleTransition: vi.fn(),
    playMix: vi.fn(
      () =>
        new Promise<void>((resolve) => {
          finish = resolve;
        })
    ),
    stop: vi.fn(() => finish()),
    clearSchedule: vi.fn(),
  } satisfies PreviewPlayer;

  return { player, finish: () => finish() };
}

describe('MixPlanApp preview deep grid integration', () => {
  it('applies a transition schedule for two tracks with valid Deep grid fields', async () => {
    const { player, finish } = createFakePlayer();
    const controller = createPreviewController({
      player,
      probeDuration: vi.fn(async (track) => track.trackId === 'deep-a' ? 200 : 200),
      leadBeats: 1,
    });
    const tracks: PreviewTrack[] = [
      {
        trackId: 'deep-a',
        title: 'Deep A',
        localUrl: 'blob:deep-a',
        bpm: 120,
        durationBeats: 200,
        T0Beats: 4,
        hasKick: true,
      },
      {
        trackId: 'deep-b',
        title: 'Deep B',
        localUrl: 'blob:deep-b',
        bpm: 120,
        durationBeats: 200,
        T0Beats: 2,
        hasKick: false,
      },
    ];

    const running = controller.preview(tracks);
    await flush();

    const schedule = controller.getState().schedule;
    expect(schedule).not.toBeNull();
    expect(schedule?.transitions).toHaveLength(1);
    expect(schedule?.transitions[0]?.plan.rung).toBe('RUNG_STATIC_120_GRID');
    expect(schedule?.gainRamps).toHaveLength(2);
    expect(player.scheduleTransition).toHaveBeenCalledOnce();
    expect(player.scheduleTransition.mock.calls[0]?.[0]).toMatchObject({
      startDelayBeats: 133,
      plan: schedule?.transitions[0]?.plan,
    });
    expect(player.playMix).toHaveBeenCalledWith(
      tracks,
      expect.objectContaining({
        schedule: expect.objectContaining({
          bpm: 120,
          trackStartsBeats: schedule?.trackStartsBeats,
          trackStartOffsetsSeconds: [2, 1],
        }),
      })
    );

    finish();
    await running;
  });

  it('falls back to the safety-net schedule for Fast-only or Deep-failure tracks', async () => {
    const { player, finish } = createFakePlayer();
    const controller = createPreviewController({
      player,
      probeDuration: vi.fn(async () => 200),
      leadBeats: 1,
    });
    const tracks: PreviewTrack[] = [
      {
        trackId: 'fast-a',
        title: 'Fast A',
        localUrl: 'blob:fast-a',
        bpm: 120,
        durationBeats: 200,
        T0Beats: Number.NaN,
        hasKick: true,
      },
      {
        trackId: 'fast-b',
        title: 'Fast B',
        localUrl: 'blob:fast-b',
        bpm: 120,
        durationBeats: 200,
        T0Beats: undefined,
        hasKick: undefined,
      },
    ];

    const running = controller.preview(tracks);
    await flush();

    const schedule = controller.getState().schedule;
    expect(schedule).not.toBeNull();
    expect(schedule?.transitions).toHaveLength(1);
    expect(schedule?.transitions[0]?.plan.rung).toBe('RUNG_FOUR_BAR_CROSSFADE');
    expect(schedule?.transitions[0]?.plan.reason).toBe(
      'Safety net: grid-independent 4-bar crossfade'
    );
    expect(schedule?.transitions[0]?.fadeBeats).toBe(16);
    expect(player.scheduleTransition).toHaveBeenCalledOnce();
    expect(player.playMix).toHaveBeenCalledOnce();

    finish();
    await running;
  });
});
