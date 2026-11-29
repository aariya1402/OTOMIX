# OTOMIX Database Package

## Test Requirements

- Docker Desktop running
- RBAC tests use `@testcontainers/postgresql`
- First run may take 30-60s for container startup
- If full suite hangs, run individually:
  ```bash
  pnpm vitest run packages/db/test/rbac.roles.seed.spec.ts --project default
  ```

## Migrations

Migrations are in `migrations/` directory and run in order:
- `001_core.sql` — core tables
- `002_rls.sql` — Row Level Security policies
- `003_global_features_jsonb.sql` — JSONB column for heterogeneous features
- `004_rbac.sql` — RBAC tables and seed data
- `005_store.sql` — store/purchases tables
- `006_sets_exports.sql` — sets and export jobs
- `007_tracks_source_declarations.sql` — tracks and source declarations
- `008_registration.sql` — user registration fields
- `008_features_has_kick.sql` — has_kick column for features

## Seeds

Seeds are in `seeds/` directory and run after migrations:
- `001_rbac_roles.sql` — base roles (9 roles × 2 tenants)
- `002_rbac_permissions.sql` — permissions catalog
- `003_rbac_role_permissions.sql` — role-permission mappings
- `004_rbac_user_roles.sql` — user role assignments
- `005_rbac_groups.sql` — groups and group memberships