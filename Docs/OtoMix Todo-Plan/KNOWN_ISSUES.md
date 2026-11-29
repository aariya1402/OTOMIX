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