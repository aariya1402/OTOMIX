import { randomUUID, createHash } from 'node:crypto';
import express from 'express';
import type { Express, NextFunction, Request, Response } from 'express';
import type { Pool } from 'pg';
import { setTenantId } from '../db/tenant.js';
import type { TokenClaims } from '../interceptor.js';
import { commitIngestTransaction } from '../ingest/commit.js';

type ClaimsRequest = Request & { claims?: TokenClaims };

export interface AudioRoutesDeps {
  pool: Pool;
  audioDirectory: string;
}

interface AudioMetadataPayload {
  filename: string;
  duration_ms: number;
  size_bytes: number;
  title: string;
  bpm: number;
  camelot_key: string;
  energy: number;
  t0_seconds?: number;
  has_kick?: boolean;
  format: 'mp3' | 'wav' | 'flac';
}

function getClaims(req: Request): TokenClaims | null {
  return (req as ClaimsRequest).claims ?? null;
}

function safeTitle(filename: string): string {
  const basename = filename.split(/[\\/]/).pop()?.trim();
  if (!basename || basename.length > 255 || basename.includes('\0')) {
    throw new Error('Invalid audio filename');
  }
  return basename;
}

function parseAudioMetadata(value: unknown): AudioMetadataPayload | null {
  if (!value || typeof value !== 'object' || Array.isArray(value)) return null;
  const body = value as Record<string, unknown>;
  if (
    typeof body.filename !== 'string' ||
    typeof body.title !== 'string' ||
    typeof body.duration_ms !== 'number' ||
    !Number.isSafeInteger(body.duration_ms) ||
    body.duration_ms <= 0 ||
    body.duration_ms > 2_147_483_647 ||
    typeof body.size_bytes !== 'number' ||
    !Number.isSafeInteger(body.size_bytes) ||
    body.size_bytes <= 0 ||
    typeof body.bpm !== 'number' ||
    !Number.isFinite(body.bpm) ||
    body.bpm < 60 ||
    body.bpm > 200 ||
    typeof body.camelot_key !== 'string' ||
    !/^(?:1[0-2]|[1-9])[AB]$/.test(body.camelot_key) ||
    typeof body.energy !== 'number' ||
    !Number.isFinite(body.energy) ||
    body.energy < 0 ||
    body.energy > 1
  ) {
    return null;
  }

  let filename: string;
  try {
    filename = safeTitle(body.filename);
  } catch {
    return null;
  }
  const title = body.title.trim();
  if (!title || title.length > 255 || title.includes('\0')) return null;

  if (body.t0_seconds !== undefined &&
      (typeof body.t0_seconds !== 'number' || !Number.isFinite(body.t0_seconds) || body.t0_seconds < 0)) {
    return null;
  }
  if (body.has_kick !== undefined && typeof body.has_kick !== 'boolean') {
    return null;
  }

  const extension = /\.([^.]+)$/.exec(filename)?.[1]?.toLowerCase();
  if (extension !== 'mp3' && extension !== 'wav' && extension !== 'flac') return null;

  return {
    filename,
    duration_ms: body.duration_ms,
    size_bytes: body.size_bytes,
    title,
    bpm: body.bpm,
    camelot_key: body.camelot_key,
    energy: body.energy,
    ...(typeof body.t0_seconds === 'number' ? { t0_seconds: body.t0_seconds } : {}),
    ...(typeof body.has_kick === 'boolean' ? { has_kick: body.has_kick } : {}),
    format: extension,
  };
}

export function mountAudioRoutes(app: Express, deps: AudioRoutesDeps): Express {
  app.post('/api/v1/ingest-metadata', (req, res, next) => {
    const claims = getClaims(req);
    if (!claims) {
      res.status(401).json({ error: 'UNAUTHENTICATED' });
      return;
    }
    if (!req.is('application/json')) {
      res.status(415).json({ error: 'UNSUPPORTED_MEDIA_TYPE' });
      return;
    }

    const metadata = parseAudioMetadata(req.body);
    if (!metadata) {
      res.status(400).json({ error: 'INVALID_ARGUMENT', message: 'Invalid audio metadata' });
      return;
    }
    void handleMetadataIngest(res, next, deps, claims, metadata).catch(next);
  });

  app.post('/api/v1/ingest', (_req, res) => {
    res.status(415).json({
      error: 'UNSUPPORTED_MEDIA_TYPE',
      message: 'Audio files must be processed locally; submit JSON metadata to /api/v1/ingest-metadata',
    });
  });

  app.use('/audio', (req, res, next) => {
    const claims = getClaims(req);
    const [tenantId, filename, ...extra] = req.path.split('/').filter(Boolean);
    if (
      !claims ||
      claims.tenant_id !== tenantId ||
      extra.length > 0 ||
      !filename ||
      !/^[0-9a-f]{8}-[0-9a-f]{4}-4[0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}\.(mp3|wav)$/i.test(filename)
    ) {
      res.status(404).json({ error: 'NOT_FOUND' });
      return;
    }
    next();
  }, express.static(deps.audioDirectory, {
    fallthrough: true,
    dotfiles: 'deny',
    index: false,
    maxAge: '1h',
  }));

  return app;
}

async function handleMetadataIngest(
  res: Response,
  next: NextFunction,
  deps: AudioRoutesDeps,
  claims: TokenClaims,
  metadata: AudioMetadataPayload
): Promise<void> {
  const client = await deps.pool.connect();
  let transactionStarted = false;
  try {
    await client.query('BEGIN');
    transactionStarted = true;
    await setTenantId(client, claims.tenant_id);

    const durationMs = metadata.duration_ms;
    const fingerprint = JSON.stringify({
      tenantId: claims.tenant_id,
      ownerId: claims.sub,
      filename: metadata.filename,
      title: metadata.title,
      size: metadata.size_bytes,
      durationMs,
      nonce: randomUUID(),
    });
    const contentSha256 = createHash('sha256').update(fingerprint).digest();
    const trackId = await commitIngestTransaction(client, {
      tenantId: claims.tenant_id,
      ownerId: claims.sub,
      contentSha256,
      format: metadata.format,
      durationMs,
      storageKey: `local-metadata/${claims.tenant_id}/${randomUUID()}`,
      title: metadata.title,
      bpm: metadata.bpm,
      camelotKey: metadata.camelot_key,
      energyScalar: metadata.energy,
      ...(metadata.t0_seconds !== undefined ? { t0Seconds: metadata.t0_seconds } : {}),
      ...(metadata.has_kick !== undefined ? { hasKick: metadata.has_kick } : {}),
    });
    await client.query('COMMIT');
    transactionStarted = false;

    res.status(201).json({
      track_id: trackId,
      title: metadata.title,
      bpm: metadata.bpm,
      camelot_key: metadata.camelot_key,
      energy: metadata.energy,
    });
  } catch (error) {
    if (transactionStarted) {
      try {
        await client.query('ROLLBACK');
      } catch {
        // Preserve the original transaction error.
      }
    }
    next(error);
  } finally {
    client.release();
  }
}
