// OTOMIX 5.1; 9.5; 9.9 - Mother 1; Add. 1-2 - GAP-014; GAP-017
// M03: single-transaction commit of track + features + outbox.
// Ingestion commits persist the analysis values supplied by the caller.

import { randomUUID } from 'node:crypto';
import type { PoolClient } from 'pg';
import { upsertTrackDedup } from './dedup.js';
import { buildRegistryJson } from './build-registry.js';

export interface CommitIngestData {
  tenantId: string;
  ownerId: string;
  contentSha256: Uint8Array;
  format: string;
  durationMs: number;
  storageKey: string;
  title: string;
  url?: string | null;
  // Optional feature data for registry_json
  bpm: number;
  camelotKey: string;
  energyScalar: number;
  energyStars?: number;
  mixability?: number;
  grooveMode?: string;
  t0Seconds?: number;
  preKickBeats?: number;
  hasKick?: boolean;
}

export interface CommitIngestDeps {
  failAfterTrackInsert?: boolean;
}

const PLACEHOLDER_SCHEMA_VERSION = '1.2.0';

export async function commitIngestTransaction(
  client: PoolClient,
  data: CommitIngestData,
  deps: CommitIngestDeps = {}
): Promise<string> {
  if (
    typeof data.bpm !== 'number' ||
    !Number.isFinite(data.bpm) ||
    data.bpm < 60 ||
    data.bpm > 200 ||
    typeof data.camelotKey !== 'string' ||
    !/^(?:1[0-2]|[1-9])[AB]$/.test(data.camelotKey) ||
    typeof data.energyScalar !== 'number' ||
    !Number.isFinite(data.energyScalar) ||
    data.energyScalar < 0 ||
    data.energyScalar > 1
  ) {
    throw new Error('Valid BPM, Camelot key, and energy values are required');
  }

  const { trackId, isNew } = await upsertTrackDedup(
    client,
    data.tenantId,
    data.ownerId,
    data.contentSha256,
    data.format,
    data.durationMs,
    data.storageKey,
    data.title
  );

  if (deps.failAfterTrackInsert) {
    throw new Error('TEST:forced_failure_after_track_insert');
  }

  if (isNew) {
    const featureId = randomUUID();
    const bpm = data.bpm;
    const camelotKey = data.camelotKey;
    const energyScalar = data.energyScalar;
    const energyStars = data.energyStars ?? Math.round(energyScalar * 5);
    const mixability = data.mixability ?? 0.5;
    const grooveMode = data.grooveMode ?? 'straight';
    const t0Seconds = data.t0Seconds ?? 0;
    const preKickBeats = data.preKickBeats ?? 0;
    const hasKick = data.hasKick;

    const registryJson = buildRegistryJson({
      t0Seconds,
      bpmSeed: bpm,
      grooveMode,
      preKickBeats,
      hasKick,
    });

    await client.query(
      `INSERT INTO features (
         feature_id, tenant_id, track_id, title, url, schema_version,
         bpm, camelot_key, energy_scalar, energy_stars,
         mixability, groove_mode, registry_json
       ) VALUES ($1, $2, $3, $4, $5, $6, $7, $8, $9, $10, $11, $12, $13)`,
      [
        featureId,
        data.tenantId,
        trackId,
        data.title,
        data.url ?? null,
        PLACEHOLDER_SCHEMA_VERSION,
        bpm,
        camelotKey,
        energyScalar,
        energyStars,
        mixability,
        grooveMode,
        JSON.stringify(registryJson),
      ]
    );
  }

  const messageId = randomUUID();
  const payload = JSON.stringify({
    track_id: trackId,
    schema_version: PLACEHOLDER_SCHEMA_VERSION,
    is_new: isNew,
  });
  await client.query(
    `INSERT INTO outbox (message_id, tenant_id, topic, payload)
     VALUES ($1, $2, $3, $4)`,
    [messageId, data.tenantId, 'otomix.track.ingested', payload]
  );

  return trackId;
}
