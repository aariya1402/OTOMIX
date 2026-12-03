import type { Pool, PoolClient } from 'pg';
import express from 'express';
import request from 'supertest';
import { describe, expect, it, vi } from 'vitest';
import { createCatalogFeaturesHandler } from '../src/routes/catalog-features.js';

describe('GET /api/v1/catalog/features error handling', () => {
  it('logs database failures and returns their message as JSON', async () => {
    const databaseError = new Error('catalog query exploded');
    const query = vi.fn(async (sql: string) => {
      if (sql.includes('SELECT f.feature_id')) throw databaseError;
      return { rows: [], rowCount: 0 };
    });
    const client = {
      query,
      release: vi.fn(),
    } as unknown as PoolClient;
    const pool = {
      connect: vi.fn().mockResolvedValue(client),
    } as unknown as Pool;
    const app = express();
    const consoleError = vi.spyOn(console, 'error').mockImplementation(() => undefined);

    app.use((req, _res, next) => {
      Object.assign(req, { claims: { tenant_id: 'otomix' } });
      next();
    });
    app.get('/api/v1/catalog/features', createCatalogFeaturesHandler({ pool }));

    try {
      const response = await request(app).get('/api/v1/catalog/features');

      expect(response.status).toBe(500);
      expect(response.body).toEqual({
        error: 'INTERNAL_SERVER_ERROR',
        message: databaseError.message,
      });
      expect(consoleError).toHaveBeenCalledWith(
        'GET /api/v1/catalog/features failed:',
        databaseError
      );
    } finally {
      consoleError.mockRestore();
    }
  });
});