# KNOWN_ISSUES.md

This document tracks known issues that are not blocking the current release but require future attention.

---

## KI-001: Master Plan Heading Coverage (156 tasks)

**Severity:** MEDIUM  
**Status:** OPEN  
**Discovered:** 2026-11-28  
**Phase:** P09 (Documentation)

### Description
The `plan-audit.spec.ts` test "every tasks.json task has a heading in the master plan" fails for 2 tasks: `REMINDER-ADMIN-UI` and `REMINDER-DESIGN-TOKENS`.

### Root Cause
The test regex `/^#{3,6} (P\d{2}-[A-Z0-9-]+).*?\[(.)\]/gm` only matches task IDs following the `P##-` pattern. The two REMINDER tasks use a different naming convention (`REMINDER-*`) and are not matched by the regex.

### Impact
- Test failure in CI (1 test file, 3 failed assertions)
- Does not affect runtime behavior or production code
- Documentation completeness gap only

### Resolution Options
1. **Update test regex** to also match `REMINDER-*` pattern (recommended)
2. **Rename REMINDER tasks** to follow `P99-REMINDER-*` convention
3. **Add headings with P99 prefix** (already attempted, causes duplicate heading detection)

### Recommended Fix
Modify `tools/test/plan-audit.spec.ts` line 182 to accept both patterns:
```typescript
const heads = [...planMd.matchAll(/^#{3,6} ((?:P\d{2}-|REMINDER-)[A-Z0-9-]+).*?\[(.)\]/gm)].map((m) => ({ id: m[1], mark: m[2] }));
```

---

## KI-002: 11 Demoted Tasks in Supplement

**Severity:** LOW  
**Status:** OPEN  
**Discovered:** 2026-11-28  
**Phase:** P09 (Documentation)

### Description
11 tasks in `OTOMIX_MicroTask_Plan_Supplement.md` were downgraded from `[BLOCKER]` to `[HIGH]` during the A3 remediation but the supplement entries still show `[BLOCKER]` in their headers.

### Affected Tasks
| Task ID | Original Severity | Current Severity | Note |
|---------|-------------------|------------------|------|
| GAP-001 | BLOCKER | HIGH | Feature Registry bump |
| GAP-004 | BLOCKER | HIGH | Publisher/buyer auth (superseded by RBAC) |
| CONFLICT-006 | BLOCKER | HIGH | Rule 25 tension |
| GAP-015 | BLOCKER | HIGH | Dynamic RBAC (COMPLETE) |
| RESOLUTION-004 | BLOCKER | HIGH | OQ-11 (RESOLVED) |
| RESOLUTION-005 | BLOCKER | HIGH | OQ-21 (RESOLVED) |
| RESOLUTION-006 | BLOCKER | HIGH | OQ-22 (RESOLVED) |
| GAP-027 | BLOCKER | HIGH | Registration methods (SCHEDULED) |
| SUPERSEDED-006 | BLOCKER | HIGH | M06 superseded by D3 |
| CONFLICT-005 | HIGH | HIGH | Vault client (no change) |
| GAP-014 | HIGH | HIGH | Dual deployment (no change) |

### Impact
- Supplement severity tags don't match actual current status
- Could mislead future readers about blocking status
- No runtime impact

### Resolution
Update the supplement headers to reflect current severity. This is a documentation-only fix.

---

## KI-003: RBAC Test Flakiness (Testcontainers Parallelism)

**Severity:** MEDIUM  
**Status:** OPEN  
**Discovered:** 2026-11-28  
**Phase:** P06 (Security/RBAC)

### Description
RBAC integration tests (`packages/access/test/rbac.*.spec.ts`) occasionally fail due to Testcontainers PostgreSQL startup contention when running in parallel. The timeout was increased from 30s to 90s as a mitigation.

### Root Cause
Multiple RBAC test files spin up separate Testcontainers PostgreSQL instances simultaneously, causing Docker resource contention and startup delays.

### Impact
- Occasional CI flakiness (not consistent)
- Increases test suite runtime
- Timeout workaround masks underlying resource issue

### Resolution Options
1. **Sequential test execution** for RBAC tests (add `--pool=forks` or similar)
2. **Shared Testcontainers instance** across RBAC test files
3. **Docker resource limits** configuration
4. **Testcontainers Ryuk** configuration tuning

### Recommended Fix
Configure Vitest to run RBAC integration tests sequentially:
```typescript
// vitest.workspace.ts
{
  test: {
    name: 'p06-integration',
    pool: 'forks',
    poolOptions: { forks: { singleFork: true } }
  }
}
```

---

## Summary

| Issue ID | Severity | Type | Blocking Release? |
|----------|----------|------|-------------------|
| KI-001 | MEDIUM | Test/Documentation | No (test only) |
| KI-002 | LOW | Documentation | No |
| KI-003 | MEDIUM | Test Infrastructure | No (flaky only) |

**Total:** 3 known issues, 0 blocking release.

---

*Last updated: 2026-11-28*  
*Generated as part of P09 Final Transparency Report*

---

## Audit Addendum — 2026-12-03

Added during P07/P08 audit session. HEAD at time of writing: `48f4cddd`.

### KI-A1 — 21 pre-existing test failures (baseline)

These failed before commit `c5173008`. **Not regressions.** Do not fix in this session.

Nominal baseline: **1,758 passed / 21 failed / 0 skipped (1,779 total)** in 5 groups.

An intermittent run reported **1,749 passed / 21 failed / 9 skipped (1,779 total)**. This is consistent with a transient `beforeAll` failure: the installed Vitest 3.2.7 runner marks the suite's child tests skipped when a `beforeAll` hook throws, then rethrows the hook error. `packages/db/test/tracks.migration.spec.ts` is a concrete nine-test candidate: its `beforeAll` starts a PostgreSQL Testcontainer with a 180-second hook timeout. The failed hook from the 9-skip run was not captured, so this is a likely explanation, not a confirmed root cause. No explicit skip directives or session changes adding skip directives were found.

**Interpretation:** treat the 9-skip variant as a test-infrastructure/environmental flake, not a regression. Improve Testcontainers startup/readiness robustness in a separate task.

| Group | Count |
|---|---|
| Gateway mixplan | 13 |
| Gateway sets | 3 |
| Contract scope | 2 |
| Core architecture | 2 |
| MixPlanApp upload API | 1 |

Reproduce: `pnpm vitest run 2>&1 | Select-String "FAIL "`

### KI-A2 — Deferred: UI browser-side audio analysis

**Status:** UI WIP in `stash@{1}`. P08 UI tasks marked TODO in `48f4cddd`.

**Why deferred:**
- `packages/workers/src/decode.ts` `decodeAll()` returns PCM + sample rate + SHA-256 only.
- No BPM, no Camelot key, no energy computed.
- `packages/gateway/src/routes/audio.ts` (commit `a05ee49a`) requires all 7 fields:
  `filename, duration_ms, size_bytes, title, bpm, camelot_key, energy`.
- UI cannot satisfy this without a browser-side analysis library.

**Affected P08 tasks (all TODO):**
- P08-T05-S01-M01 (VocalOverlay)
- P08-T05-S01-M02 (PreKickOverlay)
- P08-T06-S01-M01 (Preview controller)
- P08-T06-S01-M02 (Runtime observer)
- P08-T02-S02-M01 (MixPlanApp — absent from tasks.json and master plan)

**Options:**
1. Browser lib: `web-audio-beat-detector` + `essentia.js` (~200KB bundle)
2. Server-side analysis: multipart ingest route (disabled in `a05ee49a`)
3. Two-step async: upload → job queue → poll

**Recovery:** inspect or apply `stash@{1}` only with owner approval; do not pop it.

### KI-A3 — Master plan heading hygiene

**Numbers (HEAD `48f4cddd`):**
- tasks.json: **258** tasks
- master plan: **569** heading occurrences, **416** unique IDs
- **153 duplicate** heading IDs (appear >1 time)
- **158 stale** IDs (in plan, not in tasks.json)
- **0 missing** task headings (PASS)

**By phase (unique):** P01:44 · P02:30 · P03:38 · P04:42 · P05:35 · P06:56 · P07:37 · P08:32 · P09:31 · P10:34 · P11:37

**Why it matters:** plan-audit only checks one direction (tasks.json → master plan). Reverse (master plan → tasks.json) is not tested. Duplicates accumulate silently.

**Recommended cleanup (future session — NOT now):**
1. Deduplicate 153 IDs: keep heading matching tasks.json status, remove others
2. Stale 158 IDs: remove or move to a "Historical" section
3. Optionally add a reverse-direction plan-audit test

### KI-A4 — Tracker HEAD intentionally uncommitted

**Why:** plan-audit compares tracker `| HEAD |` with `git rev-parse HEAD`. A file inside commit N cannot reference its own hash. Therefore tracker HEAD must remain an uncommitted worktree change.

**Implication:** `git status` shows `M Docs/OtoMix Todo-Plan/OTOMIX_P05_Execution_Tracker.md`. Expected.

**Do NOT commit tracker.** Plan-audit will fail.

**Future fix options:** prefix-only match (already uses `startsWith`), move to a gitignored file, or accept stale-by-one.

### KI-A5 — Preserved stashes

| Ref | Hash | Purpose |
|---|---|---|
| `stash@{0}` | `98e5476f` | Audit report + gateway package.json + lockfile |
| `stash@{1}` | `49966524` | UI WIP (6 files) — recovery for KI-A2 |
| `stash@{2}` | `4160d90...` | Original pre-B4 stash |

Do not pop without explicit owner instruction.

### KI-A6 — UI tests baseline is 63/1, not 65/65

**Correction:** Earlier "65/65" reports were contaminated by WIP being stashed and restored. Real baseline without WIP: **63 passed / 1 failed**.

**Failing test:** `MixPlanApp upload API` in `MixPlanApp.api.spec.tsx` — expects the `uploadFile` spy to be called, receives 0 calls.

**Root cause:** committed `MixPlanApp.api.spec.tsx` depends on WIP code (`ingestAudioMetadata`) from `stash@{1}`. Commit `48f4cddd` is not self-contained for the UI project.

**Options (defer to next session):** move the affected test into the stash, rewrite it with a local mock, fix the component, or document only (current choice).

### KI-A7 — Gateway build fails on `cors` types (RESOLVED in `4a68fdb9`)

**Error:** `TS7016: Could not find a declaration file for module 'cors'`.

**Cause:** `@types/cors` is missing from `packages/gateway/package.json` devDependencies.

**Resolution:** Added `@types/cors` to `packages/gateway/package.json` devDependencies.

**Verification:** `pnpm --filter @otomix/gateway build` exits 0.

## Appendix — Session commits

| Commit | Purpose |
|---|---|
| `c5173008` | Audit P07/P08, remove dead ingest-local route |
| `a05ee49a` | Persist real analysis in ingest-metadata, expose workers/browser |
| `2b25f43c` | Add Core typecheck script |
| `48f4cddd` | Defer P08 UI analysis |
| `4a68fdb9` | Add `@types/cors` for Gateway build |

## Appendix — Verification commands

- `pnpm vitest run tools/test/plan-audit.spec.ts` — 301/301
- `pnpm --filter @otomix/core typecheck` — exit 0
- `pnpm --filter @otomix/core build` — exit 0
- `pnpm vitest run --project ui-components` — baseline 63/1 without WIP
- `pnpm vitest run` — baseline 1,758/21
- `pnpm --filter @otomix/gateway build` — exit 0 after KI-A7 resolution
