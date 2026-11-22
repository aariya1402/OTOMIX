# OTOMIX — Real Essentia Integration (P12-T01-S01-M01)
# Mechanical steps only: no judgment calls. Run from anywhere; it cd's itself.
$ErrorActionPreference = "Stop"
$RepoRoot = "C:\Oto Dj - Oto Mix\Oto Mix"
Set-Location $RepoRoot

Write-Host "`n[1/7] Cleaning up the diagnostic spike..." -ForegroundColor Cyan
Remove-Item -Path "$RepoRoot\scratch\essentia-worker-diagnostic.mjs" -ErrorAction SilentlyContinue
Remove-Item -Path "$RepoRoot\scratch\essentia-worker-inner.mjs" -ErrorAction SilentlyContinue
Remove-Item -Path "$RepoRoot\packages\workers\essentia-worker-diagnostic.mjs" -ErrorAction SilentlyContinue
git status --short

Write-Host "`n[2/7] Adding essentia.js to packages/workers (pinned to the tested version)..." -ForegroundColor Cyan
pnpm --filter @otomix/workers add essentia.js@0.1.3

Write-Host "`n[3/7] Writing packages/adapter/src/essentia-engine.ts ..." -ForegroundColor Cyan
$essentiaEngine = @'
// packages/adapter/src/essentia-engine.ts
// Thin, typed wrapper around essentia.js. Produces field names matching
// extract-features.ts's SUPPORTED_FEATURES exactly. No field is fabricated:
// anything essentia.js cannot produce here is simply omitted.
//
// essentia.js key/scale -> numeric pitch-class mapping (0=C .. 11=B),
// matching the registry's expectation of a numeric key_* value.
const PITCH_CLASS: Record<string, number> = {
  C: 0, 'C#': 1, Db: 1, D: 2, 'D#': 3, Eb: 3, E: 4, F: 5,
  'F#': 6, Gb: 6, G: 7, 'G#': 8, Ab: 8, A: 9, 'A#': 10, Bb: 10, B: 11,
};

export interface EssentiaRawOutput {
  bpm?: number;
  beats_position?: number[];
  onset_rate?: number;
  danceability?: number;
  key_temperley?: number;
  key_krumhansl?: number;
  key_edma?: number;
}

type EssentiaModule = any; // essentia.js ships no first-class TS types for 0.1.3

let essentiaSingleton: EssentiaModule | null = null;

/** Initialize Essentia once per worker (expensive — do not call per-message). */
export async function getEssentia(): Promise<EssentiaModule> {
  if (essentiaSingleton) return essentiaSingleton;
  // eslint-disable-next-line @typescript-eslint/no-var-requires
  const { EssentiaWASM, Essentia } = await import('essentia.js');
  const wasm = await EssentiaWASM();
  essentiaSingleton = new Essentia(wasm);
  return essentiaSingleton;
}

function keyProfileToPitchClass(essentia: EssentiaModule, vector: unknown, profileType: string): number | undefined {
  try {
    const result = essentia.KeyExtractor(
      vector, true, 4096, 4096, 12, 3500, 25, 60, 0.2,
      profileType, 44100, 0.0001, 440, 'cosine', 'hann',
    );
    return PITCH_CLASS[result.key as string];
  } catch {
    return undefined;
  }
}

/**
 * Run the real Essentia feature extraction on a mono PCM buffer.
 * Any algorithm that throws is caught per-feature (not per-call) so one
 * failing extractor does not blank the whole response.
 */
export function analyzeWithEssentia(essentia: EssentiaModule, pcm: Float32Array): EssentiaRawOutput {
  const out: EssentiaRawOutput = {};
  const vector = essentia.arrayToVector(pcm);

  try {
    const rhythm = essentia.RhythmExtractor2013(vector, 208, 'multifeature', 40);
    out.bpm = rhythm.bpm;
    if (rhythm.ticks && typeof rhythm.ticks.size === 'function') {
      const ticks: number[] = [];
      for (let i = 0; i < rhythm.ticks.size(); i++) ticks.push(rhythm.ticks.get(i));
      out.beats_position = ticks;
    }
  } catch (e) {
    console.error('[essentia-engine] RhythmExtractor2013 failed:', (e as Error).message);
  }

  try {
    const onset = essentia.OnsetRate(vector);
    out.onset_rate = onset.onsetRate;
  } catch (e) {
    console.error('[essentia-engine] OnsetRate failed:', (e as Error).message);
  }

  try {
    const dance = essentia.Danceability(vector, 10000, 310, 44100);
    out.danceability = dance.danceability;
  } catch (e) {
    console.error('[essentia-engine] Danceability failed:', (e as Error).message);
  }

  out.key_temperley = keyProfileToPitchClass(essentia, vector, 'temperley');
  out.key_krumhansl = keyProfileToPitchClass(essentia, vector, 'krumhansl');
  out.key_edma = keyProfileToPitchClass(essentia, vector, 'edma');

  return out;
}
'@
Set-Content -Path "$RepoRoot\packages\adapter\src\essentia-engine.ts" -Value $essentiaEngine -Encoding UTF8

Write-Host "`n[4/7] Rewriting packages/workers/src/engine-isolated.ts ..." -ForegroundColor Cyan
$engineIsolated = @'
// OTOMIX §4.1 · Owner decision D14 (2026-11-12)
// Isolated worker entry point for the Analysis Engine. Runs REAL Essentia
// (P12-T01-S01-M01 — replaces the mock; closes AUDIO-001).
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
'@
Set-Content -Path "$RepoRoot\packages\workers\src\engine-isolated.ts" -Value $engineIsolated -Encoding UTF8

Write-Host "`n[5/7] Registering 'essentia-primary' in worker-registry.ts (appended, not overwritten)..." -ForegroundColor Cyan
$registryFile = "$RepoRoot\packages\core\src\registry\worker-registry.ts"
$registration = @'

// Registered by P12-T01-S01-M01 (real Essentia integration, replaces mock).
workerRegistry.register({
  id: 'essentia-primary',
  type: 'wasm',
  capabilities: ['bpm', 'beats_position', 'onset_rate', 'danceability', 'key_temperley', 'key_krumhansl', 'key_edma'],
  version: '0.1.3',
});
'@
Add-Content -Path $registryFile -Value $registration -Encoding UTF8

Write-Host "`n[6/7] Writing the regression test ..." -ForegroundColor Cyan
$testFile = @'
import { describe, it, expect } from 'vitest';
import { Worker } from 'node:worker_threads';
import * as path from 'node:path';

function runEngine(pcm: Float32Array, sampleRate: number): Promise<any> {
  return new Promise((resolve, reject) => {
    const worker = new Worker(path.resolve(__dirname, '../dist/engine-isolated.js'));
    worker.on('message', (msg) => { worker.terminate(); resolve(msg); });
    worker.on('error', reject);
    const buf = Buffer.from(pcm.buffer, pcm.byteOffset, pcm.byteLength);
    worker.postMessage({
      pcm_buffer: buf.toString('base64'),
      sample_rate: sampleRate,
      length: pcm.length,
      channels: 1,
    });
  });
}

function clickTrack(bpm: number, seconds: number, sampleRate = 44100): Float32Array {
  const n = seconds * sampleRate;
  const interval = Math.round((sampleRate * 60) / bpm);
  const pcm = new Float32Array(n);
  for (let i = 0; i < n; i += interval) pcm[i] = 1.0;
  return pcm;
}

describe('engine-isolated real Essentia (P12-T01-S01-M01)', () => {
  it('returns different bpm for different inputs (regression guard vs mock)', async () => {
    const a = await runEngine(clickTrack(120, 10), 44100);
    const b = await runEngine(clickTrack(90, 10), 44100);
    expect(a.status).toBe('success');
    expect(b.status).toBe('success');
    expect(a.features.bpm).not.toBe(b.features.bpm);
  }, 30000);

  it('120 BPM click track returns bpm within ±1 of 120', async () => {
    const result = await runEngine(clickTrack(120, 10), 44100);
    expect(result.status).toBe('success');
    expect(Math.abs(result.features.bpm - 120)).toBeLessThanOrEqual(1);
  }, 30000);
});
'@
Set-Content -Path "$RepoRoot\packages\workers\test\engine-isolated.real.spec.ts" -Value $testFile -Encoding UTF8

Write-Host "`n[7/7] Building and running the real test (this is the actual proof, not a guess)..." -ForegroundColor Cyan
pnpm --filter @otomix/adapter build
pnpm --filter @otomix/workers build
pnpm --filter @otomix/workers test -- engine-isolated.real.spec.ts

Write-Host "`n===== REVIEW CHECKPOINT: grep for leftover mock literals =====" -ForegroundColor Yellow
Select-String -Path "$RepoRoot\packages\workers\src\engine-isolated.ts" -Pattern "\b120\b|key_temperley:\s*8|4\.5" -SimpleMatch -ErrorAction SilentlyContinue

Write-Host "`n===== package.json / lockfile diff (should be essentia.js only) =====" -ForegroundColor Yellow
git diff -- packages/workers/package.json pnpm-lock.yaml

Write-Host "`nDone. Copy everything above (especially the test PASS/FAIL output) back to the chat." -ForegroundColor Green
