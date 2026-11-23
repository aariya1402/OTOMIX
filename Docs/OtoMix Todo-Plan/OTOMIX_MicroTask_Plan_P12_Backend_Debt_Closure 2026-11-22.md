# OTOMIX Micro-Task Plan — P12: Backend Debt Closure Gate

**Document:** `OTOMIX_MicroTask_Plan_P12_Backend_Debt_Closure.md`
**Baseline:** `OTOMIX_Architecture_Spec.md`, `OTOMIX_Real_Audio_Validation_Audit.md` (2026-11-22, AUDIO-001..010), `OTOMIX_MicroTask_Plan.md`, `OTOMIX_MicroTask_Plan_Addendum.md`.
**Purpose:** Close every backend defect found by the real-audio audit so the backend reaches a genuine "feature-complete" state before any frontend (P08+ UI) work consumes its output. This phase **blocks** `P08-T06-*` (preview/DSP wiring) and all `P09` export tasks — those tasks may only be marked DONE after `P12-GATE-M01` passes.
**Method applied:** `think-before-coding` (6-step design gate on every task below), `choose-audio-dsp-architecture` + `design-signal-processing-chain` (for the engine/encoder/worklet tasks), `caching-and-data-access` + `optimize-data-access` (for the enrichment pipeline), `error-handling-as-design` (for fallback/placeholder semantics), `debugging-discipline` (root-cause fields below use the audit's own evidence, not guesses), `audit` (the exit gate re-uses the audit's pass/fail table format).

---

## Architecture decision (applied once, governs T01–T04)

Per `choose-audio-dsp-architecture`, traversing the tree for OTOMIX's actual constraints:

- **Use case:** offline/near-offline analysis + export (not live monitoring). Latency tolerance is **seconds**, not ms, for analysis and export. The **worklet** (AUDIO-008) is the one genuinely real-time path (ms-level, inside the browser audio callback).
- **Decision for analysis (AUDIO-001/002/003/006/007):** run Essentia (native, via `essentia.js`/WASM build or a Node native binding — pick one in `P12-T01-S01-M01`) **outside** the real-time callback, in the existing `packages/workers` worker-thread pool. No RT-safety constraints apply here; correctness and determinism matter more than latency.
- **Decision for export (AUDIO-004/005):** block-based, offline, **not** inside any audio callback → a real MP3/FLAC encoder library call is fine; no lock-free parameter passing needed here, only correctness (bit-exact FLAC, valid MP3 frames).
- **Decision for the worklet (AUDIO-008):** this **is** the RT-safe boundary. `implement-and-optimize-realtime-audio` governs it fully: no allocation/lock/syscall in `process()`, pre-allocated slice/crossfade buffers from `prepareToPlay`-equivalent setup, flush-to-zero for the crossfade tail, parameters passed from the plan via a pre-built, pre-allocated schedule (not polled/mutexed), and a null-test + RT-safety audit as the Definition of Done.
- **Flip condition:** if a future requirement adds live beat-matching of two *live* input streams (not pre-analyzed files), the analysis engine must move inside a real-time budget and this decision must be revisited.

---

## P12-T01 Real Analysis Engine (closes AUDIO-001, AUDIO-002, AUDIO-003)

**Non-negotiable constraint (owner decision, 2026-11-22):** the engine MUST be Essentia. No other library (Meyda, custom autocorrelation/Krumhansl implementation, etc.) may be substituted — the existing `worker-registry.ts` (`type: 'wasm' | 'api'`) and `extract-features.ts` (`SUPPORTED_FEATURES` list already matches Essentia's own field names: `key_temperley`, `hpcp`, `spectral_density`, etc.) were both designed around Essentia specifically. If `essentia.js` cannot run inside a Node `worker_thread`, the fallback is to call **native Python Essentia** as a child process behind the registry's existing `type: 'api'` path — not a different JS analysis library.
**License note (deferred, not blocking):** Essentia is AGPL-3.0. Not a concern while the app is unreleased/internal. Must be revisited (commercial license from MTG, or a swap) before any public release or hosted/SaaS use, since AGPL's network-use clause applies to hosted services too.

### P12-T01-S00 Essentia Node Compatibility Spike (must pass before S01)

###### P12-T01-S00-M01 — [x]

| Field | Value |
|---|---|
| ID | `P12-T01-S00-M01` |
| Description | Throwaway script (not production code, not committed under `packages/`) that loads `essentia.js` standalone inside a plain `node:worker_threads` worker — the same execution context `engine-isolated.ts` runs in — and runs `RhythmExtractor2013` on a synthetically generated 120 BPM click track. Purpose: confirm the WASM build actually initializes outside a browser/DOM context before any integration code is written. |
| Expected Outcome | A throwaway `.mjs`/`.ts` script and a short written result (pass/fail + measured BPM), not a package change. |
| Prerequisites | None |
| Independent Test(s) | Manual run, reported back: (a) does `essentia.js` load inside `worker_threads` without DOM/`fetch`/`window` errors; (b) does `RhythmExtractor2013` on the 120 BPM click track return BPM within ±1. |
| Spec Reference | Owner decision 2026-11-22 |
| Review Checkpoint | **If (a) fails:** stop, do not substitute another JS library — report back and switch target to native Python Essentia via `child_process` behind `worker-registry`'s `type: 'api'`. **If (a) and (b) both pass:** proceed to `P12-T01-S01-M01` using `essentia.js` in-process. |

### P12-T01-S01 Engine integration

###### P12-T01-S01-M01 — [x]

| Field | Value |
|---|---|
| ID | `P12-T01-S01-M01` |
| Description | Replace the mock handler in `packages/workers/src/engine-isolated.ts` (lines 31-49) with a real Essentia extraction call producing BPM (`RhythmExtractor2013` or equivalent), key (`KeyExtractor`/Temperley), and onset rate from the **actual PCM bytes received**, inside the existing worker-thread sandbox — using whichever path `P12-T01-S00-M01` confirmed (in-process `essentia.js`, or child-process native Essentia via the registry's `type: 'api'`). Output field names must match `extract-features.ts`'s existing `SUPPORTED_FEATURES` list exactly (`key_temperley`, `bpm`, `onset_rate`, `hpcp`, etc.) — do not invent new field names. Register the engine in `worker-registry.ts` (`workerRegistry.register(...)`) with `id: 'essentia-primary'` so it is swappable later without touching call sites, per the existing Castle & Moat pattern. Package as its own module with a documented input/output contract (apply `module-design-checklist`: typed inputs, validated PCM shape, documented outputs, pinned Essentia build version, a runnable example). |
| Expected Outcome | `packages/workers/src/engine-isolated.ts` (rewritten), `packages/adapter/src/essentia-engine.ts` (new module, versioned), one `workerRegistry.register(...)` call for `essentia-primary`. |
| Prerequisites | `P12-T01-S00-M01` passing |
| Independent Test(s) | **unit** · Vitest · `packages/workers/test/engine-isolated.real.spec.ts` — Input: two *different* real 10-second PCM slices (not the same fixture twice). Expected: BPM/key/onset differ between the two inputs by a non-zero amount; a 120 BPM click track slice returns BPM within ±1 of 120. Pass: both. This test **must fail against the current mock** (regression guard so AUDIO-001 cannot silently return). |
| Spec Reference | AUDIO-001 · OTOMIX §4.1 |
| Review Checkpoint | Confirm no literal `120`, `8`, or `4.5` remains anywhere in the response-construction path; grep the diff for these literals before merge. Confirm `packages/adapter/package.json` and `pnpm-lock.yaml` contain only the dependency actually needed for the path chosen in S00 (no leftover Meyda/other-library additions from earlier attempts). |

### P12-T01-S02 Ingest + persistence (removes placeholder writes)

###### P12-T01-S02-M01 — [x]

| Field | Value |
|---|---|
| ID | `P12-T01-S02-M01` |
| Description | Remove the hardcoded SQL insert values in `ingest-local.ts:250-261` and `commit.ts:47-58`. A track row is written with `analysis_status='pending'` immediately (per the existing `GATE0-P05-M06` status column), and only transitions to `complete` once `P12-T01-S01-M01`'s real engine result lands. Apply `caching-and-data-access`: the enrichment job is a cache-aside write — single-flight on `(track_hash)` so a duplicate upload within the pending window does not enqueue a second analysis job. |
| Expected Outcome | `packages/gateway/src/routes/ingest-local.ts`, `packages/gateway/src/ingest/commit.ts`, `packages/db/migrations/011_pending_analysis_support.sql`. |
| Prerequisites | `P12-T01-S01-M01` |
| Independent Test(s) | **integration** · Vitest + Testcontainers PostgreSQL · `packages/gateway/test/ingest-no-placeholder.spec.ts` — Input: ingest one real file, read the row immediately (expect `pending`, no fixed BPM), then after the job runs (expect `complete` with the *measured* BPM/key matching a known-good reference ±tolerance). Input: ingest the same file twice inside 2s. Expected: exactly one analysis job enqueued (single-flight). Pass: all. |
| Spec Reference | AUDIO-002 |
| Review Checkpoint | Confirm `grep -rn "bpm.*120\|camelot_key.*1A"` returns no hits in `ingest-local.ts`/`commit.ts`. |

### P12-T01-S03 Enrichment fallback semantics

###### P12-T01-S03-M01 — [x]

| Field | Value |
|---|---|
| ID | `P12-T01-S03-M01` |
| Description | Apply `error-handling-as-design`: classify a missing/invalid engine field as the **system's fault** (engine failure), not a silent default. Replace the `?? 120` / `?? '1A'` / `?? 0` fallbacks in `enrichment-consumer.ts:102-111` with a stable error code (e.g. `ANALYSIS_FIELD_MISSING`) attached to the row, `analysis_status='error'`, a logged ERROR with the field name and track id, and exclusion from catalog/recommender (already true for non-`complete` rows per `GATE0-P05-M06`). No musical value may ever be fabricated silently again. |
| Expected Outcome | `packages/gateway/src/enrichment-consumer.ts`, `packages/db/migrations/012_analysis_error_status.sql`, `packages/db/src/features-extraction-repository.ts`, `packages/gateway/src/repository/features-repository.ts`, `packages/gateway/src/routes/mixplan.ts`. |
| Prerequisites | `P12-T01-S01-M01` |
| Independent Test(s) | **unit** · Vitest · `packages/gateway/test/enrichment-fallback.spec.ts` — Input: raw feature object missing `bpm`. Expected: row gets `analysis_status='error'`, `error_code='ANALYSIS_FIELD_MISSING'`, no `bpm` value persisted (not `120`, not `null` silently treated as `0`). Pass: exact. |
| Spec Reference | AUDIO-003 |

---

## P12-T02 PCM Normalization Safety (closes AUDIO-009)

###### P12-T02-S01-M01 — [x]

| Field | Value |
|---|---|
| ID | `P12-T02-S01-M01` |
| Description | Add an explicit clamp/normalize policy in `normalize.ts:55-63` / `decode.ts:216-244`: after downmix, if peak `> 1.0`, scale the whole buffer down to peak `=1.0` and log a `PCM_OVER_UNITY` warning with the measured peak; never hard-clip sample-by-sample (that adds distortion the audit didn't ask for). Document the policy (scale-to-peak, not per-sample clip) since it affects RMS used elsewhere. |
| Expected Outcome | `packages/core/src/audio/normalize.ts`, `packages/workers/src/decode.ts`, `packages/core/test/normalize.over-unity.spec.ts`. |
| Prerequisites | None |
| Independent Test(s) | **unit** · Vitest · `packages/core/test/normalize.over-unity.spec.ts` — Input: the two real files from the audit (`Dj Meoz - Midnight Musing.mp3`, `Juan Deminicis - Oscillations.mp3`) re-decoded. Expected: output peak ≤ 1.0 for both, and a `PCM_OVER_UNITY` log/metric event fired exactly once per file. Pass: both. |
| Spec Reference | AUDIO-009 |

---

## P12-T03 Real Export Encoders (closes AUDIO-004, AUDIO-005)

Applying `design-signal-processing-chain` for the export stage (offline, no RT constraints): chain is `PCM → (optional dither) → format encoder → container/frame writer`. No oversampling needed (no nonlinearity introduced by a format encoder); latency budget is irrelevant (offline); the only design decisions are bit depth/dither and encoder library choice.

###### P12-T03-S01-M01 — [x]

| Field | Value |
|---|---|
| ID | `P12-T03-S01-M01` |
| Description | Replace the 100-byte stub in `packages/core/src/dsp/encoder.ts:21-27` for MP3 with a real encoder (e.g. `lame`/`@breezystack/lamejs` or a native binding consistent with the existing Node toolchain) producing valid MP3 frames at the requested bitrate/sample rate from real PCM. |
| Expected Outcome | `packages/core/src/dsp/encoder.ts` (MP3 branch), `packages/core/package.json`, `pnpm-lock.yaml`, `packages/core/test/dsp-encoder.mp3.spec.ts`. |
| Prerequisites | None |
| Independent Test(s) | **unit** · Vitest + FFmpeg (already used as the audit's independent decoder) · `packages/core/test/dsp-encoder.mp3.spec.ts` — Input: the same 10-second real PCM slice from the audit. Expected: FFmpeg independently decodes the output with duration within ±30ms of input and exit code 0; file size scales with bitrate. Pass: all (this mirrors the original P04-T04-S02-M05 test the audit found was never actually satisfied). |
| Spec Reference | AUDIO-004 · (re-closes `P04-T04-S02-M05`) |

###### P12-T03-S01-M02 — [x]

| Field | Value |
|---|---|
| ID | `P12-T03-S01-M02` |
| Description | Replace the 100-byte stub for FLAC in the same file with the existing pinned FFmpeg encoder. Convert Float32 PCM to signed 24-bit samples using round-to-nearest-even and saturation, then encode a FLAC stream that independently decodes exactly to those samples. |
| Expected Outcome | `packages/core/src/dsp/encoder.ts` (FLAC branch), `packages/core/test/dsp-encoder.flac.spec.ts`. |
| Prerequisites | None |
| Independent Test(s) | **unit** · Vitest + FFmpeg · `packages/core/test/dsp-encoder.flac.spec.ts` — Input: same real PCM slice. Expected: independent FFmpeg `s32le` decode exactly matches each Float32 input after explicit s24 quantization/alignment. Pass: exact integer samples. |
| Spec Reference | AUDIO-005 · (re-closes `P04-T04-S02-M05`) |

---

## P12-T04 Real-Time Worklet DSP (closes AUDIO-008)

Governed in full by `implement-and-optimize-realtime-audio`. This is the one task in this phase with hard RT-safety requirements.

###### P12-T04-S01-M01 — [x]

| Field | Value |
|---|---|
| ID | `P12-T04-S01-M01` |
| Description | Replace the pass-through placeholder branches in `OtomixWorkletProcessor.process` (`worklet-skeleton.ts:23-49`) with real beat-synchronized crossfade/chop DSP, following the RT-safety invariants: no allocation/lock/syscall inside `process()`; all crossfade curves, slice indices and smoothing state pre-allocated when the transition plan is loaded (not inside the callback); denormal flush-to-zero set once per callback entry on any decaying tail; transition parameters (from `planTransition`) delivered via a pre-built, pre-allocated schedule array indexed by sample position — never polled or locked. |
| Expected Outcome | `packages/core/src/dsp/worklet-processor.ts` with real logic, exported from `packages/core/src/index.ts`; `packages/workers/test/worklet.transition.spec.ts`. |
| Prerequisites | `P12-T01-S01-M01` (needs real BPM/grid to schedule against) |
| Independent Test(s) | **unit** · Vitest + AudioWorklet harness · `packages/workers/test/worklet.transition.spec.ts` — Input: two real decoded tracks and a `planTransition` output. Expected: (a) output differs from a straight pass-through during the transition window — i.e., real crossfade/chop occurs; (b) a 1000-call `process()` identity check shows no new typed-array allocations (RT-safety audit per the skill's template); (c) a null test of the **non**-transition region against direct pass-through shows no unintended coloration. Pass: all three. |
| Spec Reference | AUDIO-008 |
| Review Checkpoint | Run the `realtime-audio-review-checklist` (callback-safety, denormal, parameter-passing, measurement) before merge — attach results to the PR. |

---

## P12-T05 Structure Detection — Real Implementation (closes AUDIO-006)

###### P12-T05-S01-M01 — [x]

| Field | Value |
|---|---|
| ID | `P12-T05-S01-M01` |
| Description | Implement real `detectStructure()` in `structure.ts:35-43` using onset/energy/spectral-novelty segmentation (Essentia `NoveltyCurve`/self-similarity or an equivalent beat-synchronous segmentation) to populate intro/outro/verse/chorus/drop/break/bridge/buildup as beat-indexed ranges, replacing the empty-array stub. If confidence is too low for a section type, return it as an explicit empty range with a `confidence` field rather than guessing — do not silently fabricate boundaries. |
| Expected Outcome | `packages/core/src/features/structure.ts`. |
| Prerequisites | `P12-T01-S01-M01` |
| Independent Test(s) | **unit** · Vitest · `packages/core/test/features.structure.real.spec.ts` — Input: the real `Agustin Pietrocola - Another Galaxy.mp3` slice. Expected: at least one non-empty section array with beat indices inside the track's measured duration; running on silence/noise input returns empty arrays with `confidence: 0`, not fabricated ones. Pass: both. |
| Spec Reference | AUDIO-006 (was explicitly out-of-scope stub in `P05-ADD-T02-S05-M01`; this task is its real follow-up) |

---

## P12-T06 Grid Realignment Measurement + Fallback Labeling (closes AUDIO-007, AUDIO-010)

###### P12-T06-S01-M01 — [x]

| Field | Value |
|---|---|
| ID | `P12-T06-S01-M01` |
| Description | Make `resolveRealignmentStrategy()` in `realign-strategy.ts:12-19` actually consume `_deltaQuanta` (currently ignored) to compute `windowBars`/`windowBeats` from measured drift rather than returning the configured default unconditionally; keep the configured default only as the genuine fallback when drift data is unavailable. |
| Expected Outcome | `packages/core/src/grid/realign-strategy.ts`. |
| Prerequisites | `P12-T01-S01-M01` |
| Independent Test(s) | **unit** · Vitest · `packages/core/test/grid.realign-strategy.real.spec.ts` — Input: three different `_deltaQuanta` values. Expected: at least two produce different `windowBars`/`windowBeats` outputs (not constant). Pass: outputs vary with input (this test must fail against the current stub). |
| Spec Reference | AUDIO-007 |

###### P12-T06-S02-M01 — [x]

| Field | Value |
|---|---|
| ID | `P12-T06-S02-M01` |
| Description | Label every static/safety-net code path (`RUNG_STATIC_120_GRID`, `planSafetyNetCrossfade` fallback) with an explicit `degraded: true` / `syncQuality: 'fallback'` field in the API response contract (`proto/core/v1/core.proto` `TransitionPlanRequest`/response types), so the UI (P08) can show "approximate sync" instead of silently presenting a static fallback as a real beat-matched transition. |
| Expected Outcome | `proto/core/v1/core.proto` (new field), `packages/core/src/transition/planner.ts`. |
| Prerequisites | None |
| Independent Test(s) | **unit** · Vitest · `packages/core/test/transition.planner.degraded-flag.spec.ts` — Input: `incoming.hasKick=false` and an invalid-BPM case. Expected: both responses carry `degraded: true`; a normal kick-locked case carries `degraded: false`. Pass: all. |
| Spec Reference | AUDIO-010 |

---

## P12-GATE Backend-Complete Exit Gate (blocks all frontend/P08 DSP-wiring work)

###### P12-GATE-M01 — [ ]

| Field | Value |
|---|---|
| ID | `P12-GATE-M01` |
| Description | Re-run the exact real-audio audit procedure from `OTOMIX_Architecture_Spec.md` §10 (the six real MP3 files, independent FFmpeg cross-check, isolated worker call, export encode, structure/realign/transition calls) against the `P12`-completed backend. Reuse the `audit` skill's pass/fail table format. **Gate passes only if every item in §12 "Not verified" of the original audit (BPM/key accuracy, structure, grid alignment, MP3/FLAC playback, transition quality) moves to "Verified", and zero items from the Defect Registry (AUDIO-001..010) remain open.** |
| Expected Outcome | `Docs/OtoMix Todo-Plan/OTOMIX_P12_Exit_Audit.md` (new, same structure as the 2026-11-22 audit). |
| Prerequisites | `P12-T01-S01-M01`, `P12-T01-S02-M01`, `P12-T01-S03-M01`, `P12-T02-S01-M01`, `P12-T03-S01-M01`, `P12-T03-S01-M02`, `P12-T04-S01-M01`, `P12-T05-S01-M01`, `P12-T06-S01-M01`, `P12-T06-S02-M01` |
| Independent Test(s) | **integration/e2e** · `tools/test/gate-p12-check.spec.ts` — Asserts all prerequisite task IDs are `[x]`, re-decodes the six audit fixture files, asserts BPM/key values differ across files (no constants), asserts MP3/FLAC exports independently decode, asserts no `analysis_status='placeholder'` rows exist in a fresh ingest. Pass: 100%. |
| Spec Reference | Owner decision — this phase's purpose |
| Review Checkpoint | Only after this task is `[x]` should `P08-T06-S01-M01`/`M02` (preview/DSP wiring) and `P09-T02-S02-M02` (export bundles) be unblocked for real (non-mock-driver) execution. |

> Execution note (2026-11-23): `tools/test/gate-p12-check.spec.ts` passed against a fresh PostgreSQL ingest of all six audit MP3s. The gate remains open because the exit-audit criteria still require BPM/key accuracy, grid-alignment accuracy, and transition-quality evidence; see `Docs/OtoMix Todo-Plan/OTOMIX_P12_Exit_Audit.md`.

---

## Summary table

| Audit ID | Severity | Closed by |
|---|---|---|
| AUDIO-001 | CRITICAL | `P12-T01-S01-M01` |
| AUDIO-002 | CRITICAL | `P12-T01-S02-M01` |
| AUDIO-003 | HIGH | `P12-T01-S03-M01` |
| AUDIO-004 | CRITICAL | `P12-T03-S01-M01` |
| AUDIO-005 | CRITICAL | `P12-T03-S01-M02` |
| AUDIO-006 | HIGH | `P12-T05-S01-M01` |
| AUDIO-007 | HIGH | `P12-T06-S01-M01` |
| AUDIO-008 | HIGH | `P12-T04-S01-M01` |
| AUDIO-009 | MEDIUM | `P12-T02-S01-M01` |
| AUDIO-010 | HIGH | `P12-T06-S02-M01` |

**End of P12. Frontend (P08 DSP-wiring, P09 export) resumes only after `P12-GATE-M01` is `[x]`.**
