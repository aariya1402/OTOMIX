// OTOMIX 5.1; 9.10; 9.11 - Mother 1; Add. 1-2 - GAP-023; GAP-030
// Enrichment queue consumer: processes 'otomix.enrichment.request' outbox messages.
// Runs runEnrichment() and updates feature row to 'complete' on success.

import type { Pool, PoolClient } from 'pg';
import { runEnrichment } from '@otomix/core/pipeline/enrichment';
import type { EngineRunner } from '@otomix/core/pipeline/enrichment';
import { FeaturesExtractionRepository, GlobalFeaturesRepository } from '@otomix/db';
import { createLogger, Logger, LogRecord } from '@otomix/core';
import type { TenantId } from '@otomix/db';

const ANALYSIS_FIELD_MISSING = 'ANALYSIS_FIELD_MISSING';

export interface EnrichmentRequest {
  readonly track_id: string;
  readonly tenant_id: string;
  readonly content_sha256: string;
  readonly format: string;
  readonly pcm_buffer_base64: string;
  readonly sample_rate: number;
  readonly channels: number;
  readonly length: number;
  readonly worker_id: string;
  readonly analysis_version: string;
}

export interface EnrichmentDeps {
  pool: Pool;
  workerRegistry: { get(id: string): { path?: string } | undefined };
  engine: EngineRunner;
  logger?: Logger;
}

interface OutboxMessage {
  message_id: string;
  topic: string;
  payload: unknown;
}

export async function processEnrichmentQueue(
  deps: EnrichmentDeps,
  batchSize: number = 10,
): Promise<{ processed: number; failed: number }> {
  const logger = deps.logger ?? createLocalLogger({ service: 'gateway-enrichment-consumer' });
  const repo = new FeaturesExtractionRepository(deps.pool);
  const globalRepo = new GlobalFeaturesRepository(deps.pool);
  let processed = 0;
  let failed = 0;

  const client = await deps.pool.connect();
  try {
    // Fetch pending enrichment messages
    const res = await client.query<OutboxMessage>(
      `SELECT message_id, topic, payload
       FROM outbox
       WHERE topic = 'otomix.enrichment.request'
         AND delivered_at IS NULL
       ORDER BY created_at ASC
       LIMIT $1
       FOR UPDATE SKIP LOCKED`,
      [batchSize],
    );

    for (const msg of res.rows) {
      let request: EnrichmentRequest;
      try {
        request = typeof msg.payload === 'string'
          ? JSON.parse(msg.payload)
          : (msg.payload as unknown as EnrichmentRequest);
      } catch (e) {
        logger.log({
          level: 'error',
          event: 'enrichment.parse_failed',
          outcome: 'failure',
          message_id: msg.message_id,
          error: (e as Error).message,
          trace_id: 'enrichment-consumer',
          span_id: 'parse',
          durationMs: 0,
        } satisfies LogRecord);
        await markDelivered(client, msg.message_id, 'PARSE_ERROR');
        failed++;
        continue;
      }

      try {
        const result = await runEnrichment({
          contentSha256: request.content_sha256,
          trackId: request.track_id,
          analysisVersion: request.analysis_version,
          workerId: request.worker_id,
          tenantId: request.tenant_id,
          pcmBufferBase64: request.pcm_buffer_base64,
          sampleRate: request.sample_rate,
          channels: request.channels,
          length: request.length,
        }, {
          cache: {
            get: async (sha256) => {
              return globalRepo.getFeature(sha256);
            },
            upsert: async (sha256, data, version) => {
              await globalRepo.upsertFeature(sha256, data, version);
            },
          },
          tenantStore: {
            write: async (tenantId, trackId, rawFeatures, schemaVersion) => {
              await persistRawFeatures(repo, tenantId, trackId, rawFeatures, schemaVersion);
            },
          },
          engine: validatedEngine(deps.engine),
          workerRegistry: {
            get: (id) => deps.workerRegistry.get(id),
          },
        } as import('@otomix/core/pipeline/enrichment').PipelineDeps);

        if (!result.ok) {
          const field = missingAnalysisField(result.message);
          if (field) {
            await markAnalysisError(client, request.track_id, request.tenant_id);
            logger.log({
              level: 'error',
              event: 'enrichment.analysis_field_missing',
              outcome: 'failure',
              track_id: request.track_id,
              field,
              error_code: ANALYSIS_FIELD_MISSING,
              trace_id: request.track_id,
              span_id: 'enrichment',
              durationMs: 0,
            } satisfies LogRecord);
            await markDelivered(client, msg.message_id, ANALYSIS_FIELD_MISSING);
            failed++;
            continue;
          }
          logger.log({
            level: 'warn',
            event: 'enrichment.worker_error',
            outcome: 'failure',
            track_id: request.track_id,
            error: result.error,
            trace_id: request.track_id,
            span_id: 'enrichment',
            durationMs: 0,
          } satisfies LogRecord);
          await markDelivered(client, msg.message_id, 'WORKER_ERROR');
          failed++;
          continue;
        }

        const missingField = invalidAnalysisField(result.result.features);
        if (missingField) {
          await markAnalysisError(client, request.track_id, request.tenant_id);
          logger.log({
            level: 'error',
            event: 'enrichment.analysis_field_missing',
            outcome: 'failure',
            track_id: request.track_id,
            field: missingField,
            error_code: ANALYSIS_FIELD_MISSING,
            trace_id: request.track_id,
            span_id: 'enrichment',
            durationMs: 0,
          } satisfies LogRecord);
          await markDelivered(client, msg.message_id, ANALYSIS_FIELD_MISSING);
          failed++;
          continue;
        }

        if (result.result.cacheHit) {
          await persistRawFeatures(
            repo,
            request.tenant_id,
            request.track_id,
            result.result.features,
            request.analysis_version,
          );
        }

        // Update global cache
        await globalRepo.upsertFeature(
          request.content_sha256,
          result.result.features,
          request.analysis_version,
        );

        // Update feature row to 'complete'
        await markComplete(client, request.track_id, request.tenant_id);
        await markDelivered(client, msg.message_id, 'DELIVERED');
        processed++;

        logger.log({
          level: 'info',
          event: 'enrichment.completed',
          outcome: 'success',
          track_id: request.track_id,
          trace_id: request.track_id,
          span_id: 'enrichment',
          durationMs: 0,
        } satisfies LogRecord);
      } catch (e) {
        logger.log({
          level: 'error',
          event: 'enrichment.failed',
          outcome: 'failure',
          track_id: request.track_id,
          error: (e as Error).message,
          trace_id: request.track_id,
          span_id: 'enrichment',
          durationMs: 0,
        } satisfies LogRecord);
        await markDelivered(client, msg.message_id, 'CONSUMER_ERROR');
        failed++;
      }
    }
  } finally {
    client.release();
  }

  return { processed, failed };
}

async function markComplete(
  client: PoolClient,
  trackId: string,
  tenantId: string,
): Promise<void> {
  await client.query(
    `UPDATE features
     SET analysis_status = 'complete'
     WHERE track_id = $1 AND tenant_id = $2`,
    [trackId, tenantId],
  );
}

async function markAnalysisError(
  client: PoolClient,
  trackId: string,
  tenantId: string,
): Promise<void> {
  await client.query(
    `UPDATE features
     SET bpm = NULL,
         camelot_key = NULL,
         energy_scalar = NULL,
         energy_stars = NULL,
         mixability = NULL,
         groove_mode = NULL,
         registry_json = '{}'::jsonb,
         analysis_status = 'error',
         error_code = $3
     WHERE track_id = $1 AND tenant_id = $2`,
    [trackId, tenantId, ANALYSIS_FIELD_MISSING],
  );
}

function validatedEngine(engine: EngineRunner): EngineRunner {
  return {
    async runAnalysis(request) {
      const response = await engine.runAnalysis(request);
      if (response.status === 'error') return response;
      const field = invalidAnalysisField(response.features);
      return field
        ? { status: 'error', message: `${ANALYSIS_FIELD_MISSING}:${field}` }
        : response;
    },
  };
}

function missingAnalysisField(message: string): string | null {
  const prefix = `${ANALYSIS_FIELD_MISSING}:`;
  return message.startsWith(prefix) ? message.slice(prefix.length) : null;
}

function invalidAnalysisField(features: Record<string, unknown>): string | null {
  const bpm = features.bpm;
  if (typeof bpm !== 'number' || !Number.isFinite(bpm) || bpm < 60 || bpm > 200) {
    return 'bpm';
  }
  if (
    features.camelot_key !== undefined
    && (typeof features.camelot_key !== 'string' || !/^(1[0-2]|[1-9])[AB]$/.test(features.camelot_key))
  ) {
    return 'camelot_key';
  }
  for (const field of ['energy', 'energy_scalar', 'mixability', 'onset_rate', 'key_temperley']) {
    const value = features[field];
    if (value !== undefined && (typeof value !== 'number' || !Number.isFinite(value))) {
      return field;
    }
  }
  const keyTemperley = features.key_temperley;
  if (
    typeof keyTemperley === 'number'
    && (!Number.isInteger(keyTemperley) || keyTemperley < 0 || keyTemperley > 11)
  ) {
    return 'key_temperley';
  }
  if (typeof features.onset_rate === 'number' && features.onset_rate < 0) {
    return 'onset_rate';
  }
  const energy = features.energy ?? features.energy_scalar;
  if (energy !== undefined && (typeof energy !== 'number' || energy < 0 || energy > 1)) {
    return 'energy';
  }
  if (
    features.energy_stars !== undefined
    && (typeof features.energy_stars !== 'number'
      || !Number.isInteger(features.energy_stars)
      || features.energy_stars < 0
      || features.energy_stars > 5)
  ) {
    return 'energy_stars';
  }
  if (
    features.mixability !== undefined
    && (typeof features.mixability !== 'number'
      || features.mixability < 0
      || features.mixability > 1)
  ) {
    return 'mixability';
  }
  if (
    features.groove_mode !== undefined
    && features.groove_mode !== 'straight'
    && features.groove_mode !== 'triplet'
    && features.groove_mode !== 'swing'
  ) {
    return 'groove_mode';
  }
  return null;
}

async function persistRawFeatures(
  repo: FeaturesExtractionRepository,
  tenantId: string,
  trackId: string,
  rawFeatures: Record<string, unknown>,
  schemaVersion: string,
): Promise<void> {
  const bpm = rawFeatures.bpm;
  if (typeof bpm !== 'number' || !Number.isFinite(bpm)) {
    throw new Error(`${ANALYSIS_FIELD_MISSING}:bpm`);
  }
  const energy = rawFeatures.energy ?? rawFeatures.energy_scalar;
  const grooveMode = rawFeatures.groove_mode;
  await repo.persist({
    tenantId: tenantId as TenantId,
    trackId,
    contentSha256: '',
    schemaVersion,
    features: {
      bpm,
      camelotKey: typeof rawFeatures.camelot_key === 'string' ? rawFeatures.camelot_key : null,
      energyScalar: typeof energy === 'number' ? energy : null,
      energyStars: typeof rawFeatures.energy_stars === 'number' ? rawFeatures.energy_stars : null,
      mixability: typeof rawFeatures.mixability === 'number' ? rawFeatures.mixability : null,
      grooveMode: grooveMode === 'straight' || grooveMode === 'triplet' || grooveMode === 'swing'
        ? grooveMode
        : null,
      registryJson: rawFeatures,
    },
  });
}

async function markDelivered(
  client: PoolClient,
  messageId: string,
  status: string,
): Promise<void> {
  await client.query(
    `UPDATE outbox
     SET delivered_at = now(), delivery_status = $2
     WHERE message_id = $1`,
    [messageId, status],
  );
}

function createLocalLogger(options: { service: string }): Logger {
  return createLogger(options);
}