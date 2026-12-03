import Essentia from 'essentia.js/dist/essentia.js-core.es.js';
import { EssentiaWASM } from 'essentia.js/dist/essentia-wasm.es.js';
import wasmUrl from 'essentia.js/dist/essentia-wasm.web.wasm?url';

const majorCamelot = {
  C: 8, 'C#': 3, D: 10, 'D#': 5, E: 12, F: 7,
  'F#': 2, G: 9, 'G#': 4, A: 11, 'A#': 6, B: 1,
};
const minorCamelot = {
  C: 5, 'C#': 12, D: 7, 'D#': 2, E: 9, F: 4,
  'F#': 11, G: 6, 'G#': 1, A: 8, 'A#': 3, B: 10,
};
const enharmonic = { Db: 'C#', Eb: 'D#', Gb: 'F#', Ab: 'G#', Bb: 'A#' };

let essentia;

self.addEventListener('message', ({ data }) => {
  try {
    if (data.type === 'init') {
      EssentiaWASM.locateFile = (file) => file.endsWith('.wasm') ? wasmUrl : file;
      essentia = new Essentia(EssentiaWASM);
      self.postMessage({ type: 'ready', version: essentia.version });
      return;
    }

    if (data.type !== 'analyze' || !essentia) {
      throw new Error('Essentia is not initialized');
    }

    const startedAt = performance.now();
    const pcm = new Float32Array(data.pcm);
    const signal = essentia.arrayToVector(pcm);
    const rhythm = essentia.RhythmExtractor2013(signal, 208, 'multifeature', 40);
    const detectedKey = essentia.KeyExtractor(
      signal, true, 4096, 4096, 12, 3500, 60, 25, 0.2, 'bgate', data.sampleRate
    );
    const energy = essentia.RMS(signal).rms;
    const wheel = detectedKey.scale === 'minor' ? minorCamelot : majorCamelot;
    const normalizedKey = enharmonic[detectedKey.key] ?? detectedKey.key;
    const camelotNumber = wheel[normalizedKey];

    self.postMessage({
      type: 'result',
      elapsedMs: Math.round(performance.now() - startedAt),
      features: {
        bpm: rhythm.bpm,
        bpmConfidence: rhythm.confidence,
        key: detectedKey.key,
        scale: detectedKey.scale,
        camelotKey: camelotNumber ? `${camelotNumber}${detectedKey.scale === 'minor' ? 'A' : 'B'}` : null,
        energy,
        wasmHeapBytes: EssentiaWASM.HEAP8?.buffer.byteLength ?? null,
      },
    });
  } catch (error) {
    self.postMessage({
      type: 'error',
      message: error instanceof Error ? error.message : String(error),
    });
  }
});
