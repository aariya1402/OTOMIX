import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { PostgreSqlContainer, type StartedPostgreSqlContainer } from '@testcontainers/postgresql';
import { Pool } from 'pg';
import { PassThrough } from 'node:stream';
import type { IncomingMessage, ServerResponse } from 'node:http';
import { readFile } from 'node:fs/promises';
import { readFileSync } from 'node:fs';
import * as path from 'node:path';
import { fileURLToPath } from 'node:url';
import { EngineClient } from '../../adapter/src/engine-client';
import { createLogger } from '@otomix/core';
import { processEnrichmentQueue } from '../src/enrichment-consumer';
import { createIngestLocalRoute } from '../src/routes/ingest-local';
import { runDecodeWorker } from '../src/ingest/decode-worker';
import type { IdempotencyStore } from '../src/idempotency/store';
import type { TokenClaims } from '../src/interceptor';

const TEST_TIMEOUT = 180_000;
const TENANT_ID = 'otomix';
const OWNER_ID = '11111111-1111-1111-1111-111111111111';
const __dirname = path.dirname(fileURLToPath(import.meta.url));

function migrationUp(fileName: string): string {
  const contents = readFileSync(path.resolve(__dirname, '../../db/migrations', fileName), 'utf8');
  const downAt = contents.indexOf('-- Down');
  return downAt < 0 ? contents : contents.slice(0, downAt);
}

function makeIdempotencyStore(): IdempotencyStore {
  return {
    async withIdempotency<T>(_key: string, _fingerprint: string, handler: () => Promise<T>) {
      return { status: 'fresh', response: await handler() };
    },
    async getResponse() {
      return null;
    },
    async getTTL() {
      return 0;
    },
    async close() {},
  };
}

describe('P12-T01-S02-M01 ingest analysis persistence', () => {
  let container: StartedPostgreSqlContainer;
  let adminPool: Pool;
  let appPool: Pool;

  beforeAll(async () => {
    container = await new PostgreSqlContainer('postgres:16-alpine')
      .withDatabase('test')
      .withUsername('test')
      .withPassword('test')
      .start();

    const connection = {
      host: container.getHost(),
      port: container.getMappedPort(5432),
      user: container.getUsername(),
      password: container.getPassword(),
      database: container.getDatabase(),
    };
    adminPool = new Pool(connection);
    appPool = new Pool(connection);

    const client = await adminPool.connect();
    try {
      await client.query('CREATE EXTENSION IF NOT EXISTS pgcrypto');
      await client.query(migrationUp('001_core.sql'));
      await client.query(migrationUp('002_rls.sql'));
      await client.query(migrationUp('003_global_features_jsonb.sql'));
      await client.query(
        'INSERT INTO users (user_id, tenant_id, role, tier) VALUES ($1, $2, $3, $4)',
        [OWNER_ID, TENANT_ID, 'end_user', 1],
      );
      await client.query(migrationUp('007_tracks_source_declarations.sql'));
      await client.query(migrationUp('009_features_analysis_status.sql'));
      await client.query(migrationUp('010_source_declaration_registration_scope.sql'));
      await client.query(migrationUp('011_pending_analysis_support.sql'));
      await client.query(migrationUp('012_analysis_error_status.sql'));
    } finally {
      client.release();
    }
  }, TEST_TIMEOUT);

  afterAll(async () => {
    if (appPool) await appPool.end();
    if (adminPool) await adminPool.end();
    if (container) await container.stop();
  }, TEST_TIMEOUT);

  it('stores measured features after one analysis job for repeated real-file ingest', async () => {
    const filename = 'Alex Swank - Hope.mp3';
    const file = new Uint8Array(
      await readFile(path.resolve(__dirname, '../../../MP3', filename)),
    );
    const decoded = await runDecodeWorker(file, 'mp3');
    expect(decoded.ok).toBe(true);
    if (!decoded.ok) throw new Error(`Reference audio decode failed: ${decoded.message}`);

    const workerPath = path.resolve(__dirname, '../../workers/dist/engine-isolated.js');
    const engine = new EngineClient(workerPath);
    const reference = await engine.runAnalysis({
      pcm_buffer: Buffer.from(
        decoded.value.pcm.buffer,
        decoded.value.pcm.byteOffset,
        decoded.value.pcm.byteLength,
      ).toString('base64'),
      sample_rate: decoded.value.sampleRate,
      channels: 1,
      length: decoded.value.pcm.length,
    });
    expect(reference.status).toBe('success');
    if (reference.status !== 'success') throw new Error(reference.message);
    expect(typeof reference.features.bpm).toBe('number');
    expect(typeof reference.features.key_temperley).toBe('number');

    const route = createIngestLocalRoute({
      pool: appPool,
      idempotencyStore: makeIdempotencyStore(),
      logger: createLogger({ service: 'p12-ingest-test' }),
      maxBodyBytes: file.length + 1,
    });
    const claims: TokenClaims = {
      sub: OWNER_ID,
      tenant_id: TENANT_ID,
      jti: 'p12-ingest-test',
      iat: 0,
      exp: 9999999999,
    };

    async function ingest(): Promise<{ status: number; body: Record<string, unknown> }> {
      const request = new PassThrough() as PassThrough & IncomingMessage;
      Object.assign(request, {
        headers: {
          'content-length': String(file.length),
          'x-filename': filename,
        },
      });
      let responseBody: Record<string, unknown> = {};
      const response = {
        statusCode: 0,
        setHeader() {},
        end(value?: string | Buffer) {
          responseBody = JSON.parse(String(value)) as Record<string, unknown>;
        },
      } as unknown as ServerResponse;

      const handled = route(request, response, claims);
      request.end(file);
      await handled;
      return { status: response.statusCode, body: responseBody };
    }

    const first = await ingest();
    expect(first.status).toBe(202);
    expect(first.body.enrichment_status).toBe('pending');
    const trackId = String(first.body.track_id);

    const pending = await appPool.query(
      `SELECT analysis_status, bpm, camelot_key
       FROM features WHERE tenant_id = $1 AND track_id = $2`,
      [TENANT_ID, trackId],
    );
    expect(pending.rows).toHaveLength(1);
    expect(pending.rows[0].analysis_status).toBe('pending');
    expect(pending.rows[0].bpm).toBeNull();
    expect(pending.rows[0].camelot_key).toBeNull();

    const second = await ingest();
    expect(second.status).toBe(202);
    expect(second.body.track_id).toBe(trackId);
    const jobs = await appPool.query(
      `SELECT count(*)::int AS count FROM outbox
       WHERE tenant_id = $1
         AND topic = 'otomix.enrichment.request'
         AND payload->>'track_id' = $2
         AND delivered_at IS NULL`,
      [TENANT_ID, trackId],
    );
    expect(jobs.rows[0].count).toBe(1);

    const result = await processEnrichmentQueue({
      pool: appPool,
      workerRegistry: { get: () => ({ path: workerPath }) },
      engine,
      logger: createLogger({ service: 'p12-enrichment-test' }),
    });
    expect(result).toEqual({ processed: 1, failed: 0 });

    const complete = await appPool.query(
      `SELECT analysis_status, bpm, registry_json
       FROM features WHERE tenant_id = $1 AND track_id = $2`,
      [TENANT_ID, trackId],
    );
    expect(complete.rows[0].analysis_status).toBe('complete');
    expect(Number(complete.rows[0].bpm)).toBeCloseTo(Number(reference.features.bpm), 2);
    expect(complete.rows[0].registry_json.key_temperley)
      .toBe(reference.features.key_temperley);
  }, TEST_TIMEOUT);
});
