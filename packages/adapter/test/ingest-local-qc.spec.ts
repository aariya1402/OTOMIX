// OTOMIX Item 5 · ingestLocal File QC policy, driven by the real decoder and real Essentia QC.
import { describe, it, expect } from 'vitest';
import * as fs from 'node:fs';
import * as path from 'node:path';
import { ingestLocal, LocalIngestError } from '../src/ingest/ingest-local';
import type { LocalIngestDeps } from '../src/ingest/ingest-local';
import { sniffForLocal } from '../src/ingest/sniff';
import { extractTagsForLocal } from '../src/ingest/tags';
import { decodeAll } from '../../workers/src/decode';
import type { DecodeFormat } from '../../workers/src/decode';
import { runFileQcWithEssentia } from '../../workers/src/essentia-browser';
import { hostileWav } from '../../workers/test/qc/hostile-fixtures';

function realDeps(withQc: boolean): LocalIngestDeps {
  return {
    sniff: (bytes, filename) => sniffForLocal(bytes, filename),
    checkLimits: () => {},
    decode: async (bytes, format) => {
      const decoded = await decodeAll(bytes, format as DecodeFormat, 't', 's');
      return decoded.ok ? decoded : { ok: false, message: decoded.message };
    },
    extractTags: (bytes, format) => {
      const tags = extractTagsForLocal(bytes, format as DecodeFormat);
      return { displayMetadata: Object.fromEntries(Object.entries(tags.displayMetadata)) };
    },
    ...(withQc
      ? {
          qc: async (pcm: Float32Array, sampleRate: number) => {
            const result = runFileQcWithEssentia(pcm, sampleRate);
            if (!result.ok) throw new Error(result.error.message);
            return result.value;
          },
        }
      : {}),
  };
}

const CLEAN_WAV = new Uint8Array(
  fs.readFileSync(path.resolve(__dirname, '../../workers/test/fixtures/5s-48khz-stereo.wav'))
);

describe('ingestLocal File QC policy', () => {
  it('passes a clean fixture and reports an empty QC report', async () => {
    const result = await ingestLocal({ bytes: CLEAN_WAV, filename: 'clean.wav' }, realDeps(true));
    expect(result.qc).toEqual({ ok: true, issues: [] });
  });

  it('does not run QC (and returns no report) when no qc dep is supplied', async () => {
    const result = await ingestLocal({ bytes: CLEAN_WAV, filename: 'clean.wav' }, realDeps(false));
    expect(result.qc).toBeUndefined();
  });

  it('rejects a discontinuity with INVALID_ARGUMENT naming the detector code', async () => {
    const error = await ingestLocal(
      { bytes: hostileWav('discontinuity'), filename: 'jump.wav' },
      realDeps(true)
    ).catch((caught: unknown) => caught);
    expect(error).toBeInstanceOf(LocalIngestError);
    expect(error).toMatchObject({ code: 'INVALID_ARGUMENT' });
    expect((error as Error).message).toContain('DISCONTINUITY_DETECTED');
  });

  it('rejects clearly clipped inter-sample peaks (> +1 dBTP)', async () => {
    const error = await ingestLocal(
      { bytes: hostileWav('truePeakReject'), filename: 'tp.wav' },
      realDeps(true)
    ).catch((caught: unknown) => caught);
    expect(error).toMatchObject({ code: 'INVALID_ARGUMENT' });
    expect((error as Error).message).toContain('TRUE_PEAK_EXCEEDED');
  });

  it.each([
    ['clicks', 'CLICK_DETECTED'],
    ['saturation', 'SATURATION_DETECTED'],
    ['truePeakFlag', 'TRUE_PEAK_EXCEEDED'],
  ] as const)('flags %s without rejecting: the report is kept on the result', async (kind, code) => {
    const result = await ingestLocal({ bytes: hostileWav(kind), filename: `${kind}.wav` }, realDeps(true));
    expect(result.qc?.ok).toBe(false);
    expect(result.qc?.issues.map((issue) => issue.code)).toContain(code);
    expect(result.qc?.issues.every((issue) => issue.severity === 'flag')).toBe(true);
  });
});
