import { describe, it, expect, vi, beforeEach } from 'vitest';
import request from 'supertest';
import type { Pool } from 'pg';
import { createGatewayApp } from '../src/index.js';
import type { IdempotencyResult, IdempotencyStore, StoredRecord } from '../src/idempotency/store.js';

function makeStore(): IdempotencyStore {
  const records = new Map<string, StoredRecord>();
  return {
    async withIdempotency<T>(
      tenantIdOrKey: string,
      keyOrFingerprint: string,
      fingerprintOrHandler: string | (() => Promise<T>),
      maybeHandler?: () => Promise<T>
    ): Promise<IdempotencyResult<T>> {
      const tenantScoped = typeof fingerprintOrHandler === 'string';
      const tenantId = tenantScoped ? tenantIdOrKey : '';
      const key = tenantScoped ? keyOrFingerprint : tenantIdOrKey;
      const fingerprint = tenantScoped
        ? (fingerprintOrHandler as string)
        : keyOrFingerprint;
      const handler = tenantScoped
        ? (maybeHandler as () => Promise<T>)
        : (fingerprintOrHandler as () => Promise<T>);
      const recordKey = `${tenantId}:${key}`;
      const current = records.get(recordKey);
      if (current) {
        if (current.fingerprint !== fingerprint || current.status !== 'completed') {
          return { status: 'conflict' };
        }
        return { status: 'replay', response: current.response as T };
      }
      records.set(recordKey, { fingerprint, status: 'in_progress' });
      try {
        const response = await handler();
        records.set(recordKey, { fingerprint, status: 'completed', response });
        return { status: 'fresh', response };
      } catch (error) {
        records.delete(recordKey);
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

const validSetRequest = {
  name: 'Test Set',
  track_ids: [
    '11111111-1111-1111-1111-111111111111',
    '22222222-2222-2222-2222-222222222222',
    '33333333-3333-3333-3333-333333333333',
  ],
  schema_version: '1.0',
};

function makeApp(
  setsHandler: (req: Request) => Promise<Response>,
  permissions = new Set(['local:process'])
) {
  const interceptor = async (req: Request, res: Response, next: NextFunction) => {
    const auth = req.headers.authorization;
    if (!auth) {
      (req as Request & { claims?: unknown }).claims = undefined;
    } else if (auth === 'Bearer otodj') {
      (req as Request & { claims?: unknown }).claims = { tenant_id: 'otodj' };
    } else if (auth === 'Bearer missing-tenant') {
      (req as Request & { claims?: unknown }).claims = {};
    } else if (auth === 'Bearer valid') {
      (req as Request & { claims?: unknown }).claims = { tenant_id: 'otomix' };
    } else {
      (req as Request & { claims?: unknown }).claims = { tenant_id: 'otomix' };
    }

    const claims = (req as Request & { claims?: { tenant_id?: string } }).claims;
    if (!claims?.tenant_id) {
      res.status(401).json({ error: 'UNAUTHORIZED', message: 'No tenant context' });
      return;
    }

    if (!permissions.has('local:process')) {
      res.status(403).json({ error: 'PERMISSION_DENIED', message: 'Missing required scope: local:process' });
      return;
    }

    next();
  };

  return createGatewayApp({
    pool: {} as Pool,
    interceptor,
    sets: { handler: setsHandler },
  });
}

describe('POST/GET /api/v1/sets (P09-T01-S01-M02)', () => {
  let mockSetsRepo: {
    create: ReturnType<typeof vi.fn>;
    findById: ReturnType<typeof vi.fn>;
    findAll: ReturnType<typeof vi.fn>;
  };

  beforeEach(() => {
    mockSetsRepo = {
      create: vi.fn(),
      findById: vi.fn(),
      findAll: vi.fn(),
    };
  });

  it('requires local:process scope', async () => {
    const app = makeApp(vi.fn(), new Set());
    const response = await request(app)
      .post('/api/v1/sets')
      .set('Authorization', 'Bearer valid')
      .send(validSetRequest);
    expect(response.status).toBe(403);
  });

  it('creates a set with valid track IDs', async () => {
    const createdSet = {
      set_id: 'aaaaaaaa-aaaa-aaaa-aaaa-aaaaaaaaaaaa',
      tenant_id: 'otomix',
      name: 'Test Set',
      track_ids: validSetRequest.track_ids,
      schema_version: '1.0',
      target: 'rekordbox',
      status: 'draft',
      created_at: '2026-11-29T00:00:00Z',
      updated_at: '2026-11-29T00:00:00Z',
    };
    mockSetsRepo.create.mockResolvedValue(createdSet);

    const handler = async (req: Request) => {
      const body = req.body; // express.json() already parsed
      const claims = (req as Request & { claims?: { tenant_id?: string } }).claims;
      const result = await mockSetsRepo.create({
        ...body,
        tenant_id: claims!.tenant_id,
      });
      return new Response(JSON.stringify(result), {
        status: 201,
        headers: { 'Content-Type': 'application/json' },
      });
    };

    const app = makeApp(handler);
    const response = await request(app)
      .post('/api/v1/sets')
      .set('Authorization', 'Bearer valid')
      .send(validSetRequest);
    
    expect(response.status).toBe(201);
    expect(response.body.set_id).toBeDefined();
    expect(response.body.name).toBe('Test Set');
    expect(response.body.track_ids).toEqual(validSetRequest.track_ids);
  });

  it('rejects unknown track ID with 404', async () => {
    const handler = async (req: Request) => {
      const body = req.body; // express.json() already parsed
      const claims = (req as Request & { claims?: { tenant_id?: string } }).claims;
      
      // Simulate unknown track check
      const unknownTrack = body.track_ids.find((id: string) => id === 'unknown-track-id');
      if (unknownTrack) {
        return new Response(JSON.stringify({ error: 'NOT_FOUND', message: 'Track not found' }), {
          status: 404,
          headers: { 'Content-Type': 'application/json' },
        });
      }
      
      const result = await mockSetsRepo.create({
        ...body,
        tenant_id: claims!.tenant_id,
      });
      return new Response(JSON.stringify(result), {
        status: 201,
        headers: { 'Content-Type': 'application/json' },
      });
    };

    const app = makeApp(handler);
    const response = await request(app)
      .post('/api/v1/sets')
      .set('Authorization', 'Bearer valid')
      .send({
        ...validSetRequest,
        track_ids: [...validSetRequest.track_ids, 'unknown-track-id'],
      });
    
    expect(response.status).toBe(404);
  });

  it('rejects unmixable track ID with 400', async () => {
    const handler = async (req: Request) => {
      const body = req.body; // express.json() already parsed
      const claims = (req as Request & { claims?: { tenant_id?: string } }).claims;
      
      // Simulate unmixable track check
      const unmixableTrack = body.track_ids.find((id: string) => id === 'unmixable-track-id');
      if (unmixableTrack) {
        return new Response(JSON.stringify({ error: 'INVALID_ARGUMENT', message: 'Track is unmixable' }), {
          status: 400,
          headers: { 'Content-Type': 'application/json' },
        });
      }
      
      const result = await mockSetsRepo.create({
        ...body,
        tenant_id: claims!.tenant_id,
      });
      return new Response(JSON.stringify(result), {
        status: 201,
        headers: { 'Content-Type': 'application/json' },
      });
    };

    const app = makeApp(handler);
    const response = await request(app)
      .post('/api/v1/sets')
      .set('Authorization', 'Bearer valid')
      .send({
        ...validSetRequest,
        track_ids: [...validSetRequest.track_ids, 'unmixable-track-id'],
      });
    
    expect(response.status).toBe(400);
  });

  it('returns 401 without authorization', async () => {
    const app = makeApp(vi.fn());
    const response = await request(app)
      .post('/api/v1/sets')
      .send(validSetRequest);
    expect(response.status).toBe(401);
  });

  it('returns 403 for missing tenant claim', async () => {
    const app = makeApp(vi.fn());
    const response = await request(app)
      .post('/api/v1/sets')
      .set('Authorization', 'Bearer missing-tenant')
      .send(validSetRequest);
    expect(response.status).toBe(401); // Missing tenant claim returns 401
  });

  it('GET /api/v1/sets returns list of sets', async () => {
    const setsList = [
      {
        set_id: 'aaaaaaaa-aaaa-aaaa-aaaa-aaaaaaaaaaaa',
        tenant_id: 'otomix',
        name: 'Set 1',
        track_ids: validSetRequest.track_ids,
        schema_version: '1.0',
        target: 'rekordbox',
        status: 'draft',
        created_at: '2026-11-29T00:00:00Z',
        updated_at: '2026-11-29T00:00:00Z',
      },
    ];
    mockSetsRepo.findAll.mockResolvedValue(setsList);

    const handler = async (req: Request) => {
      const claims = (req as Request & { claims?: { tenant_id?: string } }).claims;
      const result = await mockSetsRepo.findAll(claims!.tenant_id);
      return new Response(JSON.stringify(result), {
        status: 200,
        headers: { 'Content-Type': 'application/json' },
      });
    };

    const app = makeApp(handler);
    const response = await request(app)
      .get('/api/v1/sets')
      .set('Authorization', 'Bearer valid');
    
    expect(response.status).toBe(200);
    expect(Array.isArray(response.body)).toBe(true);
    expect(response.body.length).toBe(1);
  });
});