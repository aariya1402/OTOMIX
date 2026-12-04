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

### KI-A2 — Browser-side audio analysis (RESOLVED)

**Status:** RESOLVED. Real BPM, Camelot key and energy are computed in the browser worker with Essentia.js, and metadata is synced only after analysis succeeds.

**Resolution commits:**
- `52e674cb9ee0bab60ecc458390d112dd3cb7893b` — `feat(workers): replace mock engine with real Essentia.js BPM/key/energy`
- `01364ed5e5f5debfcbeedd805110240809715925` — `feat(ui): sync real metadata after Essentia analysis succeeds`

**Library:** `essentia.js` 0.1.3 (AGPL-3.0). The owner accepted the AGPL-3.0 terms for internal use only.

**Bundle delta (UI build):** 471,373 B (Part A baseline) → 3,029,147 B, **+2,557,774 B (+542.6%)**. The increase is the lazily loaded `essentia-browser` chunk (2,553,945 B, WASM inlined), fetched only on the first analysis. The earlier "~200KB" estimate in the options below was wrong.

**Verification:**
- `packages/workers/test/analyze.spec.ts` — real flac/wav/mp3 fixtures, determinism, `INVALID_PCM`, silence → `ANALYSIS_FAILED`, synthetic 128 BPM C-major signal, Camelot mapping, WASM cleanup.
- `packages/adapter/test/engine-isolation.spec.ts` — Node isolated engine returns real values, not 120 / 8 / 4.5.
- `packages/ui/test/MixPlanApp.api.spec.tsx` — decode + real Essentia analysis, sync only after analysis, separate analysis and sync errors, no audio upload.
- Built bundle run in a real Edge module worker (Playwright): synthetic 128 BPM C-major signal returned `{bpm: 128.10, camelotKey: "8B", energy: 0.478}`.

**Known limits:**
- `computeEnergy` is fed 4 of its 9 factors, so analyzed energy tops out around 0.6.
- Analyzed tracks keep mixability 0, so the library still marks them unselectable.

**Original problem (history):**
- `packages/workers/src/decode.ts` `decodeAll()` returned PCM + sample rate + SHA-256 only.
- `packages/gateway/src/routes/audio.ts` (commit `a05ee49a`) requires all 7 fields:
  `filename, duration_ms, size_bytes, title, bpm, camelot_key, energy`.

**Affected P08 tasks (still TODO, now unblocked by analysis):**
- P08-T05-S01-M01 (VocalOverlay)
- P08-T05-S01-M02 (PreKickOverlay)
- P08-T06-S01-M01 (Preview controller)
- P08-T06-S01-M02 (Runtime observer)
- P08-T02-S02-M01 (MixPlanApp — absent from tasks.json and master plan)

**Options considered:**
1. Browser lib: `essentia.js` — chosen.
2. Server-side analysis: multipart ingest route (disabled in `a05ee49a`) — rejected, violates local-first.
3. Two-step async: upload → job queue → poll — rejected, violates local-first.

**Recovery:** `stash@{1}` holds the earlier deferred UI WIP; do not pop it without owner approval.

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

**Status:** RESOLVED.

**Resolution:** The UI and client now use the metadata-only ingest contract, and the component test stubs local URL creation and cleanup without relying on an upload spy.

**Verification:** Focused UI/API tests pass **14/14**.

**RESOLVED** in `5020856d1f6e3fabaadbfe54703ec47fa7fd351e`: UI test suite is now self-contained; baseline 14/14.

### KI-A7 — Gateway build fails on `cors` types (RESOLVED in `4a68fdb9`)

**Error:** `TS7016: Could not find a declaration file for module 'cors'`.

**Cause:** `@types/cors` is missing from `packages/gateway/package.json` devDependencies.

**Resolution:** Added `@types/cors` to `packages/gateway/package.json` devDependencies.

**Verification:** `pnpm --filter @otomix/gateway build` exits 0.

### KI-A8 — Analyzed tracks had mixability 0 and were unselectable (selectability RESOLVED; measurement DEFERRED)

**Status:** Selectability **RESOLVED** in `68fd9c52e5d083415a61b49a0d075d57381a8f13`. Real mixability measurement is **DEFERRED**.

**Cause:** `MixPlanApp.tsx` created local tracks with a hardcoded `mixability: 0`, and the analyzed track copied it. `selectSelectableIds` (`packages/ui/src/state/library.ts`) requires `mixability >= 0.4`, so every analyzed track was unselectable. `computeMixability` (`packages/core/src/features/mixability.ts`) needs six factors (`kick_grid_lock`, `drift_absence`, `kick_clarity`, `grid_type_clarity`, `transition_window_present`, `vocal_absence`). Item 4 produces none of them, and the vocal factor (`voice_instrumental`) is stubbed per the Essentia Algorithms Addendum.

**Fix:** Analyzed tracks carry `partialFactors: ['mixability', 'energy']`. A partial mixability is unknown, not zero, so the track stays selectable (wildcards excluded). The library and queue show a "partial" badge instead of `0%`. No value is invented and no mixability is sent to the server.

**Verification:** `packages/ui/test/library.slice.spec.ts` (partial tracks selectable, wildcards excluded) and `packages/ui/test/MixPlanApp.api.spec.tsx` (analyzed row is `selectable`, draggable, shows the partial badge, no `0%`).

**Next step to close fully:** measure the six factors (grid/kick DSP for the five intrinsic factors, `voice_instrumental` for `vocal_absence`), then drop `'mixability'` from `partialFactors` in `MixPlanApp.tsx`. Until then, track ordering in the queue treats unknown mixability as lowest preference.

### KI-A9 — Energy computed from 4 of 9 factors (DEFERRED)

**Status:** DEFERRED. Visibly marked as "partial" in the UI by `68fd9c52e5d083415a61b49a0d075d57381a8f13`.

**Cause:** The analyzer (`packages/workers/src/analyze.ts`) feeds `computeEnergy` with `rms_energy`, `onset_rate`, `danceability` and `dynamic_complexity`. Their weights in `analysis-config.json` sum to 0.10 + 0.15 + 0.25 + 0.10 = **0.60**, so energy can never exceed 0.6 and star ratings top out at 4.

**Missing inputs:** `spectral_centroid`, `beats_loudness_band_ratio`, `kick_strength`, `spectral_density`, `loudness_range` (weights total 0.40).

**Why deferred:** Completing the 9-input path needs analyzer changes (item 4 is closed) and one owner decision: the Addendum maps `SpectralCentroidTime`, `EnergyBandRatio` (`kick_strength`) and `LoudnessEBUR128`, but defines no algorithm for `spectral_density`. Whether `LoudnessEBUR128` and `BeatsLoudness` exist in the essentia.js 0.1.3 WASM build is unverified.

**Contract deviation:** Local analysis uses a 4-factor energy until closed (see the deviation note in `Docs/FEATURES/OTOMIX_Essentia_Algorithms_Addendum.md`). Rows synced through `POST /api/v1/ingest-metadata` store this 4-factor energy; there is no schema field to flag it, and the schema is out of scope.

**Next step:** (1) owner defines `spectral_density`; (2) extend `analyzePcm` with framewise `SpectralCentroidTime`, `EnergyBandRatio`, `BeatsLoudness` and `LoudnessEBUR128`, after confirming they exist in the build; (3) drop `'energy'` from `partialFactors` in `MixPlanApp.tsx`; (4) add a fixture test asserting energy can exceed 0.6.

### KI-A10 — File QC in local ingestion (RESOLVED, with deviation)

**Status:** RESOLVED with one addendum deviation (true-peak). Commits: `4bc447aa` (workers), `5aa29c1b` (adapter), `99e247ed` (UI).

**Where it runs:** a separate `qc` message to the browser worker (`packages/workers/src/browser.ts`), called by `ingestLocal` after decode and before the track is created. `analyze.ts` and the BPM/key/energy math are untouched. A reject becomes `LocalIngestError('INVALID_ARGUMENT', 'File QC rejected the file: CODE ...')` and no track is added. A flag keeps the track and adds `'fileQc'` to `partialFactors` plus `qcIssueCodes` (library and queue show a QC badge). No audio bytes are sent to the server.

| Detector | Library | Parameters | Severity | Test |
|---|---|---|---|---|
| `CLICK_DETECTED` | essentia.js 0.1.3 `ClickDetector` | frame 512, hop 256, threshold 30, order 12, powerEstimationThreshold 10, silenceThreshold -50 dB | flag | `packages/workers/test/qc/file-qc.spec.ts` |
| `SATURATION_DETECTED` | essentia.js 0.1.3 `SaturationDetector` | frame 512, hop 256, differentialThreshold 0.001, energyThreshold -1 dB, minimumDuration 1 ms | flag | `packages/workers/test/qc/file-qc.spec.ts` |
| `DISCONTINUITY_DETECTED` | essentia.js 0.1.3 `DiscontinuityDetector` | frame 512, hop 256, threshold 12, energyThreshold -60 dB, kernelSize 7, order 3, silenceThreshold -50 dB, subFrameSize 32 | reject | `packages/workers/test/qc/file-qc.spec.ts` |
| `TRUE_PEAK_EXCEEDED` | TypeScript (`packages/workers/src/qc/true-peak.ts`) | 4x polyphase FIR (2x at 96 kHz or above), 48 taps per phase, Blackman-windowed sinc | flag above 0 dBTP, reject above +1.0 dBTP | `packages/workers/test/qc/true-peak.spec.ts`, `file-qc.spec.ts` |

Adapter policy tests: `packages/adapter/test/ingest-local-qc.spec.ts`. UI tests (reject, flag badge, no upload): `packages/ui/test/MixPlanApp.api.spec.tsx`.

**Tuning evidence:** DiscontinuityDetector fires on clean material at threshold 8-11 (324 frames at 8, 4 on a clean tone at 11). At threshold 12 the clean wav, flac, mp3 and tone give 0, and a DC step of 0.1, 0.25 or 0.5 gives exactly 1. Saturation `minimumDuration` 0.005 gave 330 false positives on a non-clipped step signal; 1 gives 0. Digital-zero edges are trimmed before QC because the FLAC fixture has 352 trailing exact-zero samples (decoder tail), which otherwise raise 1 click in the last frame.

**Deviation (Addendum §2, TruePeakDetector):** essentia.js 0.1.3 `TruePeakDetector` throws a raw C++ exception pointer (a number such as `6623648`) on every call, for every parameter combination, even on silence. The exact call: `es.TruePeakDetector(vec, false, false, 4, 1, 44100, -0.0002, 4)`. It is replaced by a TypeScript ITU-R BS.1770-4 style 4x oversampling meter. **Next step:** upgrade essentia.js and retry that call; if it still throws, file an upstream bug. If it works, swap it in behind `runFileQc` and keep `true-peak.spec.ts` as a cross-check.

**Hostile fixtures (real WAV bytes, no mocked detectors):** `packages/workers/test/qc/hostile-fixtures.ts` generates 44.1 kHz mono 16-bit WAV: `clicks` (12 impulses on a tone), `saturation` (gain 2.0 then clamp), `discontinuity` (+0.3 FS step at the midpoint), `truePeakFlag` (fs/4 at 45 degrees, amplitude 1.1, about +0.8 dBTP) and `truePeakReject` (amplitude 1.3, about +2.3 dBTP). A -1 dBFS tone at fs/4 cannot exceed 0 dBTP, so the true-peak fixtures use amplitudes above 1 with sample peaks below full scale.

**Limitations:** QC runs on the decoded mono 44.1 kHz analysis PCM, so inter-channel true peak is underestimated by the downmix. Essentia detectors are frame-based (about 150 µs per frame-call per detector, roughly 46 s of detector time for a 10-minute track). Hostile fixtures are 44.1 kHz mono; the 48 kHz resampling path is covered by the clean repo fixtures and the 48 kHz true-peak unit tests.

### KI-A11 — IndexedDB local-first persistence (RESOLVED, hybrid; real-browser check deferred)

**Status:** RESOLVED in code and in tests that run the production store on an in-repo IDBFactory fake. It has not been exercised in a real browser (see Deferred). Commits: `a5b99a05` (storage adapter), `fbff47ef` (hydration and handles), `0bc0dc42` (sync queue).

**Role (binding): HYBRID.** IndexedDB is the runtime source of truth. The gateway (`POST /api/v1/ingest-metadata`) is a backup target; local operation never needs it. A track is written to IndexedDB first, then queued, then drained.

**Never stored:** PCM, `AudioBuffer`, Blobs or any typed array. `assertMetadataOnly` throws on any of them at `putTrack` / `putQueueItem` (test: `packages/ui/test/storage.spec.ts`). PCM is rebuilt from the on-disk file. The queue holds the same JSON that `ingestAudioMetadata` sends.

**Schema (database `otomix-library`, version 1, `packages/ui/src/storage/`):** object stores `tracks` and `syncQueue`, both keyed by `trackId`. `PersistedTrack`: `trackId, title, bpm, camelotKey, energyStars, mixability, partialFactors (mixability|energy|fileQc only), qcIssueCodes, analysisConfigVersion, fileName, sizeBytes, durationMs, createdAt`, plus optional `serverTrackId` and `handle`. `SyncQueueItem`: `trackId, payload, status (pending|failed), attempts, serverFailures, nextAttemptAt, createdAt, lastError?`. Upgrade policy is additive only: a future version adds stores or fields and never rewrites or drops user data.

**Hydration:** on mount the app lists the `tracks` store (rows show skeletons until it returns), re-attaches handles, and merges the result into the Library. API rows already represented by a stored `serverTrackId` are hidden so a synced track does not appear twice. Runtime markers (`needsFile`, `staleAnalysis`, `syncPending`, `syncFailed`) are derived on every load and never persisted.

**FileSystemHandle policy:** handles are captured on drop (`DataTransferItem.getAsFileSystemHandle`, called synchronously inside the drop event) and through a picker button shown only when `showOpenFilePicker` exists; the plain "Browse files" input yields no handle. At load only already-granted permission is used (no prompt without a gesture). A track whose handle is missing, prompt-state, denied or gone is kept with a `needs file` badge. Clicking it requests permission (a user gesture); if that fails a re-pick prompt accepts only a file with the original byte size. A re-pick restores playback only: it does not re-analyse and does not store a new handle.

**Deviation (`localUrl`):** the spec lists `localUrl (handle-backed)` as stored content. A blob URL dies with the page, so it is not persisted. The handle is the persisted equivalent and a fresh blob URL is created from it at hydration. When the handle is gone there is no blob to fall back to, so the track is kept with `needs file` and is not playable until the file is restored.

**Analysis config version policy:** `packages/core/src/config/analysis-config.json` has no version field (the path in the task, `packages/core/config/`, does not exist). `analysisConfigVersion` is therefore an FNV-1a fingerprint of the canonical, key-sorted `getAnalysisConfig()` (`cfg-xxxxxxxx`). A mismatch shows `re-analysis recommended` on the track. Tracks are never deleted and never re-analysed automatically. The fingerprint is a content hash, not a semantic version: any config edit marks every track stale.

**Sync queue:** drains after each write, on app start, on the window `online` event (both ignore backoff) and from a timer set to the earliest `nextAttemptAt`. Drains are serialised. Success removes the item and stores `serverTrackId`. A network failure (fetch rejected, no HTTP status) stays pending with backoff (2 s doubling to 60 s), is not counted against the cap, and shows `sync pending` with no error alert. HTTP 5xx, 408, 429, 401 and 403 stay pending, count toward the cap of 5 and then fail. Any other 4xx fails at once. A failed item shows `sync failed` plus an alert; the track stays in IndexedDB.

**Tests:** `packages/ui/test/storage.spec.ts` (shape, queue policy, fingerprint, handle re-attach), `persistence.hydration.spec.tsx` (write, reload, stale marker, needs-file and re-pick), `persistence.sync.spec.tsx` (online drain, offline then `online` event, app-start retry, permanent failure, JSON-only network traffic). Test double: `fake-indexeddb` is not installed and not in `pnpm-lock.yaml`, so `packages/ui/test/helpers/fake-idb.ts` is a minimal in-repo IDBFactory (open/upgrade, transactions, put/get/getAll/delete). The production `openIndexedDbLibraryStore` runs unmodified on it; no store-level mock exists. The fake keeps `handle` by reference because Node cannot structured-clone the handle doubles.

**Deferred:** (1) real-browser IndexedDB smoke test (Playwright or manual), since the fake is not validated against a real engine; (2) manual retry for `sync failed` items; (3) persist a handle for a re-picked file; (4) gateway deduplication: `ingest-metadata` has no idempotency key, so a retry after a lost response could create a duplicate catalog row, which was not verified; (5) a semantic `analysisConfigVersion` field in `analysis-config.json`.

### KI-A12 — AudioWorklet DSP wired to playback (RESOLVED at master level; P08 controller and observer remain TODO)

**Status:** RESOLVED for Item 7. The pass-through worklet is replaced by real DSP and the playback path uses it. Commits: `3edac4f4` (core pure DSP), `c11b9313` (worklet processor), `aa51fecc` (UI wiring, plus the `.gitignore` fix below).

**Native vs worklet split (addendum §3: "Web Audio API and AudioWorklet"):**
- Native `BiquadFilterNode`: EQ (low shelf 250 Hz, peaking 1 kHz, high shelf 4 kHz) and a lowpass filter. Driven by AudioParam ramps. Not wrapped in a worklet.
- `AudioWorkletNode('otomix-processor')`: sample-accurate chop mute windows (raised-cosine ramps, capped at half a window) and the master gain envelope. AudioParam timing is not sample-accurate. An empty schedule is a bit-exact copy.
- Pure functions in `packages/core/src/dsp/` (used by the worklet and by Node tests): `webAudioBiquadCoeffs`, `eqProfileToBiquadSpecs`, `filterToBiquadSpec`, `gainSegmentValue`, `sampleGainEnvelope`, `chopWindowGain`, `sampleChopWindows`, `ScheduleBuffers` / `renderScheduleBlock`, `compileTransitionSchedule`. `WorkletDspDriver` implements `DspPort`.
- Chain: `source → trackGain → eqLow → eqMid → eqHigh → [lowpass, wired in on the first filter.cutoffHz automation] → worklet → masterGain → destination`. Export no longer uses a recording destination (see KI-A13: it renders offline through the same chain).
- `AudioPlayerContext` exposes `scheduleTransition({plan, automations, startDelay?})` and `isDspDegraded`. `startDelay` is an extra optional argument beyond `DspPort.scheduleTransition`.

**Param-id vocabulary (new, in `transition-compile.ts`):** `gain`, `chop.mute`, `eq.low.gainDb`, `eq.mid.gainDb`, `eq.high.gainDb`, `filter.cutoffHz`. Unknown ids (for example `rate`) are returned as `ignored`. `gain` time is the arrival beat. `chop.mute` time is the start beat and `targetValue` is the length in beats, both snapped to the admin `chopGrid`. A schedule with more than 64 gain segments or chop windows is rejected: the worklet clears it and posts `{type:'error'}`.

**Degraded mode:** if `AudioWorklet` is missing, `addModule` rejects, or `createBiquadFilter` is missing, playback continues. Chop windows are dropped, gain and native automation still apply, and `DspPort.isDegraded()` and `isDspDegraded` report true. Covered by `packages/ui/test/AudioPlayerContext.dsp.spec.tsx`.

**Verification:** tests (a) and (b) run the existing `Biquad` class with `webAudioBiquadCoeffs` on real PCM. vitest has no native `BiquadFilterNode` or `AudioWorklet`, so those nodes are not executed there. An ad-hoc headless Chrome check (not committed) ran the built `assets/processor-*.js` in an `OfflineAudioContext`. Worklet identity was bit-exact, the scheduled chop and gain matched the reference within 3e-8, and native lowshelf and lowpass matched the reference model within 3e-5. The probe is not part of the test suite.

**Deviations / limits:**
1. EQ and gain are master-level. Per-track EQ and applying `transitionProfile.eqProfile` are P08.
2. The filter is lowpass only and is wired in on first use. Native automations on one param chain only if they arrive in time order; an earlier one restarts from the current value.
3. `DEFAULT_ADMIN_TUNING` in `worklet-driver.ts` is a literal (`chopGrid 16`, `crossfadeBeats 1/64`, ...) because the repo has no admin-config source yet.
4. New DSP identifiers use `atTime`, `startDelay` and `originTime` so that `architecture.compliance` Rule 26 (`*Seconds` identifiers, a KI-A1 baseline file) does not grow. Its 26 violations are all in the pre-existing `core/src/export/` files.
5. `mock-driver.ts` and `worklet-skeleton.ts` are kept for tests that need determinism. The playback path does not use them.
6. Worklet loading is via `?worker&url`; the production build emitted a standalone ES module (4,045 B, no `require`). Vite dev-server loading was not verified.
7. The workers tests and the UI build deep-import `@otomix/core/dist/...`, so run `pnpm --filter @otomix/core build` first.
8. **`.gitignore` fix:** the `audio/` rule (added to keep media out) also ignored the source directory `packages/ui/src/audio/`, so `AudioPlayerContext.tsx` had never been tracked on this branch while tracked UI code imports it. The ignore file now has `!packages/*/src/audio/`. `AudioPlayerContext.tsx` therefore appears in `aa51fecc` as a whole new file (412 lines), not as a diff. `packages/core/src/audio/normalize.ts` was already tracked.
9. **Test flake (pre-existing, not Item 7):** `persistence.sync.spec.tsx` waits 1 s (`findByTestId` default) for a badge while real Essentia analysis takes about 0.8 to 1.0 s. It failed 3 tests in one full-suite run under parallel load and passed in isolation and in the next full run. Full fix in `205d9296`: every `persistence.sync` badge and sync-error `findBy*` assertion now waits 5000 ms, not just the first offline-badge wait; after KI-A15, analysis measures about 1.0-1.3 s.

**Handoff to P08 (still TODO, out of scope):** `P08-T06-S01-M01` (preview controller, `packages/ui/src/preview/controller.ts`) must call `AudioPlayerContext.scheduleTransition` with a compiled plan, and `P08-T06-S01-M02` (runtime observer) must consume `isDspDegraded` and the worklet `error` message. Next step: build the controller against the `scheduleTransition` contract above.

### KI-A13 — Local export via OfflineAudioContext (RESOLVED: WAV, FLAC and MP3 all active)

**Status:** RESOLVED for Item 8, all three formats. The real-time `MediaRecorder` to `audio/webm` export is removed. `exportMix` now decodes the queue locally, renders it offline through the same DSP chain as playback, encodes it and saves it to disk. Commits: `57887154` (core encoders, mix layout, format registry), `73dcc921` (offline render, save target, `exportMix`), `50d2548a` (format selector UI), `593b24e6` (MP3 via lazy `wasm-media-encoders`). This supersedes the KI-A12 chain note that export records post-DSP audio from a `MediaRecorder` destination.

| Format | Status | Implementation | Licence / cost |
|---|---|---|---|
| WAV | ACTIVE | Pure TS, 16-bit PCM RIFF, mono or stereo, 4 GiB cap (`core/src/audio/wav-encoder.ts`) | none, no dependency |
| FLAC | ACTIVE | Pure TS, 16-bit, 1 to 8 channels, CONSTANT / FIXED (order 0 to 4, partitioned Rice) / VERBATIM subframes, CRC-8 and CRC-16 per frame (`core/src/audio/flac-encoder.ts`) | none, no dependency |
| MP3 | ACTIVE (LGPL, lazy-loaded) | `wasm-media-encoders` 0.7.0, constant 320 kbit/s MPEG-1 Layer III at the render rate (`ui/src/audio/mp3-encoder.ts`) | MIT wrapper around LGPL LAME; owner accepted LGPL for this internal project |

**MP3 licence and relinking:** `pnpm view wasm-media-encoders` on 2026-12-04 returned version 0.7.0, license MIT, one dependency (`@swc/helpers`). The wrapper is MIT; the encoder inside it is the reference LAME compiled to WASM, which is LGPL. This is not stricter than LGPL-3.0. The WASM is inlined as a base64 data URL inside the library's own chunk, not as a separate file. If the app is ever distributed outside this project, LGPL requires that users can replace the LAME component: ship the library chunk separately or use the package's `createEncoder(mimeType, wasmUrl)` with a user-replaceable `mp3.wasm`. Do not install `@breezystack/lamejs` or `lamejs` (both LGPL-3.0 JavaScript ports).

**Dependencies and bundle:** `packages/ui` gains `wasm-media-encoders` 0.7.0; the lockfile gains 2 packages (`wasm-media-encoders` and its `@swc/helpers` 0.5.24). Build total 3,260,886 B against the 3,076,016 B pre-MP3 baseline, so +184,870 B in total (gate: under 2 MB). The eager delta is only +1,976 B (`index-*.js` 352,375 to 354,351 B; gate: under 500 KB). The rest, 182,894 B, is the lazy chunk `es-*.js` holding the library and its inlined WASM (86 kB gzipped). The build shows it is reached only through `import("./es-*.js")`, and `index.html` has no preload for it, so it is fetched only when MP3 is exported. Earlier deltas: Item 8 was +12,390 B over 3,063,626 B.

**Render path (`packages/ui/src/audio/offline-export.ts`):** each queued track is decoded with the browser's decoder; `planMixLayout` places tracks with the same crossfade the live player uses (fade = min(4 s, both lengths)); an `OfflineAudioContext` at 44.1 kHz stereo is built with `createDspChain` (the same graph as playback, widened to `BaseAudioContext`); per-track gain automation is scheduled; any `MixTransition` goes through `DspPort.scheduleTransition`; then `startRendering`. A 30-minute cap rejects longer mixes before allocation. Cancellation checks happen between stages. `exportMixToBytes` dispatches WAV and FLAC to the synchronous core `encodeExport`, and `mp3` to the async UI `encodeMp3`; core `encodeExport('mp3')` throws a clear error because the MP3 encoder lives in the UI package.

**Save path (`save-target.ts`):** `showSaveFilePicker` with the file name and mime type when present, called as the first await so the click's user activation is still valid. The user cancelling returns without error. Any other picker error, or no picker, falls back to an anchor download. File names are `otomix-mix.<ext>`. Stages (loading, rendering, encoding, saving) are shown next to the button and errors use the existing alert.

**Verification:**
- Unit: core encoder specs (header and PCM round-trip); `packages/workers/test/flac-encode.roundtrip.spec.ts` decodes real FLAC output with `@wasm-audio-decoders/flac` and compares sample-exact (an independent ffmpeg decode of the same bytes also matched with 0 mismatches during development).
- UI: `offline-export.spec.ts` runs the real chain on a functional `OfflineAudioContext` stand-in (real `Biquad` maths and the real `OtomixProcessor`), with an independent WAV reader. Chop silence, identity, crossfade timeline, degraded mode, abort, the unavailable-format refusal and not-WebM are asserted. `save-target.spec.tsx`, `AudioPlayerContext.export.spec.tsx` (including no request to `/api/v1/ingest`, no `MediaRecorder`, and an MP3 export through the picker) and the selector tests in `QueueColumn.spec.tsx` cover the rest.
- MP3: `packages/ui/test/mp3-encoder.spec.ts` runs the real encoder in Node. It checks the `0xFF 0xFB` sync word, a walk of the whole frame chain with a small pure-TS parser (`test/helpers/mp3-frames.ts`, no decoder installed), every frame being 320 kbit/s at 44.1 kHz, duration within 50 ms of the source, mono input, and rejection of unsupported rates or channel counts. `mp3-lazy-import.spec.ts` mocks `wasm-media-encoders` and asserts the module factory is not loaded for WAV or FLAC and is loaded once, only when the format is `mp3`.
- Independent decode (ad-hoc): ffmpeg decoded the real encoder output as 320 kb/s, 44.1 kHz stereo, 89,856 frames (2.037 s for a 2.000 s source), and a muted section in one channel decoded to exactly 0 while the other channel was unchanged.
- Real Chrome (ad-hoc, not committed, script kept outside the repo): the real `offline-export.ts` and `mp3-encoder.ts` were bundled with the app's Vite config and run on a real `OfflineAudioContext` with the built worklet. The MP3 decoded natively (stereo, 44.1 kHz, 2.0376 s), the chop window was exactly silent after allowing for the encoder delay, audio outside it was present, the worklet was not degraded, and the lazy chunk was not requested until the export ran. Earlier (Item 8) the same method verified WAV and FLAC.

**Deviations / limits:**
1. MP3 is a lossy format, so unlike WAV and FLAC it is not sample-exact. The tests assert structure (header, bitrate, duration, silence) rather than sample equality.
2. The MP3 stream carries the standard LAME encoder delay of about 1,105 samples (25 ms) and no Xing/Info gapless tag, so decoders keep it: a 2.000 s mix decodes to 2.037 s and the audio starts about 25 ms late. This is within the 50 ms tolerance, but a gapless-aware player will not trim it. Next step if it matters: write a LAME/Xing info frame with the delay and padding, or trim 1,105 leading samples after decoding.
3. 320 kbit/s constant bitrate was chosen as the default for maximum quality. It needs an MPEG-1 sample rate (32, 44.1 or 48 kHz); `encodeMp3` rejects other rates. The offline render is always 44.1 kHz, so this holds today. Bitrate is not user-selectable yet.
4. In a browser the library reads its inlined WASM with `fetch` on a data URL. Tests that stub `fetch` globally must let `data:` URLs through (the MP3 case in `AudioPlayerContext.export.spec.tsx` does).
5. My exported type is named `ExportFormatDescriptor` because `ExportFormat` already exists in `core/src/dsp/encoder.ts`.
6. `dsp-chain.ts` types were widened from `AudioContext` to `BaseAudioContext` (type-only, 3 lines) so the same chain can be built offline. No runtime change.
7. FLAC encoder limits: 16-bit only, no stereo decorrelation, fixed predictors only (no LPC), zero MD5 in STREAMINFO. Frames carry their own sample-rate code because decoders that read frame by frame (the wasm one) have no STREAMINFO. Files are larger than libFLAC output at high compression; upgrade path: add LPC and stereo decorrelation in `flac-encoder.ts`, or install a permissive WASM encoder such as `libflacjs` (MIT, 8 MB unpacked, lazy-load it) if size matters more than the zero-dependency design.
8. Nothing calls `scheduleTransition` for export yet (P08), so the app exports without chop windows. The API accepts `transitions` and is tested. Worklet messages posted just before rendering can arrive late in a real browser; a 50 ms settle delay covers this (confirmed in the Chrome probes) and is not a hard guarantee.
9. Render and encode are fully in memory (30-minute cap). `startRendering` cannot be cancelled mid-render, and the Stop button is disabled when nothing is playing, so Stop cannot cancel an export from the UI yet.
10. Native-only differences between the stub and a real `BiquadFilterNode` are covered by the KI-A12 probe, not by vitest.
11. FLAC took more than one iteration on a new test while it was being written (test-API and scaling misreads of the wasm decoder, plus one real encoder fix: the sample-rate code in the frame header). It was not a blind retry loop. For MP3, two test-harness mistakes were fixed (the global `fetch` stub broke the library's data-URL read, then my captured real `fetch` was captured after the stub), and the Chrome probe needed one window alignment for the encoder delay; none changed the encoder.

### KI-A14 — P08 preview controller (M01) (PARTIAL: crossfade preview is real; chop remains blocked; runtime observer is resolved in KI-A19)

**Status:** PARTIAL. Pressing Play Mix on a queue now plays the mix with a compiled, schedule-driven crossfade between adjacent tracks. M01 stays `TODO` in `tasks.json` on purpose: its Independent Test ("two `playbackRate` ramps equal to the window and slice events on the `chopGrid`") is not met literally (see Boundary). Commits: `9678814f` (controller, schedule builder, duration probe, `AudioPlayerContext` orchestration, legacy shell move, tests) and `50de2ea2` (Play Mix wiring, degraded marker, `QueueColumn` local-track fix, tests). Beat-based correction: `ab9f4942` (core safety-net window, see KI-A17) and `9935f4a8` (preview schedule, probe and player use beats). KI-A15 implementation: `b5d76bd1` (Essentia T0/kick extraction) and `a48f4d6f` (IndexedDB v2, catalog metadata and real planner consumption). Docs commit: this entry.

**Unit convention (beats inside, seconds only at the boundary).** Per `OTOMIX_Architecture_Spec.md` line 275, internal music timing is in beats. Seconds are allowed only where an external API demands them: container metadata (`Audio.duration`), `AudioContext.currentTime`, `AudioParam` times and the worklet driver's `startDelay`. Each conversion site carries a `// unit boundary` comment and goes through `packages/ui/src/audio/beat-time.ts` (`beatsToSeconds`, `secondsToBeats`): the probe (seconds to `durationBeats`), the controller's `startAt`, `playScheduled` in `AudioPlayerContext` (ramps and track starts), `scheduleTransition` (`startDelayBeats` to driver seconds using `plan.mappedBpm`) and `buildPreviewSchedule` (beats to frames). New code must not carry seconds between these sites.

**Beat model of the preview:** `PreviewSchedule` is `{trackStartsBeats, totalBeats, transitions, gainRamps}` on one timeline of `PREVIEW_TIMELINE_BPM` = 120 (the planner's `STATIC_GRID_BPM`). Tracks play at native rate (no tempo glide yet), so a track of `n` own beats at `b` BPM occupies `n*120/b` timeline beats. `PreviewTrack.durationBeats` is optional; when set the probe is skipped. Total length = sum of lengths minus every crossfade overlap (16 beats = 8 s at 120).

**Smaller scope than requested:** `TransitionPlan` is already mixed: `windowBeats`, `inBeatIndex`, `outBeatIndex` and `paddingBeats` are beats; `tInSeconds`, `tOutSeconds` and `alignToSeconds` are seconds and `TrackGridParams.T0`/`duration` are seconds. They are the analysis boundary (Items 3 to 5) and tests assert on them, so they were not renamed and no `TransitionPlanBeats` alias was added. For the safety net they are all 0 anyway. The planner did not fall back because `duration` was in seconds; it falls back because `T0` and `hasKick` are unknown (KI-A15).

**What the controller reads and produces** (`packages/ui/src/preview/controller.ts`, `createPreviewController` and the `usePreviewController` hook):
- Reads: the queued `LibraryTrack`s (`trackId`, `title`, `url` or blob `localUrl`, `bpm`) and the player. It reads no admin tuning except `DEFAULT_ADMIN_TUNING` (`chopGrid`, `crossfadeBeats`) for `compileTransitionSchedule`.
- Durations come from container metadata through an `Audio` element (`preview/probe.ts`), not from a full decode. A local blob is read directly; a server-only track is fetched through `fetchAudioBlob`. Nothing is stored, because `LibraryTrack` has no duration.
- Flow: `preparePreview()` (creates the engine, no playback) → probe all durations → `buildPreviewSchedule` (`preview/schedule.ts`) → one `scheduleTransition({plan, automations: [], startDelayBeats})` per transition → `playMix(tracks, {schedule})`. `startAt = context.currentTime + 1 beat (0.5 s at 120)` is taken immediately before the `scheduleTransition` calls because the driver anchors on `clock + startDelay` when it is called.
- Schedule: for each pair, `planSafetyNetCrossfade` gives the plan, the fade is capped at half of the shorter track so a track's fade-in and fade-out never overlap, and `compileTransitionSchedule` produces the absolute-frame gain segments. Total length = sum of durations minus every crossfade overlap.
- `AudioPlayerContext` changes (orchestration only): `preparePreview()`, `clearSchedule()`, and `playMix(tracks, {schedule})`. With a schedule the built-in 4 s ramp is off, each track starts at `startAt + trackStart`, the per-track ramps are set on the `AudioContext` clock, and `stop()` settles the returned promise (the aborted wait is swallowed, as before). Worklet, `processor.ts`, `transition-schedule.ts`, `transition-compile.ts`, biquad, the node graph and the export path are untouched.
- Errors (no audio source, undecodable track, no readable duration, failed compile, empty queue) appear in a `role="alert"` message; nothing is scheduled and nothing plays. A failure after scheduling clears the schedule.

**Findings the owner should know:**
1. **The worklet `gain` is a master gain** (after the track sum, KI-A12). A per-track 1 to 0 and 0 to 1 crossfade cannot go through `DspPort`: sending it would fade the whole mix. So the crossfade gains are compiled with `compileTransitionSchedule` but applied to the per-track native `GainNode`s by `playMix`. `scheduleTransition` is still called once per transition (plan and `startDelay`) with **empty automations**, and with no gain or chop events the driver posts nothing to the worklet (asserted in `AudioPlayerContext.preview.spec.tsx`). That call is the hook for chop (KI-A16). A true per-track DSP path needs a different `DspPort` design.
2. **M01 now calls `planTransition` when grid data is complete.** `T0Beats` is converted to core `T0` seconds at the preview call site; `duration` is converted to seconds for the core's existing API; `hasKick` is passed unchanged. Kick-less incoming tracks can return `RUNG_STATIC_120_GRID`. `RUNG_NONE` and mapped-BPM mismatches fall back to `planSafetyNetCrossfade` and are documented on the result. The 16-beat safety-net bug is fixed in KI-A17.
3. **`T0` and `hasKick` are now persisted and measured** (KI-A15 resolved). The Essentia worker derives the first beat tick from `RhythmExtractor2013.ticks`, converts its seconds to `T0Beats`, and derives `hasKick` from repeated low-band PCM transients. IndexedDB v2 marks v1 records missing either measurement with `T0`/`hasKick` partial factors and keeps those records selectable; no measured value is invented during migration.
4. **Play Mix and Export were disabled for every local-first track.** `QueueColumn` required `track.url`, but local tracks only have a blob `localUrl`, so the new Preview could not be reached by the main use case. It now accepts `url` or `localUrl`. This also enables Export Mix for local tracks (the export path already handles blob URLs). Covered in `QueueColumn.spec.tsx`.
5. `MixPlanApp.preview.spec.tsx` drives the button through catalog tracks with a `url`, not through a real local ingest.

**Degraded mode:** if the AudioWorklet is missing or fails to load (Item 7 fallback), preview still plays: the native gain ramps still apply (they never used the worklet). Chop windows would be skipped (none exist yet). The UI shows `data-testid="preview-degraded"` (`role="status"`: "Degraded preview: AudioWorklet unavailable, chop windows skipped") while a preview runs. `isDegraded` comes from `preparePreview()`.

**Timing limits:** tracks play through `HTMLAudioElement` and `MediaElementSource`, so a start cannot be sample-scheduled; each track start is a `setTimeout` plus `audio.play()` and can be off by tens of milliseconds. The gain ramps themselves are on the `AudioContext` clock and exact. The start of track N+1 is not locked to the start of the ramp at sample level. Replacing the elements with decoded `AudioBufferSourceNode`s would fix that and costs memory.

**Boundary with M02:** M02's runtime observer is resolved in KI-A19. It subscribes to the preview controller and surfaces controller status, degraded state, preview error, schedule total beats and derived current beat. Real frame-time measurement remains deferred to KI-A19a.

**M01 completion dependency:** M01 remains PARTIAL and waits on KI-A16a and KI-A16b.

**Legacy and removed files:**
- `packages/ui/src/mixplan/preview-controller.ts` (an audio-less timer shell) moved with `git mv` to `packages/ui/src/preview/legacy-timer.ts` with the header `// legacy: M01 shell that was never wired to audio; superseded by controller.ts`. Its spec `packages/ui/test/preview.controller.spec.ts` only had its import changed. `preview-observer.ts` does not import the shell and stays in `mixplan/`. `verify-otomix.ps1` (a repo-root repair script) still names the old path; it was not touched.
- `Docs/OtoMix Todo-Plan/OTOMIX_P08_DONE_Evidence.md` was deleted at the owner's request. It stated M01 was DONE while `tasks.json` said TODO and the code never called `scheduleTransition`.

**Tests:** `packages/ui/test/preview/controller.spec.ts` (schedule length, timings, crossfade ramps against core `gainSegmentValue`, no chop automation, failures, stop, degraded, restart), `AudioPlayerContext.preview.spec.tsx` (real provider with Web Audio stand-ins: track starts, per-track ramps, no 4 s ramp, stop settles with no long timer left, `clearSchedule`, no `/api/v1/ingest` and no `fetch` during an end-to-end preview), `preview.probe.spec.tsx`, `MixPlanApp.preview.spec.tsx`, `QueueColumn.spec.tsx`. Not covered: driving the worklet with a preview schedule (it carries no chop, so the worklet is idle), a real-browser listen, and Vite dev-server behaviour. The ad-hoc real-Chrome check used for Items 7 and 8 was not repeated for M01.

### KI-A15 — Track grid parameters (`T0`, `hasKick`, `duration`) are now stored (RESOLVED)

**Status:** RESOLVED for `T0` and `hasKick`; `duration` remains container metadata and is converted to beats before preview musical timing. Commits: `b5d76bd1` and `a48f4d6f`.

- **Essentia extraction:** `RhythmExtractor2013` exposes `ticks` (beat times in seconds). The worker chooses `ticks[0]` as the track's first downbeat and outputs `T0Beats = ticks[0] * bpm / 60`. `PercussionOnsetDetector` is unavailable in this Essentia build, so `hasKick` is measured with a custom 150 Hz low-pass frame/transient counter over decoded PCM. Real and synthetic fixture tests prove booleans and distinguish a kick fixture from an ambient fixture.
- **Worker contract:** successful `AnalysisFeatures` and worker adapter results require `T0Beats: number` and `hasKick: boolean`.
- **UI/state/persistence:** `LibraryTrack`, `PersistedTrack`, sync payload and gateway registry now carry the measurements. IndexedDB bumps to v2. Existing v1 records missing either field are marked `partialFactors: ['T0','hasKick']` where absent; they are not deleted and remain selectable. The migration adds no T0 or kick values. New UI records persist real values.
- **Unit decision:** `TrackGridParams.T0` remains in seconds. Preview converts `T0Beats -> T0Seconds` with `beatsToSeconds(T0Beats, bpm)` immediately before `planTransition`. Duration is also passed to core as seconds via the existing API. Internal preview timing stays beats; core's existing mixed `TransitionPlan` unit names remain in scope (KI-A14).
- **Planner result:** preview calls `planTransition` for complete grid data. Kick-less tracks can choose `RUNG_STATIC_120_GRID`; short tracks can choose `RUNG_SILENT_LOOP`. When the core returns `RUNG_NONE`, or a returned plan conflicts with the 120 BPM preview timeline, preview falls back to the 16-beat safety crossfade and does not claim a concrete lock. KI-A16 chop placement remains deferred.

### KI-A16a — chopGrid semantics mismatch (BLOCKED on design)

- Spec §3.8 lists `chopGrid` as a note value (1/8, 1/16, 1/32).
- Code interprets `DEFAULT_ADMIN_TUNING.chopGrid = 16` as 1/16 BEAT (= 1/64 note), 4x finer than the spec.
- Fix scope: change `chopGrid` meaning to "note denominator" across `transition-compile.ts`, `worklet-driver.ts`, `DEFAULT_ADMIN_TUNING`, and any test that asserts the grid. This is a separate task with its own gate. Do not attempt here.
- Concrete next step: decide if code should convert note -> beat as `beatPerSlice = 4 / chopGrid` (so `chopGrid = 16` -> 0.25 beat), or keep `chopGrid` as subdivision count and rename the constant.
- Blocked on: owner decision on the conversion convention.

### KI-A16b — chop pattern (BLOCKED on design)

- Spec does not state which slices mute, how often, or whether chop applies to outgoing only or both (current shared DSP path applies to both; per-track chop needs a graph rewrite).
- Concrete next step: decide a pattern (e.g. mute every other 1/16 note within the first 8 beats of the 16-beat window, applied to both tracks) and accept the 64-window worklet limit as the constraint.
- Depends on: KI-A16a.
- Blocks: M01 (Preview controller) reaching COMPLETE.

### KI-A17 — Safety-net crossfade window was the 16-bar main window (RESOLVED)

`planSafetyNetCrossfade` (`packages/core/src/transition/planner.ts`) set `windowBeats: resolveTransitionWindow()`, which is `defaultWindowBars * 4` = 16 bars = 64 beats (the main transition window, OQ-05). The rung is the 4-bar fallback: `SAFETY_XFADE_BEATS` = 4 bars × 4 = 16 already existed in `constants/grid.ts` and the spec says it is "unchanged, this is the fallback 4-bar crossfade, not the main window". The window was 4x too long (32 s instead of 8 s at 120 BPM). `transition.safety.spec.ts` never asserted `windowBeats`, so it went unnoticed. Fix: commit `ab9f4942` uses `SAFETY_XFADE_BEATS`; the spec now asserts 16 and that it spans 8 s at `mappedBpm`. Other rungs still use the main window. Not caused by seconds-vs-beats in the UI; `planSafetyNetCrossfade` ignores its inputs. `planTransition` still cannot choose a real rung without `T0`/`hasKick` (KI-A15, unchanged and still deferred, as is KI-A16).

### KI-A18 — Transition timing migration to beat-based fields (IN PROGRESS)

**Status:** A18.1 and A18.1b complete; A18.2, A18.3, and A18.4 are SHELVED pending a concrete consumer for the beat output fields.

A18.1 landed in commit `f90fbb4a` and adds optional `tInBeats`, `tOutBeats`, and `alignToBeat` fields to `TransitionPlan`, plus optional `T0Beats` and `durationBeats` to `TrackGridParams` through the type augmentation in `packages/core/src/transition/types.ts`. `packages/core/src/transition/planner.ts` normalizes beat-only inputs for the existing seconds-based anchor calculation and returns both timing forms. The existing required seconds fields and consumers remain unchanged. **`packages/core/src/transition/anchors.ts` was not modified.**

A18.1b landed in commit `234b8de3`. The JSDoc on all three beat output fields defines them as “Beat position in the OUTGOING track's grid (outgoing.bpmSeed).” `tInBeats`, `tOutBeats`, and `alignToBeat` now all use the outgoing grid, independently of `incoming.bpmSeed` and `mappedBpm`.

- **A18.2 (gateway migration): SHELVED.** The gateway has no current consumer of the beat output fields.
- **A18.3 (UI migration): SHELVED.** The UI has no `/api/v1/mixplan` consumer and `preview/schedule.ts` builds its own plan through the local core planner; it does not read `tInBeats`, `tOutBeats`, or `alignToBeat`.
- **A18.4 (seconds contract removal): SHELVED** until a concrete consumer requires the beat fields.

The three steps remain future work; do not resume them until a concrete consumer for these beat output fields exists.

### KI-A19 — Runtime observer M02 (RESOLVED)

**Status:** RESOLVED. The `usePreviewObserver` hook subscribes to the preview controller and surfaces `status`, `degraded`, `currentBeat`, `totalBeats` and `error`. `currentBeat` is derived from the preview handle clock and playback schedule, clamped to the schedule bounds.

- **Subscription lifecycle:** subscribes on mount, updates from controller notifications, runs a 16 ms interval only while playing to derive `currentBeat`, clears the interval on idle and unsubscribes on unmount.
- **Degraded mode:** reflects `preparePreview().isDegraded` and injected frame timing through `injectFrameTiming`; starvation marks the observer degraded.
- **Deferred measurement:** `frameTimeMs` is currently an injection port with no production measurement caller. **KI-A19a deferred:** send measured frame timing from the worklet to the main thread and pass it to `injectFrameTiming`; no date promised.
- **Verification:** `packages/ui/test/preview/observer.spec.tsx`, `packages/ui/test/preview/controller.spec.ts`, `packages/ui/test/MixPlanApp.catalog-grid.spec.tsx`, and `packages/ui/test/MixPlanApp.preview.spec.tsx`.
- **Commits:** feature `c6629cf1afa5b40b3ede8a288b90517ca31a5bc0`; tests and all-workspace baseline `4430a236454240addf86705d8f5ba212fdecd354`.
- **M01 remains PARTIAL** and blocked on KI-A16a and KI-A16b; this entry does not change M01's status.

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
