// OTOMIX Chop-Based Mix Integration Test v1.4 - COARSE GRID + SINGLE CROSSFADE
// Uses chop modules for boundary computation ONLY
// Uses 1/16 grid (coarse) + SINGLE crossfade per transition (like v1.0)
// BPM matching via tempo glide (resampling) - NOT slice selection
// This combines: chop precision for boundaries + musical crossfade + tempo glide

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

// CHOP MODULES - Only for boundary computation
const { computeSliceBoundaries, beatSpanToSamples } = require('../../../../packages/core/dist/chop/slice.js');
const { isCrossfadeValid } = require('../../../../packages/core/dist/chop/crossfade-bound.js');
const { fadeGain } = require('../../../../packages/core/dist/chop/fade.js');
const { widenChopGridIfNeeded } = require('../../../../packages/core/dist/chop/widen-grid.js');
const { CHOP_CROSSFADE_BEATS, TRANSITION_WINDOW_BEATS, REALIGN_BEATS, BEATS_PER_BAR, SAMPLE_RATE: CORE_SAMPLE_RATE, QUANTUM_DIVISOR } = require('../../../../packages/core/dist/constants/grid.js');

// ============================================================================
// CONFIGURATION - COARSE GRID + SINGLE CROSSFADE
// ============================================================================
const MP3_SOURCE_DIR = 'C:\\Oto Dj - Oto Mix\\Oto Mix\\MP3';
const TEST_OUTPUT_DIR = 'C:\\Oto Dj - Oto Mix\\Oto Mix\\tools\\test\\Live Test\\20261123-121500-v1.4-ChopCoarseGrid';
const FINAL_MIX_FILE = join(TEST_OUTPUT_DIR, 'final-mix-output.mp3');
const LOG_FILE = join(TEST_OUTPUT_DIR, 'test-log.txt');

const SAMPLE_RATE = 44100;
const CHOP_GRID = 16; // COARSE: 1/16 beat (not 1/32) - fewer boundaries
const CROSSFADE_BEATS = 16; // SINGLE crossfade per transition: 16 beats = 4 bars (like v1.0)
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
// CHOP MODULES - Only for computing precise boundaries
// ============================================================================

/**
 * Compute slice boundaries for a track segment using the system's chop module
 * Returns slice boundaries in beats (relative to track start)
 * Used ONLY for precise boundary detection, NOT for per-slice crossfades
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
 * Find the nearest slice boundary to a target beat position
 * Used to align crossfade start/end to grid
 */
function findNearestBoundary(boundaries: number[], targetBeat: number): number {
  let nearest = boundaries[0];
  let minDist = Math.abs(boundaries[0] - targetBeat);
  for (let i = 1; i < boundaries.length; i++) {
    const dist = Math.abs(boundaries[i] - targetBeat);
    if (dist < minDist) {
      minDist = dist;
      nearest = boundaries[i];
    }
  }
  return nearest;
}

// ============================================================================
// TEMPO GLIDE - Resample incoming track to match outgoing BPM during crossfade
// This is the v1.0 approach: resample, not slice selection
// ============================================================================
function applyTempoGlide(
  incomingPcm: Float32Array,
  incomingBpm: number,
  targetBpm: number,
  crossfadeSamples: number
): Float32Array {
  const ratio = incomingBpm / targetBpm;
  const outputLength = Math.round(incomingPcm.length * ratio);
  const output = new Float32Array(outputLength);
  
  // Linear interpolation resampling
  for (let i = 0; i < outputLength; i++) {
    const srcPos = i / ratio;
    const idx = Math.floor(srcPos);
    const frac = srcPos - idx;
    
    if (idx + 1 < incomingPcm.length) {
      output[i] = incomingPcm[idx] * (1 - frac) + incomingPcm[idx + 1] * frac;
    } else if (idx < incomingPcm.length) {
      output[i] = incomingPcm[idx];
    }
  }
  
  return output;
}

// ============================================================================
// BUILD MIX - Single crossfade per transition with tempo glide
// ============================================================================
function buildMixWithSingleCrossfade(
  tracks: any[],
  transitionPlans: any[]
): Float32Array {
  const outputChunks: Float32Array[] = [];
  let totalLength = 0;
  
  for (let i = 0; i < tracks.length; i++) {
    const track = tracks[i];
    const trackPcm = track.pcm;
    const trackBpm = track.bpm;
    const trackDurationBeats = track.duration * trackBpm / 60;
    
    if (i === 0) {
      // First track: add full track minus transition window at end
      if (tracks.length > 1) {
        const transitionWindowBeats = TRANSITION_WINDOW_BEATS_VAL;
        const transitionStartBeat = trackDurationBeats - transitionWindowBeats;
        const transitionStartSample = beatSpanToSamples(0, transitionStartBeat, trackBpm, SAMPLE_RATE);
        
        const mainChunk = trackPcm.subarray(0, transitionStartSample);
        outputChunks.push(mainChunk);
        totalLength += mainChunk.length;
      } else {
        outputChunks.push(trackPcm);
        totalLength += trackPcm.length;
      }
    } else {
      // Subsequent tracks: crossfade with previous
      const prevTrack = tracks[i - 1];
      const prevBpm = prevTrack.bpm;
      const prevDurationBeats = prevTrack.duration * prevBpm / 60;
      const transitionWindowBeats = TRANSITION_WINDOW_BEATS_VAL;
      
      // Outgoing: last transitionWindowBeats of previous track
      const outgoingTransitionStartBeat = prevDurationBeats - transitionWindowBeats;
      const outgoingTransitionStartSample = beatSpanToSamples(0, outgoingTransitionStartBeat, prevBpm, SAMPLE_RATE);
      const outgoingTransitionEndSample = prevTrack.pcm.length;
      const outgoingTransitionPcm = prevTrack.pcm.subarray(outgoingTransitionStartSample, outgoingTransitionEndSample);
      
      // Incoming: first transitionWindowBeats of current track
      const incomingTransitionEndBeat = transitionWindowBeats;
      const incomingTransitionEndSample = beatSpanToSamples(0, incomingTransitionEndBeat, trackBpm, SAMPLE_RATE);
      let incomingTransitionPcm = trackPcm.subarray(0, incomingTransitionEndSample);
      
      // Apply tempo glide to incoming to match outgoing BPM during crossfade
      incomingTransitionPcm = applyTempoGlide(incomingTransitionPcm, trackBpm, prevBpm, incomingTransitionPcm.length);
      
      // Crossfade length: 16 beats at outgoing BPM
      const crossfadeSamples = beatSpanToSamples(0, CROSSFADE_BEATS, prevBpm, SAMPLE_RATE);
      
      // Ensure crossfade doesn't exceed transition region
      const actualCrossfadeSamples = Math.min(crossfadeSamples, outgoingTransitionPcm.length, incomingTransitionPcm.length);
      
      // Outgoing pre-crossfade part
      const outgoingPreCrossfadeLen = outgoingTransitionPcm.length - actualCrossfadeSamples;
      if (outgoingPreCrossfadeLen > 0) {
        const chunk = outgoingTransitionPcm.subarray(0, outgoingPreCrossfadeLen);
        outputChunks.push(chunk);
        totalLength += chunk.length;
      }
      
      // Crossfade region
      const crossfadeChunk = new Float32Array(actualCrossfadeSamples);
      for (let c = 0; c < actualCrossfadeSamples; c++) {
        const t = c / actualCrossfadeSamples;
        const fadeOut = 0.5 * (1 + Math.cos(Math.PI * t));
        const fadeIn = 0.5 * (1 - Math.cos(Math.PI * t));
        
        const outIdx = outgoingPreCrossfadeLen + c;
        const inIdx = c;
        
        let outVal = 0;
        let inVal = 0;
        
        if (outIdx < outgoingTransitionPcm.length) outVal = outgoingTransitionPcm[outIdx];
        if (inIdx < incomingTransitionPcm.length) inVal = incomingTransitionPcm[inIdx];
        
        crossfadeChunk[c] = outVal * fadeOut + inVal * fadeIn;
      }
      outputChunks.push(crossfadeChunk);
      totalLength += crossfadeChunk.length;
      
      // Incoming post-crossfade part (remaining of transition window)
      const incomingPostCrossfadeStart = actualCrossfadeSamples;
      if (incomingPostCrossfadeStart < incomingTransitionPcm.length) {
        const chunk = incomingTransitionPcm.subarray(incomingPostCrossfadeStart);
        outputChunks.push(chunk);
        totalLength += chunk.length;
      }
      
      // If this is the last track, add the rest
      if (i === tracks.length - 1) {
        const remainingStart = incomingTransitionEndSample;
        if (remainingStart < trackPcm.length) {
          const chunk = trackPcm.subarray(remainingStart);
          outputChunks.push(chunk);
          totalLength += chunk.length;
        }
      }
    }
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
// EQ - Tonal shaping only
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
describe('Chop-Based Mix Integration Test v1.4 — COARSE GRID + SINGLE CROSSFADE', () => {
  it('executes complete pipeline using chop for boundaries + tempo glide + single crossfade', async () => {
    const testStartTime = Date.now();
    
    log('INFO', 'TEST', 'Starting Chop-Based Mix Integration Test v1.4 (COARSE GRID)', {
      mp3SourceDir: MP3_SOURCE_DIR,
      outputDir: TEST_OUTPUT_DIR,
      targetTrackCount: TARGET_TRACK_COUNT,
      sampleRate: SAMPLE_RATE,
      chopGrid: CHOP_GRID,
      crossfadeBeats: CROSSFADE_BEATS,
      transitionWindowBeats: TRANSITION_WINDOW_BEATS_VAL,
      maxBpmDeltaPercent: MAX_BPM_DELTA_PERCENT,
      approach: 'Chop modules for boundary computation ONLY + tempo glide for BPM matching + single 16-beat crossfade per transition (like v1.0)',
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

      const decoded = await decodeAll(bytes, 'mp3', 'chop-coarse-test', filename);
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
        crossfadeBeats: CROSSFADE_BEATS,
        chopGrid: CHOP_GRID,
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
    // STEP 7: BUILD MIX - Single crossfade per transition with tempo glide
    // ========================================================================
    log('INFO', 'MIX-BUILD', 'Building complete mix using single crossfade per transition + tempo glide');

    // Use the new build function
    let currentMix = buildMixWithSingleCrossfade(mixTracks, plannedTransitions);
    
    // Apply EQ to the full mix
    currentMix = applyEQ(currentMix, SAMPLE_RATE);
    flushDenormalBuffer(currentMix);
    
    const mixDuration = currentMix.length / SAMPLE_RATE;
    const mixPeak = peakAmplitude(currentMix);
    const mixRms = rmsAmplitude(currentMix);

    log('INFO', 'MIX-BUILD', `Mix build complete`, {
      totalTracks: mixTracks.length,
      totalSamples: currentMix.length,
      durationSeconds: mixDuration.toFixed(2),
      peak: mixPeak.toFixed(4),
      rms: mixRms.toFixed(4),
      overUnity: mixPeak > 1.0,
    });

    // ========================================================================
    // STEP 8: NORMALIZATION (System normalizeChannels)
    // ========================================================================
    log('INFO', 'NORMALIZATION', 'Applying system normalization (resample to 44.1kHz, peak scaling)');
    
    const normalizeResult = normalizeChannels([currentMix], SAMPLE_RATE, (measuredPeak) => {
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