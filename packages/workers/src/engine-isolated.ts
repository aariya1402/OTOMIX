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
    const pcm = new Float32Array(
      buffer.buffer, buffer.byteOffset, buffer.length / Float32Array.BYTES_PER_ELEMENT,
    );
    const essentia = await essentiaReady;
    const features = analyzeWithEssentia(essentia, pcm);

    parentPort!.postMessage({
      status: 'success',
      features: {
        ...features,
        received_length: req.length,
        received_channels: req.channels,
        received_bytes: buffer.length,
      },
    });
  } catch (e) {
    parentPort!.postMessage({ status: 'error', message: `Essentia extraction failed: ${(e as Error).message}` });
  }
});
