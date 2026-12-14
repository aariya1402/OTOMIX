import { randomBytes, randomUUID } from 'node:crypto';
import type Redis from 'ioredis';
import { REFRESH_TTL_DAYS } from '../constants';
import type {
  IssuedRefreshToken,
  RefreshTokenClaims,
  RefreshTokenIssueInput,
} from './types';
import {
  RefreshTokenReuseError,
  RefreshTokenRevokedError,
  RefreshTokenNotFoundError,
} from './types';
import { ReplyError } from 'ioredis';

const KEY_PREFIX = 'otomix:refresh:';
const JTI_PREFIX = KEY_PREFIX + 'jti:';
const REVOKED_PREFIX = KEY_PREFIX + 'revoked:';
export const USER_FAMILIES_PREFIX = 'otomix:user:families:';
const TTL_SECONDS = REFRESH_TTL_DAYS * 86400;

export async function issueRefreshToken(
  input: RefreshTokenIssueInput,
  redis: Redis
): Promise<IssuedRefreshToken> {
  const familyId = randomUUID();
  const jti = randomBytes(32).toString('hex');
  const iat = Math.floor(Date.now() / 1000);
  const exp = iat + TTL_SECONDS;

  const claims: RefreshTokenClaims = {
    sub: input.sub,
    tenant_id: input.tenantId,
    tier: input.tier,
    familyId,
    jti,
    iat,
    exp,
    status: 'active',
  };

  await redis.set(JTI_PREFIX + jti, JSON.stringify(claims), 'EX', TTL_SECONDS);

  const indexKey = USER_FAMILIES_PREFIX + input.sub;
  await redis.sadd(indexKey, familyId);
  await redis.expire(indexKey, TTL_SECONDS);

  return { token: jti, claims };
}

const ROTATE_SCRIPT = `
local old = redis.call('GET', KEYS[1])
if not old then
  return {err='NOT_FOUND'}
end
local oldData = cjson.decode(old)
local revokedKey = ARGV[5] .. oldData.familyId
if redis.call('EXISTS', revokedKey) == 1 then
  return {err='REVOKED'}
end
if oldData.status == 'consumed' then
  redis.call('SET', revokedKey, '1', 'EX', ARGV[4])
  return {err='REUSE'}
end
local newData = {
  sub = oldData.sub,
  tenant_id = oldData.tenant_id,
  tier = oldData.tier,
  familyId = oldData.familyId,
  jti = ARGV[1],
  iat = tonumber(ARGV[2]),
  exp = tonumber(ARGV[3]),
  status = 'active'
}
oldData.status = 'consumed'
redis.call('SET', KEYS[1], cjson.encode(oldData), 'KEEPTTL')
redis.call('SET', KEYS[2], cjson.encode(newData), 'EX', ARGV[4])
return cjson.encode(newData)
`;

export async function rotateRefreshToken(token: string, redis: Redis): Promise<IssuedRefreshToken> {
  const newJti = randomBytes(32).toString('hex');
  const newIat = Math.floor(Date.now() / 1000);
  const newExp = newIat + TTL_SECONDS;

  const oldKey = JTI_PREFIX + token;
  const newKey = JTI_PREFIX + newJti;

  let resultRaw: string;
  try {
    resultRaw = String(
      await redis.eval(
        ROTATE_SCRIPT,
        2,
        oldKey,
        newKey,
        newJti,
        String(newIat),
        String(newExp),
        String(TTL_SECONDS),
        REVOKED_PREFIX
      )
    );
  } catch (err: unknown) {
    const message =
      err instanceof Error
        ? err.message
        : typeof err === 'string'
          ? err
          : String(err);
    // ioredis 5.x may throw ReplyError for Lua script error returns like {err='REUSE'}
    // The message may be "REUSE", "ERR REUSE", or similar - check for substring
    if (err instanceof ReplyError && message.includes('REUSE')) {
      throw new RefreshTokenReuseError('Refresh token reuse detected');
    }
    if (err instanceof ReplyError && message.includes('NOT_FOUND')) {
      throw new RefreshTokenNotFoundError('Refresh token not found');
    }
    if (err instanceof ReplyError && message.includes('REVOKED')) {
      throw new RefreshTokenRevokedError('Refresh token has been revoked');
    }
    throw err;
  }

  // Check if the result is an error object from the Lua script (older ioredis behavior)
  let parsed: { err?: string } | RefreshTokenClaims;
  try {
    parsed = JSON.parse(resultRaw);
  } catch {
    throw new Error('Invalid response from rotate script');
  }

  if (parsed && typeof parsed === 'object' && 'err' in parsed) {
    const err = parsed.err;
    if (err === 'NOT_FOUND') {
      throw new RefreshTokenNotFoundError('Refresh token not found');
    }
    if (err === 'REVOKED') {
      throw new RefreshTokenRevokedError('Refresh token has been revoked');
    }
    if (err === 'REUSE') {
      throw new RefreshTokenReuseError('Refresh token reuse detected');
    }
    throw new Error(`Unknown error from rotate script: ${err}`);
  }

  const newClaims: RefreshTokenClaims = parsed as RefreshTokenClaims;
  return { token: newJti, claims: newClaims };
}
