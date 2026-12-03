import type { NextFunction, Request, Response } from 'express';
import type { Pool, PoolClient } from 'pg';
import request from 'supertest';
import { describe, expect, it, vi } from 'vitest';
import { createGatewayApp } from '../src/index.js';

describe('GET /api/v1/catalog/features through the Gateway app', () => {
  it('returns an empty catalog with a 200 response', async () => {
    const query = vi.fn(async () => ({ rows: [], rowCount: 0 }));
    const client = {
      query,
      release: vi.fn(),
    } as unknown as PoolClient;
    const pool = {
      connect: vi.fn().mockResolvedValue(client),
    } as unknown as Pool;
    const interceptor = (req: Request, _res: Response, next: NextFunction) => {
      Object.assign(req, { claims: { tenant_id: 'otomix' } });
      next();
    };
    const app = createGatewayApp({ pool, interceptor });

    const response = await request(app).get('/api/v1/catalog/features?limit=200');

    expect(response.status).toBe(200);
    expect(response.body).toEqual({ items: [], next_cursor: null });
    expect(query).toHaveBeenCalledWith(
      expect.stringContaining('SELECT f.feature_id'),
      [null, null, 201]
    );
  });
});