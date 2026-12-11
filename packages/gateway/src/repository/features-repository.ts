import type { Pool } from 'pg';
import { types } from 'pg';
import { BaseRepository } from './base-repository.js';
import type { TenantId } from '@otomix/db';

// Configure pg to return timestamptz (oid 1184) as strings with full precision
types.setTypeParser(1184, (val: string) => val);

export interface FeatureRow {
  feature_id: string;
  tenant_id: string;
  track_id: string;
  title: string | null;
  url: string | null;
  schema_version: string;
  bpm: number;
  camelot_key: string;
  energy_scalar: number;
  energy_stars: number;
  mixability: number;
  groove_mode: string;
  registry_json: object;
  has_kick: boolean | null;
  analyzed_at: string;
}

export interface FeatureByHashRow extends FeatureRow {
  deep_analysis: object | null;
}

export class FeaturesRepository extends BaseRepository {
  constructor(pool: Pool) {
    super(pool);
  }

  async findAll(tenantId: TenantId): Promise<FeatureRow[]> {
    return this.withTenant(tenantId as TenantId, async (client) => {
      const result = await client.query<FeatureRow>(
        'SELECT * FROM features ORDER BY feature_id DESC'
      );
      return result.rows;
    });
  }

  async findByContentHash(
    tenantId: string,
    ownerId: string,
    contentHash: string
  ): Promise<FeatureByHashRow | null> {
    return this.withTenant(tenantId as TenantId, async (client) => {
      const result = await client.query<FeatureByHashRow>(
        `
        SELECT f.feature_id, f.tenant_id, f.track_id, f.url,
               COALESCE(NULLIF(f.title, ''), f.track_id::text) AS title,
               f.schema_version, f.bpm, f.camelot_key, f.energy_scalar,
               f.energy_stars, f.mixability, f.groove_mode, f.registry_json,
               f.registry_json -> 'deep_analysis' AS deep_analysis, f.analyzed_at
        FROM tracks t
        INNER JOIN features f
          ON f.track_id = t.track_id
         AND f.tenant_id = t.tenant_id
        WHERE t.tenant_id = current_setting('app.tenant_id', true)
          AND t.owner_id = $1
          AND t.content_sha256 = decode($2, 'hex')
        ORDER BY f.analyzed_at DESC
        LIMIT 1
        `,
        [ownerId, contentHash]
      );
      return result.rows[0] ?? null;
    });
  }

  async findPaginated(
    tenantId: TenantId,
    cursor: { analyzed_at: string; feature_id: string } | null,
    limit: number
  ): Promise<{ items: any[]; nextCursor: { analyzed_at: string; feature_id: string } | null }> {
    return this.withTenant(tenantId as TenantId, async (client) => {
      const res = await client.query(
        `
        SELECT f.feature_id, f.tenant_id, f.track_id, f.url,
               COALESCE(NULLIF(f.title, ''), f.track_id::text) AS title,
               f.schema_version, f.bpm, f.camelot_key, f.energy_scalar,
               f.energy_stars, f.mixability, f.groove_mode, f.registry_json, f.analyzed_at
        FROM features f
        WHERE f.tenant_id = current_setting('app.tenant_id', true)
          AND ($1::timestamptz IS NULL OR (f.analyzed_at, f.feature_id) > ($1, $2))
        ORDER BY f.analyzed_at ASC, f.feature_id ASC
        LIMIT $3
        `,
        [cursor?.analyzed_at || null, cursor?.feature_id || null, limit + 1]
      );

      const hasMore = res.rows.length > limit;
      const items = hasMore ? res.rows.slice(0, limit) : res.rows;
      let nextCursor = null;
      if (hasMore && items.length > 0) {
        const last = items[items.length - 1];
        nextCursor = {
          analyzed_at: last.analyzed_at,
          feature_id: last.feature_id,
        };
      }
      return { items, nextCursor };
    });
  }
}
