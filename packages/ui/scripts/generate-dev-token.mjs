import { createPrivateKey, createPublicKey, randomUUID, sign, verify } from 'node:crypto';
import { readFile, writeFile } from 'node:fs/promises';
import { dirname, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';

const scriptDir = dirname(fileURLToPath(import.meta.url));
const projectRoot = resolve(scriptDir, '..', '..', '..');
const keyDir = resolve(projectRoot, '.p09-tmp', 'jwks-assets');
const privateKeyPath = resolve(keyDir, 'jwt-private.pem');
const publicKeyPath = resolve(keyDir, 'jwt-public.pem');
const envPath = resolve(scriptDir, '..', '.env.local');

const privateKey = createPrivateKey(await readFile(privateKeyPath));
const publicKey = createPublicKey(await readFile(publicKeyPath));
const issuedAt = Math.floor(Date.now() / 1000);
const header = Buffer.from(
  JSON.stringify({ alg: 'RS256', typ: 'JWT', kid: 'local-dev-key-1' })
).toString('base64url');
const payload = Buffer.from(
  JSON.stringify({
    sub: '11111111-1111-4111-8111-111111111111',
    tenant_id: 'otomix',
    jti: randomUUID(),
    iat: issuedAt,
    exp: issuedAt + 12 * 60 * 60,
  })
).toString('base64url');
const signingInput = `${header}.${payload}`;
const signature = sign('RSA-SHA256', Buffer.from(signingInput), privateKey);

if (!verify('RSA-SHA256', Buffer.from(signingInput), publicKey, signature)) {
  throw new Error('Configured JWT private and public keys do not match');
}

const token = `${signingInput}.${signature.toString('base64url')}`;
await writeFile(envPath, `VITE_DEV_TOKEN=${token}\n`, { mode: 0o600 });
console.log('Generated a local development access token in packages/ui/.env.local');
