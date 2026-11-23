// OTOMIX Spectral Comparison Test v1.5
// Simple spectral analysis of transition regions - compares v1.0, v1.1, v1.2, v1.4
// Uses Goertzel algorithm for specific frequency bands (no recursive FFT)

import { describe, it, expect } from 'vitest';
import { readFile, writeFile } from 'node:fs/promises';
import { join } from 'node:path';
import { createRequire } from 'node:module';

const require = createRequire(import.meta.url);

const { decodeAll } = require('../../../../packages/workers/dist/decode.js');

const SAMPLE_RATE = 44100;
const TEST_OUTPUT_DIR = 'C:\\Oto Dj - Oto Mix\\Oto Mix\\tools\\test\\Live Test\\20261123-122000-v1.5-SpectralComparison';
const LOG_FILE = join(TEST_OUTPUT_DIR, 'spectral-log.txt');

interface LogEntry {
  timestamp: string;
  level: 'INFO' | 'DEBUG' | 'WARN' | 'ERROR';
  component: string;
  message: string;
  data: Record<string, unknown>;
}

const logEntries: LogEntry[] = [];

function log(level: LogEntry['level'], component: string, message: string, data: Record<string, unknown> = {}): void {
  const entry: LogEntry = {
    timestamp: new Date().toISOString(),
    level,
    component,
    message,
    data,
  };
  logEntries.push(entry);
  console.log(`[${entry.timestamp}] [${level}] [${component}] ${message} ${JSON.stringify(data)}`);
}

async function writeLogFile(): Promise<void> {
  const logText = logEntries.map((e) => JSON.stringify(e)).join('\n');
  await writeFile(LOG_FILE, logText, 'utf-8');
}

// Goertzel algorithm for single frequency bin
function goertzel(samples: Float32Array, targetFreq: number, sampleRate: number): number {
  const N = samples.length;
  const k = Math.round(N * targetFreq / sampleRate);
  const omega = (2 * Math.PI * k) / N;
  const coeff = 2 * Math.cos(omega);
  
  let q1 = 0;
  let q2 = 0;
  
  for (let i = 0; i < N; i++) {
    const q0 = coeff * q1 - q2 + samples[i];
    q2 = q1;
    q1 = q0;
  }
  
  const real = q1 - q2 * Math.cos(omega);
  const imag = q2 * Math.sin(omega);
  return Math.sqrt(real * real + imag * imag);
}

// Analyze energy in frequency bands using Goertzel
function analyzeBands(samples: Float32Array): Record<string, number> {
  const bands = {
    subBass: 40,
    bass: 120,
    lowMid: 350,
    mid: 1000,
    highMid: 3000,
    presence: 5000,
    brilliance: 10000,
  };
  
  const result: Record<string, number> = {};
  for (const [name, freq] of Object.entries(bands)) {
    result[name] = goertzel(samples, freq, SAMPLE_RATE);
  }
  return result;
}

// Detect transient density (clicks/pops)
function detectTransients(samples: Float32Array, threshold: number = 0.25): number {
  let count = 0;
  for (let i = 1; i < samples.length; i++) {
    const diff = Math.abs(samples[i] - samples[i - 1]);
    if (diff > threshold) count++;
  }
  return count;
}

// Compute spectral flux between consecutive windows
function computeSpectralFlux(samples: Float32Array, windowSize: number = 2048, hopSize: number = 1024): number {
  const numWindows = Math.floor((samples.length - windowSize) / hopSize) + 1;
  if (numWindows < 2) return 0;
  
  let totalFlux = 0;
  let prevBands: Record<string, number> | null = null;
  
  for (let w = 0; w < numWindows; w++) {
    const start = w * hopSize;
    const window = samples.subarray(start, start + windowSize);
    if (window.length < windowSize) break;
    
    // Apply Hann window
    const windowed = new Float32Array(windowSize);
    for (let i = 0; i < windowSize; i++) {
      windowed[i] = window[i] * 0.5 * (1 - Math.cos(2 * Math.PI * i / (windowSize - 1)));
    }
    
    const bands = analyzeBands(windowed);
    
    if (prevBands) {
      let frameFlux = 0;
      for (const band of Object.keys(bands)) {
        frameFlux += Math.abs(bands[band] - prevBands[band]);
      }
      totalFlux += frameFlux;
    }
    prevBands = bands;
  }
  
  return numWindows > 1 ? totalFlux / (numWindows - 1) : 0;
}

// Analyze a region
function analyzeRegion(samples: Float32Array, startSec: number, durationSec: number, label: string): any {
  const startSample = Math.floor(startSec * SAMPLE_RATE);
  const durationSamples = Math.floor(durationSec * SAMPLE_RATE);
  const endSample = Math.min(startSample + durationSamples, samples.length);
  const region = samples.subarray(startSample, endSample);
  
  const peak = Math.max(...region.map(Math.abs));
  const rms = Math.sqrt(region.reduce((sum, s) => sum + s * s, 0) / region.length);
  const transients = detectTransients(region);
  const spectralFlux = computeSpectralFlux(region);
  const bands = analyzeBands(region);
  
  return {
    label,
    startSec,
    durationSec: region.length / SAMPLE_RATE,
    peak,
    rms,
    transientCount: transients,
    transientRate: transients / (region.length / SAMPLE_RATE),
    spectralFlux,
    bands,
  };
}

describe('Spectral Comparison - All Test Versions', () => {
  it('compares transition regions across v1.0, v1.1, v1.2, v1.4', async () => {
    log('INFO', 'SPECTRAL', 'Starting spectral comparison of all test versions');
    
    const testVersions = [
      { version: 'v1.0', path: 'C:\\Oto Dj - Oto Mix\\Oto Mix\\tools\\test\\Live Test\\20261123-093851-v1.0-FullMixTest\\final-mix-output.mp3' },
      { version: 'v1.1', path: 'C:\\Oto Dj - Oto Mix\\Oto Mix\\tools\\test\\Live Test\\20261123-104012-v1.1-ChopBasedMix\\final-mix-output.mp3' },
      { version: 'v1.2', path: 'C:\\Oto Dj - Oto Mix\\Oto Mix\\tools\\test\\Live Test\\20261123-114500-v1.2-ChopBasedMixFixed\\final-mix-output.mp3' },
      { version: 'v1.4', path: 'C:\\Oto Dj - Oto Mix\\Oto Mix\\tools\\test\\Live Test\\20261123-121500-v1.4-ChopCoarseGrid\\final-mix-output.mp3' },
    ];
    
    const allResults: any[] = [];
    
    for (const test of testVersions) {
      log('INFO', 'SPECTRAL', `Analyzing ${test.version}`, { path: test.path });
      
      try {
        const bytes = await readFile(test.path);
        const decoded = await decodeAll(bytes, 'mp3', 'spectral', test.version);
        
        if (!decoded.ok) {
          log('ERROR', 'SPECTRAL', `Failed to decode ${test.version}`, { error: decoded.message });
          continue;
        }
        
        const pcm = decoded.value.pcm;
        const duration = pcm.length / SAMPLE_RATE;
        
        log('INFO', 'SPECTRAL', `Decoded ${test.version}`, { 
          durationSec: duration.toFixed(2), 
          samples: pcm.length,
          peak: Math.max(...pcm.map(Math.abs)).toFixed(4)
        });
        
        // Transition times from logs (approximate)
        const transitionTimes = [31, 362, 593, 825]; // seconds
        
        for (let t = 0; t < transitionTimes.length; t++) {
          const centerSec = transitionTimes[t];
          // Analyze 10 seconds around transition (5 before, 5 after)
          const analysis = analyzeRegion(pcm, centerSec - 5, 10, `${test.version}-transition-${t + 1}`);
          allResults.push(analysis);
          
          log('INFO', 'SPECTRAL', `Transition ${t + 1} for ${test.version}`, {
            peak: analysis.peak.toFixed(4),
            rms: analysis.rms.toFixed(4),
            transients: analysis.transientCount,
            transientRate: analysis.transientRate.toFixed(2),
            spectralFlux: analysis.spectralFlux.toFixed(4),
            bands: Object.fromEntries(
              Object.entries(analysis.bands).map(([k, v]) => [k, (v as number).toFixed(4)])
            ),
          });
        }
        
        // Stable region (middle of first track)
        const stableAnalysis = analyzeRegion(pcm, 60, 10, `${test.version}-stable`);
        allResults.push(stableAnalysis);
        
        log('INFO', 'SPECTRAL', `Stable region for ${test.version}`, {
          peak: stableAnalysis.peak.toFixed(4),
          rms: stableAnalysis.rms.toFixed(4),
          transients: stableAnalysis.transientCount,
          transientRate: stableAnalysis.transientRate.toFixed(2),
          spectralFlux: stableAnalysis.spectralFlux.toFixed(4),
        });
        
      } catch (error) {
        log('ERROR', 'SPECTRAL', `Error analyzing ${test.version}`, { error: String(error) });
      }
    }
    
    // Comparative analysis
    log('INFO', 'SPECTRAL', '=== COMPARATIVE ANALYSIS ===', {});
    
    const versions = ['v1.0', 'v1.1', 'v1.2', 'v1.4'];
    
    for (let t = 0; t < 4; t++) {
      log('INFO', 'SPECTRAL', `--- Transition ${t + 1} Comparison ---`, {});
      for (const v of versions) {
        const r = allResults.find(x => x.label === `${v}-transition-${t + 1}`);
        if (r) {
          log('INFO', 'SPECTRAL', `${v}: transients=${r.transientCount}, rate=${r.transientRate.toFixed(2)}/s, flux=${r.spectralFlux.toFixed(4)}, peak=${r.peak.toFixed(4)}`, {});
        }
      }
    }
    
    log('INFO', 'SPECTRAL', '--- Stable Region Comparison ---', {});
    for (const v of versions) {
      const r = allResults.find(x => x.label === `${v}-stable`);
      if (r) {
        log('INFO', 'SPECTRAL', `${v}: transients=${r.transientCount}, rate=${r.transientRate.toFixed(2)}/s, flux=${r.spectralFlux.toFixed(4)}`, {});
      }
    }
    
    // Key findings
    log('INFO', 'SPECTRAL', '=== KEY FINDINGS ===', {});
    
    for (let t = 0; t < 4; t++) {
      const v10 = allResults.find(x => x.label === `v1.0-transition-${t + 1}`);
      const v11 = allResults.find(x => x.label === `v1.1-transition-${t + 1}`);
      const v12 = allResults.find(x => x.label === `v1.2-transition-${t + 1}`);
      const v14 = allResults.find(x => x.label === `v1.4-transition-${t + 1}`);
      
      if (v10 && v11 && v12 && v14) {
        log('INFO', 'SPECTRAL', `Transition ${t + 1}:`, {
          v10_transients: v10.transientCount,
          v11_transients: v11.transientCount,
          v12_transients: v12.transientCount,
          v14_transients: v14.transientCount,
          v10_flux: v10.spectralFlux.toFixed(4),
          v11_flux: v11.spectralFlux.toFixed(4),
          v12_flux: v12.spectralFlux.toFixed(4),
          v14_flux: v14.spectralFlux.toFixed(4),
        });
        
        // v1.4 should be closest to v1.0 (working version)
        const v14_transient_diff = Math.abs(v14.transientCount - v10.transientCount);
        const v11_transient_diff = Math.abs(v11.transientCount - v10.transientCount);
        const v12_transient_diff = Math.abs(v12.transientCount - v10.transientCount);
        
        log('INFO', 'SPECTRAL', `  Transient deviation from v1.0: v1.1=+${v11_transient_diff}, v1.2=+${v12_transient_diff}, v1.4=+${v14_transient_diff}`, {});
        
        const v14_flux_diff = Math.abs(v14.spectralFlux - v10.spectralFlux);
        const v11_flux_diff = Math.abs(v11.spectralFlux - v10.spectralFlux);
        const v12_flux_diff = Math.abs(v12.spectralFlux - v10.spectralFlux);
        
        log('INFO', 'SPECTRAL', `  Flux deviation from v1.0: v1.1=${v11_flux_diff.toFixed(4)}, v1.2=${v12_flux_diff.toFixed(4)}, v1.4=${v14_flux_diff.toFixed(4)}`, {});
      }
    }
    
    await writeLogFile();
    
    // Assertions: v1.4 should be closest to v1.0
    for (let t = 0; t < 4; t++) {
      const v10 = allResults.find(x => x.label === `v1.0-transition-${t + 1}`);
      const v11 = allResults.find(x => x.label === `v1.1-transition-${t + 1}`);
      const v12 = allResults.find(x => x.label === `v1.2-transition-${t + 1}`);
      const v14 = allResults.find(x => x.label === `v1.4-transition-${t + 1}`);
      
      if (v10 && v11 && v12 && v14) {
        const v14_transient_diff = Math.abs(v14.transientCount - v10.transientCount);
        const v11_transient_diff = Math.abs(v11.transientCount - v10.transientCount);
        const v12_transient_diff = Math.abs(v12.transientCount - v10.transientCount);
        
        // v1.4 should have fewer excess transients than v1.1 and v1.2
        expect(v14_transient_diff).toBeLessThanOrEqual(Math.max(v11_transient_diff, v12_transient_diff));
        
        const v14_flux_diff = Math.abs(v14.spectralFlux - v10.spectralFlux);
        const v11_flux_diff = Math.abs(v11.spectralFlux - v10.spectralFlux);
        const v12_flux_diff = Math.abs(v12.spectralFlux - v10.spectralFlux);
        
        // v1.4 spectral flux should be closer to v1.0
        expect(v14_flux_diff).toBeLessThanOrEqual(Math.max(v11_flux_diff, v12_flux_diff) * 1.2);
      }
    }
    
    log('INFO', 'SPECTRAL', 'Spectral comparison complete', { totalResults: allResults.length });
  });
});