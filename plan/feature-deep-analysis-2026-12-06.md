---
goal: Implement truthful full-track deep analysis and use its results in local playback
version: 1.0
date_created: 2026-12-06
last_updated: 2026-12-06
status: 'Planned'
tags: [feature, audio-analysis, workers, persistence, playback]
---

# Introduction

![Status: Planned](https://img.shields.io/badge/status-Planned-blue)

This microtask plan replaces the current simplified Deep pass with real full-track, chunked analysis, persists the resulting features, and verifies that the preview transition path consumes valid analysis. Execute tasks strictly in order; do not begin a task until its dependencies are complete and verified. Dates apply to this plan file only. No individual task has a due date.

## 1. Requirements & Constraints

- **REQ-001**: Show a local track with Fast results before starting Deep; a Deep failure must preserve the Fast result.
- **REQ-002**: Set `analysisStage` to `deep` only after full-track Deep analysis and persistence both succeed.
- **REQ-003**: Deep analysis must cover the whole track in bounded chunks; it must not report empty or fabricated beat-grid, segment, or kick data as complete analysis.
- **REQ-004**: Define units explicitly: `T0Beats` in beats; `beatTicks`, `kickPositions`, and segment boundaries in seconds from track start.
- **REQ-005**: Never persist PCM, `AudioBuffer`, `Blob`, or other audio binary data in IndexedDB.
- **REQ-006**: Preserve the upload queue limit of two concurrent tracks and release PCM/WASM references after processing.
- **CON-001**: Do not add binary-audio upload or change gateway/database schema as part of this plan.
- **CON-002**: Preserve the untracked `.vscode/mcp.json`; do not stage, edit, or delete it.
- **PAT-001**: Write contract tests and types before changing runtime behavior; update IndexedDB only after the storage contract is defined.
- **PAT-002**: Run builds in dependency order: core, workers, adapter, then UI.
- **PAT-003**: Execute one microtask at a time and report its validation result before proceeding.

## 2. Implementation Steps

### Implementation Phase 1 — Baseline and interface-first contracts

- GOAL-001: Record the current implementation facts and lock down expected types and behavior before implementation.

| Task | Description | Completed | Date |
|------|-------------|-----------|------|
| TASK-001 | Inspect current HEAD, worktree, existing worker/UI/storage/preview tests, and implementations in `packages/workers/src/analyze.ts`, `packages/workers/src/browser.ts`, `packages/adapter/src/ingest/decode-worker.ts`, `packages/ui/src/components/MixPlanApp.tsx`, `packages/ui/src/storage/library-store.ts`, `packages/ui/src/storage/indexed-db.ts`, and `packages/ui/src/preview/controller.ts`. Preserve `.vscode/mcp.json`. Acceptance: report existing Deep behavior, test locations, build scripts, and migration behavior without changing runtime files. |  |  |
| TASK-002 | Add or update worker contract tests in the existing worker test location; if none exists, create `packages/workers/src/analyze.test.ts`. Cover invalid PCM, multiple chunks, absolute timestamp offsets, chunk-boundary deduplication, Deep failure, and engine/vector cleanup. Acceptance: tests distinguish full-track results from the current simplified 60-second-only result and initially fail for missing behavior. |  |  |
| TASK-003 | Define `DeepAnalysisFeatures`, `DeepAnalysisResult`, and the persisted `deepAnalysis` shape in `packages/workers/src/analyze.ts`, `packages/ui/src/state/library.ts`, and `packages/ui/src/storage/library-store.ts`. Document the units required by REQ-004 and keep all persisted values metadata-only. Acceptance: TypeScript contracts match the tests and include no PCM or binary fields. |  |  |

### Implementation Phase 2 — Persistence contract and migration

- GOAL-002: Make IndexedDB able to store and hydrate the typed Deep result without breaking old records.

| Task | Description | Completed | Date |
|------|-------------|-----------|------|
| TASK-004 | Update `PersistedTrack` and `LibraryTrack` in `packages/ui/src/storage/library-store.ts` and `packages/ui/src/state/library.ts` to represent optional Deep features and `analysisStage`. Inspect `packages/ui/src/storage/indexed-db.ts`; if a version bump is required, add an additive migration that preserves existing stores and records. Acceptance: old records remain readable and records without Deep features default to Fast. |  |  |
| TASK-005 | Add storage tests for writing/reading Deep feature metadata, hydrating a legacy Fast record, and rejecting PCM/audio binary values through `assertMetadataOnly`. Acceptance: storage round-trips the defined fields and legacy records remain valid. |  |  |

### Implementation Phase 3 — Full-track analysis and worker transport

- GOAL-003: Implement a bounded full-track analysis path, route it through the worker, and control PCM ownership.

| Task | Description | Completed | Date |
|------|-------------|-----------|------|
| TASK-006 | In `packages/workers/src/analyze.ts`, retain the centered 60-second window for BPM/key/energy and analyze beat ticks and kick positions across the complete PCM using 30-second chunks. Offset each chunk's timestamps from track start, skip only invalid/undersized chunks according to the contract, and do not return placeholder "complete" features. **Depends on PREREQ-001.** Acceptance: TASK-002 tests pass for multi-chunk tracks and boundaries. |  |  |
| TASK-007 | Ensure Essentia vectors and output objects are disposed after each chunk and `engine.shutdown()` runs on all exit paths in `packages/workers/src/analyze.ts`. Add failure-path assertions. Acceptance: tests prove cleanup on both success and thrown analysis errors. |  |  |
| TASK-008 | In `packages/workers/src/browser.ts` and `packages/adapter/src/ingest/decode-worker.ts`, define and route a distinct `analyze-deep` message, validate its payload, and return a typed success/error result. Acceptance: worker protocol tests prove the message reaches `analyzeFullPcm`; run `pnpm --filter @otomix/core build` and `pnpm --filter @otomix/workers build`. |  |  |
| TASK-009 | Update `runDeepAnalysisWorkerLocal` in `packages/adapter/src/ingest/decode-worker.ts` to transfer PCM ownership to the worker without an avoidable full-buffer copy; handle non-isolated views safely. Ensure the caller never reads a detached buffer. Acceptance: transfer and error/timeout paths resolve once, and upload concurrency remains at most two. |  |  |

### Implementation Phase 4 — UI orchestration and durable results

- GOAL-004: Run Deep after successful Fast analysis, update the UI with real features, and persist the result.

| Task | Description | Completed | Date |
|------|-------------|-----------|------|
| TASK-010 | In `packages/ui/src/components/MixPlanApp.tsx`, show the Fast result immediately and launch Deep only after Fast succeeds. Keep the track at `analysisStage: 'fast'` while Deep is running; on failure, preserve Fast features and surface/log the error. **Depends on PREREQ-001.** Acceptance: a failed Deep worker does not remove or downgrade the Fast track. |  |  |
| TASK-011 | Merge the successful `DeepAnalysisFeatures` into the track state and persist the feature object and `analysisStage: 'deep'` together through `packages/ui/src/storage/usePersistentLibrary.ts`. Acceptance: state and stored record contain the same Deep result, and a storage failure is surfaced without falsely presenting a persisted Deep result. |  |  |
| TASK-012 | Verify legacy hydration and, if required by TASK-004, complete the additive IndexedDB version migration in `packages/ui/src/storage/indexed-db.ts`. Acceptance: existing records load as Fast; new Deep records reload with their feature values; no store or existing track is lost. |  |  |

### Implementation Phase 5 — Preview integration and end-to-end verification

- GOAL-005: Verify Deep-derived values flow into transition scheduling and the application remains stable during upload and playback.

| Task | Description | Completed | Date |
|------|-------------|-----------|------|
| TASK-013 | Verify `packages/ui/src/preview/controller.ts`, `packages/ui/src/preview/schedule.ts`, and `packages/ui/src/audio/AudioPlayerContext.tsx` pass valid `T0Beats` and `hasKick` to transition planning and schedule application. Add a focused integration test for Deep, Fast-only, and Deep-failure tracks. Acceptance: a valid two-track queue creates and applies a non-empty transition schedule; fallback behavior is explicit. |  |  |
| TASK-014 | Extend `e2e/full-workflow.spec.ts` to verify Fast visibility, Deep completion, IndexedDB persistence/hydration, and playback scheduling. Acceptance: `pnpm exec playwright test e2e/full-workflow.spec.ts` passes and asserts actual stage/result state, not just successful upload. |  |  |
| TASK-015 | Run final builds in order: `pnpm --filter @otomix/core build`, `pnpm --filter @otomix/workers build`, `pnpm --filter @otomix/adapter build`, and `pnpm --filter @otomix/ui build`. Smoke-test a normal MP3 and a five-track batch. Acceptance: all builds and E2E pass, at most two uploads run concurrently, the tab remains responsive, PCM is not persisted, and Deep is never marked complete on failure. Report results and remaining blockers; do not stage unrelated files. |  |  |

## 3. Alternatives

- **ALT-001**: Keep re-running only the 60-second window and label it Deep. Rejected because it misrepresents analysis coverage.
- **ALT-002**: Create a single Essentia vector over the entire track. Rejected because it increases WASM memory pressure.
- **ALT-003**: Persist PCM or the uploaded file in IndexedDB. Rejected because the library store is metadata-only.

## PREREQ-001: Sample-rate resampling fix

- **Origin**: commit `7011f856` (2026-12-05) changed `ANALYSIS_SAMPLE_RATE` from 44100 to 22050 without adding resampling in production.
- **Effect**: Fast (`analyzePcm`) and Deep (`analyzeFullPcm`) both return `INVALID_PCM` in production.
- **Required fix**: resample 44100→22050 inside `analyze.ts`.
  - Fast: window first (60s), then resample.
  - Deep: per 30s chunk.
- **Blocks**: TASK-006, TASK-010.
- **Must be verified by tests that FAIL today**.

## 4. Dependencies

- **DEP-001**: Built `@otomix/core` package output used by worker analysis code.
- **DEP-002**: Essentia.js WASM and the worker request/response protocol.
- **DEP-003**: Existing IndexedDB store, migration, and metadata-only validation.
- **DEP-004**: Existing preview schedule and AudioWorklet/player transition path.

## 5. Files

- **FILE-001**: `packages/workers/src/analyze.ts` — chunked full-track analysis and feature contracts.
- **FILE-002**: `packages/workers/src/browser.ts` — deep request validation and dispatch.
- **FILE-003**: `packages/adapter/src/ingest/decode-worker.ts` — typed worker invocation and PCM transfer.
- **FILE-004**: `packages/ui/src/components/MixPlanApp.tsx` — Fast-to-Deep orchestration and UI state.
- **FILE-005**: `packages/ui/src/state/library.ts` — local track analysis types.
- **FILE-006**: `packages/ui/src/storage/library-store.ts` — persisted feature contract.
- **FILE-007**: `packages/ui/src/storage/usePersistentLibrary.ts` — persistence, update, and hydration behavior.
- **FILE-008**: `packages/ui/src/storage/indexed-db.ts` — additive migration if required.
- **FILE-009**: `packages/ui/src/preview/controller.ts` — transition planning input flow.
- **FILE-010**: `packages/ui/src/preview/schedule.ts` — schedule integration test surface.
- **FILE-011**: `packages/ui/src/audio/AudioPlayerContext.tsx` — schedule application verification.
- **FILE-012**: Existing worker test file or `packages/workers/src/analyze.test.ts` — analysis contract tests.
- **FILE-013**: Existing storage tests — persistence and legacy hydration tests.
- **FILE-014**: `e2e/full-workflow.spec.ts` — end-to-end upload and playback verification.

## 6. Testing

- **TEST-001**: Worker unit tests for invalid PCM, chunk processing, timestamp offsets, boundary deduplication, engine cleanup, and failure results.
- **TEST-002**: Worker protocol tests for `analyze-deep` dispatch and typed responses.
- **TEST-003**: IndexedDB tests for Deep metadata persistence, legacy Fast hydration, and binary-data rejection.
- **TEST-004**: Preview integration tests proving valid analysis reaches transition planning and schedule application.
- **TEST-005**: Playwright test `pnpm exec playwright test e2e/full-workflow.spec.ts`.
- **TEST-006**: Ordered package builds and five-track batch smoke test, with concurrency capped at two.

## 7. Risks & Assumptions

- **RISK-001**: Chunking bounds Essentia's per-operation working set but the decoded full PCM still occupies RAM; transferring ownership avoids an extra full-size copy but does not make decoding streaming.
- **RISK-002**: RhythmExtractor may return different tempos or tick patterns across chunks; contract tests must verify offsets and boundary behavior without assuming identical chunk results.
- **RISK-003**: Deep metadata may enlarge IndexedDB records; persist only the bounded feature set needed by playback and UI.
- **RISK-004**: Essentia/Vite browser-compatibility warnings may remain; distinguish warnings from build failures and verify runtime behavior in E2E.
- **ASSUMPTION-001**: Thirty-second chunks are the initial analysis window and may be adjusted only if test evidence shows accuracy or memory problems.
- **ASSUMPTION-002**: This work wires existing transition capabilities; it does not add new DSP, structural classification, or gateway schema changes.

## 8. Related Specifications / Further Reading

- Current implementation baseline: commit `94e33404` (`feat: implement two-stage analysis (fast + deep) and wire to UI`).
- End-to-end workflow: `e2e/full-workflow.spec.ts`.
- Current analysis and preview entry points: `packages/workers/src/analyze.ts` and `packages/ui/src/preview/controller.ts`.
