import { randomUUID } from 'node:crypto';
import { createRequire } from 'node:module';
import { resolve } from 'node:path';

const require = createRequire(resolve(process.cwd(), 'packages/gateway/package.json'));
const { Pool } = require('pg');
const databaseUrl = process.env.DATABASE_URL;

if (!databaseUrl) {
  throw new Error('DATABASE_URL is required');
}

const devUserId = '11111111-1111-4111-8111-111111111111';
const tenantId = 'otomix';
const grantorId = '00000000-0000-0000-0000-000000000001';
const permissionKeys = ['user:read', 'local:process'];
const pool = new Pool({ connectionString: databaseUrl });
const client = await pool.connect();

try {
  await client.query('BEGIN');
  await client.query("SELECT set_config('app.tenant_id', $1, true)", [tenantId]);

  await client.query(
    `INSERT INTO users (user_id, tenant_id, role, tier)
     VALUES ($1, $2, 'end_user', 1)
     ON CONFLICT (user_id) DO NOTHING`,
    [devUserId, tenantId]
  );

  const user = await client.query(
    'SELECT tenant_id FROM users WHERE user_id = $1',
    [devUserId]
  );
  if (user.rows[0]?.tenant_id !== tenantId) {
    throw new Error('Local development user exists in a different tenant');
  }

  const grantor = await client.query(
    'SELECT user_id FROM users WHERE user_id = $1 AND tenant_id = $2',
    [grantorId, tenantId]
  );
  if (grantor.rowCount !== 1) {
    throw new Error('System bootstrap grantor is missing; apply the official RBAC seeds first');
  }

  const permissions = await client.query(
    'SELECT permission_key FROM permissions WHERE permission_key = ANY($1::text[])',
    [permissionKeys]
  );
  const foundPermissions = new Set(permissions.rows.map(({ permission_key }) => permission_key));
  const missingPermissions = permissionKeys.filter((key) => !foundPermissions.has(key));
  if (missingPermissions.length > 0) {
    throw new Error(`Missing official permissions: ${missingPermissions.join(', ')}`);
  }

  for (const permissionKey of permissionKeys) {
    await client.query(
      `INSERT INTO user_permissions (
         user_id, tenant_id, permission_key, effect, granted_at, granted_by
       ) VALUES ($1, $2, $3, 'allow', now(), $4)
       ON CONFLICT (user_id, tenant_id, permission_key) DO UPDATE
         SET effect = 'allow', granted_at = now(), granted_by = EXCLUDED.granted_by,
             expires_at = NULL, revoked_at = NULL, revoked_by = NULL`,
      [devUserId, tenantId, permissionKey, grantorId]
    );
  }

  await client.query(
    `INSERT INTO admin_audit (audit_id, tenant_id, actor_id, action, detail, at_utc)
     VALUES ($1, $2, $3, 'dev.user_permissions_granted', $4::jsonb, now())`,
    [
      randomUUID(),
      tenantId,
      grantorId,
      JSON.stringify({ user_id: devUserId, permission_keys: permissionKeys }),
    ]
  );

  const featureCount = await client.query(
    'SELECT count(*)::int AS count FROM features'
  );
  if (featureCount.rows[0]?.count !== 0) {
    throw new Error(`Expected empty catalog, found ${featureCount.rows[0]?.count} features`);
  }

  await client.query('COMMIT');
  console.log(`Provisioned local dev identity with ${permissionKeys.join(', ')}; features remain empty.`);
} catch (error) {
  await client.query('ROLLBACK');
  throw error;
} finally {
  client.release();
  await pool.end();
}