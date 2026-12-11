// Browser loader for the Essentia engine. Kept in its own module so the ~2.5 MB
// inlined WASM chunk is only fetched when an analyze message arrives.
import Essentia from 'essentia.js/dist/essentia.js-core.es.js';
import { EssentiaWASM } from 'essentia.js/dist/essentia-wasm.es.js';
import { analyzePcm } from './analyze.js';
import type { AnalysisResult, EssentiaEngine } from './analyze.js';
import { runFileQc } from './qc/file-qc.js';
import type { FileQcResult, QcDiagnostics, QcEngine } from './qc/file-qc.js';

export function runFileQcWithEssentia(
  pcm: Float32Array,
  sampleRate: number,
  diagnostics?: QcDiagnostics
): FileQcResult {
  return runFileQc(pcm, sampleRate, () => new Essentia(EssentiaWASM) as QcEngine, diagnostics);
}

export function analyzeWithEssentia(pcm: Float32Array, sampleRate: number): AnalysisResult {
  return analyzePcm(pcm, sampleRate, () => new Essentia(EssentiaWASM) as EssentiaEngine);
}
