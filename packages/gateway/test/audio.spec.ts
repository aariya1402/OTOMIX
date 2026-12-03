import { readFileSync } from 'node:fs';
import { mkdtemp, readdir, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import express from 'express';
import { Client, Pool } from 'pg';
import { PostgreSqlContainer, StartedPostgreSqlContainer } from '@testcontainers/postgresql';
import request from 'supertest';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { mountAudioRoutes } from '../src/routes/audio.js';

const USER_ID = '11111111-1111-4111-8111-111111111111';
const TENANT_ID = 'otomix';
const TEST_TIMEOUT = 180_000;

function loadUp(migration: string): string {
  const path = join(__dirname, '..', '..', 'db', 'migrations', migration);
  const raw = readFileSync(path, 'utf8');
  const downSection = raw.indexOf('-- Down');
  return downSection < 0 ? raw : raw.slice(0, downSection);
}

describe('POST /api/v1/ingest-metadata', () => {
  let container: StartedPostgreSqlContainer;
  let adminClient: Client;
  let pool: Pool;
  let audioDirectory: string;
  let app: express.Express;

  beforeAll(async () => {
    container = await new PostgreSqlContainer('postgres:16-alpine')
      .withDatabase('test')
      .withUsername('test')
      .withPassword('test')
      .start();

    const connectionString = container.getConnectionUri();
    adminClient = new Client({ connectionString });
    pool = new Pool({ connectionString });
    await adminClient.connect();

    await adminClient.query('CREATE EXTENSION IF NOT EXISTS pgcrypto');
    await adminClient.query(loadUp('001_core.sql'));
    await adminClient.query(loadUp('002_rls.sql'));
    await adminClient.query(loadUp('007_tracks_source_declarations.sql'));
    await adminClient.query(loadUp('011_track_title.sql'));
    await adminClient.query(loadUp('012_features_title.sql'));
    await adminClient.query(loadUp('013_features_audio_url.sql'));
    await adminClient.query(
      'INSERT INTO users (user_id, tenant_id, role, tier) VALUES ($1, $2, $3, $4);',
      [USER_ID, TENANT_ID, 'end_user', 1]
    );

    audioDirectory = await mkdtemp(join(tmpdir(), 'otomix-audio-test-'));
    app = express();
    app.use(express.json());
    app.use((req, _res, next) => {
      Object.assign(req, {
        claims: {
          sub: USER_ID,
          tenant_id: TENANT_ID,
          jti: 'test-jti',
          iat: 0,
          exp: 9999999999,
        },
      });
      next();
    });
    mountAudioRoutes(app, { pool, audioDirectory });
  }, TEST_TIMEOUT);

  afterAll(async () => {
    if (pool) await pool.end();
    if (adminClient) await adminClient.end();
    if (audioDirectory) await rm(audioDirectory, { recursive: true, force: true });
    if (container) await container.stop();
  }, TEST_TIMEOUT);

  const metadata = {
    filename: 'local-track.mp3',
    duration_ms: 187_500,
    size_bytes: 78 * 1024 * 1024,
    title: 'Local Track',
    bpm: 128.5,
    camelot_key: '8A',
    energy: 0.42,
  };

  it('persists and returns the submitted analysis values', async () => {
    const result = await request(app)
      .post('/api/v1/ingest-metadata')
      .send(metadata);

    expect(result.status).toBe(201);
    expect(result.body).toMatchObject({
      title: metadata.title,
      bpm: metadata.bpm,
      camelot_key: metadata.camelot_key,
      energy: metadata.energy,
    });

    const feature = await adminClient.query<{
      bpm: string;
      camelot_key: string;
      energy_scalar: string;
    }>(
      'SELECT bpm, camelot_key, energy_scalar FROM features WHERE track_id = $1',
      [result.body.track_id]
    );
    expect(feature.rows).toHaveLength(1);
    expect(Number(feature.rows[0]?.bpm)).toBe(metadata.bpm);
    expect(feature.rows[0]?.camelot_key).toBe(metadata.camelot_key);
    expect(Number(feature.rows[0]?.energy_scalar)).toBe(metadata.energy);
    expect(await readdir(audioDirectory)).toEqual([]);
  }, TEST_TIMEOUT);

  it('rejects out-of-range BPM', async () => {
    const result = await request(app)
      .post('/api/v1/ingest-metadata')
      .send({ ...metadata, bpm: 900 });

    expect(result.status).toBe(400);
    expect(result.body.error).toBe('INVALID_ARGUMENT');
  });

  it('rejects a missing Camelot key', async () => {
    const missingCamelot: Record<string, unknown> = { ...metadata };
    delete missingCamelot.camelot_key;

    const result = await request(app).post('/api/v1/ingest-metadata').send(missingCamelot);

    expect(result.status).toBe(400);
    expect(result.body.error).toBe('INVALID_ARGUMENT');
  });

  it('rejects the legacy multipart upload endpoint without writing a file', async () => {
    const result = await request(app)
      .post('/api/v1/ingest')
      .attach('file', Buffer.from('not uploaded'), 'local-track.mp3');

    expect(result.status).toBe(415);
    expect(await readdir(audioDirectory)).toEqual([]);
  });
});
