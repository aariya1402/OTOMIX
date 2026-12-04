// OTOMIX §4.1 · Owner decision D14 (2026-11-12)
//
// Isolated worker entry point for the Analysis Engine.
// This file is spawned via worker_threads. It receives an AnalysisEngineRequest,
// runs the real Essentia.js analyzer (BPM, Camelot key, energy) and returns an
// AnalysisEngineResponse. The browser path uses the same analyzer via browser.ts.
//
// Rule 26: pcm_buffer is a base64 string of little-endian float32 samples,
// sample_rate is Hz, length is the frame count. No musical quantities in seconds.

import { createRequire } from 'node:module';
import { parentPort } from 'node:worker_threads';
import { validateAnalysisEngineRequest, type AnalysisEngineRequest } from '@otomix/contracts';
import { analyzePcm, type EssentiaEngine } from './analyze.ts';

if (!parentPort) {
  throw new Error('engine-isolated.ts must be run as a worker thread.');
}

// The ES build probes __dirname and cannot load under native Node ESM; the UMD build can.
const nodeRequire = createRequire(import.meta.url);
const EssentiaWASM: unknown = nodeRequire('essentia.js/dist/essentia-wasm.umd.js');
const Essentia = nodeRequire('essentia.js/dist/essentia.js-core.umd.js') as new (
  wasmModule: unknown
) => EssentiaEngine;

function decodeMonoPcm(req: AnalysisEngineRequest, buffer: Buffer): Float32Array | string {
  const floatCount = buffer.length / Float32Array.BYTES_PER_ELEMENT;
  if (!Number.isInteger(floatCount) || floatCount !== req.length * req.channels) {
    return `pcm_buffer holds ${buffer.length} bytes, expected ${req.length * req.channels} float32 samples`;
  }
  const samples = new Float32Array(floatCount);
  new Uint8Array(samples.buffer).set(buffer);
  if (req.channels === 1) return samples;

  const mono = new Float32Array(req.length);
  for (let frame = 0; frame < req.length; frame++) {
    let sum = 0;
    for (let channel = 0; channel < req.channels; channel++) {
      sum += samples[frame * req.channels + channel] ?? 0;
    }
    mono[frame] = sum / req.channels;
  }
  return mono;
}

parentPort.on('message', (message: unknown) => {
  // The client sends the request object directly.
  const validation = validateAnalysisEngineRequest(message);
  if (!validation.ok) {
    parentPort!.postMessage({
      status: 'error',
      message: validation.message,
    });
    return;
  }

  const req = message as AnalysisEngineRequest;
  const buffer = Buffer.from(req.pcm_buffer, 'base64');
  const pcm = decodeMonoPcm(req, buffer);
  if (typeof pcm === 'string') {
    parentPort!.postMessage({ status: 'error', message: `INVALID_PCM: ${pcm}` });
    return;
  }

  const result = analyzePcm(pcm, req.sample_rate, () => new Essentia(EssentiaWASM));
  if (!result.ok) {
    parentPort!.postMessage({
      status: 'error',
      message: `${result.error.code}: ${result.error.message}`,
    });
    return;
  }

  parentPort!.postMessage({
    status: 'success',
    features: {
      bpm: result.value.bpm,
      camelot_key: result.value.camelotKey,
      energy: result.value.energy,
      received_length: req.length,
      received_channels: req.channels,
      received_bytes: buffer.length,
    },
  });
});
