import { randomInt, randomUUID, createHash } from 'node:crypto';
import { createReadStream } from 'node:fs';
import { mkdir, open, rename, unlink } from 'node:fs/promises';
import { resolve } from 'node:path';
import express from 'express';
import type { Express, NextFunction, Request, Response } from 'express';
import multer from 'multer';
import type { Pool } from 'pg';
import { DEFAULT_LIMITS } from '@otomix/core';
import { setTenantId } from '../db/tenant.js';
import type { TokenClaims } from '../interceptor.js';
import { sniffForGateway } from '../ingest/sniff.js';
import { commitIngestTransaction } from '../ingest/commit.js';
import { recordDeclaration } from '../declarations/record.js';

type ClaimsRequest = Request & { claims?: TokenClaims };

export interface AudioRoutesDeps {
  pool: Pool;
  audioDirectory: string;
}

interface UploadedTrack {
  track_id: string;
  title: string;
  url: string;
  format: 'mp3' | 'wav';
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

function createUploadMiddleware(audioDirectory: string) {
  return multer({
    storage: multer.diskStorage({
      destination(_req, _file, callback) {
        const incomingDirectory = resolve(audioDirectory, '.incoming');
        void mkdir(incomingDirectory, { recursive: true }).then(
          () => callback(null, incomingDirectory),
          (error: unknown) =>
            callback(
              error instanceof Error ? error : new Error('Unable to create audio upload directory'),
              incomingDirectory
            )
        );
      },
      filename(_req, _file, callback) {
        callback(null, `${randomUUID()}.upload`);
      },
    }),
    limits: { fileSize: DEFAULT_LIMITS.maxBytes, files: 1, fields: 0 },
  }).single('file');
}

export function mountAudioRoutes(app: Express, deps: AudioRoutesDeps): Express {
  const upload = createUploadMiddleware(deps.audioDirectory);

  app.post('/api/v1/ingest', (req, res, next) => {
    upload(req, res, (uploadError: unknown) => {
      if (uploadError instanceof multer.MulterError) {
        const status = uploadError.code === 'LIMIT_FILE_SIZE' ? 413 : 400;
        res.status(status).json({ error: 'INVALID_ARGUMENT', message: uploadError.message });
        return;
      }
      if (uploadError) {
        next(uploadError);
        return;
      }
      void handleUpload(req, res, next, deps).catch(async (error: unknown) => {
        if (req.file) await removeUploadFile(req.file.path);
        next(error);
      });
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

async function handleUpload(
  req: Request,
  res: Response,
  next: NextFunction,
  deps: AudioRoutesDeps
): Promise<void> {
  const claims = getClaims(req);
  const file = req.file;
  if (!claims || !file) {
    res.status(400).json({ error: 'INVALID_ARGUMENT', message: 'A single audio file is required' });
    return;
  }

  let title: string;
  try {
    title = safeTitle(file.originalname);
  } catch (error) {
    await removeUploadFile(file.path);
    res.status(400).json({
      error: 'INVALID_ARGUMENT',
      message: error instanceof Error ? error.message : 'Invalid audio filename',
    });
    return;
  }

  const signatureFile = await open(file.path, 'r');
  const signature = Buffer.alloc(12);
  try {
    await signatureFile.read(signature, 0, signature.length, 0);
  } finally {
    await signatureFile.close();
  }
  const detected = sniffForGateway(signature, title);
  if (detected.format !== 'mp3' && detected.format !== 'wav') {
    await removeUploadFile(file.path);
    res.status(400).json({ error: 'INVALID_ARGUMENT', message: 'Only MP3 and WAV files are supported' });
    return;
  }

  const tenantDirectory = resolve(deps.audioDirectory, claims.tenant_id);
  const fileName = `${randomUUID()}.${detected.format}`;
  const filePath = resolve(tenantDirectory, fileName);
  const audioUrl = `/audio/${claims.tenant_id}/${fileName}`;
  const hash = createHash('sha256');
  for await (const chunk of createReadStream(file.path)) hash.update(chunk);
  const digest = hash.digest();
  let persisted = false;

  try {
    await mkdir(tenantDirectory, { recursive: true });
    await rename(file.path, filePath);

    const client = await deps.pool.connect();
    let uploadedTrack: UploadedTrack;
    try {
      await client.query('BEGIN');
      await setTenantId(client, claims.tenant_id);
      const bpm = randomInt(120, 131);
      const camelotKey = `${randomInt(1, 13)}${randomInt(0, 2) === 0 ? 'A' : 'B'}`;
      const trackId = await commitIngestTransaction(client, {
        tenantId: claims.tenant_id,
        ownerId: claims.sub,
        contentSha256: digest,
        format: detected.format,
        durationMs: 1000,
        storageKey: `${claims.tenant_id}/${fileName}`,
        title,
        url: audioUrl,
        bpm,
        camelotKey,
        energyScalar: 0.5,
        energyStars: 3,
        mixability: 0.75,
        grooveMode: 'straight',
      });
      const feature = await client.query<{ title: string | null; url: string | null }>(
        `UPDATE features
            SET title = COALESCE(NULLIF(title, ''), $4),
                url = COALESCE(url, $3)
          WHERE tenant_id = $1 AND track_id = $2
          RETURNING title, url`,
        [claims.tenant_id, trackId, audioUrl, title]
      );
      const savedFeature = feature.rows[0];
      if (!savedFeature?.url) {
        throw new Error('Audio URL was not persisted with the uploaded track');
      }
      await recordDeclaration(client, {
        tenantId: claims.tenant_id,
        userId: claims.sub,
        scope: 'ingest',
        termsVersion: 'v1.0',
        declaredAt: new Date(),
      });
      await client.query('COMMIT');

      uploadedTrack = {
        track_id: trackId,
        title: savedFeature.title ?? title,
        url: savedFeature.url,
        format: detected.format,
      };
      persisted = true;
    } catch (error) {
      await client.query('ROLLBACK');
      throw error;
    } finally {
      client.release();
    }

    if (uploadedTrack.url !== audioUrl) {
      await unlink(filePath);
    }
    res.status(201).json(uploadedTrack);
  } catch (error) {
    await removeUploadFile(file.path);
    if (!persisted) {
      await removeUploadFile(filePath);
    }
    next(error);
  }
}

async function removeUploadFile(filePath: string): Promise<void> {
  try {
    await unlink(filePath);
  } catch (error) {
    if (!(error instanceof Error && 'code' in error && error.code === 'ENOENT')) {
      console.error('Failed to remove temporary audio upload', error);
    }
  }
}
