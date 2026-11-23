// OTOMIX Â§4.1 Â· Owner decision D14 (2026-11-12)
// Isolated worker entry point for the Analysis Engine. Runs REAL Essentia
// (P12-T01-S01-M01 â€” replaces the mock; closes AUDIO-001).
import { parentPort } from 'node:worker_threads';
import { validateAnalysisEngineRequest, type AnalysisEngineRequest } from '@otomix/contracts';
import { getEssentia, analyzeWithEssentia } from '@otomix/adapter/dist/essentia-engine.js';

if (!parentPort) {
  throw new Error('engine-isolated.ts must be run as a worker thread.');
}

const essentiaReady = getEssentia();

parentPort.on('message', async (message: unknown) => {
  const validation = validateAnalysisEngineRequest(message);
  if (!validation.ok) {
    parentPort!.postMessage({ status: 'error', message: validation.message });
    return;
  }
  const req = message as AnalysisEngineRequest;

  try {
    const buffer = Buffer.from(req.pcm_buffer, 'base64');
    if (buffer.length === 0 || buffer.length % Float32Array.BYTES_PER_ELEMENT !== 0) {
      throw new Error('PCM byte length must contain complete Float32 samples.');
    }
    const sampleCount = buffer.length / Float32Array.BYTES_PER_ELEMENT;
    if (sampleCount !== req.length) {
      throw new Error('PCM sample count does not match request length.');
    }
    const interleaved = new Float32Array(sampleCount);
    for (let i = 0; i < sampleCount; i++) {
      const sample = buffer.readFloatLE(i * Float32Array.BYTES_PER_ELEMENT);
      if (!Number.isFinite(sample)) {
        throw new Error(`PCM sample ${i} is not finite.`);
      }
      interleaved[i] = sample;
    }
    const pcm = toMono(interleaved, req.channels);
    const essentia = await essentiaReady;
    const features = analyzeWithEssentia(essentia, { pcm, sampleRate: req.sample_rate });

    parentPort!.postMessage({
      status: 'success',
      features,
    });
  } catch (e) {
    const message = e instanceof Error ? e.message : String(e);
    parentPort!.postMessage({ status: 'error', message: `Essentia extraction failed: ${message}` });
  }
});

function toMono(interleaved: Float32Array, channels: number): Float32Array {
  if (channels === 1) return interleaved;
  const mono = new Float32Array(interleaved.length / channels);
  for (let frame = 0; frame < mono.length; frame++) {
    let sum = 0;
    for (let channel = 0; channel < channels; channel++) {
      sum += interleaved[frame * channels + channel] ?? 0;
    }
    mono[frame] = sum / channels;
  }
  return mono;
}
