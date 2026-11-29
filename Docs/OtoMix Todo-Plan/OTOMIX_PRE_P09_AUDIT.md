# OTOMIX Pre-P09 Audit

## 1. Executive summary

- The repository is clean at branch `P09-baseline`/commit `6078983`; `git status --porcelain` returned no entries.
- Prior UI and tool-agent work is committed as snapshot commit `6078983`, not left as uncommitted WIP.
- `pnpm --filter @otomix/ui dev` fails because `@otomix/ui` has no `dev` script and no Vite entry/config in P08/P09-baseline.
- `pnpm --filter @otomix/ui build` fails independently in TypeScript configuration: `bundler` module resolution conflicts with root `module: NodeNext` in `packages/ui/tsconfig.json` line 10.
- Clean HEAD `09153ad` has the same missing-`dev`-script failure, so this UI dev failure predates the snapshot WIP.
- P09 MUST add a live UI entry/runtime and reconcile the UI WIP; P08 gateway work must not be changed.

## 2. Git state table

### Exact read-only git output

```text
git status --porcelain:
(empty)

git log --oneline -5:
6078983 chore(P09-baseline): snapshot WIP before live UI test
09153ad P08-T04-S02-M02: wire mixplan route with TrackRepository, tenant-prefixed idempotency, integration tests (10 pass)
a6a22b6 P08: sync 10 tasks to DONE, 2 to BLOCKED (OQ-09/24), remove 8 unreferenced .bak
4aff68c feat(P08): implement Two-column selector UI (P08-T02)
9eac467 feat(P08): implement catalog endpoint and Redux library/queue/timeline slices

git branch --show-current:
P09-baseline

git stash list:
stash@{0}: On P07: gateway tsconfig before P07 reset

git worktree list:
C:/Oto Dj - Oto Mix/Oto Mix 6078983 [P09-baseline]
```

The temporary `C:\oto-pre-p09` worktree was created and removed.

### Snapshot classification: `09153ad` → `6078983`

| File path | Classification | Risk | Reason |
|---|---|---|---|
| `.clineignore` | ENV | med | Removed environment/agent-ignore configuration |
| `.github/agents/qa-subagent.agent.md` | DOC/WIP-OTHER | med | Added agent configuration outside runtime code |
| `.vscode/extensions.json` | ENV | low | Removed VS Code workspace file |
| `.vscode/launch.json` | ENV | low | Removed VS Code workspace file |
| `.vscode/settings.json` | ENV | low | Modified editor settings |
| `.vscode/tasks.json` | ENV | low | Removed VS Code task file |
| `Dockerfile` | ENV | med | Build/container environment changed |
| `Docs/.Agents/Agent Handoff.md` | DOC | med | Handoff/documentation changed |
| `Docs/FEATURES/OTOMIX_UI_Bindings.md` | DOC | med | WIP UI binding documentation |
| `OTOMIX-P08-ThreeWay.ps1` | ARTIFACT | low | Diagnostic PowerShell artifact |
| `OTOMIX_DelegatedTask_RealityCheck.txt` | ARTIFACT | med | Diagnostic/report artifact |
| `OTOMIX_Diagnostics_Report.txt` | ARTIFACT | med | Diagnostic/report artifact |
| `OTOMIX_P08_Apply_Report.txt` | ARTIFACT | med | Diagnostic/report artifact |
| `OTOMIX_P08_Diag.txt` | ARTIFACT | med | Diagnostic/report artifact |
| `OTOMIX_P08_FinalVerify.txt` | ARTIFACT | med | Diagnostic/report artifact |
| `OTOMIX_P08_PreSync_Verification.txt` | ARTIFACT | med | Diagnostic/report artifact |
| `OTOMIX_P08_TestResults.json` | ARTIFACT | low | Diagnostic/test artifact |
| `OTOMIX_P08_TestRunner.txt` | ARTIFACT | med | Diagnostic/report artifact |
| `OTOMIX_P08_ThreeWay.txt` | ARTIFACT | med | Diagnostic/report artifact |
| `OTOMIX_P08_ThreeWay_Consistency.txt` | ARTIFACT | med | Diagnostic/report artifact |
| `OTOMIX_UI_Bindings_RealityCheck.txt` | ARTIFACT | med | Diagnostic/report artifact |
| `packages/core/src/index.ts` | WIP-OTHER | med | Modified core export barrel outside P08 implementation |
| `packages/gateway/src/interceptor.ts` | WIP-OTHER | med | Gateway behavior modified outside P08 repository/route scope |
| `packages/gateway/src/routes/catalog-features.ts` | WIP-OTHER | med | Catalog route changed in snapshot |
| `packages/gateway/test/catalog-features.spec.ts` | WIP-OTHER | med | Catalog test changed in snapshot |
| `packages/ui/src/components/LibraryColumn.tsx` | WIP-UI | med | P08 UI WIP |
| `packages/ui/src/components/MixPlanApp.tsx` | WIP-UI | high | Main UI composition WIP |
| `packages/ui/src/components/PreKickOverlay.tsx` | WIP-UI | med | WIP overlay component |
| `packages/ui/src/components/PreviewStatus.tsx` | WIP-UI | med | WIP preview status component |
| `packages/ui/src/components/VocalOverlay.tsx` | WIP-UI | med | WIP overlay component |
| `packages/ui/src/mixplan/client.ts` | WIP-UI | high | MixPlan client WIP |
| `packages/ui/src/mixplan/nodes.ts` | WIP-UI | med | WIP dynamic nodes |
| `packages/ui/src/mixplan/vocal-gate.ts` | WIP-UI | med | WIP vocal gating |
| `packages/ui/src/preview/controller.ts` | WIP-UI | high | Preview controller WIP |
| `packages/ui/src/preview/observer-bridge.ts` | WIP-UI | high | Observer bridge WIP |
| `packages/ui/src/preview/observer.worker.ts` | WIP-UI | high | Worker runtime WIP |
| `packages/ui/src/state/queue.ts` | WIP-UI | med | Queue state WIP |
| `packages/ui/src/state/starter-warning.ts` | WIP-UI | med | Starter warning WIP |
| `packages/ui/test/LibraryColumn.spec.tsx` | WIP-UI | med | UI test WIP |
| `packages/ui/test/MixPlanApp.spec.tsx` | WIP-UI | med | UI integration test WIP |
| `packages/ui/test/PreKickOverlay.spec.tsx` | WIP-UI | med | UI test WIP |
| `packages/ui/test/VocalOverlay.spec.tsx` | WIP-UI | med | UI test WIP |
| `packages/ui/test/mixplan.client.spec.ts` | WIP-UI | med | UI test WIP |
| `packages/ui/test/mixplan.nodes.spec.ts` | WIP-UI | med | UI test WIP |
| `packages/ui/test/mixplan.vocal-gate.spec.ts` | WIP-UI | med | UI test WIP |
| `packages/ui/test/preview.controller.spec.ts` | WIP-UI | med | UI test WIP |
| `packages/ui/test/preview.observer.spec.ts` | WIP-UI | med | UI test WIP |
| `packages/ui/test/queue.slice.spec.ts` | WIP-UI | med | UI test WIP |
| `packages/ui/test/starter-warning.spec.ts` | WIP-UI | med | UI test WIP |
| `tasks_backup.json` | ARTIFACT | med | Task backup artifact |

At audit time `git status --porcelain` is empty because the snapshot commit `6078983` already records these differences.

## 3. UI dev failure root cause

### UI dev failure — root cause

Cause category: build_config

File: `packages/ui/package.json:7-11`

Error message: `Error: ERR_PNPM_RECURSIVE_EXEC_FIRST_FAIL` / `× "pnpm recursive exec" failed in ...\packages\ui`

Reason: The UI package has no `dev` script and no Vite configuration or entry HTML. `pnpm --filter @otomix/ui dev` therefore has no command/script to start a live UI server.

Evidence:

```json
"scripts": {
  "build": "tsc",
  "test": "vitest run --passWithNoTests",
  "lint": "eslint src --ext .ts",
  "format": "prettier --write \"src/**/*.ts\""
}
```

Additional evidence:

- No `vite.config.*` exists under `packages/ui`.
- No `index.html`, `main.tsx`, or `App.tsx` entry exists under `packages/ui`.
- [src/index.ts](/c:/Oto%20Dj%20-%20Oto%20Mix/Oto%20Mix/packages/ui/src/index.ts:1) is only a placeholder export.
- [tsconfig.json](/c:/Oto%20Dj%20-%20Oto%20Mix/Oto%20Mix/packages/ui/tsconfig.json:10) uses `moduleResolution: "bundler"` while the inherited root config uses `module: "NodeNext"` in [root tsconfig](/c:/Oto%20Dj%20-%20Oto%20Mix/Oto%20Mix/tsconfig.json:6).

Priority errors:

1. Missing `dev` script — root category for `pnpm dev`.
2. Missing Vite config/development entry.
3. Root UI build tsconfig conflict — separate build failure, not the immediate dev-script failure.

## 4. UI build failure root cause

Build command: `pnpm --filter @otomix/ui build`.

Cause: build_config / TypeScript configuration.

File: `packages/ui/tsconfig.json:10`

Verbatim:

```text
tsconfig.json(10,25): error TS5095: Option 'bundler' can only be used when 'module' is set to 'preserve' or to 'es2015' or later.
tsconfig.json(10,25): error TS5109: Option 'moduleResolution' must be set to 'NodeNext' (or left unspecified) when option 'module' is set to 'NodeNext'.
```

Evidence:

- UI tsconfig line 10: `moduleResolution: "bundler"`.
- Root tsconfig line 6: `module: "NodeNext"`.
- UI package only has a `build: "tsc"` script.

This build failure is distinct from the missing `dev` script. No source syntax/import failure is reached because TypeScript rejects the tsconfig first.

## 5. Clean-HEAD UI test

Clean HEAD tested: `09153ad`.

Result: **FAIL**.

- `pnpm install` completed successfully in the temporary worktree.
- The only pnpm install warning was the existing `pnpm.onlyBuiltDependencies` package-field warning.
- `pnpm --filter @otomix/ui dev` failed with `ERR_PNPM_RECURSIVE_EXEC_FIRST_FAIL`.
- The isolated checkout has no `dev` script in `packages/ui/package.json`, matching the main checkout.
- The worktree was removed with `git worktree remove C:\oto-pre-p09 --force`.
- Therefore the WIP is not the culprit for the missing live-dev command.

## 6. P09 — Proposed scope

#### MUST (blockers for live UI test)

- [ ] Add a real UI runtime entry (`index.html`/browser entry) and dev script — why: clean P08 HEAD has neither `dev` nor Vite entry/config — estimated 2-4h.
- [ ] Add Vite configuration and Vite dependency wiring — why: no `vite.config.*` and no UI dev script exist — estimated 1-2h.
- [ ] Resolve UI tsconfig conflict — why: `bundler`/`NodeNext` currently fails build before source checking — estimated 0.5-1h.
- [ ] Reconcile and compile P08 UI WIP into one coherent entry — why: snapshot contains MixPlanApp, overlays, preview, and worker files that are not connected to a live entry; estimated 4-8h.
- [ ] Establish P08/P09 baseline test command for UI source — why: live UI and test entry are currently absent from P08 HEAD — estimated 1-2h.

#### SHOULD (needed for end-to-end musical correctness)

- [ ] Establish authoritative `hasKick` source — why: no persisted boolean or kick-position source was found; P08 correctly leaves it unknown — estimated 4-8h.
- [ ] Populate commit-time registry data instead of `{}` — why: [commit.ts](/c:/Oto%20Dj%20-%20Oto%20Mix/Oto%20Mix/packages/gateway/src/ingest/commit.ts:57) writes `{}`; P08 returns `missing_t0` until fixed — estimated 6-12h.
- [ ] Implement P09 drift model — why: P08 deliberately emits `drift_seconds: 0` — estimated 4-8h.
- [ ] Add authoritative beat-position kick mapping for P03/P09 — why: P03 has attack/body/grid logic but no persisted hasKick contract — estimated 6-12h.
- [ ] Decide whether `T0` and beat-index conventions should align documentation to implementation — why: architecture states wall-clock Beat 0 while spec text uses Beat 1 as the 1-index convention — estimated 1-2h.
- [ ] Validate TrackRepository with real migration/RLS seed in the P09 suite — why: unit/integration path exists, but migration behavior should remain an ongoing gate — estimated 2-4h.

#### LATER (nice to have)

- [ ] Clean diagnostic/tool artifacts and task backups — why: they are snapshot noise, not runtime requirements.
- [ ] Consolidate agent handoff and UI bindings documentation.
- [ ] Add UI visual/e2e automation after a live entry exists.
- [ ] Reconcile deprecated Vitest workspace warnings only after runtime builds are stable.

#### DO NOT TOUCH (out of P09 scope)

- [ ] Do not rewire mixplan route; P08 wiring is closed and verified.
- [ ] Do not edit `packages/gateway/src/ingest/commit.ts` in this UI-live-test phase; it is P09 pipeline work.
- [ ] Do not modify P08 plan/task status files except deliberate P09 planning.
- [ ] Do not alter locked D1-D6 adapter/fallback/idempotency decisions.
- [ ] Do not repair UI while no live entry exists; first establish the runtime shell.

## 7. Open questions requiring human decision

1. Which UI framework/runtime should P09 use for the live app: Vite + React is indicated by dependencies, but no entry/config is currently present.
2. Should P09 also define the production ingestion source for T0/BPM/kick, or remain presentation-only until P10/P09 pipeline tasks are approved?
3. Is Beat 1 in the written spec explicitly the 0-index anchor beat 0, or should the index convention be renamed in code/docs?

## 8. Recommended next command for the human to run

```powershell
cd "C:\Oto Dj - Oto Mix\Oto Mix"
git --no-pager status --porcelain
```
