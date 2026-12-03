---
name: otomix-security-rbac
description: Use when implementing authentication (JWT), authorization (RBAC scopes), tenant isolation, PostgreSQL RLS policies, or security hardening for the OTOMIX platform.
---

# OTOMIX Security & RBAC Skill

Use this skill when working on authentication, authorization, JWT, RBAC scopes, tenant isolation, or security hardening.

## Authentication (JWT)

- JWT lifecycle with rotation and Redis deny-list
- `Idempotency-Key` (UUIDv4) validation on POST/PUT/PATCH/DELETE — missing or malformed returns INVALID_ARGUMENT/400
- GET/HEAD are exempt from idempotency
- Idempotency store: `SET NX` with 24h TTL, request fingerprint; same key+fingerprint replays response, different fingerprint returns ABORTED/409

## RBAC (Scoped Access)

- Scoped RBAC with explicit per-endpoint scopes
- OTOMIX issuable-scope allow-list
- Time-bound tier grants
- Dynamic RBAC model: permissions catalog + roles + direct grants + groups (supersedes static scope-list RBAC — see GAP-015 in supplement)

## Tenant Isolation (Defense-in-Depth)

Three independent mechanisms — failure of any one MUST NOT permit cross-tenant access:

1. **Namespace-separated memory sandboxing**: WASM linear memory never shared between tenants; 512 MB cap per worker
2. **Dedicated worker thread pools**: Each tenant owns dedicated pool; bulkhead isolation
3. **Cryptographic data segregation**: Tenant-specific symmetric keys rotated every 90 days; PostgreSQL RLS on `tenant_id`

## PostgreSQL RLS

- `ENABLE RLS` + `FORCE RLS` on every tenant-carrying table
- `tenant_isolation` policy on all tables
- Application role without `BYPASSRLS` that does not own tables
- `withTenant(tx, tenantId)` uses `set_config('app.tenant_id', $1, true)` (transaction-local)
- Gateway repository layer requires `withTenant` — 0 calls should bypass it

## OTOMIX Tenant Binding

| Concern | Binding |
|---------|---------|
| `tenant_id` | `'otomix'` |
| Worker pool | Dedicated OTOMIX pool |
| WASM namespace | `otomix`, 512 MB cap |
| Encryption key | OTOMIX tenant DEK, 90-day rotation |
| Storage prefix | `s3://<bucket>/otomix/` |
| Redis key prefix | `otomix:` |
| Message topics | `otomix.*` |

## Domain Gateway (OTOMIX)

Entry point for all OTOMIX traffic. Performs in order:
1. TLS termination
2. JWT validation including deny-list check
3. `tenant_id` extraction and assertion `tenant_id == 'otomix'`
4. Scope check against endpoint's declared scope
5. Rate limiting (leaky bucket)
6. `Idempotency-Key` handling
7. Request validation into domain types
8. OpenTelemetry context creation

- Does NOT expose `/ddex`, `/rights`, `/dsr`, or streaming-license routes (those return 404, not 403)
- Sets `app.tenant_id = 'otomix'` for every transaction

## Security Headers & Controls

- Secrets and supply-chain controls
- Browser/worker hardening
- CVSS gate: exits non-zero when any scanner finding has CVSS ≥ 7.0
- PII masking in logs; country truncation to ISO 3166-1 Alpha-2
- W3C `traceparent` propagation across REST, gRPC, postMessage

## When to Use

- Implementing auth middleware or JWT validation
- Adding RBAC scope checks to endpoints
- Configuring PostgreSQL RLS policies
- Working with `withTenant` and tenant isolation
- Security review or hardening tasks