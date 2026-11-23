import { describe, expect, it, vi } from 'vitest';
import type { Pool } from 'pg';
import type { EngineRunner, LogRecord, Logger } from '@otomix/core';
import { processEnrichmentQueue } from '../src/enrichment-consumer';

describe('enrichment missing-field handling (P12-T01-S03-M01)', () => {
  it('marks a missing BPM as an analysis error without persisting BPM', async () => {
    const featureRow: {
      analysis_status: string;
      error_code: string | null;
      bpm: number | null;
    } = {
      analysis_status: 'pending',
      error_code: null,
      bpm: null,
    };
    const trackId = '565e2ab2-2376-495b-9a9e-c242ba705fb5';
    const tenantId = 'otomix';
    const message = {
      message_id: '99e8ef9b-5998-4ed1-8d75-1fc881067ca7',
      topic: 'otomix.enrichment.request',
      payload: {
        track_id: trackId,
        tenant_id: tenantId,
        content_sha256: 'a'.repeat(64),
        format: 'mp3',
        pcm_buffer_base64: 'AAAAAA==',
        sample_rate: 44100,
        channels: 1,
        length: 1,
        worker_id: 'essentia-primary',
        analysis_version: '1.2.0',
      },
    };
    const query = vi.fn(async (sql: string, values: unknown[] = []) => {
      if (sql.includes('SELECT message_id, topic, payload')) {
        return { rows: [message] };
      }
      if (sql.includes("analysis_status = 'error'")) {
        featureRow.analysis_status = 'error';
        featureRow.error_code = String(values[2]);
        featureRow.bpm = null;
      }
      if (sql.includes('SELECT analysis_status, error_code, bpm')) {
        return { rows: [featureRow] };
      }
      return { rows: [] };
    });
    const client = { query, release: vi.fn() };
    const pool = {
      connect: async () => client,
      query: async () => ({ rows: [] }),
    } as unknown as Pool;
    const logs: LogRecord[] = [];
    const logger: Logger = { log: (record) => { logs.push(record); } };
    const engine: EngineRunner = {
      async runAnalysis() {
        return { status: 'success', features: {} };
      },
    };

    const result = await processEnrichmentQueue({
      pool,
      workerRegistry: { get: () => ({ path: 'worker' }) },
      engine,
      logger,
    });

    expect(result).toEqual({ processed: 0, failed: 1 });
    expect(query).toHaveBeenCalledWith(
      expect.stringContaining("analysis_status = 'error'"),
      [trackId, tenantId, 'ANALYSIS_FIELD_MISSING'],
    );
    const persisted = await client.query(
      'SELECT analysis_status, error_code, bpm FROM features',
    );
    expect(persisted.rows[0]).toEqual({
      analysis_status: 'error',
      error_code: 'ANALYSIS_FIELD_MISSING',
      bpm: null,
    });
    expect(logs).toContainEqual(expect.objectContaining({
      level: 'error',
      event: 'enrichment.analysis_field_missing',
      track_id: trackId,
      field: 'bpm',
      error_code: 'ANALYSIS_FIELD_MISSING',
    }));
    expect(query.mock.calls.some(([sql]) => sql.includes('INSERT INTO features'))).toBe(false);
  });
});
