import { randomUUID } from 'node:crypto';
import { spawn } from 'node:child_process';
import * as http from 'node:http';
import { createRequire } from 'node:module';
import { readFile } from 'node:fs/promises';
import * as path from 'node:path';
import { fileURLToPath } from 'node:url';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import ffmpegPath from 'ffmpeg-static';
import { ExportEncoder } from '../../packages/core/src/dsp/encoder';
import { createLogger } from '../../packages/core/src/telemetry/logger';
import { EngineClient } from '../../packages/adapter/src/engine-client';
import { processEnrichmentQueue } from '../../packages/gateway/src/enrichment-consumer';
import { createIngestLocalRoute } from '../../packages/gateway/src/routes/ingest-local';
import type {
  IdempotencyStore,
  IdempotencyResult,
  StoredRecord,
} from '../../packages/gateway/src/idempotency/store';
import { verifyRequest } from '../../packages/gateway/src/interceptor';
import type { InterceptorDeps, TokenClaims } from '../../packages/gateway/src/interceptor';
import { validateIdempotencyKey } from '../../packages/gateway/src/idempotency/validate';

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const repoRoot = path.resolve(__dirname, '../..');
const gatewayRequire = createRequire(path.resolve(repoRoot, 'packages/gateway/package.json'));
interface GatePostgresContainer {
  getHost(): string;
  getMappedPort(port: number): number;
  getUsername(): string;
  getPassword(): string;
  getDatabase(): string;
  stop(): Promise<void>;
}
interface GatePostgresBuilder {
  withDatabase(name: string): GatePostgresBuilder;
  withUsername(name: string): GatePostgresBuilder;
  withPassword(password: string): GatePostgresBuilder;
  start(): Promise<GatePostgresContainer>;
}
const { PostgreSqlContainer } = gatewayRequire('@testcontainers/postgresql') as {
  PostgreSqlContainer: new (image: string) => GatePostgresBuilder;
};
type GatePool = Parameters<typeof processEnrichmentQueue>[0]['pool'];
const { Pool } = gatewayRequire('pg') as {
  Pool: new (options: {
    host: string;
    port: number;
    user: string;
    password: string;
    database: string;
  }) => GatePool;
};
const auditTracks = [
  'Agustin Pietrocola - Another Galaxy.mp3',
  'Alex Swank - Hope.mp3',
  'Cook   Stans - World Switch.mp3',
  'Dj Meoz - Midnight Musing.mp3',
  'Haft - Magenta (Kebin Van Reeken   Integral Bread Remix).mp3',
  'Juan Deminicis - Oscillations.mp3',
] as const;
const testUserId = '11111111-1111-1111-1111-111111111111';
const tenantId = 'otomix';
const sampleRate = 44100;
const testTimeout = 600000;

function makeIdempotencyStore(): IdempotencyStore {
  const records = new Map<string, StoredRecord>();
  return {
    async withIdempotency<T>(
      key: string,
      fingerprint: string,
      handler: () => Promise<T>
    ): Promise<IdempotencyResult<T>> {
      const existing = records.get(key);
      if (existing) {
        if (existing.fingerprint !== fingerprint) return { status: 'conflict' };
        if (existing.status === 'completed')
          return { status: 'replay', response: existing.response as T };
        return { status: 'conflict' };
      }
      records.set(key, { fingerprint, status: 'in_progress' });
      try {
        const response = await handler();
        records.set(key, { fingerprint, status: 'completed', response });
        return { status: 'fresh', response };
      } catch (error) {
        records.delete(key);
        throw error;
      }
    },
    async getResponse(key) {
      return records.get(key) ?? null;
    },
    async getTTL() {
      return 86400;
    },
    async close() {},
  };
}

function postAudio(
  baseUrl: string,
  filename: string,
  audio: Buffer
): Promise<{ status: number; body: Record<string, unknown> }> {
  return new Promise((resolve, reject) => {
    const request = http.request(
      `${baseUrl}/api/v1/ingest/local`,
      {
        method: 'POST',
        headers: {
          authorization: 'Bearer p12-gate-test-token',
          'content-type': 'application/octet-stream',
          'content-length': audio.length,
          'idempotency-key': randomUUID(),
          'x-filename': filename,
        },
      },
      (response) => {
        const chunks: Buffer[] = [];
        response.on('data', (chunk: Buffer) => chunks.push(chunk));
        response.on('end', () => {
          try {
            resolve({
              status: response.statusCode ?? 0,
              body: JSON.parse(Buffer.concat(chunks).toString('utf8')) as Record<string, unknown>,
            });
          } catch (error) {
            reject(error);
          }
        });
      }
    );
    request.on('error', reject);
    request.end(audio);
  });
}

function decodeWithFfmpeg(
  encoded: Uint8Array
): Promise<{ code: number | null; output: Buffer; stderr: string }> {
  if (!ffmpegPath) throw new Error('FFmpeg executable is unavailable');
  const child = spawn(
    ffmpegPath,
    [
      '-hide_banner',
      '-loglevel',
      'error',
      '-i',
      'pipe:0',
      '-f',
      'f32le',
      '-acodec',
      'pcm_f32le',
      '-ar',
      String(sampleRate),
      '-ac',
      '1',
      'pipe:1',
    ],
    { windowsHide: true, stdio: ['pipe', 'pipe', 'pipe'] }
  );

  return new Promise((resolve, reject) => {
    const output: Buffer[] = [];
    let stderr = '';
    let inputError: Error | undefined;
    child.stdout.on('data', (chunk: Buffer) => output.push(chunk));
    child.stderr.on('data', (chunk: Buffer) => {
      stderr += chunk.toString();
    });
    child.stdin.on('error', (error: Error) => {
      inputError = error;
    });
    child.on('error', reject);
    child.on('close', (code) => {
      if (inputError) {
        reject(inputError);
        return;
      }
      resolve({ code, output: Buffer.concat(output), stderr });
    });
    child.stdin.end(encoded);
  });
}

describe('P12 backend-complete gate', () => {
  let container: GatePostgresContainer;
  let pool: GatePool;
  let server: http.Server;
  let baseUrl: string;

  beforeAll(async () => {
    container = await new PostgreSqlContainer('postgres:16-alpine')
      .withDatabase('p12_gate')
      .withUsername('p12_gate')
      .withPassword('p12_gate')
      .start();
    pool = new Pool({
      host: container.getHost(),
      port: container.getMappedPort(5432),
      user: container.getUsername(),
      password: container.getPassword(),
      database: container.getDatabase(),
    });

    await pool.query(`
      CREATE TABLE users (user_id uuid PRIMARY KEY);
      CREATE TABLE tracks (
        track_id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
        tenant_id text NOT NULL,
        owner_id uuid NOT NULL REFERENCES users(user_id),
        content_sha256 bytea NOT NULL,
        format text NOT NULL,
        duration_ms integer NOT NULL CHECK (duration_ms > 0),
        storage_key text NOT NULL,
        created_at timestamptz NOT NULL DEFAULT now(),
        UNIQUE (tenant_id, owner_id, content_sha256)
      );
      CREATE TABLE features (
        feature_id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
        tenant_id text NOT NULL,
        track_id uuid NOT NULL,
        schema_version text NOT NULL,
        bpm numeric(6,3),
        camelot_key text,
        energy_scalar numeric(5,4),
        energy_stars smallint,
        mixability numeric(5,4),
        groove_mode text,
        registry_json jsonb NOT NULL,
        analysis_status text NOT NULL DEFAULT 'placeholder',
        error_code text,
        analyzed_at timestamptz NOT NULL DEFAULT now(),
        UNIQUE (tenant_id, track_id, schema_version)
      );
      CREATE TABLE global_track_metadata (
        content_sha256 text PRIMARY KEY,
        raw_analysis_data jsonb NOT NULL DEFAULT '{}',
        analysis_version text NOT NULL,
        created_at timestamptz NOT NULL DEFAULT now(),
        updated_at timestamptz NOT NULL DEFAULT now()
      );
      CREATE TABLE source_declarations (
        declaration_id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
        tenant_id text NOT NULL,
        user_id uuid NOT NULL REFERENCES users(user_id),
        scope text NOT NULL,
        terms_version text NOT NULL,
        declared_at timestamptz NOT NULL
      );
      CREATE TABLE outbox (
        message_id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
        tenant_id text NOT NULL,
        topic text NOT NULL,
        payload jsonb NOT NULL,
        created_at timestamptz NOT NULL DEFAULT now(),
        delivered_at timestamptz,
        delivery_status text
      );
    `);
    await pool.query('INSERT INTO users (user_id) VALUES ($1)', [testUserId]);

    const claims: TokenClaims = {
      sub: testUserId,
      tenant_id: tenantId,
      jti: randomUUID(),
      iat: 0,
      exp: 9999999999,
    };
    const interceptorDeps: InterceptorDeps = {
      verifyToken: {
        verify: async (token) => {
          if (token !== 'p12-gate-test-token') throw new Error('INVALID_TOKEN');
          return claims;
        },
      },
      isDenied: async () => false,
      getEffectivePermissions: async () => new Set(['local:process']),
      expectedTenantId: tenantId,
    };
    const handler = createIngestLocalRoute({
      pool,
      idempotencyStore: makeIdempotencyStore(),
      logger: createLogger({ service: 'p12-gate-test' }),
      maxBodyBytes: 64 * 1024 * 1024,
      rateLimitCapacity: auditTracks.length + 1,
    });
    server = http.createServer(async (request, response) => {
      if (request.method !== 'POST' || request.url !== '/api/v1/ingest/local') {
        response.statusCode = 404;
        response.end();
        return;
      }
      const verified = await verifyRequest(request, interceptorDeps);
      if (!verified.ok) {
        response.statusCode = verified.code === 'UNAUTHENTICATED' ? 401 : 403;
        response.end(JSON.stringify({ error: verified.code, message: verified.message }));
        return;
      }
      let idempotencyValidated = false;
      validateIdempotencyKey(request, response, () => {
        idempotencyValidated = true;
      });
      if (idempotencyValidated) await handler(request, response, verified.claims);
    });
    await new Promise<void>((resolve) => server.listen(0, resolve));
    const address = server.address();
    if (!address || typeof address === 'string')
      throw new Error('Gate HTTP server did not bind a TCP port');
    baseUrl = `http://127.0.0.1:${address.port}`;
  }, testTimeout);

  afterAll(async () => {
    if (server) {
      await new Promise<void>((resolve, reject) => {
        server.close((error) => (error ? reject(error) : resolve()));
      });
    }
    if (pool) await pool.end();
    if (container) await container.stop();
  }, testTimeout);

  it(
    'ingests and analyzes all six real audit MP3s and independently decodes both exports',
    async () => {
      const engineWorker = path.resolve(repoRoot, 'packages/workers/dist/engine-isolated.js');
      const engine = new EngineClient(engineWorker);
      const logger = createLogger({ service: 'p12-gate-enrichment' });
      const trackIds: string[] = [];

      for (const filename of auditTracks) {
        const source = await readFile(path.resolve(repoRoot, 'MP3', filename));
        const response = await postAudio(baseUrl, filename, source);
        expect(response.status, filename).toBe(202);
        expect(response.body.format, filename).toBe('mp3');
        expect(typeof response.body.track_id, filename).toBe('string');
        if (typeof response.body.track_id !== 'string')
          throw new Error(`Missing track ID for ${filename}`);
        trackIds.push(response.body.track_id);

        const queueResult = await processEnrichmentQueue(
          {
            pool,
            workerRegistry: { get: () => ({ path: engineWorker }) },
            engine,
            logger,
          },
          1
        );
        expect(queueResult, filename).toEqual({ processed: 1, failed: 0 });
      }

      const featureRows = await pool.query<{
        track_id: string;
        bpm: string | null;
        key_temperley: string | null;
        analysis_status: string;
      }>(
        `SELECT track_id, bpm, registry_json->>'key_temperley' AS key_temperley, analysis_status
       FROM features WHERE track_id = ANY($1::uuid[])`,
        [trackIds]
      );
      expect(featureRows.rows).toHaveLength(auditTracks.length);
      expect(featureRows.rows.every((row) => row.analysis_status === 'complete')).toBe(true);
      expect(featureRows.rows.some((row) => row.analysis_status === 'placeholder')).toBe(false);
      expect(featureRows.rows.every((row) => row.bpm !== null && row.key_temperley !== null)).toBe(
        true
      );
      expect(new Set(featureRows.rows.map((row) => row.bpm)).size).toBeGreaterThan(1);
      expect(new Set(featureRows.rows.map((row) => row.key_temperley)).size).toBeGreaterThan(1);

      const firstSource = await readFile(path.resolve(repoRoot, 'MP3', auditTracks[0]));
      const { decodeAll } = await import('../../packages/workers/src/decode');
      const decoded = await decodeAll(firstSource, 'mp3', 'p12-gate', 'export-source');
      expect(decoded.ok).toBe(true);
      if (!decoded.ok) throw new Error(`Could not decode ${auditTracks[0]}: ${decoded.message}`);
      const pcm = decoded.value.pcm.slice(0, sampleRate * 10);
      const encoder = new ExportEncoder();
      for (const output of [
        await encoder.encode(pcm, 'mp3', sampleRate, 128),
        await encoder.encode(pcm, 'flac', sampleRate),
      ]) {
        const roundTrip = await decodeWithFfmpeg(output);
        expect(roundTrip.code, roundTrip.stderr).toBe(0);
        expect(roundTrip.output.byteLength).toBeGreaterThan(0);
      }
    },
    testTimeout
  );
});
