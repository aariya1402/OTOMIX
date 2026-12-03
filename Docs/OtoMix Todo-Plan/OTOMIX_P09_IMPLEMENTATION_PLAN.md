# OTOMIX P09 Implementation Plan

## Overview
Implement P09 (XML Export & Set Shop) from zero, following the Micro-Task Plan exactly. 17 TODO tasks to implement, 3 BLOCKED tasks awaiting owner decisions.

## Ground Truth Verification ✅
- Tasks file: `C:\Oto Dj - Oto Mix\Oto Mix\Docs\OtoMix Todo-Plan\OTOMIX_MicroTask_Plan.tasks.json` — EXISTS
- Plan file: `C:\Oto Dj - Oto Mix\Oto Mix\Docs\OtoMix Todo-Plan\OTOMIX_MicroTask_Plan.md` — EXISTS
- Git: branch `P09-live-ui`, HEAD `bb951a4`, working tree clean

## BLOCKED Tasks (Do Not Implement — Await Owner Decision)

| Task ID | Blocked By | Reason |
|---------|------------|--------|
| P09-T01-S02-M05 | OQ-12 | Serato interchange mechanism not confirmed (not natively XML) |
| P09-T02-S03-M01 | OQ-13 | Payment provider, currencies, webhook schema not decided |
| P09-T03-S01-M01 | OQ-10 | Publisher authorization model (scope vs role) and namespace data model not decided |

**Action**: Mark these as BLOCKED in tasks.json with reason; do not implement.

**Note**: The 3 non-BLOCKED DJ exporters (Rekordbox, Traktor, VirtualDJ) WILL be implemented. Only Serato is blocked.

---

## Implementation Order (Topological Sort by Prerequisites)

### Phase 0: Interface-First (Contracts & Types)
**Order**: Write contract tests + type definitions first, then migrations match the contract, then implementation.

### Phase 1: Database Migrations (Foundation)
**Order**: 1 → 2 (independent, can run in parallel)

**Migration Numbering**: Existing migrations go up to 008. Next available: **009** and **010**.

| # | Task ID | Output File | Test File |
|---|---------|-------------|-----------|
| 1 | P09-T01-S01-M01 | `packages/db/migrations/009_sets_exports.sql` | `packages/db/test/sets-exports.migration.spec.ts` |
| 2 | P09-T02-S01-M02 | `packages/db/migrations/010_store.sql` | `packages/db/test/store.migration.spec.ts` |

### Phase 2: Core Export Logic (Positions + Exporters)
**Order**: 3 → 4 → 5 → 6 → 7 (sequential dependencies)

| # | Task ID | Output File | Test File |
|---|---------|-------------|-----------|
| 3 | P09-T01-S01-M03 | `packages/core/src/export/positions.ts` | `packages/core/test/export.positions.spec.ts` |
| 4 | P09-T01-S02-M01 | `docs/xml-mappings.md` | `tools/test/xml-mapping-doc.spec.ts` |
| 5 | P09-T01-S02-M02 | `packages/core/src/export/rekordbox.ts` | `packages/core/test/export.rekordbox.spec.ts` |
| 6 | P09-T01-S02-M03 | `packages/core/src/export/traktor.ts` | `packages/core/test/export.traktor.spec.ts` |
| 7 | P09-T01-S02-M04 | `packages/core/src/export/virtualdj.ts` | `packages/core/test/export.virtualdj.spec.ts` |

### Phase 3: Gateway Routes — Sets & XML Export
**Order**: 8 → 9 (depends on Phase 1 & 2)

| # | Task ID | Output File | Test File |
|---|---------|-------------|-----------|
| 8 | P09-T01-S01-M02 | `packages/gateway/src/routes/sets.ts` | `packages/gateway/test/sets.spec.ts` |
| 9 | P09-T01-S01-M04 | `packages/gateway/src/routes/exports-xml.ts` | `packages/gateway/test/exports-xml.spec.ts` |

**Monitoring**: After Phase 3, run `cmd /c "pnpm --filter @otomix/gateway build 2>&1"` to catch integration issues early.

### Phase 4: Store — Provider Port & Webhook Handler
**Order**: 10 → 11 → 12 → 13 → 14 (sequential)

| # | Task ID | Output File | Test File |
|---|---------|-------------|-----------|
| 10 | P09-T02-S01-M01 | `packages/gateway/src/store/provider-port.ts` | `packages/gateway/test/store.provider-port.spec.ts` |
| 11 | P09-T02-S02-M01 | `packages/gateway/src/store/webhook.ts` | `packages/gateway/test/store.webhook.spec.ts` |
| 12 | P09-T02-S02-M02 | `packages/gateway/src/store/bundle.ts` | `packages/gateway/test/store.bundle.spec.ts` |
| 13 | P09-T02-S02-M03 | `packages/gateway/src/store/download.ts` | `packages/gateway/test/store.download.spec.ts` |
| 14 | P09-T02-S02-M04 | `packages/gateway/src/store/lossless-gate.ts` | `packages/gateway/test/store.lossless.spec.ts` |

### Phase 5: Publisher Landing Pages
**Order**: 15 (depends on P06-T05-S01-M01 — verify exists)

| # | Task ID | Output File | Test File |
|---|---------|-------------|-----------|
| 15 | P09-T03-S01-M02 | `packages/gateway/src/publisher/render.ts` | `packages/gateway/test/publisher.render.spec.ts` |

### Phase 6: Takedown Workflow
**Order**: 16 → 17 (sequential)

| # | Task ID | Output File | Test File |
|---|---------|-------------|-----------|
| 16 | P09-T04-S01-M01 | `packages/gateway/src/takedown/approval.ts` | `packages/gateway/test/takedown.approval.spec.ts` |
| 17 | P09-T04-S01-M02 | `packages/gateway/src/takedown/execute.ts` | `packages/gateway/test/takedown.execute.spec.ts` |

---

## Implementation Strategy Per Task

### Phase 0: Interface-First (Before Each Phase)
For each phase, first write:
1. **Type definitions** (interfaces, types) in the source file
2. **Contract tests** that define expected behavior (input → output)
3. **Then** implement the actual logic to make tests pass

### For Each Task:
1. **Read** the Plan spec (acceptance criteria, independent tests, spec references)
2. **Create** the source file(s) with types + contract tests first
3. **Create** the test file exactly as specified (matching input/expected output)
4. **Run** the test: `cmd /c "pnpm vitest run <test-file> 2>&1"`
5. **Verify** pass; if fail, debug and retry (max 2 attempts with same fix, then STOP and report)
6. **Update** tasks.json: status `TODO` → `DONE`
7. **Commit** with message: `P09: <task-id> - <brief description>`

### Test Execution Pattern:
```powershell
cmd /c "pnpm vitest run packages/db/test/sets-exports.migration.spec.ts 2>&1"
cmd /c "pnpm vitest run packages/core/test/export.positions.spec.ts 2>&1"
cmd /c "pnpm vitest run packages/gateway/test/sets.spec.ts 2>&1"
# etc.
```
Drop `--project default`. If batching, pass multiple paths.

### Build Verification (after all tasks):
```powershell
cmd /c "pnpm --filter @otomix/gateway build"
cmd /c "pnpm --filter @otomix/ui build"
cmd /c "pnpm vitest run --project default"
```

---

## Key Technical Notes from Plan

### Migration Patterns (from existing migrations):
- Use `CHECK` constraints for validation
- Unique constraints as specified
- RLS policies per §9.11
- Reversible (Up/Down sections)
- Partitioned tables for audit (7-year retention)

### Gateway Route Patterns (from mixplan.ts):
- `local:process` scope required via interceptor
- Tenant claim validation: `claims?.tenant_id === body.tenant_id`
- Idempotency key validation (header matches body)
- Proper error codes: 400, 401, 403, 404, 409, 503
- Dependency injection via `deps` object

### Export Position Calculation:
- Use Attack Grid `t(i)` at 16-beat and 16-bar boundaries
- BPM 120, T0=0.25, cues at beats 1, 17, 65 → 0.25, 8.25, 32.25s within 2ms
- Golden-file tests for each exporter (canonical XML)

### Store Webhook:
- No JWT required; signature is the only gate
- Deduplicate by `provider_event_id`
- Single transaction: purchase + entitlement + outbox
- Forged signature → 401 with 0 rows written

### Publisher Render:
- XSS corpus: script tag, onerror, javascript: URL, SVG script, CSS expression
- CSP header must be present
- 0 executable payloads in output

### Takedown:
- Requester ≠ Approver (distinct principals)
- Idempotent execution
- Audit record in 7-year partition

---

## Deliverables Checklist

### Source Files to Create (17):
- [ ] `packages/db/migrations/009_sets_exports.sql`
- [ ] `packages/db/migrations/010_store.sql`
- [ ] `packages/core/src/export/positions.ts`
- [ ] `docs/xml-mappings.md`
- [ ] `packages/core/src/export/rekordbox.ts`
- [ ] `packages/core/src/export/traktor.ts`
- [ ] `packages/core/src/export/virtualdj.ts`
- [ ] `packages/gateway/src/routes/sets.ts`
- [ ] `packages/gateway/src/routes/exports-xml.ts`
- [ ] `packages/gateway/src/store/provider-port.ts`
- [ ] `packages/gateway/src/store/webhook.ts`
- [ ] `packages/gateway/src/store/bundle.ts`
- [ ] `packages/gateway/src/store/download.ts`
- [ ] `packages/gateway/src/store/lossless-gate.ts`
- [ ] `packages/gateway/src/publisher/render.ts`
- [ ] `packages/gateway/src/takedown/approval.ts`
- [ ] `packages/gateway/src/takedown/execute.ts`

### Test Files to Create (17):
- [ ] `packages/db/test/sets-exports.migration.spec.ts`
- [ ] `packages/db/test/store.migration.spec.ts`
- [ ] `packages/core/test/export.positions.spec.ts`
- [ ] `tools/test/xml-mapping-doc.spec.ts`
- [ ] `packages/core/test/export.rekordbox.spec.ts`
- [ ] `packages/core/test/export.traktor.spec.ts`
- [ ] `packages/core/test/export.virtualdj.spec.ts`
- [ ] `packages/gateway/test/sets.spec.ts`
- [ ] `packages/gateway/test/exports-xml.spec.ts`
- [ ] `packages/gateway/test/store.provider-port.spec.ts`
- [ ] `packages/gateway/test/store.webhook.spec.ts`
- [ ] `packages/gateway/test/store.bundle.spec.ts`
- [ ] `packages/gateway/test/store.download.spec.ts`
- [ ] `packages/gateway/test/store.lossless.spec.ts`
- [ ] `packages/gateway/test/publisher.render.spec.ts`
- [ ] `packages/gateway/test/takedown.approval.spec.ts`
- [ ] `packages/gateway/test/takedown.execute.spec.ts`

### Tasks.json Updates (20):
- [ ] 17 tasks: `TODO` → `DONE`
- [ ] 3 tasks: remain `BLOCKED:OQ-XX` with reason documented

---

## Risk Mitigation

| Risk | Mitigation |
|------|------------|
| Migration DDL mismatch with §9.11 | Compare DDL line-by-line with spec before test |
| Exporter golden files not canonical | Use vendor docs from `xml-mappings.md` as reference |
| Tenant claim validation missing | Copy pattern exactly from `mixplan.ts` lines 140-145 |
| Webhook signature verification | Use HMAC reference impl from provider-port.ts |
| XSS sanitization incomplete | Test against full corpus; verify CSP header |
| Takedown distinct-principal rule | Enforce at both app and DB level (CHECK constraint) |

---

## Approval Request

**Please review and approve this plan before I begin implementation.**

Key decisions needed:
1. Confirm implementation order is acceptable
2. Confirm BLOCKED tasks should remain untouched
3. Confirm test execution pattern (`cmd /c "pnpm vitest run ..."`)
4. Any additional constraints or preferences?

Once approved, I will start with Phase 1 (migrations) and proceed sequentially.