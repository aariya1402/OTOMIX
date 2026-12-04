import { describe, expect, it, vi } from 'vitest';
import { DEFAULT_ADMIN_TUNING, WorkletDspDriver } from '../src/dsp/worklet-driver';
import type { DspMessageSink, NativeDspSink } from '../src/dsp/worklet-driver';
import type { DspWorkletMessage } from '../src/dsp/transition-schedule';
import type { TransitionPlan } from '../src/transition/types';

const plan: TransitionPlan = {
  rung: 'RUNG_FOUR_BAR_CROSSFADE',
  reason: 'test',
  tInSeconds: 0,
  tOutSeconds: 8,
  inBeatIndex: 0,
  outBeatIndex: 16,
  alignToSeconds: 0,
  mappedBpm: 120,
  windowBeats: 8,
};

function makeDriver(opts: {
  messages?: DspMessageSink | null;
  native?: NativeDspSink | null;
  now?: number;
  adminConfig?: typeof DEFAULT_ADMIN_TUNING;
} = {}) {
  const messages = opts.messages === undefined ? { postMessage: vi.fn() } : opts.messages;
  const native = opts.native === undefined ? { automate: vi.fn(), reset: vi.fn() } : opts.native;
  const driver = new WorkletDspDriver({
    sampleRate: 48000,
    clock: { seconds: () => opts.now ?? 2 },
    messages,
    native,
    adminConfig: opts.adminConfig,
  });
  return { driver, messages, native };
}

describe('WorkletDspDriver', () => {
  it('posts the compiled schedule in absolute frames to the worklet port', () => {
    const { driver, messages } = makeDriver({
      now: 2,
      adminConfig: {
        ...DEFAULT_ADMIN_TUNING,
        chopPattern: { ...DEFAULT_ADMIN_TUNING.chopPattern, enabled: true },
      },
    });
    driver.scheduleTransition(plan, [
      { paramId: 'gain', targetValue: 0, time: 2, curve: 'linear' },
      { paramId: 'chop.mute', targetValue: 0.25, time: 1, curve: 'step' },
    ]);
    const post = (messages as { postMessage: ReturnType<typeof vi.fn> }).postMessage;
    expect(post).toHaveBeenCalledTimes(1);
    const message = post.mock.calls[0]![0] as Extract<DspWorkletMessage, { type: 'schedule' }>;
    expect(message.type).toBe('schedule');
    expect(message.schedule.gain[0]).toMatchObject({ startFrame: 96000, endFrame: 96000 + 48000, endGain: 0 });
    expect(message.schedule.chops).toHaveLength(17);
    expect(message.schedule.chops).toContainEqual(expect.objectContaining({ startFrame: 96000 + 24000 }));
  });

  it('adds the start offset to the origin', () => {
    const { driver, messages } = makeDriver({ now: 1 });
    driver.scheduleTransition(plan, [{ paramId: 'gain', targetValue: 0, time: 1, curve: 'linear' }], 0.5);
    const post = (messages as { postMessage: ReturnType<typeof vi.fn> }).postMessage;
    const message = post.mock.calls[0]![0] as Extract<DspWorkletMessage, { type: 'schedule' }>;
    expect(message.schedule.gain[0]!.startFrame).toBe(Math.round(1.5 * 48000));
  });

  it('sends EQ/filter automation to the native sink at absolute context time', () => {
    const { driver, native } = makeDriver({ now: 3 });
    driver.scheduleTransition(plan, [{ paramId: 'eq.low.gainDb', targetValue: -12, time: 4, curve: 'linear' }]);
    expect((native as { automate: ReturnType<typeof vi.fn> }).automate).toHaveBeenCalledWith({
      paramId: 'eq.low.gainDb',
      value: -12,
      atTime: 5,
      curve: 'linear',
    });
  });

  it('does not schedule the chop pattern by default when only native parameters are scheduled', () => {
    const { driver, messages } = makeDriver();
    driver.scheduleTransition(plan, [{ paramId: 'filter.cutoffHz', targetValue: 500, time: 1, curve: 'linear' }]);
    const post = (messages as { postMessage: ReturnType<typeof vi.fn> }).postMessage;
    expect(post).not.toHaveBeenCalled();
  });

  it('flush() clears the worklet schedule and resets native automation; stop() flushes', () => {
    const { driver, messages, native } = makeDriver();
    driver.flush();
    expect((messages as { postMessage: ReturnType<typeof vi.fn> }).postMessage).toHaveBeenLastCalledWith({ type: 'clear' });
    expect((native as { reset: ReturnType<typeof vi.fn> }).reset).toHaveBeenCalledTimes(1);
    driver.start();
    expect(driver.isStarted()).toBe(true);
    driver.stop();
    expect(driver.isStarted()).toBe(false);
    expect((native as { reset: ReturnType<typeof vi.fn> }).reset).toHaveBeenCalledTimes(2);
  });

  it('reports degraded when there is no worklet, and never throws on schedule', () => {
    const { driver, native } = makeDriver({ messages: null });
    expect(driver.isDegraded()).toBe(true);
    driver.scheduleTransition(plan, [
      { paramId: 'gain', targetValue: 0, time: 1, curve: 'linear' },
      { paramId: 'eq.mid.gainDb', targetValue: 3, time: 1, curve: 'linear' },
    ]);
    expect((native as { automate: ReturnType<typeof vi.fn> }).automate).toHaveBeenCalledTimes(1);
  });

  it('setDegraded(true) drops chop windows; setDegraded(false) restores them', () => {
    const { driver, messages } = makeDriver();
    const chop = [{ paramId: 'chop.mute', targetValue: 1, time: 0, curve: 'step' as const }];
    driver.setDegraded(true);
    expect(driver.isDegraded()).toBe(true);
    driver.scheduleTransition(plan, chop);
    const post = (messages as { postMessage: ReturnType<typeof vi.fn> }).postMessage;
    expect(post).not.toHaveBeenCalled();
    driver.setDegraded(false);
    expect(driver.isDegraded()).toBe(false);
    driver.scheduleTransition(plan, chop);
    expect(post).toHaveBeenCalledTimes(1);
  });

  it('initialize() swaps the admin chop grid', () => {
    const { driver, messages } = makeDriver({ now: 0 });
    driver.initialize({
      adminConfig: {
        ...DEFAULT_ADMIN_TUNING,
        chopGrid: '1/8',
        chopPattern: { ...DEFAULT_ADMIN_TUNING.chopPattern, enabled: false },
        crossfadeBeats: 0,
        rateMin: 1,
        rateMax: 1,
        swingThreshold: 0,
      },
    } as never);
    driver.scheduleTransition(plan, [{ paramId: 'chop.mute', targetValue: 0.1, time: 0, curve: 'step' }]);
    const post = (messages as { postMessage: ReturnType<typeof vi.fn> }).postMessage;
    const chop = (post.mock.calls[0]![0] as { schedule: { chops: { startFrame: number; endFrame: number }[] } }).schedule.chops[0]!;
    expect(chop.endFrame - chop.startFrame).toBe(12000);
  });

  it('rejects a negative start offset', () => {
    expect(() => makeDriver().driver.scheduleTransition(plan, [], -1)).toThrow(RangeError);
  });
});
