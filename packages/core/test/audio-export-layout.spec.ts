import { describe, expect, it } from 'vitest';
import {
  EXPORT_FORMATS,
  ExportFormatUnavailableError,
  encodeExport,
  exportFileName,
  getExportFormat,
} from '../src/audio/export-formats';
import { planMixLayout } from '../src/audio/mix-layout';

describe('planMixLayout', () => {
  it('lays a single track out with unity gain', () => {
    const layout = planMixLayout([10]);
    expect(layout.starts).toEqual([0]);
    expect(layout.totalDuration).toBe(10);
    expect(layout.gains[0]).toEqual([{ time: 0, value: 1 }]);
  });

  it('overlaps tracks by the capped crossfade, like the live player', () => {
    const layout = planMixLayout([10, 12]);
    expect(layout.starts).toEqual([0, 6]);
    expect(layout.overlaps).toEqual([0, 4]);
    expect(layout.totalDuration).toBe(18);
    expect(layout.gains[0]).toEqual([
      { time: 0, value: 1 },
      { time: 6, value: 1 },
      { time: 10, value: 0 },
    ]);
    expect(layout.gains[1]).toEqual([
      { time: 0, value: 0 },
      { time: 6, value: 0 },
      { time: 10, value: 1 },
    ]);
  });

  it('shrinks the crossfade for short tracks without duplicate envelope times', () => {
    const layout = planMixLayout([3, 10]);
    expect(layout.starts).toEqual([0, 0]);
    expect(layout.totalDuration).toBe(10);
    expect(layout.gains[0]).toEqual([
      { time: 0, value: 1 },
      { time: 3, value: 0 },
    ]);
  });

  it('starts a fade-out from the current level when it begins mid fade-in', () => {
    const layout = planMixLayout([5, 5, 5]);
    expect(layout.starts).toEqual([0, 1, 2]);
    expect(layout.gains[1]).toEqual([
      { time: 0, value: 0 },
      { time: 1, value: 0 },
      { time: 2, value: 0.25 },
      { time: 6, value: 0 },
    ]);
    for (const points of layout.gains) {
      points.slice(1).forEach((point, i) => expect(point.time).toBeGreaterThan(points[i]!.time));
    }
  });

  it('rejects non-positive durations', () => {
    expect(() => planMixLayout([0])).toThrow(RangeError);
    expect(() => planMixLayout([5, Number.NaN])).toThrow(RangeError);
  });
});

describe('export formats', () => {
  it('marks WAV, FLAC and MP3 all active', () => {
    expect(EXPORT_FORMATS.map((f) => [f.id, f.available])).toEqual([
      ['wav', true],
      ['flac', true],
      ['mp3', true],
    ]);
    expect(getExportFormat('mp3').unavailableReason).toBeUndefined();
  });

  it('dispatches WAV and FLAC in core; MP3 is encoded by the UI package, not core', () => {
    const pcm = [new Float32Array(64)];
    expect(String.fromCharCode(...encodeExport('wav', pcm, 44100).subarray(0, 4))).toBe('RIFF');
    expect(String.fromCharCode(...encodeExport('flac', pcm, 44100).subarray(0, 4))).toBe('fLaC');
    expect(() => encodeExport('mp3', pcm, 44100)).toThrow(/encoded by the UI package/);
    expect(() => encodeExport('mp3', pcm, 44100)).not.toThrow(ExportFormatUnavailableError);
  });

  it('names files with the format extension', () => {
    expect(exportFileName('wav')).toBe('otomix-mix.wav');
    expect(exportFileName('flac')).toBe('otomix-mix.flac');
  });
});
