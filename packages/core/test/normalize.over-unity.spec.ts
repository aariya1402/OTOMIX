import { describe, expect, it } from 'vitest';
import { readFile } from 'node:fs/promises';
import * as path from 'node:path';
import { fileURLToPath } from 'node:url';
import type { Logger, LogRecord } from '@otomix/core';
import { decodeAll } from '../../workers/src/decode';

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const auditFiles = [
  'Dj Meoz - Midnight Musing.mp3',
  'Juan Deminicis - Oscillations.mp3',
];

function peakAmplitude(samples: Float32Array): number {
  let peak = 0;
  for (const sample of samples) peak = Math.max(peak, Math.abs(sample));
  return peak;
}

describe('PCM scale-to-peak normalization (P12-T02-S01-M01)', () => {
  it('scales both real audit MP3s to unity and logs one measured warning per file', async () => {
    for (const filename of auditFiles) {
      const bytes = new Uint8Array(await readFile(path.resolve(__dirname, '../../../MP3', filename)));
      const records: LogRecord[] = [];
      const logger: Logger = { log: (record) => { records.push(record); } };
      const result = await decodeAll(bytes, 'mp3', filename, 'normalize-over-unity', logger);

      expect(result.ok).toBe(true);
      if (!result.ok) throw new Error(`Could not decode ${filename}: ${result.message}`);
      expect(peakAmplitude(result.value.pcm)).toBeLessThanOrEqual(1);
      for (const channel of result.value.stereo ?? []) {
        expect(peakAmplitude(channel)).toBeLessThanOrEqual(1);
      }
      expect(Math.max(peakAmplitude(result.value.pcm), ...(result.value.stereo ?? []).map(peakAmplitude)))
        .toBeCloseTo(1, 5);

      const warnings = records.filter((record) =>
        record.event === 'PCM_OVER_UNITY' && record.trace_id === filename,
      );
      expect(warnings).toHaveLength(1);
      expect(warnings[0]?.measured_peak).toBeGreaterThan(1);
    }
  }, 30000);
});
