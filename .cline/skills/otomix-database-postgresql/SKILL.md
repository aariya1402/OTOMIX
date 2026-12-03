---
name: otomix-database-postgresql
description: Use when working on PostgreSQL database migrations, RLS policies, tenant-scoped queries, outbox pattern, idempotency, or persistence layer code for OTOMIX.
---

# OTOMIX PostgreSQL Database Skill

Use this skill when working on database migrations, RLS policies, tenant-scoped queries, outbox pattern, or persistence layer code.

## Database Packages

- `packages/db/` — migrations, RLS, `withTenant`, receiver dedup
- `packages/contracts/` — JSON Schema, SemVer gate
- Migration command: `pnpm -F db migrate`

## Core Tables (Migration 001_core.sql)

| Table | Description |
|-------|-------------|
| `features` | Feature Registry data with CHECK constraints |
| `users` | User accounts |
| `tier_grants` | Time-bound tier grants |
| `admin_audit` | Range-partitioned by month, admin audit log |
| `outbox` | Outbox table for write-then-publish (effectively-once delivery) |

## RLS Migration (002_rls.sql)

- `ENABLE RLS` + `FORCE RLS` on every tenant-carrying table
- `tenant_isolation` policy
- Application role without `BYPASSRLS`, does not own tables

## Tenant-Scoped Queries

- `withTenant(tx, tenantId)` — sets `app.tenant_id` via `set_config('app.tenant_id', $1, true)` (transaction-local)
- Setting does NOT persist across transactions on same connection
- Gateway repository layer requires `withTenant` — 0 bypass calls allowed

## Outbox Pattern

- Any event emitted after a state change is written to outbox table in same transaction
- Published by a relay — foundation of effectively-once delivery
- Applies to DSP parameter updates and other state changes

## Idempotency

- `Idempotency-Key` middleware validates UUIDv4 on POST/PUT/PATCH/DELETE
- Redis store: `SET NX` with in-progress marker, 24h TTL, request fingerprint
- Same key + fingerprint → replays stored response
- Different fingerprint → ABORTED/409

## Receiver Dedup

- Keyed by `message_id` (TTL = 24h)
- Per-tenant monotonic `sequence` ordering
- Signature validation performed BEFORE dedup write

## Testing

- Testcontainers PostgreSQL for integration tests
- Migration up/down must succeed
- CHECK constraints reject invalid data (e.g., BPM 59.9, Camelot '13A')
- RLS test: sessions with different tenant_ids see own rows only; unset sees 0 rows

## When to Use

- Writing or modifying SQL migrations
- Configuring RLS policies
- Implementing `withTenant` calls
- Working with outbox table or relay
- Database integration tests with Testcontainers