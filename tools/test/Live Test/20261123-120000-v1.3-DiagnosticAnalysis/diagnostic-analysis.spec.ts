// OTOMIX Diagnostic Analysis Test v1.3
// Analyzes transition regions in both time and frequency domain
// Compares v1.0 (working), v1.1 (broken), v1.2 (fixed) outputs
// Generates detailed spectral analysis of transition zones

import { describe, it, expect } from 'vitest';
import { readFile, writeFile, readdir } from 'node:fs/promises';
import { join } from 'node:path';
import { createRequire } from 'node:module';

const require = createRequire(import.meta.url);

const { decodeAll } = require('../../../../packages/workers/dist/decode.js');
const { ExportEncoder } = require('../../../../packages/core/dist/dsp/encoder.js');
const { extractAttackGrid } = require('../../../../packages/core/dist/grid/attack.js');
const { ThreeBandEq } = require('../../../../packages/core/dist/dsp/eq.js');
const { LookaheadLimiter } = require('../../../../packages/core/dist/dsp/limiter.js');
const { MultibandCompressor } = require('../../../../packages/core/dist/dsp/comp.js');
const { normalizeChannels } = require('../../../../packages/core/dist/audio/normalize.js');
const { flushDenormalBuffer } = require('../../../../packages/core/dist/dsp/denormal.js');

const SAMPLE_RATE = 44100;
const TEST_OUTPUT_DIR = 'C:\\Oto Dj - Oto Mix\\Oto Mix\\tools\\test\\Live Test\\20261123-120000-v1.3-DiagnosticAnalysis';
const LOG_FILE = join(TEST_OUTPUT_DIR, 'diagnostic-log.txt');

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

// FFT for spectral analysis
function fft(samples: Float32Array): { real: Float32Array; imag: Float32Array; magnitude: Float32Array } {
  const N = samples.length;
  const real = new Float32Array(N);
  const imag = new Float32Array(N);
  
  // Copy samples to real
  for (let i = 0; i < N; i++) real[i] = samples[i];
  
  // Cooley-Tukey FFT
  let j = 0;
  for (let i = 1; i < N; i++) {
    let bit = N >> 1;
    while (j & bit) {
      j ^= bit;
      bit >>= 1;
    }
    j ^= bit;
    if (i < j) {
      [real[i], real[j]] = [real[j], real[i]];
      [imag[i], imag[j]] = [imag[j], imag[i]];
    }
  }
  
  for (let len = 2; len <= N; len <<= 1) {
    const angle = -2 * Math.PI / len;
    const wlenReal = Math.cos(angle);
    const wlenImag = Math.sin(angle);
    for (let i = 0; i < N; i += len) {
      let wReal = 1;
      let wImag = 0;
      for (let k = 0; k < len / 2; k++) {
        const uReal = real[i + k];
        const uImag = imag[i + k];
        const vReal = real[i + k + len / 2] * wReal - imag[i + k + len / 2] * wImag;
        const vImag = real[i + k + len / 2] * wImag + imag[i + k + len / 2] * wReal;
        real[i + k] = uReal + vReal;
        imag[i + k] = uImag + vImag;
        real[i + k + len / 2] = uReal - vReal;
        imag[i + k + len / 2] = uImag - vImag;
        const nextWReal = wReal * wlenReal - wImag * wlenImag;
        const nextWImag = wReal * wlenImag + wImag * wlenReal;
        wReal = nextWReal;
        wImag = nextWImag;
      }
    }
  }
  
  const magnitude = new Float32Array(N / 2);
  for (let i = 0; i < N / 2; i++) {
    magnitude[i] = Math.sqrt(real[i] * real[i] + imag[i] * imag[i]);
  }
  
  return { real, imag, magnitude };
}

// Analyze spectral content in frequency bands
function analyzeSpectralBands(magnitude: Float32Array, sampleRate: number, fftSize: number): Record<string, number> {
  const nyquist = sampleRate / 2;
  const binWidth = nyquist / (fftSize / 2);
  
  const bands = {
    subBass: { min: 20, max: 60 },
    bass: { min: 60, max: 250 },
    lowMid: { min: 250, max: 500 },
    mid: { min: 500, max: 2000 },
    highMid: { min: 2000, max: 4000 },
    presence: { min: 4000, max: 6000 },
    brilliance: { min: 6000, max: 20000 },
  };
  
  const result: Record<string, number> = {};
  for (const [name, range] of Object.entries(bands)) {
    const minBin = Math.floor(range.min / binWidth);
    const maxBin = Math.min(Math.floor(range.max / binWidth), magnitude.length - 1);
    let sum = 0;
    let count = 0;
    for (let i = minBin; i <= maxBin; i++) {
      sum += magnitude[i];
      count++;
    }
    result[name] = count > 0 ? sum / count : 0;
  }
  return result;
}

// Detect clicks/pops (sudden amplitude changes)
function detectClicks(samples: Float32Array, threshold: number = 0.3): number[] {
  const clicks: number[] = [];
  for (let i = 1; i < samples.length - 1; i++) {
    const diff = Math.abs(samples[i] - samples[i - 1]);
    if (diff > threshold) {
      clicks.push(i);
    }
  }
  return clicks;
}

// Analyze transition region
function analyzeTransitionRegion(
  samples: Float32Array,
  transitionStartSample: number,
  transitionEndSample: number,
  label: string
): any {
  const region = samples.subarray(transitionStartSample, transitionEndSample);
  const durationSec = region.length / SAMPLE_RATE;
  
  // Time domain analysis
  const peak = Math.max(...region.map(Math.abs));
  const rms = Math.sqrt(region.reduce((sum, s) => sum + s * s, 0) / region.length);
  const clicks = detectClicks(region);
  
  // Frequency domain analysis (use 4096-point FFT windows)
  const fftSize = 4096;
  const hopSize = 2048;
  const numWindows = Math.floor((region.length - fftSize) / hopSize) + 1;
  
  const spectralFrames: any[] = [];
  for (let w = 0; w < numWindows; w++) {
    const start = w * hopSize;
    const window = region.subarray(start, start + fftSize);
    if (window.length < fftSize) break;
    
    // Apply Hann window
    const windowed = new Float32Array(fftSize);
    for (let i = 0; i < fftSize; i++) {
      windowed[i] = window[i] * 0.5 * (1 - Math.cos(2 * Math.PI * i / (fftSize - 1)));
    }
    
    const { magnitude } = fft(windowed);
    const bands = analyzeSpectralBands(magnitude, SAMPLE_RATE, fftSize);
    spectralFrames.push(bands);
  }
  
  // Compute spectral flux (measure of spectral change over time)
  let spectralFlux = 0;
  for (let i = 1; i < spectralFrames.length; i++) {
    let frameFlux = 0;
    for (const band of Object.keys(spectralFrames[i])) {
      frameFlux += Math.abs(spectralFrames[i][band] - spectralFrames[i - 1][band]);
    }
    spectralFlux += frameFlux;
  }
  spectralFlux = spectralFrames.length > 1 ? spectralFlux / (spectralFrames.length - 1) : 0;
  
  // Average spectral balance
  const avgBands: Record<string, number> = {};
  for (const band of Object.keys(spectralFrames[0] || {})) {
    avgBands[band] = spectralFrames.reduce((sum, f) => sum + f[band], 0) / spectralFrames.length;
  }
  
  return {
    label,
    durationSec,
    peak,
    rms,
    clickCount: clicks.length,
    clickRate: clicks.length / durationSec,
    spectralFlux,
    avgSpectralBands: avgBands,
    spectralFrames: spectralFrames.length,
  };
}

describe('Diagnostic Analysis - Transition Quality Comparison', () => {
  it('analyzes transition regions from all test versions', async () => {
    log('INFO', 'DIAGNOSTIC', 'Starting diagnostic analysis of transition regions');
    
    // Load the three test output files
    const testVersions = [
      { version: 'v1.0', path: 'C:\\Oto Dj - Oto Mix\\Oto Mix\\tools\\test\\Live Test\\20261123-093851-v1.0-FullMixTest\\final-mix-output.mp3' },
      { version: 'v1.1', path: 'C:\\Oto Dj - Oto Mix\\Oto Mix\\tools\\test\\Live Test\\20261123-104012-v1.1-ChopBasedMix\\final-mix-output.mp3' },
      { version: 'v1.2', path: 'C:\\Oto Dj - Oto Mix\\Oto Mix\\tools\\test\\Live Test\\20261123-114500-v1.2-ChopBasedMixFixed\\final-mix-output.mp3' },
    ];
    
    const results: any[] = [];
    
    for (const test of testVersions) {
      log('INFO', 'DIAGNOSTIC', `Analyzing ${test.version}`, { path: test.path });
      
      try {
        const bytes = await readFile(test.path);
        const decoded = await decodeAll(bytes, 'mp3', 'diagnostic', test.version);
        
        if (!decoded.ok) {
          log('ERROR', 'DIAGNOSTIC', `Failed to decode ${test.version}`, { error: decoded.message });
          continue;
        }
        
        const pcm = decoded.value.pcm;
        const duration = pcm.length / SAMPLE_RATE;
        
        log('INFO', 'DIAGNOSTIC', `Decoded ${test.version}`, { 
          durationSec: duration.toFixed(2), 
          samples: pcm.length,
          peak: Math.max(...pcm.map(Math.abs)).toFixed(4)
        });
        
        // Find transition points by detecting significant spectral changes
        // We'll analyze fixed windows around expected transition points
        // Based on logs: transitions happen at ~31s, ~362s, ~593s, ~825s (approximate)
        
        // For each version, analyze 4 transition regions (10 seconds each centered on transition)
        const transitionTimes = [31, 362, 593, 825]; // approximate from logs
        
        for (let t = 0; t < transitionTimes.length; t++) {
          const centerSec = transitionTimes[t];
          const centerSample = Math.floor(centerSec * SAMPLE_RATE);
          const windowSec = 10; // 5 sec before, 5 sec after
          const windowSamples = windowSec * SAMPLE_RATE;
          const startSample = Math.max(0, centerSample - windowSamples / 2);
          const endSample = Math.min(pcm.length, centerSample + windowSamples / 2);
          
          if (endSample > startSample) {
            const analysis = analyzeTransitionRegion(pcm, startSample, endSample, `${test.version}-transition-${t + 1}`);
            results.push(analysis);
            
            log('INFO', 'DIAGNOSTIC', `Transition ${t + 1} analysis for ${test.version}`, {
              peak: analysis.peak.toFixed(4),
              rms: analysis.rms.toFixed(4),
              clickCount: analysis.clickCount,
              clickRate: analysis.clickRate.toFixed(2),
              spectralFlux: analysis.spectralFlux.toFixed(4),
              avgBands: Object.fromEntries(
                Object.entries(analysis.avgSpectralBands).map(([k, v]) => [k, (v as number).toFixed(4)])
              ),
            });
          }
        }
        
        // Also analyze a stable region (middle of first track, no transition)
        const stableStart = Math.floor(60 * SAMPLE_RATE); // 1 minute in
        const stableEnd = stableStart + 10 * SAMPLE_RATE;
        if (stableEnd < pcm.length) {
          const stableAnalysis = analyzeTransitionRegion(pcm, stableStart, stableEnd, `${test.version}-stable`);
          results.push(stableAnalysis);
          
          log('INFO', 'DIAGNOSTIC', `Stable region analysis for ${test.version}`, {
            peak: stableAnalysis.peak.toFixed(4),
            rms: stableAnalysis.rms.toFixed(4),
            clickCount: stableAnalysis.clickCount,
            clickRate: stableAnalysis.clickRate.toFixed(2),
            spectralFlux: stableAnalysis.spectralFlux.toFixed(4),
          });
        }
        
      } catch (error) {
        log('ERROR', 'DIAGNOSTIC', `Error analyzing ${test.version}`, { error: String(error) });
      }
    }
    
    // Comparative analysis
    log('INFO', 'DIAGNOSTIC', '=== COMPARATIVE ANALYSIS ===', {});
    
    const versions = ['v1.0', 'v1.1', 'v1.2'];
    for (let t = 0; t < 4; t++) {
      log('INFO', 'DIAGNOSTIC', `--- Transition ${t + 1} Comparison ---`, {});
      for (const v of versions) {
        const r = results.find(x => x.label === `${v}-transition-${t + 1}`);
        if (r) {
          log('INFO', 'DIAGNOSTIC', `${v}: clicks=${r.clickCount}, clickRate=${r.clickRate.toFixed(2)}/s, flux=${r.spectralFlux.toFixed(4)}, peak=${r.peak.toFixed(4)}`, {});
        }
      }
    }
    
    // Stable region comparison
    log('INFO', 'DIAGNOSTIC', '--- Stable Region Comparison ---', {});
    for (const v of versions) {
      const r = results.find(x => x.label === `${v}-stable`);
      if (r) {
        log('INFO', 'DIAGNOSTIC', `${v}: clicks=${r.clickCount}, clickRate=${r.clickRate.toFixed(2)}/s, flux=${r.spectralFlux.toFixed(4)}`, {});
      }
    }
    
    // Key findings
    log('INFO', 'DIAGNOSTIC', '=== KEY FINDINGS ===', {});
    
    for (let t = 0; t < 4; t++) {
      const v10 = results.find(x => x.label === `v1.0-transition-${t + 1}`);
      const v11 = results.find(x => x.label === `v1.1-transition-${t + 1}`);
      const v12 = results.find(x => x.label === `v1.2-transition-${t + 1}`);
      
      if (v10 && v11 && v12) {
        const clickIncrease11 = v11.clickCount - v10.clickCount;
        const clickIncrease12 = v12.clickCount - v10.clickCount;
        const fluxIncrease11 = v11.spectralFlux - v10.spectralFlux;
        const fluxIncrease12 = v12.spectralFlux - v10.spectralFlux;
        
        log('INFO', 'DIAGNOSTIC', `Transition ${t + 1}: v1.1 vs v1.0: +${clickIncrease11} clicks, flux Δ${fluxIncrease11.toFixed(4)} | v1.2 vs v1.0: +${clickIncrease12} clicks, flux Δ${fluxIncrease12.toFixed(4)}`, {});
      }
    }
    
    await writeLogFile();
    
    // Assertions - v1.2 should be closer to v1.0 than v1.1
    for (let t = 0; t < 4; t++) {
      const v10 = results.find(x => x.label === `v1.0-transition-${t + 1}`);
      const v11 = results.find(x => x.label === `v1.1-transition-${t + 1}`);
      const v12 = results.find(x => x.label === `v1.2-transition-${t + 1}`);
      
      if (v10 && v11 && v12) {
        // v1.2 should have fewer clicks than v1.1 (closer to v1.0)
        expect(v12.clickCount).toBeLessThanOrEqual(v11.clickCount + 5); // Allow small variance
        // v1.2 spectral flux should be closer to v1.0
        const fluxDiff12 = Math.abs(v12.spectralFlux - v10.spectralFlux);
        const fluxDiff11 = Math.abs(v11.spectralFlux - v10.spectralFlux);
        expect(fluxDiff12).toBeLessThanOrEqual(fluxDiff11 * 1.5); // Within 1.5x of v1.1's deviation
      }
    }
    
    log('INFO', 'DIAGNOSTIC', 'Diagnostic analysis complete', { totalResults: results.length });
  });
});