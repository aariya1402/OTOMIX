import { describe, expect, it, vi } from 'vitest';
import { WorkletDspDriver } from '@otomix/core';
import type { TransitionPlan } from '@otomix/core';
import { OtomixProcessor } from '../src/processor';

const FS = 48000;
const BLOCK = 128;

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

function stereoTone(frames: number): Float32Array[] {
  const l = new Float32Array(frames);
  const r = new Float32Array(frames);
  for (let i = 0; i < frames; i++) {
    l[i] = 0.5 * Math.sin((2 * Math.PI * 440 * i) / FS) + 0.2;
    r[i] = 0.5 * Math.sin((2 * Math.PI * 660 * i) / FS) - 0.2;
  }
  return [l, r];
}

/** Runs the real processor over `dry` in 128-frame blocks, as an AudioWorklet would. */
function run(processor: OtomixProcessor, dry: Float32Array[]): Float32Array[] {
  const frames = dry[0]!.length;
  const wet = dry.map(() => new Float32Array(frames));
  for (let start = 0; start < frames; start += BLOCK) {
    const n = Math.min(BLOCK, frames - start);
    processor.process(
      [dry.map((c) => c.subarray(start, start + n))],
      [wet.map((c) => c.subarray(start, start + n))]
    );
  }
  return wet;
}

function connect(now: number) {
  const processor = new OtomixProcessor();
  const posted: unknown[] = [];
  const driver = new WorkletDspDriver({
    sampleRate: FS,
    clock: { seconds: () => now },
    messages: {
      postMessage: vi.fn((message: unknown) => {
        posted.push(message);
        processor.port.onmessage?.({ data: message });
      }),
    },
    native: null,
  });
  return { processor, driver, posted };
}

describe('OtomixProcessor DSP (Item 7)', () => {
  it('(d) with no schedule the output is bit-exact', () => {
    const dry = stereoTone(8192);
    const wet = run(new OtomixProcessor(), dry);
    for (let ch = 0; ch < 2; ch++) {
      expect(Buffer.from(wet[ch]!.buffer).equals(Buffer.from(dry[ch]!.buffer))).toBe(true);
    }
  });

  it('(e) DspPort.scheduleTransition reaches the worklet and changes the audio as specified', () => {
    const { processor, driver, posted } = connect(0);
    driver.scheduleTransition(plan, [
      { paramId: 'gain', targetValue: 0, time: 2, curve: 'linear' },
      { paramId: 'chop.mute', targetValue: 0.5, time: 4, curve: 'step' },
    ]);

    expect(posted).toHaveLength(1);
    const message = posted[0] as {
      type: string;
      schedule: { gain: unknown[]; chops: { startFrame: number; endFrame: number }[] };
    };
    expect(message.type).toBe('schedule');
    expect(message.schedule.gain).toEqual([
      { startFrame: 0, endFrame: 48000, startGain: 1, endGain: 0, curve: 'linear' },
    ]);
    const chop = message.schedule.chops[0]!;
    expect(chop.startFrame).toBe(96000);
    expect(chop.endFrame).toBe(96000 + 12000);

    const dry = stereoTone(FS * 3);
    const wet = run(processor, dry);
    const [dl, dr] = dry as [Float32Array, Float32Array];
    const [wl, wr] = wet as [Float32Array, Float32Array];

    expect(wl[0]).toBe(dl[0]);
    expect(wl[24000]).toBeCloseTo(dl[24000]! * 0.5, 5);
    expect(wr[24000]).toBeCloseTo(dr[24000]! * 0.5, 5);
    expect(wl[47999]).toBeCloseTo(dl[47999]! / 48000, 5);
    for (const f of [48000, 70000, 96000 + 100, 96000 + 11999, FS * 3 - 1]) {
      expect(Math.abs(wl[f]!)).toBe(0);
    }
    let differing = 0;
    for (let i = 0; i < dl.length; i++) if (wl[i] !== dl[i]) differing++;
    expect(differing).toBeGreaterThan(40000);
  });

  it('(e) a chop-only schedule mutes the window and leaves all other samples untouched', () => {
    const { processor, driver } = connect(1);
    driver.scheduleTransition(plan, [{ paramId: 'chop.mute', targetValue: 0.25, time: 1, curve: 'step' }]);
    const dry = stereoTone(FS * 2);
    const wet = run(processor, dry);
    const start = FS + 24000;
    const end = start + 6000;
    const ramp = Math.round(0.015625 * 24000);
    for (let i = 0; i < dry[0]!.length; i++) {
      if (i < start || i >= end) expect(wet[0]![i]).toBe(dry[0]![i]);
      else if (i >= start + ramp && i < end - ramp) expect(Math.abs(wet[0]![i]!)).toBe(0);
    }
  });

  it('flush() returns the worklet to bit-exact pass-through', () => {
    const { processor, driver } = connect(0);
    driver.scheduleTransition(plan, [{ paramId: 'gain', targetValue: 0, time: 1, curve: 'linear' }]);
    driver.flush();
    const dry = stereoTone(4096);
    const wet = run(processor, dry);
    expect(Buffer.from(wet[0]!.buffer).equals(Buffer.from(dry[0]!.buffer))).toBe(true);
  });

  it('an oversized schedule is rejected by the worklet, which stays pass-through and reports', () => {
    const processor = new OtomixProcessor();
    const reports: unknown[] = [];
    processor.port.postMessage = (m) => void reports.push(m);
    const chops = Array.from({ length: 65 }, (_, i) => ({ startFrame: i * 10, endFrame: i * 10 + 5, rampFrames: 0 }));
    processor.port.onmessage?.({ data: { type: 'schedule', schedule: { gain: [], chops } } });
    expect(reports).toEqual([{ type: 'error', message: 'transition schedule exceeds worklet capacity' }]);
    const dry = stereoTone(1024);
    const wet = run(processor, dry);
    expect(Buffer.from(wet[0]!.buffer).equals(Buffer.from(dry[0]!.buffer))).toBe(true);
  });

  it('tolerates empty input (nothing connected) without throwing', () => {
    const processor = new OtomixProcessor();
    expect(processor.process([[]], [[new Float32Array(128), new Float32Array(128)]])).toBe(true);
  });
});
