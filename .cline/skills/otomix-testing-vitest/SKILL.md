---
name: otomix-testing-vitest
description: Use when writing or reviewing Vitest tests, configuring coverage thresholds, setting up Testcontainers integration tests, or running test suites for OTOMIX packages.
---

# OTOMIX Testing & Vitest Skill

Use this skill when writing or reviewing tests, configuring coverage, or running test suites for the OTOMIX platform.

## Test Framework

- **Vitest** as the test runner
- **Testcontainers** for integration tests (PostgreSQL, Redis)
- Coverage thresholds: **90% branches for `packages/core`**, **100% branches for `packages/access`**

## Test Commands

```bash
pnpm -r test                    # Run all tests across workspace
pnpm vitest run --project p01-integration  # P01 integration suite
pnpm -r exec vitest --coverage  # Coverage report
```

## Test Categories

| Category | Description |
|----------|-------------|
| Unit | Vitest, single package, fake timers, seeded RNG |
| Contract | `buf lint` for Protobuf, descriptor field numbers |
| Integration | Vitest + Testcontainers (PostgreSQL, Redis) |
| Cross-phase | Stub boundary, test contract between phases |

## Test Naming & Conventions

- Test files: `*.spec.ts` alongside source or in `test/` directory
- Descriptive test names: `test_<fn>_<scenario>_<result>`
- One concept per test
- Happy path, edge cases, error cases, exceptions, state, integration

## Coverage Requirements

- `packages/core`: 90% branch coverage minimum
- `packages/access`: 100% branch coverage minimum
- `vitest.config.ts` fails the run when a threshold is not met
- Thresholds are per-package, not global

## Common Test Patterns

### Unit Test with Fake Timers
```typescript
// retry.spec.ts - uses fake timers, seeded RNG for determinism
```

### Integration Test with Testcontainers
```typescript
// migrate.spec.ts - PostgreSQL Testcontainers, migrate up/down, CHECK constraints
// rls.spec.ts - tenant isolation, row counts per tenant
```

### Cross-Phase Integration Test
```typescript
// x-p01-p06.spec.ts - stub token verification, use withTenant + RLS migration
```

## Key Test Files

| File | Tests |
|------|-------|
| `packages/core/test/constants.timing.spec.ts` | 11 timing constant equalities + Object.isFrozen |
| `packages/core/test/constants.grid.spec.ts` | 22 grid constant values |
| `packages/core/test/constants.scoring.spec.ts` | 15 scoring constant values |
| `packages/core/test/types.bpm.spec.ts` | BPM.parse boundary values (59.999, 60.0, 200.0, 200.001, NaN) |
| `packages/gateway/test/idem-store.spec.ts` | Idempotency replay, fingerprint mismatch, TTL |
| `packages/db/test/rls.spec.ts` | Tenant isolation row visibility |

## When to Use

- Writing new tests for any package
- Verifying coverage thresholds are met
- Setting up Testcontainers for integration tests
- Reviewing test quality and completeness
- Running cross-phase integration tests