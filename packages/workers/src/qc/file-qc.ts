// OTOMIX Item 5 · File QC (Essentia addendum §2, "Hostile Files").
//
// Click / saturation / discontinuity detection uses Essentia (injected engine, same as
// analyze.ts). True peak is measured in TypeScript because essentia.js 0.1.3's
// TruePeakDetector throws on every call (KI-A10: `es.TruePeakDetector(vec, false, false,
// 4, 1, 44100, -0.0002, 4)` -> raw C++ exception pointer). Retry it after upgrading essentia.js.

import { measureTruePeakDb, TRUE_PEAK_LIMIT_DBTP } from './true-peak.js';

export type QcIssueCode =
  | 'CLICK_DETECTED'
  | 'SATURATION_DETECTED'
  | 'DISCONTINUITY_DETECTED'
  | 'TRUE_PEAK_EXCEEDED';
export type QcSeverity = 'flag' | 'reject';

export interface QcIssue {
  code: QcIssueCode;
  severity: QcSeverity;
  detail?: string;
}

export interface FileQcReport {
  /** True when no detector raised an issue. */
  ok: boolean;
  issues: QcIssue[];
}

export type FileQcErrorCode = 'INVALID_PCM' | 'QC_FAILED' | 'TIMEOUT';
export type FileQcResult =
  | { ok: true; value: FileQcReport }
  | { ok: false; error: { code: FileQcErrorCode; message: string } };

interface Disposable {
  delete?: () => void;
}
interface QcVector extends Disposable {
  size(): number;
}

export interface QcEngine {
  arrayToVector(input: Float32Array): Disposable;
  ClickDetector(
    frame: unknown,
    detectionThreshold: number,
    frameSize: number,
    hopSize: number,
    order: number,
    powerEstimationThreshold: number,
    sampleRate: number,
    silenceThreshold: number
  ): { starts: QcVector; ends: QcVector };
  SaturationDetector(
    frame: unknown,
    differentialThreshold: number,
    energyThreshold: number,
    frameSize: number,
    hopSize: number,
    minimumDuration: number,
    sampleRate: number
  ): { starts: QcVector; ends: QcVector };
  DiscontinuityDetector(
    frame: unknown,
    detectionThreshold: number,
    energyThreshold: number,
    frameSize: number,
    hopSize: number,
    kernelSize: number,
    order: number,
    silenceThreshold: number,
    subFrameSize: number
  ): { discontinuityLocations: QcVector; discontinuityAmplitudes: QcVector };
  shutdown(): void;
}

export interface QcDiagnosticEvent {
  readonly stage: string;
  readonly phase: 'start' | 'progress' | 'complete' | 'failure';
  readonly durationMs?: number;
  readonly processedFrames?: number;
  readonly totalFrames?: number;
  readonly sampleCount?: number;
  readonly eventCount?: number;
  readonly message?: string;
}

export type QcDiagnostics = (event: QcDiagnosticEvent) => void;

// Frame geometry shared by the three frame-based Essentia detectors.
const FRAME_SIZE = 512;
const HOP_SIZE = 256;
// Tuned on the repo fixtures (wav/flac/mp3) and generated hostile signals: clean material
// yields 0 events, 12 injected impulses yield 12 (click), a clipped sine yields >1000
// (saturation), and a DC step of 0.1..0.5 FS yields exactly 1 (discontinuity at 12).
const CLICK_PARAMS = { threshold: 30, order: 12, powerEstimationThreshold: 10, silenceDb: -50 };
const SATURATION_PARAMS = { differentialThreshold: 0.001, energyThresholdDb: -1, minimumDurationMs: 1 };
const DISCONTINUITY_PARAMS = {
  threshold: 12, energyThresholdDb: -60, kernelSize: 7, order: 3, silenceDb: -50, subFrameSize: 32,
};

// Inter-sample peaks above +1 dBTP are more than ~12% over full scale: the source itself
// was clipped/limited beyond what BS.1770 metering treats as recoverable.
export const TRUE_PEAK_REJECT_DBTP = 1.0;

/**
 * Decoders pad the stream with exact digital zeros (e.g. an unflushed resampler tail on FLAC).
 * The step from signal to that padding is a decoder artifact, not a defect of the file.
 */
function trimDigitalSilenceEdges(pcm: Float32Array): Float32Array {
  let start = 0;
  let end = pcm.length;
  while (start < end && pcm[start] === 0) start++;
  while (end > start && pcm[end - 1] === 0) end--;
  return pcm.subarray(start, end);
}

function countEvents(
  engine: QcEngine,
  pcm: Float32Array,
  stage: string,
  detect: (frame: Disposable) => number,
  diagnostics?: QcDiagnostics
): number {
  const startedAt = performance.now();
  const totalFrames = Math.max(0, Math.floor((pcm.length - FRAME_SIZE) / HOP_SIZE) + 1);
  diagnostics?.({ stage, phase: 'start', totalFrames });
  let events = 0;
  let processedFrames = 0;
  for (let offset = 0; offset + FRAME_SIZE <= pcm.length; offset += HOP_SIZE) {
    const frame = engine.arrayToVector(pcm.subarray(offset, offset + FRAME_SIZE));
    try {
      events += detect(frame);
    } finally {
      frame.delete?.();
    }
    processedFrames++;
    if (processedFrames % 1_000 === 0) {
      diagnostics?.({
        stage,
        phase: 'progress',
        processedFrames,
        totalFrames,
        durationMs: Math.round(performance.now() - startedAt),
      });
    }
  }
  diagnostics?.({
    stage,
    phase: 'complete',
    processedFrames,
    totalFrames,
    eventCount: events,
    durationMs: Math.round(performance.now() - startedAt),
  });
  return events;
}

export function runFileQc(
  pcm: Float32Array,
  sampleRate: number,
  createEngine: () => QcEngine,
  diagnostics?: QcDiagnostics
): FileQcResult {
  const validationStartedAt = performance.now();
  diagnostics?.({ stage: 'PCM validation', phase: 'start', sampleCount: pcm.length });
  if (!Number.isFinite(sampleRate) || sampleRate <= 0) {
    diagnostics?.({
      stage: 'PCM validation',
      phase: 'failure',
      durationMs: Math.round(performance.now() - validationStartedAt),
      message: 'invalid sample rate',
    });
    return { ok: false, error: { code: 'INVALID_PCM', message: `Invalid sample rate ${sampleRate}` } };
  }
  for (let index = 0; index < pcm.length; index++) {
    if (!Number.isFinite(pcm[index])) {
      diagnostics?.({
        stage: 'PCM validation',
        phase: 'failure',
        durationMs: Math.round(performance.now() - validationStartedAt),
        message: `non-finite sample at index ${index}`,
      });
      return { ok: false, error: { code: 'INVALID_PCM', message: 'PCM contains non-finite samples' } };
    }
  }
  diagnostics?.({
    stage: 'PCM validation',
    phase: 'complete',
    sampleCount: pcm.length,
    durationMs: Math.round(performance.now() - validationStartedAt),
  });

  const trimStartedAt = performance.now();
  const signal = trimDigitalSilenceEdges(pcm);
  diagnostics?.({
    stage: 'trim silence edges',
    phase: 'complete',
    sampleCount: signal.length,
    durationMs: Math.round(performance.now() - trimStartedAt),
  });
  const issues: QcIssue[] = [];
  if (signal.length < FRAME_SIZE) return { ok: true, value: { ok: true, issues } };

  let engine: QcEngine | undefined;
  try {
    const initializationStartedAt = performance.now();
    diagnostics?.({ stage: 'Essentia engine initialization', phase: 'start' });
    engine = createEngine();
    diagnostics?.({
      stage: 'Essentia engine initialization',
      phase: 'complete',
      durationMs: Math.round(performance.now() - initializationStartedAt),
    });
    const active = engine;

    const clicks = countEvents(active, signal, 'click detector', (frame) => {
      const out = active.ClickDetector(
        frame, CLICK_PARAMS.threshold, FRAME_SIZE, HOP_SIZE, CLICK_PARAMS.order,
        CLICK_PARAMS.powerEstimationThreshold, sampleRate, CLICK_PARAMS.silenceDb
      );
      try {
        return out.starts.size();
      } finally {
        out.starts.delete?.();
        out.ends.delete?.();
      }
    }, diagnostics);
    if (clicks > 0) {
      issues.push({ code: 'CLICK_DETECTED', severity: 'flag', detail: `${clicks} click event(s)` });
    }

    const saturated = countEvents(active, signal, 'saturation detector', (frame) => {
      const out = active.SaturationDetector(
        frame, SATURATION_PARAMS.differentialThreshold, SATURATION_PARAMS.energyThresholdDb,
        FRAME_SIZE, HOP_SIZE, SATURATION_PARAMS.minimumDurationMs, sampleRate
      );
      try {
        return out.starts.size();
      } finally {
        out.starts.delete?.();
        out.ends.delete?.();
      }
    }, diagnostics);
    if (saturated > 0) {
      issues.push({
        code: 'SATURATION_DETECTED',
        severity: 'flag',
        detail: `${saturated} saturated segment(s)`,
      });
    }

    const jumps = countEvents(active, signal, 'discontinuity detector', (frame) => {
      const out = active.DiscontinuityDetector(
        frame, DISCONTINUITY_PARAMS.threshold, DISCONTINUITY_PARAMS.energyThresholdDb,
        FRAME_SIZE, HOP_SIZE, DISCONTINUITY_PARAMS.kernelSize, DISCONTINUITY_PARAMS.order,
        DISCONTINUITY_PARAMS.silenceDb, DISCONTINUITY_PARAMS.subFrameSize
      );
      try {
        return out.discontinuityLocations.size();
      } finally {
        out.discontinuityLocations.delete?.();
        out.discontinuityAmplitudes.delete?.();
      }
    }, diagnostics);
    if (jumps > 0) {
      issues.push({
        code: 'DISCONTINUITY_DETECTED',
        severity: 'reject',
        detail: `${jumps} waveform discontinuity event(s)`,
      });
    }

    const truePeakStartedAt = performance.now();
    diagnostics?.({ stage: 'true peak measurement', phase: 'start', sampleCount: signal.length });
    const truePeakDb = measureTruePeakDb(signal, sampleRate);
    diagnostics?.({
      stage: 'true peak measurement',
      phase: 'complete',
      sampleCount: signal.length,
      durationMs: Math.round(performance.now() - truePeakStartedAt),
    });
    if (truePeakDb > TRUE_PEAK_LIMIT_DBTP) {
      issues.push({
        code: 'TRUE_PEAK_EXCEEDED',
        severity: truePeakDb > TRUE_PEAK_REJECT_DBTP ? 'reject' : 'flag',
        detail: `${truePeakDb.toFixed(2)} dBTP`,
      });
    }

    return { ok: true, value: { ok: issues.length === 0, issues } };
  } catch (error: unknown) {
    diagnostics?.({
      stage: 'QC processing',
      phase: 'failure',
      message: error instanceof Error ? error.message : String(error),
    });
    return {
      ok: false,
      error: { code: 'QC_FAILED', message: error instanceof Error ? error.message : String(error) },
    };
  } finally {
    const shutdownStartedAt = performance.now();
    engine?.shutdown();
    if (engine) {
      diagnostics?.({
        stage: 'Essentia engine shutdown',
        phase: 'complete',
        durationMs: Math.round(performance.now() - shutdownStartedAt),
      });
    }
  }
}
