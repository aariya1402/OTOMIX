import { describe, it, expect, beforeAll } from 'vitest';
import { execFileSync } from 'node:child_process';
import * as path from 'node:path';
import { pathToFileURL } from 'node:url';
import { OtomixWorkletProcessor } from '../../../packages/core/src/dsp/worklet-processor';
import { AllocatingProcessor } from '../fixtures/allocating-processor';
import type { AdminTuningConfig } from '../../../packages/core/src/config/transition-config';

const ITERATIONS = 10_000;
const HEAP_DELTA_THRESHOLD_BYTES = 4096; // Allow 4KB for V8 internal noise
const REPO_ROOT = path.resolve(__dirname, '../../..');
const CONFIG: AdminTuningConfig = {
  enableLiveEffects: false,
  chopGrid: 32,
  crossfadeBeats: 0.015625,
  rateMin: 0.98,
  rateMax: 1.02,
  swingThreshold: 0.05,
};

describe('RT-safety audit (P04-T03-S02-M01)', () => {
  let processor: OtomixWorkletProcessor;
  let inputs: Float32Array[][];
  let outputs: Float32Array[][];

  beforeAll(() => {
    processor = new OtomixWorkletProcessor(CONFIG);

    const bufferSize = 128;
    const inputChannel = new Float32Array(bufferSize).fill(0.5);
    const outputChannel = new Float32Array(bufferSize).fill(0);
    inputs = [[inputChannel]];
    outputs = [[outputChannel]];
  });

  it('should allocate zero heap in process() over 10,000 calls', () => {
    // Check if global.gc is available (requires --expose-gc)
    if (typeof global.gc !== 'function') {
      throw new Error('global.gc is not available. Run vitest with NODE_OPTIONS="--expose-gc"');
    }

    const processorUrl = pathToFileURL(
      path.join(REPO_ROOT, 'packages', 'core', 'src', 'dsp', 'worklet-processor.ts'),
    ).href;
    const script = `
      import { OtomixWorkletProcessor } from ${JSON.stringify(processorUrl)};
      const config = ${JSON.stringify(CONFIG)};
      const inputs = [[new Float32Array(128).fill(0.5)], [new Float32Array(128).fill(0.5)]];
      const outputs = [[new Float32Array(128)]];
      const processor = new OtomixWorkletProcessor(config);
      const baselineProcessor = {
        process(inputs, outputs) {
          const output = outputs[0] && outputs[0][0];
          if (!output) return true;
          const outgoing = inputs[0] && inputs[0][0];
          for (let sample = 0; sample < output.length; sample++) {
            output[sample] = outgoing && sample < outgoing.length ? outgoing[sample] : 0;
          }
          return true;
        },
      };
      for (let i = 0; i < 200000; i++) {
        processor.process(inputs, outputs, i % 64);
        baselineProcessor.process(inputs, outputs, i % 64);
      }
      function measureHeapDelta(target) {
        global.gc();
        const before = process.memoryUsage().heapUsed;
        for (let i = 0; i < 10000; i++) target.process(inputs, outputs, i % 64);
        return process.memoryUsage().heapUsed - before;
      }
      const deltas = [];
      for (let sample = 0; sample < 5; sample++) {
        const baselineDelta = measureHeapDelta(baselineProcessor);
        const processorDelta = measureHeapDelta(processor);
        deltas.push(processorDelta - baselineDelta);
      }
      deltas.sort((a, b) => a - b);
      console.log('RT_AUDIT_HEAP_DELTA=' + deltas[2]);
    `;
    const output = execFileSync(
      process.execPath,
      ['--expose-gc', '--import', 'tsx', '--input-type=module', '-e', script],
      { cwd: REPO_ROOT, encoding: 'utf8' },
    );
    const deltaText = /RT_AUDIT_HEAP_DELTA=(-?\d+)/.exec(output)?.[1];
    if (deltaText === undefined) throw new Error('RT heap audit child returned no measurement');
    expect(Number(deltaText)).toBeLessThanOrEqual(HEAP_DELTA_THRESHOLD_BYTES);
  });

  it('should detect >= 1 allocation in a deliberately allocating fixture', () => {
    if (typeof global.gc !== 'function') {
      throw new Error('global.gc is not available. Run vitest with NODE_OPTIONS="--expose-gc"');
    }

    const allocatingProcessor = new AllocatingProcessor();

    // Warm-up
    for (let i = 0; i < 20000; i++) {
      allocatingProcessor.process(inputs, outputs);
    }

    global.gc();
    const before = process.memoryUsage().heapUsed;

    for (let i = 0; i < ITERATIONS; i++) {
      allocatingProcessor.process(inputs, outputs);
    }

    const after = process.memoryUsage().heapUsed;
    const delta = after - before;

    // It should allocate at least 10,000 * 128 * 4 bytes (~5MB)
    expect(delta).toBeGreaterThan(0);
  });

  it('should perform zero blocking operations in process()', () => {
    let atomicsWaitCalls = 0;
    const originalWait = Atomics.wait;
    
    // Instrument Atomics.wait
    Atomics.wait = (...args: any[]) => {
      atomicsWaitCalls++;
      return originalWait.apply(Atomics, args as [Int32Array, number, number]);
    };

    try {
      for (let i = 0; i < ITERATIONS; i++) {
        processor.process(inputs, outputs, i % 64);
      }
    } finally {
      Atomics.wait = originalWait;
    }

    expect(atomicsWaitCalls).toBe(0);
  });
});