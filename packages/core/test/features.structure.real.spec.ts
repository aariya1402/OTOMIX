import { Worker } from 'node:worker_threads';
import { readFile } from 'node:fs/promises';
import * as path from 'node:path';
import { fileURLToPath } from 'node:url';
import { describe, expect, it } from 'vitest';
import { detectStructure, type TrackStructure } from '../src/features/structure';
import { decodeAll } from '../../workers/src/decode';

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const sampleRate = 44100;
const sectionTypes = [
  'intro', 'outro', 'verse', 'chorus', 'drop', 'break', 'bridge', 'buildup',
] as const;

interface EngineResponse {
  status: 'success' | 'error';
  features?: Record<string, unknown>;
  message?: string;
}

function runEngine(pcm: Float32Array): Promise<EngineResponse> {
  return new Promise((resolve, reject) => {
    const worker = new Worker(path.resolve(__dirname, '../../workers/dist/engine-isolated.js'));
    worker.on('message', (message: EngineResponse) => {
      worker.terminate();
      resolve(message);
    });
    worker.on('error', reject);
    worker.postMessage({
      pcm_buffer: Buffer.from(pcm.buffer, pcm.byteOffset, pcm.byteLength).toString('base64'),
      sample_rate: sampleRate,
      channels: 1,
      length: pcm.length,
    });
  });
}

function assertEmptyWithZeroConfidence(structure: TrackStructure): void {
  for (const type of sectionTypes) expect(structure[type]).toHaveLength(0);
  for (const confidence of Object.values(structure.confidence)) expect(confidence).toBe(0);
}

describe('detectStructure real audio (P12-T05-S01-M01)', () => {
  it('finds confident beat-indexed sections in real audio and rejects silence/noise', async () => {
    const fileName = 'Agustin Pietrocola - Another Galaxy.mp3';
    const bytes = await readFile(path.resolve(__dirname, '../../../MP3', fileName));
    const decoded = await decodeAll(bytes, 'mp3', 'p12-structure', 'real-audio');
    expect(decoded.ok).toBe(true);
    if (!decoded.ok) throw new Error(`Could not decode ${fileName}: ${decoded.message}`);

    const analysisPcm = decoded.value.pcm.subarray(0, decoded.value.sampleRate * 10);
    const response = await runEngine(analysisPcm);
    if (response.status !== 'success') {
      throw new Error(`Could not measure BPM for ${fileName}: ${response.message}`);
    }
    const bpm = Number(response.features?.bpm);
    expect(Number.isFinite(bpm) && bpm > 0).toBe(true);

    const duration = decoded.value.pcm.length / decoded.value.sampleRate;
    const structure = detectStructure({
      pcm: decoded.value.pcm,
      sampleRate: decoded.value.sampleRate,
      bpm,
    });
    expect(sectionTypes.some((type) => structure[type].length > 0)).toBe(true);
    const finalBeat = Math.floor((duration * bpm) / 60) + 1;
    for (const type of sectionTypes) {
      for (const section of structure[type]) {
        expect(section.startBeat).toBeGreaterThanOrEqual(1);
        expect(section.endBeat).toBeGreaterThan(section.startBeat);
        expect(section.endBeat).toBeLessThanOrEqual(finalBeat);
        expect(section.confidence).toBeGreaterThan(0);
        expect(section.confidence).toBeLessThanOrEqual(1);
      }
    }

    const silence = detectStructure({
      pcm: new Float32Array(sampleRate * 60),
      sampleRate,
      bpm,
    });
    assertEmptyWithZeroConfidence(silence);

    const noisePcm = new Float32Array(sampleRate * 60);
    let randomState = 0x6d2b79f5;
    for (let index = 0; index < noisePcm.length; index++) {
      randomState = (Math.imul(randomState ^ (randomState >>> 15), randomState | 1) + 0x6d2b79f5) | 0;
      noisePcm[index] = (randomState >>> 0) / 0x80000000 - 1;
    }
    assertEmptyWithZeroConfidence(detectStructure({ pcm: noisePcm, sampleRate, bpm }));
  }, 30000);
});
