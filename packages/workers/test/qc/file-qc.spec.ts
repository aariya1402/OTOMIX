// OTOMIX Item 5 · File QC against real audio bytes decoded by the real decoder (no mocks).
import { describe, it, expect } from 'vitest';
import * as fs from 'node:fs';
import * as path from 'node:path';
import { decodeAll } from '../../src/decode';
import type { DecodeFormat } from '../../src/decode';
import { runFileQcWithEssentia } from '../../src/essentia-browser';
import { runFileQc } from '../../src/qc/file-qc';
import type { FileQcReport, QcDiagnosticEvent, QcEngine } from '../../src/qc/file-qc';
import { hostileWav } from './hostile-fixtures';
import type { HostileKind } from './hostile-fixtures';

const FX = path.resolve(__dirname, '..', 'fixtures');

async function qcOfBytes(bytes: Uint8Array, format: DecodeFormat): Promise<FileQcReport> {
  const decoded = await decodeAll(bytes, format, 't', 's');
  if (!decoded.ok) throw new Error(decoded.message);
  const result = runFileQcWithEssentia(decoded.value.pcm, decoded.value.sampleRate);
  if (!result.ok) throw new Error(result.error.message);
  return result.value;
}

describe('File QC on clean repo fixtures', () => {
  for (const [name, format] of [
    ['5s-48khz-stereo.wav', 'wav'],
    ['5s-48khz-stereo.flac', 'flac'],
    ['5s-48khz-stereo.mp3', 'mp3'],
  ] as const) {
    it(`${name} passes QC with no issues`, async () => {
      const report = await qcOfBytes(new Uint8Array(fs.readFileSync(path.join(FX, name))), format);
      expect(report).toEqual({ ok: true, issues: [] });
    });
  }
});

describe('File QC on generated hostile WAV files', () => {
  const cases: ReadonlyArray<readonly [HostileKind, string, 'flag' | 'reject']> = [
    ['clicks', 'CLICK_DETECTED', 'flag'],
    ['saturation', 'SATURATION_DETECTED', 'flag'],
    ['discontinuity', 'DISCONTINUITY_DETECTED', 'reject'],
    ['truePeakFlag', 'TRUE_PEAK_EXCEEDED', 'flag'],
    ['truePeakReject', 'TRUE_PEAK_EXCEEDED', 'reject'],
  ];
  for (const [kind, code, severity] of cases) {
    it(`${kind} raises ${code} (${severity})`, async () => {
      const report = await qcOfBytes(hostileWav(kind), 'wav');
      expect(report.ok).toBe(false);
      const issue = report.issues.find((candidate) => candidate.code === code);
      expect(issue).toBeDefined();
      expect(issue?.severity).toBe(severity);
      expect(issue?.detail).toBeTruthy();
    });
  }

  it('reports exactly the 12 injected clicks and nothing that rejects', async () => {
    const report = await qcOfBytes(hostileWav('clicks'), 'wav');
    expect(report.issues.find((issue) => issue.code === 'CLICK_DETECTED')?.detail).toBe('12 click event(s)');
    expect(report.issues.some((issue) => issue.severity === 'reject')).toBe(false);
  });
});

describe('File QC input validation', () => {
  it('returns INVALID_PCM for non-finite samples', () => {
    const pcm = new Float32Array(44100);
    pcm[3] = Number.NaN;
    expect(runFileQcWithEssentia(pcm, 44100)).toMatchObject({
      ok: false,
      error: { code: 'INVALID_PCM' },
    });
  });

  it('reports timings for Essentia initialization and detector passes', () => {
    const vector = { size: () => 0, delete: () => undefined };
    const engine: QcEngine = {
      arrayToVector: () => ({ delete: () => undefined }),
      ClickDetector: () => ({ starts: vector, ends: vector }),
      SaturationDetector: () => ({ starts: vector, ends: vector }),
      DiscontinuityDetector: () => ({
        discontinuityLocations: vector,
        discontinuityAmplitudes: vector,
      }),
      shutdown: () => undefined,
    };
    const events: QcDiagnosticEvent[] = [];
    const result = runFileQc(new Float32Array(512).fill(0.25), 44100, () => engine, (event) => {
      events.push(event);
    });

    expect(result.ok).toBe(true);
    expect(events).toEqual(expect.arrayContaining([
      expect.objectContaining({ stage: 'Essentia engine initialization', phase: 'complete' }),
      expect.objectContaining({ stage: 'click detector', phase: 'complete', totalFrames: 1 }),
      expect.objectContaining({ stage: 'saturation detector', phase: 'complete', totalFrames: 1 }),
      expect.objectContaining({ stage: 'discontinuity detector', phase: 'complete', totalFrames: 1 }),
    ]));
  });
});
