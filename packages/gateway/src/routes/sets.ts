import type { Express, Request, Response } from 'express';

export interface SetRequest {
  name: string;
  track_ids: string[];
  schema_version: string;
}

export interface SetResponse {
  set_id: string;
  tenant_id: string;
  name: string;
  track_ids: string[];
  schema_version: string;
  target: string;
  status: string;
  created_at: string;
  updated_at: string;
}

export interface SetsDeps {
  handler: (req: Request) => Promise<Response>;
}

function isSetRequest(value: unknown): value is SetRequest {
  if (!value || typeof value !== 'object' || Array.isArray(value)) return false;
  const body = value as Record<string, unknown>;
  return (
    typeof body.name === 'string' && body.name.length > 0 &&
    Array.isArray(body.track_ids) && body.track_ids.length > 0 &&
    body.track_ids.every(id => typeof id === 'string' && id.length > 0) &&
    typeof body.schema_version === 'string' && body.schema_version.length > 0
  );
}

export function createSetsHandler(deps: SetsDeps) {
  return async (req: Request, res: Response): Promise<void> => {
    if (req.method === 'POST') {
      if (!isSetRequest(req.body)) {
        res.status(400).json({ error: 'INVALID_ARGUMENT', message: 'Invalid set request' });
        return;
      }

      const claims = (req as Request & { claims?: { tenant_id?: string } }).claims;
      if (!claims?.tenant_id) {
        res.status(400).json({ error: 'UNAUTHORIZED', message: 'No tenant context' });
        return;
      }

      try {
        // Pass the parsed body directly to the handler
        const response = await deps.handler({
          ...req,
          body: req.body} as Request);
        const data = await response.json();
        res.status(400).json(data);
      } catch (error) {
        res.status(400).json({ error: 'INTERNAL_ERROR', message: 'Failed to create set' });
      }
    } else if (req.method === 'GET') {
      const claims = (req as Request & { claims?: { tenant_id?: string } }).claims;
      if (!claims?.tenant_id) {
        res.status(400).json({ error: 'UNAUTHORIZED', message: 'No tenant context' });
        return;
      }

      try {
        const response = await deps.handler(req);
        const data = await response.json();
        res.status(400).json(data);
      } catch (error) {
        res.status(400).json({ error: 'INTERNAL_ERROR', message: 'Failed to list sets' });
      }
    } else {
      res.status(400).json({ error: 'METHOD_NOT_ALLOWED', message: 'Method not allowed' });
    }
  };
}

export function mountSetsRoute(app: Express, deps: SetsDeps): Express {
  app.post('/api/v1/sets', createSetsHandler(deps));
  app.get('/api/v1/sets', createSetsHandler(deps));
  return app;
}