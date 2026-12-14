import { describe, expect, it } from 'vitest';
import { sampleChopWindows } from '../src/dsp/chop-window';
import { sampleGainEnvelope } from '../src/dsp/gain-envelope';
import { compileTransitionSchedule, DSP_PARAM_IDS } from '../src/dsp/transition-compile';
import { DEFAULT_ADMIN_TUNING } from '../src/dsp/worklet-driver';
import type { ChopPatternConfig } from '../src/config/transition-config';
import {
  MAX_CHOP_WINDOWS,
  ScheduleBuffers,
  renderScheduleBlock,
} from '../src/dsp/transition-schedule';
import type { TransitionSchedule } from '../src/dsp/transition-schedule';
import type { TransitionPlan } from '../src/transition/types';

const FS = 48000;
const BLOCK = 128;

function tone(frames: number, freq = 440): Float32Array {
  const out = new Float32Array(frames);
  for (let i = 0; i < frames; i++) out[i] = 0.5 * Math.sin((2 * Math.PI * freq * i) / FS) + 0.25;
  return out;
}

/** Renders `input` (all channels) through the schedule in worklet-sized blocks. */
function render(schedule: TransitionSchedule, channels: readonly Float32Array[]): Float32Array[] {
  const buffers = new ScheduleBuffers();
  buffers.load(schedule);
  const frames = channels[0]!.length;
  const outputs = channels.map(() => new Float32Array(frames));
  for (let start = 0; start < frames; start += BLOCK) {
    const n = Math.min(BLOCK, frames - start);
    renderScheduleBlock(
      buffers,
      start,
      channels.map((c) => c.subarray(start, start + n)),
      outputs.map((o) => o.subarray(start, start + n)),
      n
    );
  }
  return outputs;
}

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
const longPlan: TransitionPlan = { ...plan, windowBeats: 64 };

describe('chop window selector', () => {
  it('(c) mutes exactly the window and leaves every other sample unchanged', () => {
    const dry = tone(6000);
    const [wet] = render({ gain: [], chops: [{ startFrame: 1000, endFrame: 2000, rampFrames: 0 }] }, [dry]);
    for (let i = 0; i < dry.length; i++) {
      if (i >= 1000 && i < 2000) expect(Math.abs(wet![i]!)).toBe(0);
      else expect(wet![i]).toBe(dry[i]);
    }
  });

  it('(c) a ramped window fades in and out inside its edges, with a silent interior', () => {
    const windows = [{ startFrame: 1000, endFrame: 2000, rampFrames: 100 }];
    expect(sampleChopWindows(windows, 999)).toBe(1);
    expect(sampleChopWindows(windows, 1000)).toBe(1);
    expect(sampleChopWindows(windows, 1050)).toBeCloseTo(0.5, 5);
    expect(sampleChopWindows(windows, 1100)).toBe(0);
    expect(sampleChopWindows(windows, 1500)).toBe(0);
    expect(sampleChopWindows(windows, 1900)).toBe(0);
    expect(sampleChopWindows(windows, 1950)).toBeCloseTo(0.5, 1);
    expect(sampleChopWindows(windows, 2000)).toBe(1);
    let previous = 1;
    for (let f = 1000; f <= 1100; f++) {
      const g = sampleChopWindows(windows, f);
      expect(g).toBeLessThanOrEqual(previous + 1e-12);
      previous = g;
    }
  });

  it('caps the ramp at half the window so edges never overlap', () => {
    const windows = [{ startFrame: 0, endFrame: 10, rampFrames: 1000 }];
    for (let f = 0; f < 10; f++) {
      const g = sampleChopWindows(windows, f);
      expect(g).toBeGreaterThanOrEqual(0);
      expect(g).toBeLessThanOrEqual(1);
    }
  });
});

describe('gain envelope sampler', () => {
  it('ramps linearly between frames, holds the end value, and is 1 before the first segment', () => {
    const segs = [{ startFrame: 100, endFrame: 200, startGain: 1, endGain: 0, curve: 'linear' as const }];
    expect(sampleGainEnvelope(segs, 50)).toBe(1);
    expect(sampleGainEnvelope(segs, 150)).toBeCloseTo(0.5, 10);
    expect(sampleGainEnvelope(segs, 200)).toBe(0);
    expect(sampleGainEnvelope(segs, 9999)).toBe(0);
  });

  it('exponential ramps by ratio and falls back to linear through zero', () => {
    const exp = [{ startFrame: 0, endFrame: 100, startGain: 1, endGain: 0.25, curve: 'exponential' as const }];
    expect(sampleGainEnvelope(exp, 50)).toBeCloseTo(0.5, 10);
    const toZero = [{ startFrame: 0, endFrame: 100, startGain: 1, endGain: 0, curve: 'exponential' as const }];
    expect(sampleGainEnvelope(toZero, 50)).toBeCloseTo(0.5, 10);
  });

  it('step holds the start value until the end frame', () => {
    const segs = [{ startFrame: 0, endFrame: 100, startGain: 1, endGain: 0.2, curve: 'step' as const }];
    expect(sampleGainEnvelope(segs, 99)).toBe(1);
    expect(sampleGainEnvelope(segs, 100)).toBe(0.2);
  });

  it('typed buffers agree with the reference sampler on every frame', () => {
    const schedule: TransitionSchedule = {
      gain: [
        { startFrame: 10, endFrame: 400, startGain: 1, endGain: 0.3, curve: 'linear' },
        { startFrame: 400, endFrame: 900, startGain: 0.3, endGain: 1, curve: 'exponential' },
      ],
      chops: [],
    };
    const buffers = new ScheduleBuffers();
    buffers.load(schedule);
    for (let f = 0; f < 1200; f++) {
      expect(buffers.gainAt(f)).toBeCloseTo(sampleGainEnvelope(schedule.gain, f), 12);
    }
  });
});

describe('renderScheduleBlock', () => {
  it('(d) an empty schedule is bit-exact on every channel', () => {
    const left = tone(4096, 220);
    const right = tone(4096, 330);
    const [outL, outR] = render({ gain: [], chops: [] }, [left, right]);
    expect(Buffer.from(outL!.buffer).equals(Buffer.from(left.buffer))).toBe(true);
    expect(Buffer.from(outR!.buffer).equals(Buffer.from(right.buffer))).toBe(true);
  });

  it('(d) a unity gain segment is also bit-exact', () => {
    const dry = tone(2048);
    const [wet] = render(
      { gain: [{ startFrame: 0, endFrame: 1024, startGain: 1, endGain: 1, curve: 'linear' }], chops: [] },
      [dry]
    );
    expect(Buffer.from(wet!.buffer).equals(Buffer.from(dry.buffer))).toBe(true);
  });

  it('applies a gain fade sample-accurately regardless of block boundaries', () => {
    const dry = new Float32Array(1000).fill(1);
    const [wet] = render(
      { gain: [{ startFrame: 200, endFrame: 600, startGain: 1, endGain: 0, curve: 'linear' }], chops: [] },
      [dry]
    );
    expect(wet![199]).toBe(1);
    expect(wet![400]).toBeCloseTo(0.5, 6);
    expect(wet![599]).toBeCloseTo(1 / 400, 6);
    expect(wet![600]).toBe(0);
    expect(wet![999]).toBe(0);
  });

  it('feeds a mono input to every output channel', () => {
    const buffers = new ScheduleBuffers();
    const out = [new Float32Array(4), new Float32Array(4)];
    renderScheduleBlock(buffers, 0, [Float32Array.of(1, 2, 3, 4)], out, 4);
    expect(Array.from(out[1]!)).toEqual([1, 2, 3, 4]);
  });

  it('clear() returns to pass-through', () => {
    const buffers = new ScheduleBuffers();
    buffers.load({ gain: [], chops: [{ startFrame: 0, endFrame: 8, rampFrames: 0 }] });
    buffers.clear();
    const out = [new Float32Array(8)];
    renderScheduleBlock(buffers, 0, [new Float32Array(8).fill(1)], out, 8);
    expect(Array.from(out[0]!)).toEqual(new Array(8).fill(1));
  });

  it('refuses a schedule larger than the pre-allocated capacity', () => {
    const chops = Array.from({ length: MAX_CHOP_WINDOWS + 1 }, (_, i) => ({
      startFrame: i * 10,
      endFrame: i * 10 + 5,
      rampFrames: 0,
    }));
    expect(() => new ScheduleBuffers().load({ gain: [], chops })).toThrow(RangeError);
  });
});

describe('compileTransitionSchedule', () => {
  const options = {
    sampleRate: FS,
    originFrame: 48000,
    chopGrid: '1/16' as const,
    chopPattern: { ...DEFAULT_ADMIN_TUNING.chopPattern, enabled: false },
    crossfadeBeats: 0.015625,
  };

  it('maps beats to frames at the plan BPM (120 bpm, 48 kHz = 24000 frames per beat)', () => {
    const { schedule } = compileTransitionSchedule(
      plan,
      [
        { paramId: DSP_PARAM_IDS.gain, targetValue: 0, time: 4, curve: 'linear' },
        { paramId: DSP_PARAM_IDS.chopMute, targetValue: 0.5, time: 1, curve: 'step' },
      ],
      options
    );
    expect(schedule.gain).toEqual([
      { startFrame: 48000, endFrame: 48000 + 96000, startGain: 1, endGain: 0, curve: 'linear' },
    ]);
    const chop = schedule.chops[0]!;
    expect(chop.startFrame).toBe(48000 + 24000);
    expect(chop.endFrame - chop.startFrame).toBe(12000);
    expect(chop.rampFrames).toBe(375);
  });

  it('snaps chop windows to the note grid in beats', () => {
    const { schedule } = compileTransitionSchedule(
      plan,
      [{ paramId: DSP_PARAM_IDS.chopMute, targetValue: 0.26, time: 1.13, curve: 'step' }],
      options
    );
    const chop = schedule.chops[0]!;
    expect(chop.startFrame - options.originFrame).toBe(30000);
    expect(chop.endFrame - chop.startFrame).toBe(6000);
  });

  it('chains gain automations from the previous target in time order', () => {
    const { schedule } = compileTransitionSchedule(
      plan,
      [
        { paramId: DSP_PARAM_IDS.gain, targetValue: 1, time: 4, curve: 'linear' },
        { paramId: DSP_PARAM_IDS.gain, targetValue: 0.5, time: 2, curve: 'linear' },
      ],
      options
    );
    expect(schedule.gain.map((s) => [s.startGain, s.endGain])).toEqual([
      [1, 0.5],
      [0.5, 1],
    ]);
    expect(schedule.gain[1]!.startFrame).toBe(schedule.gain[0]!.endFrame);
  });

  it('routes EQ/filter automations to native nodes in seconds and ignores unknown ids', () => {
    const result = compileTransitionSchedule(
      plan,
      [
        { paramId: DSP_PARAM_IDS.eqLowGainDb, targetValue: -9, time: 4, curve: 'linear' },
        { paramId: DSP_PARAM_IDS.filterCutoffHz, targetValue: 800, time: 2, curve: 'exponential' },
        { paramId: 'rate', targetValue: 1, time: 1, curve: 'linear' },
      ],
      options
    );
    expect(result.native).toEqual([
      { paramId: 'eq.low.gainDb', value: -9, atTime: 2, curve: 'linear' },
      { paramId: 'filter.cutoffHz', value: 800, atTime: 1, curve: 'exponential' },
    ]);
    expect(result.ignored).toEqual(['rate']);
    expect(result.schedule).toEqual({ gain: [], chops: [] });
  });

  it('compiles curve-based gain, chop, and EQ times', () => {
    const sampleRate = 44100;
    const curvePlan: TransitionPlan = {
      ...plan,
      mappedBpm: 122,
      windowBeats: 64,
      tempoCurve: [
        { beat: 0, bpm: 122 },
        { beat: 64, bpm: 120 },
      ],
    };
    const slope = (120 - 122) / 64;
    const expectedSecondsAtBeat = (beat: number) =>
      (60 / slope) * Math.log((122 + slope * beat) / 122);
    const expectedFrameAtBeat = (beat: number) =>
      Math.round(expectedSecondsAtBeat(beat) * sampleRate);
    const curveOptions = {
      ...options,
      sampleRate,
      originFrame: 0,
      chopPattern: {
        ...DEFAULT_ADMIN_TUNING.chopPattern,
        enabled: true,
        grid: '1/16' as const,
        windowBeats: 8,
        density: 4 as const,
      },
    };
    const result = compileTransitionSchedule(
      curvePlan,
      [
        { paramId: DSP_PARAM_IDS.gain, targetValue: 1, time: 0, curve: 'step' },
        { paramId: DSP_PARAM_IDS.gain, targetValue: 0, time: 64, curve: 'linear' },
        { paramId: DSP_PARAM_IDS.chopMute, targetValue: 2, time: 8, curve: 'step' },
        { paramId: DSP_PARAM_IDS.eqLowGainDb, targetValue: -6, time: 32, curve: 'linear' },
      ],
      curveOptions
    );

    expect(result.schedule.gain[0]!.startFrame).toBe(0);
    expect(result.schedule.gain[0]!.endFrame).toBe(0);
    expect(result.schedule.gain[1]!.endFrame).toBe(expectedFrameAtBeat(64));

    const patternChop = result.schedule.chops[0]!;
    expect(patternChop.startFrame).toBe(expectedFrameAtBeat(0.75));
    expect(patternChop.endFrame).toBe(expectedFrameAtBeat(1));
    const explicitChop = result.schedule.chops.find((chop) => chop.startFrame === expectedFrameAtBeat(8))!;
    expect(explicitChop.endFrame).toBe(expectedFrameAtBeat(10));

    expect(result.native).toHaveLength(1);
    expect(result.native[0]).toMatchObject({
      paramId: 'eq.low.gainDb',
      value: -6,
      curve: 'linear',
    });
    expect(result.native[0]!.atTime).toBeCloseTo(expectedSecondsAtBeat(32), 12);

    const legacyResult = compileTransitionSchedule(
      { ...plan, mappedBpm: 122, windowBeats: 64 },
      [
        { paramId: DSP_PARAM_IDS.gain, targetValue: 0, time: 64, curve: 'linear' },
        { paramId: DSP_PARAM_IDS.eqLowGainDb, targetValue: -6, time: 64, curve: 'linear' },
      ],
      { ...options, sampleRate, originFrame: 0 }
    );
    expect(legacyResult.schedule.gain[0]!.endFrame).toBe(Math.round((64 * 60 * sampleRate) / 122));
    expect(legacyResult.native[0]!.atTime).toBe((64 * 60) / 122);
  });

  it('drops chop windows in degraded mode but keeps the gain crossfade', () => {
    const { schedule } = compileTransitionSchedule(
      plan,
      [
        { paramId: DSP_PARAM_IDS.gain, targetValue: 0, time: 2, curve: 'linear' },
        { paramId: DSP_PARAM_IDS.chopMute, targetValue: 1, time: 0, curve: 'step' },
      ],
      { ...options, degraded: true }
    );
    expect(schedule.chops).toHaveLength(0);
    expect(schedule.gain).toHaveLength(1);
  });

  it('creates 16 default mute windows in the first eight beats of a 64-beat plan', () => {
    const { schedule } = compileTransitionSchedule(longPlan, [], {
      ...options,
      originFrame: 0,
      chopPattern: { ...DEFAULT_ADMIN_TUNING.chopPattern, enabled: true },
    });
    expect(schedule.chops).toHaveLength(16);
    expect(schedule.chops.map((window) => window.startFrame / 24000)).toEqual(
      Array.from({ length: 16 }, (_, index) => 0.25 + index * 0.5)
    );
  });

  it('mutes every other sixteenth-note slice sample-exactly on both channels', () => {
    const { schedule } = compileTransitionSchedule(longPlan, [], {
      ...options,
      originFrame: 0,
      chopPattern: { ...DEFAULT_ADMIN_TUNING.chopPattern, enabled: true },
      crossfadeBeats: 0,
    });
    const reference = tone(8 * 24000);
    const expected = reference.slice();
    for (const window of schedule.chops) expected.fill(0, window.startFrame, window.endFrame);

    const [left, right] = render(schedule, [reference, reference]);
    expect(left!.every((sample, index) => sample === expected[index])).toBe(true);
    expect(right!.every((sample, index) => sample === expected[index])).toBe(true);
  });

  it('supports 32 mute windows for a 16-beat pattern window', () => {
    const { schedule } = compileTransitionSchedule(longPlan, [], {
      ...options,
      chopPattern: { ...DEFAULT_ADMIN_TUNING.chopPattern, enabled: true, windowBeats: 16 },
    });
    expect(schedule.chops).toHaveLength(32);
  });

  it('rejects a 128-window pattern before exceeding worklet capacity', () => {
    expect(() =>
      compileTransitionSchedule(longPlan, [], {
        ...options,
        chopPattern: { ...DEFAULT_ADMIN_TUNING.chopPattern, enabled: true, windowBeats: 64 },
      })
    ).toThrow('CHOP_PATTERN_OVER_CAPACITY: 128');
  });

  it('rejects chop patterns that are not applied to both tracks', () => {
    const unsupportedPattern = {
      ...DEFAULT_ADMIN_TUNING.chopPattern,
      applyTo: 'incoming',
    } as ChopPatternConfig;
    expect(() =>
      compileTransitionSchedule(longPlan, [], { ...options, chopPattern: unsupportedPattern })
    ).toThrow('CHOP_APPLY_TO_UNSUPPORTED');
  });

  it('creates no mute windows when the pattern is disabled', () => {
    const { schedule } = compileTransitionSchedule(plan, [], {
      ...options,
      chopPattern: { ...DEFAULT_ADMIN_TUNING.chopPattern, enabled: false },
    });
    expect(schedule.chops).toHaveLength(0);
  });

  it('rejects invalid input instead of scheduling garbage', () => {
    const bad = (a: Parameters<typeof compileTransitionSchedule>[1]) => () =>
      compileTransitionSchedule(plan, a, options);
    expect(bad([{ paramId: 'gain', targetValue: -1, time: 1, curve: 'linear' }])).toThrow(RangeError);
    expect(bad([{ paramId: 'gain', targetValue: 1, time: Number.NaN, curve: 'linear' }])).toThrow(RangeError);
    expect(bad([{ paramId: 'chop.mute', targetValue: 0, time: 1, curve: 'step' }])).toThrow(RangeError);
    expect(() => compileTransitionSchedule({ ...plan, mappedBpm: 0 }, [], options)).toThrow(RangeError);
  });
});
