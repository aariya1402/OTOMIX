// OTOMIX 9.1 - GAP-001
import type { Pool } from 'pg';
import type { Express, Request, Response, NextFunction } from 'express';
import { FeaturesRepository } from '../repository/features-repository.js';

export interface CatalogFeaturesDeps {
  pool: Pool;
  maxLimit?: number;
}

function encodeCursor(analyzed_at: string, feature_id: string): string {
  return Buffer.from(JSON.stringify({ a: analyzed_at, i: feature_id })).toString('base64url');
}

function decodeCursor(cursor: string): { analyzed_at: string; feature_id: string } | null {
  try {
    const { a, i } = JSON.parse(Buffer.from(cursor, 'base64url').toString());
    if (!a || !i) return null;
    return { analyzed_at: a, feature_id: i };
  } catch {
    return null;
  }
}

export function createCatalogFeaturesHandler(deps: CatalogFeaturesDeps) {
  const maxLimit = deps.maxLimit ?? 200;
  const repo = new FeaturesRepository(deps.pool);

  return async (req: Request, res: Response, next: NextFunction) => {
    try {
      if (req.method !== 'GET') {
        res.status(405).json({ error: 'METHOD_NOT_ALLOWED' });
        return;
      }

      const limitRaw = req.query.limit ? parseInt(req.query.limit as string, 10) : 100;
      if (isNaN(limitRaw) || limitRaw < 1 || limitRaw > maxLimit) {
        res
          .status(400)
          .json({ error: 'INVALID_ARGUMENT', message: `limit must be between 1 and ${maxLimit}` });
        return;
      }

      const cursorStr = req.query.cursor as string | undefined;
      let cursor = null;
      if (cursorStr) {
        cursor = decodeCursor(cursorStr);
        if (!cursor) {
          res.status(400).json({ error: 'INVALID_ARGUMENT', message: 'Invalid cursor' });
          return;
        }
      }

      const tenantId = (req as any).claims?.tenant_id as string;
      if (!tenantId) {
        res.status(403).json({ error: 'PERMISSION_DENIED', message: 'No tenant context' });
        return;
      }

      const { items, nextCursor } = await repo.findPaginated(tenantId as any, cursor, limitRaw);

      const next_cursor = nextCursor
        ? encodeCursor(nextCursor.analyzed_at, nextCursor.feature_id)
        : null;

      res.status(200).json({ items, next_cursor });
      return;
    } catch (err) {
      console.error('GET /api/v1/catalog/features failed:', err);
      if (res.headersSent) return next(err);
      const message = process.env.NODE_ENV === 'production'
        ? 'Internal server error'
        : err instanceof Error ? err.message : String(err);
      res.status(500).json({ error: 'INTERNAL_SERVER_ERROR', message });
      return;
    }
  };
}

export function createCatalogFeatureByHashHandler(deps: CatalogFeaturesDeps) {
  const repo = new FeaturesRepository(deps.pool);
  return async (req: Request, res: Response, next: NextFunction) => {
    try {
      const claims = (req as any).claims as { sub?: string; tenant_id?: string } | undefined;
      if (!claims?.sub || !claims.tenant_id) {
        res.status(403).json({ error: 'PERMISSION_DENIED', message: 'No user or tenant context' });
        return;
      }
      const contentHash = req.params.hash;
      if (typeof contentHash !== 'string' || !/^[0-9a-f]{64}$/i.test(contentHash)) {
        res.status(400).json({ error: 'INVALID_ARGUMENT', message: 'Invalid content hash' });
        return;
      }

      const item = await repo.findByContentHash(
        claims.tenant_id,
        claims.sub,
        contentHash.toLowerCase()
      );
      if (!item) {
        res.status(404).json({ error: 'NOT_FOUND' });
        return;
      }
      res.status(200).json({ item });
    } catch (error) {
      next(error);
    }
  };
}

export interface MountCatalogFeaturesRouteDeps extends CatalogFeaturesDeps {
  interceptor?: (req: Request, res: Response, next: NextFunction) => void | Promise<void>;
}

export function mountCatalogFeaturesRoute(app: Express, deps: MountCatalogFeaturesRouteDeps): Express {
  const handler = createCatalogFeaturesHandler(deps);
  const hashHandler = createCatalogFeatureByHashHandler(deps);
  const intercept = deps.interceptor
    ? async (req: Request, res: Response, next: NextFunction) => {
        await deps.interceptor!(req, res, next);
      }
    : (_req: Request, _res: Response, next: NextFunction) => next();

  app.get('/api/v1/catalog/features/by-hash/:hash', intercept, hashHandler);
  app.get(
    '/api/v1/catalog/features',
    intercept,
    handler
  );
  return app;
}
