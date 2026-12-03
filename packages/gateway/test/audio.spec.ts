import { mkdtemp, readdir, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import express from 'express';
import type { Pool, PoolClient } from 'pg';
import request from 'supertest';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { mountAudioRoutes } from '../src/routes/audio.js';

const USER_ID = '11111111-1111-4111-8111-111111111111';
const TRACK_ID = '22222222-2222-4222-8222-222222222222';
const TEST_MP3 = Buffer.from([0x49, 0x44, 0x33, 0x04, 0x00, 0x00]);

describe('audio upload and tenant-scoped file serving', () => {
  let audioDirectory: string;
  let currentTenant: 'otomix' | 'otodj';
  let app: express.Express;
  let query: ReturnType<typeof vi.fn>;
  let savedAudioUrl: string | null;

  beforeEach(async () => {
    audioDirectory = await mkdtemp(join(tmpdir(), 'otomix-audio-test-'));
    currentTenant = 'otomix';
    savedAudioUrl = null;
    query = vi.fn(async (sql: string, values?: unknown[]) => {
      if (sql.includes('INSERT INTO tracks')) {
        return { rowCount: 1, rows: [{ track_id: TRACK_ID }] };
      }
      if (sql.includes('UPDATE features')) {
        savedAudioUrl = typeof values?.[2] === 'string' ? values[2] : null;
        return {
          rowCount: 1,
          rows: [{ title: 'song.mp3', url: savedAudioUrl }],
        };
      }
      if (sql.includes('RETURNING declaration_id')) {
        return { rowCount: 1, rows: [{ declaration_id: '33333333-3333-4333-8333-333333333333' }] };
      }
      return { rowCount: 1, rows: [] };
    });
    const client = {
      query,
      release: vi.fn(),
    } as unknown as PoolClient;
    const pool = {
      connect: vi.fn(async () => client),
    } as unknown as Pool;

    app = express();
    app.use((req, _res, next) => {
      Object.assign(req, {
        claims: {
          sub: USER_ID,
          tenant_id: currentTenant,
          jti: 'test-jti',
          iat: 0,
          exp: 9999999999,
        },
      });
      next();
    });
    mountAudioRoutes(app, { pool, audioDirectory });
  });

  afterEach(async () => {
    await rm(audioDirectory, { recursive: true, force: true });
  });

  it('stores uploaded audio and serves it only to its tenant', async () => {
    const upload = await request(app)
      .post('/api/v1/ingest')
      .attach('file', TEST_MP3, 'song.mp3');

    expect(upload.status).toBe(201);
    expect(upload.body).toMatchObject({
      track_id: TRACK_ID,
      title: 'song.mp3',
      format: 'mp3',
    });
    expect(upload.body.url).toMatch(/^\/audio\/otomix\/[0-9a-f-]{36}\.mp3$/);
    expect(query).toHaveBeenCalledWith(
      expect.stringContaining('UPDATE features'),
      expect.arrayContaining([upload.body.url])
    );

    const served = await request(app).get(upload.body.url);
    expect(served.status).toBe(200);
    expect(Buffer.from(served.body)).toEqual(TEST_MP3);

    currentTenant = 'otodj';
    const crossTenant = await request(app).get(upload.body.url);
    expect(crossTenant.status).toBe(404);
  });

  it('rejects unsupported file content and does not persist it', async () => {
    const upload = await request(app)
      .post('/api/v1/ingest')
      .attach('file', Buffer.from('not audio'), 'fake.mp3');

    expect(upload.status).toBe(400);
    expect(upload.body.error).toBe('INVALID_ARGUMENT');
    expect(query).not.toHaveBeenCalled();
    expect(await readdir(join(audioDirectory, '.incoming'))).toEqual([]);
  });
});
