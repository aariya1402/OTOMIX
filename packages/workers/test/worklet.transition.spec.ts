import { readFile } from 'node:fs/promises';
import * as path from 'node:path';
import { fileURLToPath } from 'node:url';
import { describe, expect, it } from 'vitest';
import { EngineClient } from '../../adapter/src/engine-client';
import { OtomixWorkletProcessor } from '../../core/src/dsp/worklet-processor';
import type { AdminTuningConfig } from '../../core/src/config/transition-config';
import { planTransition } from '../../core/src/transition/planner';
import type { TrackGridParams } from '../../core/src/transition/anchors';
import { decodeAll } from '../src/decode';

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const sampleRate = 44100;
const blockSize = 128;
const trackNames = [
  'Alex Swank - Hope.mp3',
  'Dj Meoz - Midnight Musing.mp3',
];

interface DecodedTrack {
  pcm: Float32Array;
  sampleRate: number;
  duration: number;
  bpm: number;
}

async function loadTrack(fileName: string): Promise<DecodedTrack> {
  const bytes = await readFile(path.resolve(__dirname, '../../../MP3', fileName));
  const decoded = await decodeAll(bytes, 'mp3', 'p12-worklet', 'track-decode');
  if (!decoded.ok) throw new Error(`Could not decode ${fileName}: ${decoded.message}`);

  const analysisPcm = decoded.value.pcm.subarray(0, decoded.value.sampleRate * 10);
  const workerPath = path.resolve(__dirname, '../dist/engine-isolated.js');
  const response = await new EngineClient(workerPath).runAnalysis({
    pcm_buffer: Buffer.from(analysisPcm.buffer, analysisPcm.byteOffset, analysisPcm.byteLength).toString('base64'),
    sample_rate: decoded.value.sampleRate,
    channels: 1,
    length: analysisPcm.length,
  });
  if (response.status !== 'success') {
    throw new Error(`Could not analyze ${fileName}: ${response.message}`);
  }
  const bpm = Number(response.features?.bpm);
  if (!Number.isFinite(bpm) || bpm <= 0) {
    throw new Error(`Real engine returned invalid BPM for ${fileName}`);
  }

  return {
    pcm: decoded.value.pcm,
    sampleRate: decoded.value.sampleRate,
    duration: decoded.value.pcm.length / decoded.value.sampleRate,
    bpm,
  };
}

function typedArrays(processor: OtomixWorkletProcessor): Float32Array[] {
  return Object.values(processor).filter((value): value is Float32Array => value instanceof Float32Array);
}

describe('OtomixWorkletProcessor (P12-T04-S01-M01)', () => {
  it('crossfades real planned tracks with stable buffers and no callback Float32Array allocations', async () => {
    const [incoming, outgoing] = await Promise.all(trackNames.map(loadTrack));
    expect(incoming.sampleRate).toBe(sampleRate);
    expect(outgoing.sampleRate).toBe(sampleRate);

    const incomingGrid: TrackGridParams = { T0: 0, bpmSeed: incoming.bpm, duration: incoming.duration };
    const outgoingGrid: TrackGridParams = { T0: 0, bpmSeed: outgoing.bpm, duration: outgoing.duration };
    const plan = planTransition(incomingGrid, outgoingGrid);
    const adminConfig: AdminTuningConfig = {
      enableLiveEffects: false,
      chopGrid: 16,
      crossfadeBeats: 0.015625,
      rateMin: 0.98,
      rateMax: 1.02,
      swingThreshold: 0.05,
    };
    const processor = new OtomixWorkletProcessor(adminConfig);
    processor.loadTransitionPlan(plan, sampleRate);

    const inputs: Float32Array[][] = [[new Float32Array(blockSize)], [new Float32Array(blockSize)]];
    const outputs: Float32Array[][] = [[new Float32Array(blockSize)]];
    const outgoingBlock = inputs[0][0];
    const incomingBlock = inputs[1][0];
    const outputBlock = outputs[0][0];
    if (!outgoingBlock || !incomingBlock || !outputBlock) throw new Error('Worklet test buffers were not initialized');

    outgoingBlock.set(outgoing.pcm.subarray(0, blockSize));
    processor.process(inputs, outputs, 0);
    let unchanged = true;
    for (let sample = 0; sample < blockSize; sample++) {
      if (outputBlock[sample] !== outgoingBlock[sample]) unchanged = false;
    }
    expect(unchanged).toBe(true);

    const transitionStartSample = Math.round(plan.alignToSeconds * sampleRate);
    const before = typedArrays(processor);
    expect(before.length).toBeGreaterThan(0);
    const originalFloat32Array = globalThis.Float32Array;
    let allocations = 0;
    globalThis.Float32Array = new Proxy(originalFloat32Array, {
      construct(target, argumentsList, newTarget) {
        allocations++;
        return Reflect.construct(target, argumentsList, newTarget);
      },
    });

    let differsFromPassThrough = false;
    try {
      for (let call = 0; call < 1000; call++) {
        const outgoingStart = transitionStartSample + call * blockSize;
        const incomingStart = Math.round(plan.tInSeconds * sampleRate) + call * blockSize;
        outgoingBlock.set(outgoing.pcm.subarray(outgoingStart, outgoingStart + blockSize));
        incomingBlock.set(incoming.pcm.subarray(incomingStart, incomingStart + blockSize));
        processor.process(inputs, outputs, outgoingStart);
        for (let sample = 0; sample < blockSize; sample++) {
          if (Math.abs(outputBlock[sample]! - outgoingBlock[sample]!) > 1e-6) differsFromPassThrough = true;
        }
      }
    } finally {
      globalThis.Float32Array = originalFloat32Array;
    }

    const after = typedArrays(processor);
    expect(allocations).toBe(0);
    expect(after).toHaveLength(before.length);
    for (let index = 0; index < before.length; index++) {
      expect(after[index]).toBe(before[index]);
    }
    expect(differsFromPassThrough).toBe(true);
  }, 30000);
});
