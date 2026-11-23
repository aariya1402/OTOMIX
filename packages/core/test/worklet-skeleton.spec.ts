import { describe, it, expect } from 'vitest';
import { OtomixWorkletProcessor } from '../src/dsp/worklet-processor';
import { AdminTuningConfig } from '../src/config/transition-config';

describe('OtomixWorkletProcessor', () => {
  const testAdminConfig: AdminTuningConfig = {
    enableLiveEffects: false,
    chopGrid: 16,
    crossfadeBeats: 0.015625,
    rateMin: 0.98,
    rateMax: 1.02,
    swingThreshold: 0.05
  };

  it('initializes with admin config', () => {
    const processor = new OtomixWorkletProcessor(testAdminConfig);
    expect(processor).toBeDefined();
  });

  it('passes audio through before a transition schedule starts', () => {
    const processor = new OtomixWorkletProcessor(testAdminConfig);
    const input = [new Float32Array(128).fill(0.5)];
    const output = [new Float32Array(128).fill(0)];

    const keepAlive = processor.process([input], [output], 0);

    expect(keepAlive).toBe(true);
    expect(output[0][0]).toBe(0.5);
  });
});