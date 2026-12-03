# OTOMIX Plan Audit Report

Generated: 2026-11-29T06:36:08.341Z
Source: `tools/test/plan-audit.spec.ts` (run with `npx vitest run tools/test/plan-audit.spec.ts`)

## Summary

Checks: 301 · Passed: 300 · Failed: 1

| Area | Checks | Failed |
|---|---|---|
| Task registry | 259 | 0 |
| Master plan | 2 | 0 |
| Addendum | 17 | 0 |
| Addendum invariants | 13 | 0 |
| Tracker | 3 | 1 |
| Supplement | 6 | 0 |
| Build health | 1 | 0 |

## Failures

- **OTOMIX_P05_Execution_Tracker.md** (branch and HEAD): HEAD: tracker "09153ad" vs git "bb951a4"

## Not automatable (manual review required)

- Essentia 31-feature key mapping vs `Essentia Features.xlsx` sheet 1 (P05-ADD-T03-S03-M01).
- Formula correctness of the skeleton scores (P05-ADD-T02-S01..S04); the tests only check exports and config wiring.
- Behavioural semantics of DONE tasks beyond the locator test (the audit checks that the locator file exists and contains test cases, not that those tests pass).
- Supplement entries carry no Status, so resolution of GAP/CONFLICT items cannot be verified mechanically.
