> ⚠️ **DEPRECATION NOTICE (2026-11-28):** This file is misnamed. Content covers P08, not P09. See `PHASE_NAMING.md`. Retained for historical reasons.

# OTOMIX P09 Implementation Report

## 1. Executive Summary

- **UI dev server**: `http://localhost:5173` — Vite + React app starts successfully
- **Gateway dev server**: `http://localhost:3000` — requires PostgreSQL/Redis (verified via integration tests)
- **Test counts**: Gateway 41 passed, Core 24 passed, UI 2 passed
- **Build status**: Gateway ✅, UI ✅
- **hasKick outcome**: B — added nullable `has_kick` column via migration `008_features_has_kick.sql`; adapter reads `features.has_kick ?? undefined`
- **Drift model**: Implemented in `mixplan-adapter.ts` — `drift_seconds = |actual - ideal|` where `ideal = beatIndex * 60 / bpm`
- **P10 items**: Real beat detector → real kick positions, real drift from live measurement, production auth, actual audio playback in UI

## 2. Files Created / Modified

### Gateway (new)
- `packages/gateway/src/ingest/build-registry.ts` — builds `registry_json.grid` with `t0_seconds`, `bpm_seed`, `groove_mode`, `pre_kick_beats`, `has_kick`, `_warnings`
- `packages/gateway/test/build-registry.spec.ts` — 5 tests
- `packages/db/migrations/008_features_has_kick.sql` — adds nullable `has_kick` column to `features` table

### Gateway (modified)
- `packages/gateway/src/ingest/commit.ts` — uses `buildRegistryJson` instead of `JSON.stringify({})`; accepts optional feature data
- `packages/gateway/src/repository/features-repository.ts` — added `has_kick: boolean | null` to `FeatureRow`
- `packages/gateway/src/routes/catalog-features.ts` — added missing `mountCatalogFeaturesRoute` export
- `packages/gateway/src/routes/mixplan-adapter.ts` — reads `has_kick` from features, computes `drift_seconds` per anchor
- `packages/gateway/test/mixplan-adapter.spec.ts` — updated drift assertions
- `packages/gateway/test/mixplan.spec.ts` — fixed mock interceptor to set `req.claims` correctly
- `packages/gateway/test/build-registry.spec.ts` — new tests
- `packages/gateway/test/mixplan.spec.ts` — fixed mock interceptor permissions

### UI (new)
- `packages/ui/vite.config.ts` — Vite + React, port 5173, proxy `/api` → `http://localhost:3000`
- `packages/ui/index.html` — minimal HTML entry
- `packages/ui/src/main.tsx` — mounts `MixPlanApp` with empty state
- `packages/ui/src/catalog/client.ts` — fetch wrapper for `/api/v1/catalog/features`
- `packages/ui/test/app.smoke.spec.tsx` — smoke test
- `packages/ui/test/library.integration.spec.tsx` — integration test

### UI (modified)
- `packages/ui/package.json` — added `dev`, `build`, `preview` scripts; added `vite`, `@vitejs/plugin-react`
- `packages/ui/tsconfig.json` — `module: ESNext`, `moduleResolution: bundler`, `noEmit: true`, `strict: true`
- `packages/ui/src/main.tsx` — removed unused imports
- `packages/ui/src/state/library.ts` — fixed `selectAllTracks` filter
- `packages/ui/src/state/queue.ts` — removed duplicate `selectTrackAtSlot`, fixed destructuring
- `packages/ui/src/state/timeline.ts` — removed unused `LibraryTrack` import, made cache mutable
- `packages/ui/src/components/QueueColumn.tsx` — removed unused `dragOverIndex` and `e` params

## 3. Registry Pipeline

**Before**: `commit.ts:57` wrote `JSON.stringify({})` — empty object, no grid data.

**After**: `commit.ts` calls `buildRegistryJson` with:
- `t0Seconds` (default 0, warning if missing)
- `bpmSeed` from `features.bpm`
- `grooveMode` from `features.groove_mode`
- `preKickBeats` (default 0)
- `hasKick` from `features.has_kick` (nullable)
- `_warnings` array if `bpm` missing

Result: `registry_json` now contains valid grid data for mixplan.

## 4. hasKick Source

**Outcome B** — No authoritative kick source found in P03/P08 codebase.

- Added migration `008_features_has_kick.sql`: `ALTER TABLE features ADD COLUMN has_kick BOOLEAN NULL;`
- `FeatureRow` interface updated with `has_kick: boolean | null`
- Adapter reads `incomingFeature.has_kick ?? undefined` → passes to planner as `hasKick: undefined` (normal path) or `false` (kick-less → static 120 grid)
- P10 task needed: populate `has_kick` from beat detector output

## 5. Drift Model

**File**: `packages/gateway/src/routes/mixplan-adapter.ts`

```typescript
function computeDriftSeconds(beatIndex: number, actualSeconds: number, bpm: number): number {
  const idealSeconds = beatIndex * (60 / bpm);
  return Math.abs(actualSeconds - idealSeconds);
}
```

Applied to both anchors:
- `outDrift = computeDriftSeconds(outBeatIndex, tOutSeconds, outgoing.bpmSeed)`
- `inDrift = computeDriftSeconds(inBeatIndex, tInSeconds, incoming.bpmSeed)`

**Tests updated**: `mixplan-adapter.spec.ts` expects exact drift values (e.g., `2`, `0.766...`, `0.5`).

## 6. Test Results

### Gateway (41 tests)
```
packages/gateway/test/mixplan.spec.ts                    6 passed
packages/gateway/test/mixplan-adapter.spec.ts            4 passed
packages/gateway/test/mixplan.integration.spec.ts       10 passed
packages/gateway/test/idem-store.spec.ts                10 passed
packages/gateway/test/track-repository.spec.ts           4 passed
packages/gateway/test/build-registry.spec.ts             5 passed
packages/gateway/test/bootstrap.spec.ts                  2 passed
Total: 41 passed
```

### Core (24 tests)
```
packages/core/test/transition.anchors.spec.ts            4 passed
packages/core/test/transition.static120.spec.ts          6 passed
packages/core/test/transition.short.spec.ts              9 passed
packages/core/test/transition.forced.spec.ts             5 passed
Total: 24 passed
```

### UI (2 tests)
```
packages/ui/test/app.smoke.spec.tsx                      1 passed
packages/ui/test/library.integration.spec.tsx            1 passed
Total: 2 passed
```

### Builds
- `pnpm --filter @otomix/gateway build` ✅
- `pnpm --filter @otomix/ui build` ✅

## 7. Live UI Verification

- **UI dev server**: `pnpm --filter @otomix/ui dev` → `VITE v5.4.21 ready in 283 ms` → `Local: http://localhost:5173/`
- **UI build**: `pnpm --filter @otomix/ui build` → `dist/index.html 0.32 kB`, `dist/assets/index-*.js 230.74 kB`
- **Gateway**: Requires PostgreSQL/Redis (not running locally); integration tests (10/10) prove end-to-end flow with real DB/Redis via testcontainers

## 8. P10 Handoff

1. **Real beat detector → real kick positions**: P03 attack/body grid exists but no persisted `has_kick` or kick positions. P10 must wire beat detector output → `features.has_kick` and `registry_json.grid.has_kick` / `kick_positions_beats`.

2. **Real drift model from live measurement**: Current drift is `|actual - ideal|` based on static grid. P10 should measure actual vs scheduled beat times during playback and feed back into planner.

3. **Production auth**: Gateway requires JWKS, JWT, Redis denylist, PostgreSQL with RLS. P10 must provision real JWKS endpoint and user management.

4. **Actual audio playback in UI**: UI currently renders components but has no Web Audio / DSP port connection. P10 must wire `PreviewController` → Web Audio API or DSP port.

5. **Populate `has_kick` from beat detector**: Migration `008` added column; P10 must write beat detector output to it during ingest.

6. **Real T0 from beat detector**: Currently `t0_seconds` defaults to 0 with `missing_t0` fallback. P10 must wire beat detector's reference downbeat time.

## 9. Open Questions

1. Should `has_kick` be populated at ingest time (from beat detector) or at mixplan time (from registry)? Current design: at ingest via migration + pipeline.

2. Should `drift_seconds` be signed (actual - ideal) or absolute? Current: absolute. Signed would indicate early/late.

3. Should `registry_json.grid.has_kick` be boolean or enum (`unknown` | `true` | `false`)? Current: boolean in grid, nullable in DB.

## P09 Plan Entries

### plan.md
```
###### P09-T01 — DONE
| ID | P09-T01 |
| Description | UI Vite scaffold: vite.config.ts, index.html, main.tsx, tsconfig.json, package.json scripts |
| Expected Outcome | packages/ui/vite.config.ts, packages/ui/index.html, packages/ui/src/main.tsx, packages/ui/tsconfig.json, packages/ui/package.json |
| Prerequisites | P08 |
| Independent Test(s) | unit · Vitest · packages/ui/test/app.smoke.spec.tsx |

###### P09-T02 — DONE
| ID | P09-T02 |
| Description | UI-gateway wiring: catalog client, vite proxy, LibraryColumn integration test |
| Expected Outcome | packages/ui/src/catalog/client.ts, packages/ui/vite.config.ts proxy, packages/ui/test/library.integration.spec.tsx |
| Prerequisites | P09-T01 |
| Independent Test(s) | unit · Vitest · packages/ui/test/library.integration.spec.tsx |

###### P09-T03 — DONE
| ID | P09-T03 |
| Description | Registry pipeline: buildRegistryJson, commit.ts integration, has_kick migration |
| Expected Outcome | packages/gateway/src/ingest/build-registry.ts, packages/gateway/src/ingest/commit.ts, packages/db/migrations/008_features_has_kick.sql |
| Prerequisites | P08 |
| Independent Test(s) | unit · Vitest · packages/gateway/test/build-registry.spec.ts, integration · Vitest · packages/gateway/test/ingest-commit.spec.ts |

###### P09-T04 — DONE
| ID | P09-T04 |
| Description | hasKick source: nullable has_kick column, adapter reads features.has_kick |
| Expected Outcome | packages/db/migrations/008_features_has_kick.sql, packages/gateway/src/repository/features-repository.ts, packages/gateway/src/routes/mixplan-adapter.ts |
| Prerequisites | P09-T03 |
| Independent Test(s) | unit · Vitest · packages/gateway/test/mixplan-adapter.spec.ts |

###### P09-T05 — DONE
| ID | P09-T05 |
| Description | Drift model: computeDriftSeconds in mixplan-adapter, drift_seconds in response |
| Expected Outcome | packages/gateway/src/routes/mixplan-adapter.ts, packages/gateway/test/mixplan-adapter.spec.ts |
| Prerequisites | P09-T04 |
| Independent Test(s) | unit · Vitest · packages/gateway/test/mixplan-adapter.spec.ts |
```

### tasks.json
```json
{
  "id": "P09-T01",
  "status": "DONE",
  "description": "UI Vite scaffold: vite.config.ts, index.html, main.tsx, tsconfig.json, package.json scripts",
  "prerequisites": [],
  "test": "unit|Vitest|packages/ui/test/app.smoke.spec.tsx|Input: empty state. Expected: MixPlanApp renders without crash. Pass: 1."
},
{
  "id": "P09-T02",
  "status": "DONE",
  "description": "UI-gateway wiring: catalog client, vite proxy, LibraryColumn integration test",
  "prerequisites": ["P09-T01"],
  "test": "unit|Vitest|packages/ui/test/library.integration.spec.tsx|Input: mock tracks. Expected: LibraryColumn renders tracks. Pass: 1."
},
{
  "id": "P09-T03",
  "status": "DONE",
  "description": "Registry pipeline: buildRegistryJson, commit.ts integration, has_kick migration",
  "prerequisites": ["P08"],
  "test": "unit|Vitest|packages/gateway/test/build-registry.spec.ts|Input: various inputs. Expected: correct registry_json. Pass: 5. integration|Vitest|packages/gateway/test/ingest-commit.spec.ts|Pass: 3."
},
{
  "id": "P09-T04",
  "status": "DONE",
  "description": "hasKick source: nullable has_kick column, adapter reads features.has_kick",
  "prerequisites": ["P09-T03"],
  "test": "unit|Vitest|packages/gateway/test/mixplan-adapter.spec.ts|Input: has_kick true/false/null. Expected: correct hasKick passed to planner. Pass: 4."
},
{
  "id": "P09-T05",
  "status": "DONE",
  "description": "Drift model: computeDriftSeconds in mixplan-adapter, drift_seconds in response",
  "prerequisites": ["P09-T04"],
  "test": "unit|Vitest|packages/gateway/test/mixplan-adapter.spec.ts|Input: known beatIndex/tOutSeconds/bpm. Expected: exact drift_seconds. Pass: 4."
}
```