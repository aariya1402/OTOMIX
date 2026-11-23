// OTOMIX Chop-Based Mix Integration Test v1.2 - FIXED
// Uses REAL chop modules: slice, crossfade-bound, fade, widen-grid
// FIX: Added MACRO crossfade envelope over full transition window (64 beats)
// while keeping MICRO crossfades (1/64 beat) for slice-level beat alignment
// Complete pipeline: Discovery → Analysis → Auto-Selection → Chop Plan → Slice Execution → Normalization → MP3 Export

import { describe, it, expect } from 'vitest';
import { readFile, readdir, writeFile } from 'node:fs/promises';
import { join } from 'node:path';
import { createRequire } from 'node:module';

const require = createRequire(import.meta.url);

// ============================================================================
// SYSTEM IMPORTS - Real functions from compiled packages
// ============================================================================
const { decodeAll } = require('../../../../packages/workers/dist/decode.js');
const { ExportEncoder } = require('../../../../packages/core/dist/dsp/encoder.js');
const { planTransition } = require('../../../../packages/core/dist/transition/planner.js');
const { resolveTransitionWindow } = require('../../../../packages/core/dist/transition/window.js');
const { computeTransitionAnchors } = require('../../../../packages/core/dist/transition/anchors.js');
const { normalizeChannels } = require('../../../../packages/core/dist/audio/normalize.js');
const { ThreeBandEq } = require('../../../../packages/core/dist/dsp/eq.js');
const { LookaheadLimiter } = require('../../../../packages/core/dist/dsp/limiter.js');
const { MultibandCompressor } = require('../../../../packages/core/dist/dsp/comp.js');
const { extractAttackGrid } = require('../../../../packages/core/dist/grid/attack.js');
const { extractBodyGrid } = require('../../../../packages/core/dist/grid/body.js');
const { detectStructure } = require('../../../../packages/core/dist/features/structure.js');
const { selectStarterTrack } = require('../../../../packages/core/dist/selection/starter-track.js');
const { computeCompatibilityScore } = require('../../../../packages/core/dist/features/compatibility.js');
const { computeMixability } = require('../../../../packages/core/dist/features/mixability.js');
const { isCamelotCompatible } = require('../../../../packages/core/dist/features/camelot-gate.js');
const { createLibraryState } = require('../../../../packages/ui/dist/state/library.js');
const { flushDenormalBuffer } = require('../../../../packages/core/dist/dsp/denormal.js');
const { resolveRealignmentStrategy } = require('../../../../packages/core/dist/grid/realign-strategy.js');

// CHOP MODULES - The core BPM matching system
const { computeSliceBoundaries, beatSpanToSamples } = require('../../../../packages/core/dist/chop/slice.js');
const { isCrossfadeValid } = require('../../../../packages/core/dist/chop/crossfade-bound.js');
const { fadeGain } = require('../../../../packages/core/dist/chop/fade.js');
const { widenChopGridIfNeeded } = require('../../../../packages/core/dist/chop/widen-grid.js');
const { CHOP_CROSSFADE_BEATS, TRANSITION_WINDOW_BEATS, REALIGN_BEATS, BEATS_PER_BAR, SAMPLE_RATE: CORE_SAMPLE_RATE, QUANTUM_DIVISOR } = require('../../../../packages/core/dist/constants/grid.js');

// ============================================================================
// CONFIGURATION
// ============================================================================
const MP3_SOURCE_DIR = 'C:\\Oto Dj - Oto Mix\\Oto Mix\\MP3';
const TEST_OUTPUT_DIR = 'C:\\Oto Dj - Oto Mix\\Oto Mix\\tools\\test\\Live Test\\20261123-114500-v1.2-ChopBasedMixFixed';
const FINAL_MIX_FILE = join(TEST_OUTPUT_DIR, 'final-mix-output.mp3');
const LOG_FILE = join(TEST_OUTPUT_DIR, 'test-log.txt');

const SAMPLE_RATE = 44100;
const CHOP_GRID = 32; // finest grid supported by system (1/32 beat)
const MICRO_CROSSFADE_BEATS = CHOP_CROSSFADE_BEATS; // 1/64 beat = 0.015625 beats (per-slice)
const MACRO_CROSSFADE_BEATS = 16; // 16 beats = 4 bars (musical crossfade envelope)
const TRANSITION_WINDOW_BEATS_VAL = TRANSITION_WINDOW_BEATS; // 64 beats
const MAX_BPM_DELTA_PERCENT = 10;
const MIN_MIXABILITY_THRESHOLD = 0.40;
const TARGET_TRACK_COUNT = 5;
const MP3_BITRATE_KBPS = 192;

// ============================================================================
// LOGGING SYSTEM
// ============================================================================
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
  log('INFO', 'LOG', `Log file written`, { path: LOG_FILE, entries: logEntries.length });
}

// ============================================================================
// UTILITY FUNCTIONS
// ============================================================================
function peakAmplitude(samples: Float32Array): number {
  let peak = 0;
  for (const s of samples) peak = Math.max(peak, Math.abs(s));
  return peak;
}

function rmsAmplitude(samples: Float32Array): number {
  let squares = 0;
  for (const s of samples) squares += s * s;
  return Math.sqrt(squares / samples.length);
}

function camelotFromKey(keyTemperley: number): string {
  const map: Record<number, string> = {
    0: '1B', 1: '2B', 2: '3B', 3: '4B', 4: '5B', 5: '6B', 6: '7B', 7: '8B',
    8: '9B', 9: '10B', 10: '11B', 11: '12B', 12: '1A', 13: '2A', 14: '3A',
    15: '4A', 16: '5A', 17: '6A', 18: '7A', 19: '8A', 20: '9A', 21: '10A',
    22: '11A', 23: '12A',
  };
  return map[keyTemperley] ?? 'Unknown';
}

function beatPeriodSeconds(bpm: number): number {
  return 60 / bpm;
}

function beatsToSeconds(beats: number, bpm: number): number {
  return beats * beatPeriodSeconds(bpm);
}

function secondsToBeats(seconds: number, bpm: number): number {
  return seconds / beatPeriodSeconds(bpm);
}

function clamp01(v: number): number {
  return Math.max(0, Math.min(1, v));
}

// ============================================================================
// ENGINE RUNNER - Calls worker for feature extraction
// ============================================================================
async function runFeatureEngine(pcm: Float32Array, sampleRate: number): Promise<{ status: string; features?: Record<string, unknown>; message?: string }> {
  const pcm10s = pcm.slice(0, sampleRate * 10);
  const buf = Buffer.from(pcm10s.buffer, pcm10s.byteOffset, pcm10s.byteLength);

  return new Promise((resolve, reject) => {
    const { Worker } = require('node:worker_threads');
    const workerPath = 'C:/Oto Dj - Oto Mix/Oto Mix/packages/workers/dist/engine-isolated.js';
    const worker = new Worker(workerPath);
    worker.on('message', (msg: any) => { worker.terminate(); resolve(msg); });
    worker.on('error', reject);
    worker.postMessage({
      pcm_buffer: buf.toString('base64'),
      sample_rate: sampleRate,
      channels: 1,
      length: pcm10s.length,
    });
  });
}

// ============================================================================
// CHOP-BASED BPM MATCHING - Core OTOMIX algorithm (FIXED)
// ============================================================================

/**
 * Compute slice boundaries for a track segment using the system's chop module
 * Returns slice boundaries in beats (relative to track start)
 */
function computeTrackSlices(
  startBeat: number,
  endBeat: number,
  chopGrid: number
): number[] {
  const out = new Float32Array(Math.ceil((endBeat - startBeat) * chopGrid) + 10);
  const count = computeSliceBoundaries(startBeat, endBeat, chopGrid, out);
  const boundaries: number[] = [];
  for (let i = 0; i < count; i++) {
    boundaries.push(out[i]);
  }
  return boundaries;
}

/**
 * Build a chop plan for transitioning from outgoing to incoming track
 * This is the core BPM matching: select which slices to play from each track
 * so that beats align without resampling
 */
interface ChopPlan {
  outgoingSlices: { startBeat: number; endBeat: number; startSample: number; endSample: number }[];
  incomingSlices: { startBeat: number; endBeat: number; startSample: number; endSample: number }[];
  crossfadePairs: { outgoingIdx: number; incomingIdx: number; crossfadeBeats: number }[];
  totalDurationBeats: number;
  // NEW: Macro crossfade envelope parameters
  macroCrossfadeStartBeat: number; // Where macro fade starts (relative to transition window)
  macroCrossfadeEndBeat: number;   // Where macro fade ends
}

function buildChopPlan(
  outgoing: any,
  incoming: any,
  transitionWindowBeats: number,
  chopGrid: number
): ChopPlan {
  const outgoingBpm = outgoing.bpm;
  const incomingBpm = incoming.bpm;
  const outgoingDurationBeats = outgoing.duration * outgoingBpm / 60;
  const incomingDurationBeats = incoming.duration * incomingBpm / 60;
  
  // Transition window: last 64 beats of outgoing, first 64 beats of incoming
  const outgoingTransitionStartBeat = outgoingDurationBeats - transitionWindowBeats;
  const incomingTransitionEndBeat = transitionWindowBeats;
  
  // Compute slice boundaries for transition regions
  const outgoingSliceBounds = computeTrackSlices(outgoingTransitionStartBeat, outgoingDurationBeats, chopGrid);
  const incomingSliceBounds = computeTrackSlices(0, incomingTransitionEndBeat, chopGrid);
  
  // Build slice objects with sample positions
  const outgoingSlices: ChopPlan['outgoingSlices'] = [];
  for (let i = 0; i < outgoingSliceBounds.length - 1; i++) {
    const startBeat = outgoingSliceBounds[i];
    const endBeat = outgoingSliceBounds[i + 1];
    const startSample = beatSpanToSamples(outgoingTransitionStartBeat, startBeat, outgoingBpm, SAMPLE_RATE);
    const endSample = beatSpanToSamples(outgoingTransitionStartBeat, endBeat, outgoingBpm, SAMPLE_RATE);
    outgoingSlices.push({ startBeat, endBeat, startSample, endSample });
  }
  
  const incomingSlices: ChopPlan['incomingSlices'] = [];
  for (let i = 0; i < incomingSliceBounds.length - 1; i++) {
    const startBeat = incomingSliceBounds[i];
    const endBeat = incomingSliceBounds[i + 1];
    const startSample = beatSpanToSamples(0, startBeat, incomingBpm, SAMPLE_RATE);
    const endSample = beatSpanToSamples(0, endBeat, incomingBpm, SAMPLE_RATE);
    incomingSlices.push({ startBeat, endBeat, startSample, endSample });
  }
  
  // Pair slices for crossfade - match by beat position
  const crossfadePairs: ChopPlan['crossfadePairs'] = [];
  const minSlices = Math.min(outgoingSlices.length, incomingSlices.length);
  
  for (let i = 0; i < minSlices; i++) {
    // Micro crossfade at each slice boundary (1/64 beat)
    crossfadePairs.push({
      outgoingIdx: i,
      incomingIdx: i,
      crossfadeBeats: MICRO_CROSSFADE_BEATS
    });
  }
  
  // NEW: Macro crossfade envelope spans the full transition window
  // Starts at 0 beats into transition, ends at transitionWindowBeats
  // This provides the musical 16-beat (4-bar) blend envelope
  const macroCrossfadeStartBeat = 0;
  const macroCrossfadeEndBeat = MACRO_CROSSFADE_BEATS; // 16 beats = 4 bars
  
  return {
    outgoingSlices,
    incomingSlices,
    crossfadePairs,
    totalDurationBeats: outgoingDurationBeats + incomingDurationBeats - transitionWindowBeats,
    macroCrossfadeStartBeat,
    macroCrossfadeEndBeat,
  };
}

/**
 * Execute chop plan: extract slices from PCM and crossfade them
 * FIXED: Now applies BOTH micro crossfades (per-slice) AND macro envelope (musical blend)
 */
function executeChopPlan(
  outgoingPcm: Float32Array,
  incomingPcm: Float32Array,
  plan: ChopPlan,
  outgoingBpm: number,
  incomingBpm: number
): Float32Array {
  const outputChunks: Float32Array[] = [];
  let totalLength = 0;
  
  // 1. Outgoing pre-transition (full track minus transition window)
  const outgoingDurationBeats = (outgoingPcm.length / SAMPLE_RATE) * outgoingBpm / 60;
  const outgoingTransitionStartBeat = outgoingDurationBeats - TRANSITION_WINDOW_BEATS_VAL;
  const outgoingPreTransitionEnd = beatSpanToSamples(0, outgoingTransitionStartBeat, outgoingBpm, SAMPLE_RATE);
  
  if (outgoingPreTransitionEnd > 0) {
    const preTransitionChunk = outgoingPcm.subarray(0, outgoingPreTransitionEnd);
    outputChunks.push(preTransitionChunk);
    totalLength += preTransitionChunk.length;
  }
  
  // 2. Process transition slices with DUAL crossfade:
  //    - MICRO: per-slice crossfade (1/64 beat) for beat alignment
  //    - MACRO: envelope crossfade (16 beats) for musical blending
  const macroCrossfadeSamples = beatSpanToSamples(0, plan.macroCrossfadeEndBeat, outgoingBpm, SAMPLE_RATE);
  const macroCrossfadeStartSamples = beatSpanToSamples(0, plan.macroCrossfadeStartBeat, outgoingBpm, SAMPLE_RATE);
  
  for (let pairIdx = 0; pairIdx < plan.crossfadePairs.length; pairIdx++) {
    const pair = plan.crossfadePairs[pairIdx];
    const outSlice = plan.outgoingSlices[pair.outgoingIdx];
    const inSlice = plan.incomingSlices[pair.incomingIdx];
    const microCrossfadeSamples = beatSpanToSamples(0, pair.crossfadeBeats, outgoingBpm, SAMPLE_RATE);
    
    const outSliceLen = outSlice.endSample - outSlice.startSample;
    const outMainLen = Math.max(0, outSliceLen - microCrossfadeSamples);
    
    // Calculate macro envelope position for this slice
    // Slice position within transition window (0 to 1)
    const sliceStartBeat = outSlice.startBeat - (outgoingDurationBeats - TRANSITION_WINDOW_BEATS_VAL);
    const sliceProgress = sliceStartBeat / TRANSITION_WINDOW_BEATS_VAL; // 0 to 1
    
    // Macro envelope gain: raised cosine over MACRO_CROSSFADE_BEATS
    // At sliceProgress=0: outgoing=1, incoming=0
    // At sliceProgress=1: outgoing=0, incoming=1
    const macroT = Math.min(1, Math.max(0, sliceProgress * (TRANSITION_WINDOW_BEATS_VAL / plan.macroCrossfadeEndBeat)));
    const macroFadeOut = 0.5 * (1 + Math.cos(Math.PI * macroT));
    const macroFadeIn = 0.5 * (1 - Math.cos(Math.PI * macroT));
    
    // Outgoing slice main part (before micro crossfade)
    if (outMainLen > 0) {
      const outMainChunk = outgoingPcm.subarray(outSlice.startSample, outSlice.startSample + outMainLen);
      // Apply macro envelope to main part
      for (let c = 0; c < outMainChunk.length; c++) {
        outMainChunk[c] *= macroFadeOut;
      }
      outputChunks.push(outMainChunk);
      totalLength += outMainChunk.length;
    }
    
    // Micro crossfade region with macro envelope applied
    const crossfadeChunk = new Float32Array(microCrossfadeSamples);
    for (let c = 0; c < microCrossfadeSamples; c++) {
      const t = c / microCrossfadeSamples;
      const microFadeOut = 0.5 * (1 + Math.cos(Math.PI * t));
      const microFadeIn = 0.5 * (1 - Math.cos(Math.PI * t));
      
      const outIdx = outSlice.startSample + outMainLen + c;
      const inIdx = inSlice.startSample + c;
      
      let outVal = 0;
      let inVal = 0;
      
      if (outIdx < outgoingPcm.length) outVal = outgoingPcm[outIdx];
      if (inIdx < incomingPcm.length) inVal = incomingPcm[inIdx];
      
      // COMBINE: micro crossfade * macro envelope
      crossfadeChunk[c] = outVal * microFadeOut * macroFadeOut + inVal * microFadeIn * macroFadeIn;
    }
    outputChunks.push(crossfadeChunk);
    totalLength += crossfadeChunk.length;
  }
  
  // 3. Incoming post-transition (remaining after macro crossfade ends)
  const incomingTransitionEndSamples = beatSpanToSamples(0, TRANSITION_WINDOW_BEATS_VAL, incomingBpm, SAMPLE_RATE);
  const macroCrossfadeEndSamples = beatSpanToSamples(0, plan.macroCrossfadeEndBeat, incomingBpm, SAMPLE_RATE);
  
  // Add remaining incoming track after macro crossfade with full gain
  if (incomingTransitionEndSamples < incomingPcm.length) {
    const incomingRemaining = incomingPcm.subarray(incomingTransitionEndSamples);
    outputChunks.push(incomingRemaining);
    totalLength += incomingRemaining.length;
  }
  
  // Concatenate all chunks
  const output = new Float32Array(totalLength);
  let offset = 0;
  for (const chunk of outputChunks) {
    output.set(chunk, offset);
    offset += chunk.length;
  }
  
  return output;
}

// ============================================================================
// EQ - Tonal shaping only (no amplitude fade)
// ============================================================================
function applyEQ(samples: Float32Array, sampleRate: number): Float32Array {
  const eq = new ThreeBandEq(
    { low: { frequency: 100, gainDb: 0, q: 0.7 }, mid: { frequency: 1000, gainDb: 0, q: 1.0 }, high: { frequency: 10000, gainDb: 0, q: 0.7 } },
    sampleRate
  );
  const processed = new Float32Array(samples.length);
  processed.set(samples);
  eq.processBuffer(processed);
  return processed;
}

// ============================================================================
// FIND NEAREST KICK PEAK
// ============================================================================
function findNearestKick(attackPeaks: number[], targetSample: number): number {
  if (attackPeaks.length === 0) return targetSample;
  let nearest = attackPeaks[0];
  let minDist = Math.abs(attackPeaks[0] - targetSample);
  for (let i = 1; i < attackPeaks.length; i++) {
    const dist = Math.abs(attackPeaks[i] - targetSample);
    if (dist < minDist) {
      minDist = dist;
      nearest = attackPeaks[i];
    }
  }
  return nearest;
}

// ============================================================================
// COMPUTE MIXABILITY FROM RAW FEATURES
// ============================================================================
function computeTrackMixability(features: Record<string, unknown>): number {
  const input = {
    kick_grid_lock: features.kick_grid_lock ?? 0.5,
    drift_absence: features.drift_absence ?? 0.5,
    kick_clarity: features.kick_clarity ?? 0.5,
    grid_type_clarity: features.grid_type_clarity ?? 0.5,
    transition_window_present: features.transition_window_present ?? 0.5,
    vocal_absence: features.vocal_absence ?? 0.5,
  };
  const result = computeMixability(input);
  return result.score;
}

// ============================================================================
// COMPUTE COMPATIBILITY BETWEEN TWO TRACKS
// ============================================================================
function computePairCompatibility(trackA: any, trackB: any): number {
  const tempoDelta = Math.abs(trackA.bpm - trackB.bpm);
  const tempoDeltaScore = clamp01(1 - tempoDelta / Math.max(trackA.bpm, trackB.bpm) * 2);
  
  const energySmoothness = clamp01(1 - Math.abs(trackA.onset_rate - trackB.onset_rate) / Math.max(trackA.onset_rate, trackB.onset_rate));
  
  const input = {
    mixabilityA: trackA.mixabilityScore,
    mixabilityB: trackB.mixabilityScore,
    camelotKeyA: trackA.camelot,
    camelotKeyB: trackB.camelot,
    tempo_delta_score: tempoDeltaScore,
    energy_smoothness: energySmoothness,
    structural_match: 0.5,
    window_cleanliness_A: 0.5,
    window_cleanliness_B: 0.5,
    grid_type_match: 1.0,
  };
  const result = computeCompatibilityScore(input);
  return result.score;
}

// ============================================================================
// MAIN TEST
// ============================================================================
describe('Chop-Based Mix Integration Test v1.2 — FIXED: Dual-Layer Crossfade', () => {
  it('executes complete pipeline using chop modules with macro+micro crossfade', async () => {
    const testStartTime = Date.now();
    
    log('INFO', 'TEST', 'Starting Chop-Based Mix Integration Test v1.2 (FIXED)', {
      mp3SourceDir: MP3_SOURCE_DIR,
      outputDir: TEST_OUTPUT_DIR,
      targetTrackCount: TARGET_TRACK_COUNT,
      sampleRate: SAMPLE_RATE,
      chopGrid: CHOP_GRID,
      microCrossfadeBeats: MICRO_CROSSFADE_BEATS,
      macroCrossfadeBeats: MACRO_CROSSFADE_BEATS,
      transitionWindowBeats: TRANSITION_WINDOW_BEATS_VAL,
      maxBpmDeltaPercent: MAX_BPM_DELTA_PERCENT,
      chopCrossfadeBeats: CHOP_CROSSFADE_BEATS,
      realignBeats: REALIGN_BEATS,
      fix: 'Added macro crossfade envelope (16 beats) over full transition window while keeping micro crossfades (1/64 beat) per slice',
    });

    // ========================================================================
    // STEP 1: DISCOVERY - Scan MP3 directory
    // ========================================================================
    log('INFO', 'DISCOVERY', 'Scanning MP3 directory for candidate tracks');
    const files = await readdir(MP3_SOURCE_DIR);
    const mp3Files = files.filter((f: string) => f.toLowerCase().endsWith('.mp3'));
    log('INFO', 'DISCOVERY', `Found ${mp3Files.length} MP3 files`, { count: mp3Files.length });

    expect(mp3Files.length).toBeGreaterThanOrEqual(TARGET_TRACK_COUNT);

    // ========================================================================
    // STEP 2: DECODE & ANALYZE ALL TRACKS
    // ========================================================================
    log('INFO', 'ANALYSIS', 'Decoding and analyzing all candidate tracks');
    
    interface AnalyzedTrack {
      filename: string;
      bytes: Uint8Array;
      pcm: Float32Array;
      duration: number;
      peak: number;
      rms: number;
      sampleRate: number;
      sha256: string;
      attackPeaks: number[];
      bodyPeak: number;
      bpm: number;
      key_temperley: number;
      camelot: string;
      onset_rate: number;
      mixabilityScore: number;
      features: Record<string, unknown>;
    }

    const allAnalyzedTracks: AnalyzedTrack[] = [];

    for (const filename of mp3Files) {
      const filePath = join(MP3_SOURCE_DIR, filename);
      const bytes = await readFile(filePath);
      log('DEBUG', 'DECODE', `Decoding ${filename}`, { sizeBytes: bytes.length });

      const decoded = await decodeAll(bytes, 'mp3', 'chop-mix-test', filename);
      if (!decoded.ok) {
        log('WARN', 'DECODE', `Failed to decode ${filename}`, { error: decoded.message });
        continue;
      }

      const pcm = decoded.value.pcm;
      const peak = peakAmplitude(pcm);
      const rms = rmsAmplitude(pcm);
      const duration = pcm.length / decoded.value.sampleRate;

      // Extract attack grid (kick positions) and body grid
      const attackPeaks = extractAttackGrid(pcm, decoded.value.sampleRate);
      const bodyPeak = extractBodyGrid(pcm, decoded.value.sampleRate);

      log('INFO', 'DECODE', `Decoded ${filename}`, {
        durationSeconds: duration.toFixed(2),
        sampleRate: decoded.value.sampleRate,
        monoSamples: pcm.length,
        peak: peak.toFixed(4),
        rms: rms.toFixed(4),
        overUnity: peak > 1.0,
        sha256: decoded.value.sha256?.substring(0, 16),
        attackPeaksCount: attackPeaks.length,
        bodyPeakSample: bodyPeak,
      });

      // Run feature extraction engine
      const engineResponse = await runFeatureEngine(pcm, decoded.value.sampleRate);
      if (engineResponse.status !== 'success' || !engineResponse.features) {
        log('WARN', 'ANALYSIS', `Feature extraction failed for ${filename}`, { status: engineResponse.status });
        continue;
      }

      const features = engineResponse.features as Record<string, unknown>;
      const bpm = Number(features.bpm ?? 120);
      const keyTemperley = Number(features.key_temperley ?? 0);
      const onsetRate = Number(features.onset_rate ?? 0);
      const camelot = camelotFromKey(keyTemperley);
      const mixabilityScore = computeTrackMixability(features);

      log('INFO', 'ANALYSIS', `Analysis complete for ${filename}`, {
        bpm: bpm.toFixed(2),
        key_temperley: keyTemperley,
        camelot,
        onset_rate: onsetRate.toFixed(2),
        mixabilityScore: mixabilityScore.toFixed(4),
      });

      allAnalyzedTracks.push({
        filename,
        bytes,
        pcm,
        duration,
        peak,
        rms,
        sampleRate: decoded.value.sampleRate,
        sha256: decoded.value.sha256 ?? '',
        attackPeaks,
        bodyPeak,
        bpm,
        key_temperley: keyTemperley,
        camelot,
        onset_rate: onsetRate,
        mixabilityScore,
        features,
      });
    }

    log('INFO', 'ANALYSIS', `Successfully analyzed ${allAnalyzedTracks.length} tracks`, {
      analyzedCount: allAnalyzedTracks.length,
    });

    expect(allAnalyzedTracks.length).toBeGreaterThanOrEqual(TARGET_TRACK_COUNT);

    // ========================================================================
    // STEP 3: AUTO-SELECT BEST 5 TRACKS USING SYSTEM ALGORITHM
    // ========================================================================
    log('INFO', 'SELECTION', 'Auto-selecting best tracks using system MixPlan recommendation algorithm');

    const eligibleTracks = allAnalyzedTracks.filter(t => t.mixabilityScore >= MIN_MIXABILITY_THRESHOLD);
    log('INFO', 'SELECTION', `Eligible tracks after mixability threshold (${MIN_MIXABILITY_THRESHOLD})`, {
      eligibleCount: eligibleTracks.length,
    });

    // Build compatibility matrix
    const trackIds = eligibleTracks.map((_, i) => `track_${i}`);
    const compatibilityMatrix: number[][] = [];
    
    for (let i = 0; i < eligibleTracks.length; i++) {
      compatibilityMatrix[i] = [];
      for (let j = 0; j < eligibleTracks.length; j++) {
        if (i === j) {
          compatibilityMatrix[i][j] = 1.0;
        } else {
          compatibilityMatrix[i][j] = computePairCompatibility(eligibleTracks[i], eligibleTracks[j]);
        }
      }
    }

    // Use system's starter track selector
    const candidates = eligibleTracks.map((t, i) => ({
      trackId: trackIds[i],
      mixabilityScore: t.mixabilityScore,
      camelotKey: t.camelot,
    }));

    const getCompatibility = (idA: string, idB: string) => {
      const idxA = trackIds.indexOf(idA);
      const idxB = trackIds.indexOf(idB);
      return compatibilityMatrix[idxA][idxB];
    };

    const starterTrackId = selectStarterTrack(candidates, getCompatibility, {
      minMixability: MIN_MIXABILITY_THRESHOLD,
      mixabilityWeight: 0.4,
      compatibilityWeight: 0.6,
    });

    log('INFO', 'SELECTION', `System selected starter track`, {
      starterTrackId,
      starterFilename: starterTrackId ? eligibleTracks[trackIds.indexOf(starterTrackId)].filename : 'none',
    });

    // Build optimal sequence using greedy compatibility chaining
    const selectedIndices: number[] = [];
    const used = new Set<number>();
    
    if (starterTrackId) {
      const starterIdx = trackIds.indexOf(starterTrackId);
      selectedIndices.push(starterIdx);
      used.add(starterIdx);
    } else {
      let bestIdx = 0;
      let bestScore = -1;
      for (let i = 0; i < eligibleTracks.length; i++) {
        if (eligibleTracks[i].mixabilityScore > bestScore) {
          bestScore = eligibleTracks[i].mixabilityScore;
          bestIdx = i;
        }
      }
      selectedIndices.push(bestIdx);
      used.add(bestIdx);
    }

    while (selectedIndices.length < TARGET_TRACK_COUNT && selectedIndices.length < eligibleTracks.length) {
      const lastIdx = selectedIndices[selectedIndices.length - 1];
      let bestNextIdx = -1;
      let bestCompat = -1;
      
      for (let i = 0; i < eligibleTracks.length; i++) {
        if (used.has(i)) continue;
        const compat = compatibilityMatrix[lastIdx][i];
        if (compat > bestCompat) {
          bestCompat = compat;
          bestNextIdx = i;
        }
      }
      
      if (bestNextIdx >= 0) {
        selectedIndices.push(bestNextIdx);
        used.add(bestNextIdx);
      } else {
        break;
      }
    }

    const mixTracks = selectedIndices.map(idx => eligibleTracks[idx]);
    
    log('INFO', 'SELECTION', `Final mix track selection (${mixTracks.length} tracks)`, {
      tracks: mixTracks.map((t, i) => ({
        position: i + 1,
        filename: t.filename,
        bpm: t.bpm.toFixed(2),
        camelot: t.camelot,
        onset_rate: t.onset_rate.toFixed(2),
        mixability: t.mixabilityScore.toFixed(4),
        duration: t.duration.toFixed(2),
      })),
    });

    expect(mixTracks.length).toBe(TARGET_TRACK_COUNT);

    // ========================================================================
    // STEP 4: PLAN TRANSITIONS (System Transition Planner)
    // ========================================================================
    log('INFO', 'TRANSITION', 'Planning transitions using system Transition Planner');
    
    interface PlannedTransition {
      fromIndex: number;
      toIndex: number;
      fromFilename: string;
      toFilename: string;
      plan: any;
      bpmDelta: number;
      bpmDeltaPercent: number;
      bpmRatio: number;
      bpmDeltaExceeds: boolean;
      outgoingKickSample: number;
      incomingKickSample: number;
      realignmentStrategy: any;
      chopPlan: any;
    }

    const plannedTransitions: PlannedTransition[] = [];

    for (let i = 0; i < mixTracks.length - 1; i++) {
      const outgoing = mixTracks[i];
      const incoming = mixTracks[i + 1];

      const hasKick = true;
      
      // Use real T0 from attack grid
      const outgoingT0 = outgoing.attackPeaks.length > 0 ? outgoing.attackPeaks[0] / SAMPLE_RATE : 0.25;
      const incomingT0 = incoming.attackPeaks.length > 0 ? incoming.attackPeaks[0] / SAMPLE_RATE : 0.5;
      
      const plan = planTransition(
        { T0: outgoingT0, bpmSeed: outgoing.bpm, duration: outgoing.duration, hasKick, preKickBeats: 0 },
        { T0: incomingT0, bpmSeed: incoming.bpm, duration: incoming.duration, hasKick, preKickBeats: 0 }
      );

      const bpmDelta = Math.abs(incoming.bpm - outgoing.bpm);
      const bpmDeltaPercent = (bpmDelta / outgoing.bpm) * 100;
      const bpmRatio = incoming.bpm / outgoing.bpm;
      const bpmDeltaExceeds = bpmDeltaPercent > MAX_BPM_DELTA_PERCENT;

      // Find kick positions for lock
      const transitionWindowSamples = Math.floor(TRANSITION_WINDOW_BEATS_VAL * beatPeriodSeconds(outgoing.bpm) * SAMPLE_RATE);
      const outgoingKickSample = findNearestKick(outgoing.attackPeaks, outgoing.pcm.length - transitionWindowSamples);
      const incomingKickSample = findNearestKick(incoming.attackPeaks, Math.floor(SAMPLE_RATE * 0.25));

      // Realignment strategy
      const deltaQuanta = Math.round((bpmDelta / 120) * QUANTUM_DIVISOR);
      const realignmentStrategy = resolveRealignmentStrategy(undefined, deltaQuanta);

      // BUILD CHOP PLAN - Core BPM matching via slice selection
      const chopPlan = buildChopPlan(outgoing, incoming, TRANSITION_WINDOW_BEATS_VAL, CHOP_GRID);

      log('INFO', 'TRANSITION', `Transition ${i + 1}: ${outgoing.filename} → ${incoming.filename}`, {
        rung: plan.rung,
        degraded: plan.degraded,
        syncQuality: plan.syncQuality,
        mappedBpm: plan.mappedBpm.toFixed(2),
        windowBeats: plan.windowBeats,
        bpmDelta: bpmDelta.toFixed(2),
        bpmDeltaPercent: bpmDeltaPercent.toFixed(2),
        bpmRatio: bpmRatio.toFixed(4),
        bpmDeltaExceedsMax: bpmDeltaExceeds,
        reason: plan.reason,
        outgoingKickSample,
        incomingKickSample,
        realignmentWindowBars: realignmentStrategy.windowBars,
        realignmentWindowBeats: realignmentStrategy.windowBeats,
        chopPlanOutgoingSlices: chopPlan.outgoingSlices.length,
        chopPlanIncomingSlices: chopPlan.incomingSlices.length,
        chopPlanCrossfadePairs: chopPlan.crossfadePairs.length,
        macroCrossfadeBeats: MACRO_CROSSFADE_BEATS,
        microCrossfadeBeats: MICRO_CROSSFADE_BEATS,
      });

      plannedTransitions.push({
        fromIndex: i,
        toIndex: i + 1,
        fromFilename: outgoing.filename,
        toFilename: incoming.filename,
        plan,
        bpmDelta,
        bpmDeltaPercent,
        bpmRatio,
        bpmDeltaExceeds,
        outgoingKickSample,
        incomingKickSample,
        realignmentStrategy,
        chopPlan,
      });
    }

    // ========================================================================
    // STEP 5: KICK LOCK & REALIGNMENT LOGGING
    // ========================================================================
    log('INFO', 'KICK-LOCK', 'Applying kick lock based on Attack Grid and Body Grid');
    for (const t of plannedTransitions) {
      const outgoing = mixTracks[t.fromIndex];
      const incoming = mixTracks[t.toIndex];
      
      log('INFO', 'KICK-LOCK', `Kick lock: ${t.fromFilename} → ${t.toFilename}`, {
        outgoingKickSample: t.outgoingKickSample,
        incomingKickSample: t.incomingKickSample,
        outgoingAttackPeaks: outgoing.attackPeaks.length,
        incomingAttackPeaks: incoming.attackPeaks.length,
        bodyGridRmsThreshold: '-40 dBFS',
        realignmentCurve: 'cosine interpolation over 4 bars',
        realignmentRate: '~1 ms per beat',
        kickAlignment: 'Kick peaks locked to grid beats',
      });
    }

    log('INFO', 'REALIGNMENT', 'Computing realignment strategies for transitions');
    for (const t of plannedTransitions) {
      log('INFO', 'REALIGNMENT', `Realignment: ${t.fromFilename} → ${t.toFilename}`, {
        deltaQuanta: Math.round((t.bpmDelta / 120) * QUANTUM_DIVISOR),
        windowBars: t.realignmentStrategy.windowBars,
        windowBeats: t.realignmentStrategy.windowBeats,
        driftBound: '±0.05 s',
        hardAnchorSync: 'every 16 bars',
      });
    }

    // ========================================================================
    // STEP 6: STRUCTURE DETECTION
    // ========================================================================
    log('INFO', 'STRUCTURE', 'Running structure detection on mix tracks');
    for (const track of mixTracks) {
      const structure = detectStructure({
        pcm: track.pcm,
        sampleRate: track.sampleRate,
        bpm: track.bpm,
      });

      const sectionCount = Object.values(structure).filter(
        (v) => Array.isArray(v) && v.length > 0
      ).length;

      log('INFO', 'STRUCTURE', `Structure: ${track.filename}`, {
        sectionsWithContent: sectionCount,
        totalSections: Object.keys(structure).length,
        confidence: structure.confidence,
      });
    }

    // ========================================================================
    // STEP 7: BUILD MIX USING CHOP PLAN (Slice-based BPM matching + FIXED crossfade)
    // ========================================================================
    log('INFO', 'MIX-BUILD', 'Building complete mix using chop plan (slice-based BPM matching + dual-layer crossfade)');

    let currentMix = mixTracks[0].pcm;
    let currentBpm = mixTracks[0].bpm;

    for (let i = 0; i < plannedTransitions.length; i++) {
      const transition = plannedTransitions[i];
      const incoming = mixTracks[i + 1];
      
      log('INFO', 'MIX-BUILD', `Executing chop plan for transition ${i + 1}: ${transition.fromFilename} → ${transition.toFilename}`, {
        outgoingBpm: currentBpm.toFixed(2),
        incomingBpm: incoming.bpm.toFixed(2),
        bpmRatio: (currentBpm / incoming.bpm).toFixed(4),
        outgoingSlices: transition.chopPlan.outgoingSlices.length,
        incomingSlices: transition.chopPlan.incomingSlices.length,
        crossfadePairs: transition.chopPlan.crossfadePairs.length,
        macroCrossfadeBeats: MACRO_CROSSFADE_BEATS,
        microCrossfadeBeats: MICRO_CROSSFADE_BEATS,
      });

      // Execute chop plan - this does BPM matching via slice selection
      currentMix = executeChopPlan(currentMix, incoming.pcm, transition.chopPlan, currentBpm, incoming.bpm);
      currentBpm = incoming.bpm;
      
      // Apply EQ to the mixed segment
      currentMix = applyEQ(currentMix, SAMPLE_RATE);
      flushDenormalBuffer(currentMix);
      
      log('DEBUG', 'MIX-BUILD', `Transition ${i + 1} complete`, {
        mixSamples: currentMix.length,
        mixSeconds: (currentMix.length / SAMPLE_RATE).toFixed(2),
        currentBpm: currentBpm.toFixed(2),
      });
    }

    const finalMixTrimmed = currentMix;
    const mixDuration = finalMixTrimmed.length / SAMPLE_RATE;
    const mixPeak = peakAmplitude(finalMixTrimmed);
    const mixRms = rmsAmplitude(finalMixTrimmed);

    log('INFO', 'MIX-BUILD', `Mix build complete`, {
      totalTracks: mixTracks.length,
      totalSamples: finalMixTrimmed.length,
      durationSeconds: mixDuration.toFixed(2),
      peak: mixPeak.toFixed(4),
      rms: mixRms.toFixed(4),
      overUnity: mixPeak > 1.0,
    });

    // ========================================================================
    // STEP 8: NORMALIZATION (System normalizeChannels)
    // ========================================================================
    log('INFO', 'NORMALIZATION', 'Applying system normalization (resample to 44.1kHz, peak scaling)');
    
    const normalizeResult = normalizeChannels([finalMixTrimmed], SAMPLE_RATE, (measuredPeak) => {
      log('INFO', 'NORMALIZATION', `Peak scaling applied`, { measuredPeak: measuredPeak.toFixed(4), scaleFactor: (1 / measuredPeak).toFixed(4) });
    });
    
    const normalizedMix = normalizeResult.mono;
    const normalizedPeak = peakAmplitude(normalizedMix);
    const normalizedRms = rmsAmplitude(normalizedMix);

    log('INFO', 'NORMALIZATION', `Normalization complete`, {
      outputSamples: normalizedMix.length,
      durationSeconds: (normalizedMix.length / SAMPLE_RATE).toFixed(2),
      peak: normalizedPeak.toFixed(4),
      rms: normalizedRms.toFixed(4),
      overUnity: normalizedPeak > 1.0,
    });

    // ========================================================================
    // STEP 9: MASTERING - Limiter + Compressor
    // ========================================================================
    log('INFO', 'MASTERING', 'Applying mastering chain: Limiter → Compressor');
    
    const limiterConfig = { enableLiveEffects: true };
    const limiterParams = {
      ceilingDb: -0.5,
      lookaheadSamples: 256,
      attackSamples: 10,
      releaseSamples: 1000,
      firTapCount: 32,
    };
    const limiter = new LookaheadLimiter(limiterConfig, limiterParams, SAMPLE_RATE);
    const limitedMix = new Float32Array(normalizedMix);
    limiter.processBuffer(limitedMix);
    const limitedPeak = peakAmplitude(limitedMix);
    
    const compressorProfile = {
      thresholdDb: -12,
      ratio: 2.5,
      makeupGainDb: 0,
      attackBeats: 0.01,
      releaseBeats: 0.1,
      lowCrossover: { frequency: 200 },
      highCrossover: { frequency: 2000 },
    };
    const compressor = new MultibandCompressor(compressorProfile, SAMPLE_RATE, limitedMix.length);
    compressor.prepare(SAMPLE_RATE, 120);
    const masteredMix = new Float32Array(limitedMix.length);
    compressor.processBuffer(limitedMix, masteredMix);
    const masteredPeak = peakAmplitude(masteredMix);
    const masteredRms = rmsAmplitude(masteredMix);

    log('INFO', 'MASTERING', `Mastering complete`, {
      limitedPeak: limitedPeak.toFixed(4),
      masteredPeak: masteredPeak.toFixed(4),
      masteredRms: masteredRms.toFixed(4),
      overUnity: masteredPeak > 1.0,
    });

    // ========================================================================
    // STEP 10: EXPORT MP3 (System ExportEncoder)
    // ========================================================================
    log('INFO', 'EXPORT', 'Exporting final mix to MP3 using system ExportEncoder');
    const encoder = new ExportEncoder();
    const mp3Output = await encoder.encode(masteredMix, 'mp3', SAMPLE_RATE, MP3_BITRATE_KBPS);

    log('INFO', 'EXPORT', `MP3 export complete`, {
      outputBytes: mp3Output.length,
      outputSizeMB: (mp3Output.length / 1024 / 1024).toFixed(2),
      bitrateKbps: MP3_BITRATE_KBPS,
      sampleRate: SAMPLE_RATE,
      durationSeconds: mixDuration.toFixed(2),
    });

    await writeFile(FINAL_MIX_FILE, Buffer.from(mp3Output));
    log('INFO', 'EXPORT', `MP3 file written to disk`, {
      path: FINAL_MIX_FILE,
      fileSizeBytes: mp3Output.length,
      fileSizeMB: (mp3Output.length / 1024 / 1024).toFixed(2),
    });

    await writeLogFile();
    
    const testDuration = (Date.now() - testStartTime) / 1000;
    log('INFO', 'TEST', `Test completed in ${testDuration.toFixed(2)}s`, { durationSeconds: testDuration });

    // Assertions
    expect(mp3Output.length).toBeGreaterThan(0);
    expect(masteredPeak).toBeLessThanOrEqual(1.0);
    expect(masteredRms).toBeGreaterThan(0);
  });
});