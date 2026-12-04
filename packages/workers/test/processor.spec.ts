import { describe, it, expect } from 'vitest';
import { OtomixProcessor } from '../src/processor';

describe('OtomixProcessor (P04-T03-S01-M01)', () => {
  it('pre-allocated buffer identities stay unchanged across 1000 process() calls and schedule loads', () => {
    const p = new OtomixProcessor();

    const typedArrays = (proc: OtomixProcessor) => {
      const buffers = (proc as unknown as { buffers: Record<string, unknown> }).buffers;
      return Object.entries(buffers)
        .filter(([, v]) => ArrayBuffer.isView(v))
        .map(([k, v]) => [k, v] as const);
    };
    const before = typedArrays(p);
    expect(before.length).toBeGreaterThan(0);

    const input: Float32Array[][] = [[new Float32Array(128).fill(0.1)]];
    const output: Float32Array[][] = [[new Float32Array(128)]];

    for (let i = 0; i < 1000; i++) {
      if (i === 500) {
        p.port.onmessage?.({
          data: { type: 'schedule', schedule: { gain: [], chops: [{ startFrame: 0, endFrame: 64, rampFrames: 0 }] } },
        });
      }
      p.process(input, output);
    }

    const after = typedArrays(p);
    expect(after.length).toBe(before.length);
    for (const [k, v] of before) {
      const match = after.find(([ak]) => ak === k);
      expect(match).toBeDefined();
      expect(match![1]).toBe(v);
    }
  });
});
