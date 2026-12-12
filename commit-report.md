# گزارش کامل کامیت‌های پروژه OTOMIX

**شاخه فعلی:** Mix-Workflow
**تاریخ گزارش:** 2026-12-11 22:50:28

## خلاصه

- **تعداد کل کامیت‌ها (تا الان):** 505
- **اولین کامیت:** 2026-11-09
- **آخرین کامیت:** 2026-12-11

## تاریخچه کامیت‌های TASK-010 تا TASK-015 و رفع باگ‌ها

(این‌ها ۹۲ کامیت آخرین هستند که در شاخه spike/lite-analysis اضافه شدند)

### `5339cc55` — 2026-12-11 — Aariya
feat: increase file size limit to 100MB and skip oversized files

### `317625cb` — 2026-12-11 — Aariya
feat: persistent library clearing and smart re-add logic with hash lookup

### `93a153e6` — 2026-12-11 — Aariya
feat(ui): implement source validation, timestamped exports, telemetry, and clean startup

### `8cd8f132` — 2026-12-11 — Aariya
feat: add Clear Local Library button and fix start-all.ps1 environment setup

### `5cd0aa6a` — 2026-12-11 — Aariya
chore: untrack temporary diagnostic files and update .gitignore

### `4fe5c78c` — 2026-12-11 — Aariya
feat(ui): complete TASK-010 to TASK-015 (Fast-to-Deep orchestration, atomic persistence, and E2E smoke tests)

### `94e33404` — 2026-12-05 — Aariya
feat: implement two-stage analysis (fast + deep) and wire to UI

### `b95e6b4e` — 2026-12-05 — Aariya
perf: add upload queue with max 2 concurrent workers and memory cleanup

### `7011f856` — 2026-12-05 — Aariya
perf: optimize analysis speed with 22kHz downsampling and 60s window

### `c1c78fb4` — 2026-12-04 — Aariya
fix: resolve Vite alias conflict for @otomix/workers in dsp-chain.ts

### `294331f8` — 2026-12-04 — Aariya
fix: resolve Vite alias conflict for @otomix/core in workers

### `32b5cd24` — 2026-12-04 — Aariya
fix: prevent browser tab crash during MP3 decoding

### `eb221249` — 2026-12-04 — Aariya
feat: add comprehensive system logger and instrument audio pipeline

### `8d2ece34` — 2026-12-04 — Aariya
fix: export computeEnergy from core package

### `932d881d` — 2026-12-04 — Aariya
fix: regressions from E2E test infrastructure

### `dd05dc08` — 2026-12-04 — Aariya
fix: E2E test infrastructure and app fixes

### `822cd590` — 2026-12-04 — Aariya
docs: resolve KI-A16a/b (default chop off)

### `50ee2909` — 2026-12-04 — Aariya
fix(core): default chopPattern disabled (opt-in chop)

### `235f2bd3` — 2026-12-04 — Aariya
feat(core): config-first chop pattern (default 16 windows in first 8 beats)

### `86a31707` — 2026-12-04 — Aariya
fix(core): chopGrid means note denominator (4/chopGrid beats per slice)

### `ccb79237` — 2026-12-04 — Aariya
docs: record KI-A19 (runtime observer hook)

### `4430a236` — 2026-12-04 — Aariya
test(ui): stabilize preview mock and record full-suite baseline

### `c6629cf1` — 2026-12-04 — Aariya
feat(ui): attach runtime observer with 16 ms frame injection

### `1f6661c7` — 2026-12-04 — Aariya
docs: split KI-A16 into grid-semantics and pattern decisions

### `a7933e51` — 2026-12-04 — Aariya
docs: shelve unconsumed KI-A18 beat migrations

### `234b8de3` — 2026-12-04 — Aariya
fix(core): compute tInBeats/tOutBeats/alignToBeat in outgoing grid

### `4336a8ab` — 2026-12-04 — Aariya
docs: record KI-A18.1 completion

### `f90fbb4a` — 2026-12-04 — Aariya
feat(core): expand TrackGridParams and TransitionPlan with beat fields

### `45bd15c4` — 2026-12-04 — Aariya
docs: document full persistence.sync badge timeout fix

### `205d9296` — 2026-12-04 — Aariya
test(ui): apply the same wait to all persistence.sync badge assertions

### `bb77331a` — 2026-12-04 — Aariya
docs: resolve persistence.sync flaky timeout in KI-A12

### `20394dca` — 2026-12-04 — Aariya
test(ui): raise persistence.sync wait time above measured analysis

### `9e872b01` — 2026-12-04 — Aariya
docs: resolve KI-A15 with Essentia T0 and kick extraction

### `a48f4d6f` — 2026-12-04 — Aariya
feat(ui): persist T0Beats and hasKick and use real planner grids

### `b5d76bd1` — 2026-12-04 — Aariya
feat(workers): extract T0Beats and hasKick from Essentia analysis

### `8fb6b215` — 2026-12-04 — Aariya
docs: record beat-based preview correction (KI-A14 update, KI-A17 safety-net window)

### `9935f4a8` — 2026-12-04 — Aariya
refactor(ui): preview schedule and probe use beats; convert to seconds only at the AudioContext boundary

### `ab9f4942` — 2026-12-04 — Aariya
refactor(core): make the safety-net crossfade 16 beats (was the 64-beat main window)

### `1c4d1afe` — 2026-12-04 — Aariya
docs: record P08 preview controller (KI-A14) and defer T0/hasKick and chop (KI-A15, KI-A16)

### `50de2ea2` — 2026-12-04 — Aariya
feat(ui): wire Preview button to the controller and handle stop / errors / degraded mode

### `9678814f` — 2026-12-04 — Aariya
feat(ui): add preview controller that compiles the mixplan into a transition schedule

### `88b381a0` — 2026-12-04 — Aariya
docs: resolve KI-A13 MP3 deferral

### `593b24e6` — 2026-12-04 — Aariya
feat(ui): enable MP3 export via lazy-loaded wasm-media-encoders

### `c8d944c8` — 2026-12-04 — Aariya
docs: record KI-A13 local export (WAV/FLAC active, MP3 deferred)

### `50d2548a` — 2026-12-04 — Aariya
feat(ui): add export format selector with disabled state for deferred formats

### `73dcc921` — 2026-12-04 — Aariya
feat(ui): replace WebM export with OfflineAudioContext render + WAV/FLAC encoders

### `57887154` — 2026-12-04 — Aariya
feat(core): add pure WAV/FLAC encoders, mix layout planner and export format registry

### `2f4fa1b4` — 2026-12-04 — Aariya
docs: record KI-A12 AudioWorklet DSP

### `aa51fecc` — 2026-12-04 — Aariya
feat(ui): wire AudioWorklet DSP into playback and expose scheduleTransition

### `c11b9313` — 2026-12-04 — Aariya
feat(workers): replace pass-through processor with real DSP worklet

### `3edac4f4` — 2026-12-04 — Aariya
feat(core): add pure DSP functions (biquad, gain envelope, chop window)

### `927097e8` — 2026-12-04 — Aariya
docs: record KI-A11 IndexedDB persistence

### `0bc0dc42` — 2026-12-04 — Aariya
feat(ui): queue offline metadata sync with visible pending badge

### `fbff47ef` — 2026-12-04 — Aariya
feat(ui): hydrate library on load and re-attach FileSystemHandles

### `a5b99a05` — 2026-12-04 — Aariya
feat(ui): add IndexedDB storage adapter with hybrid source-of-truth

### `f8506442` — 2026-12-04 — Aariya
docs: record KI-A10 File QC and true-peak deviation

### `99e247ed` — 2026-12-04 — Aariya
feat(ui): surface File QC issues on the analyzed track

### `5aa29c1b` — 2026-12-04 — Aariya
feat(adapter): reject/flag hostile files with INVALID_ARGUMENT

### `4bc447aa` — 2026-12-04 — Aariya
feat(workers): add File QC - Essentia click/saturation/discontinuity + TS true-peak

### `2e02bbf8` — 2026-12-04 — Aariya
docs: record KI-A8/KI-A9 follow-ups

### `68fd9c52` — 2026-12-04 — Aariya
fix(ui): keep analyzed tracks selectable and mark mixability/energy as partial

### `978e2fc3` — 2026-12-04 — Aariya
docs: resolve KI-A2 (Essentia analysis in browser worker)

### `01364ed5` — 2026-12-04 — Aariya
feat(ui): sync real metadata after Essentia analysis succeeds

### `52e674cb` — 2026-12-04 — Aariya
feat(workers): replace mock engine with real Essentia.js BPM/key/energy

### `bfb1a656` — 2026-12-04 — Aariya
fix(build): resolve @otomix/core named exports for Vite

### `16f47575` — 2026-12-03 — Aariya
feat(ui): wire local file selection through ingestLocal and browser decode

### `d019e593` — 2026-12-03 — Aariya
feat(ingest): accept FLAC in UI selector; extend HandleLike for FSA

### `89d5ad45` — 2026-12-03 — Aariya
docs: record KI-A6 resolution commit

### `5020856d` — 2026-12-03 — Aariya
fix(ui): align client with metadata-only local-first contract

### `684d876e` — 2026-12-03 — Aariya
spike: compare lightweight browser audio analyzers

### `f9de9503` — 2026-12-03 — Aariya
docs(audit): mark KI-A7 resolved

### `4a68fdb9` — 2026-12-03 — Aariya
chore(gateway): add @types/cors for build

### `fd71bff7` — 2026-12-03 — Aariya
docs(audit): document intermittent beforeAll skips

### `a7ca284f` — 2026-12-03 — Aariya
docs(audit): append audit findings to KNOWN_ISSUES.md

### `48f4cddd` — 2026-12-03 — Aariya
chore(audit): defer P08 UI analysis work

### `2b25f43c` — 2026-12-03 — Aariya
chore(audit): add core typecheck script

### `63b1218f` — 2026-12-03 — Aariya
fix(ui): resolve MixPlanApp data loading and test sync

### `093f5f7f` — 2026-12-03 — Aariya
fix(audit): sync task data and resolve typecheck after P07/P08 backend refactor

### `a05ee49a` — 2026-12-03 — Aariya
fix(backend): persist real analysis values in ingest-metadata and expose browser-safe workers entry

### `c5173008` — 2026-12-03 — Aariya
chore(backend): audit P07/P08 route implementations and classify real vs mocked

### `635992e6` — 2026-12-03 — Aariya
chore: stable baseline before local-first refactor (DB fixed, Auth working)

### `bb951a4a` — 2026-11-29 — Aariya
chore: organize root directory and move docs to proper locations

### `0bf04bc6` — 2026-11-29 — Aariya
feat(P08): complete Phase 8 - MixPlan, UI & Redux Architecture

### `09153ada` — 2026-11-27 — Aariya
P08-T04-S02-M02: wire mixplan route with TrackRepository, tenant-prefixed idempotency, integration tests (10 pass)

### `a6a22b6d` — 2026-11-27 — Aariya
P08: sync 10 tasks to DONE, 2 to BLOCKED (OQ-09/24), remove 8 unreferenced .bak

### `4aff68cb` — 2026-11-26 — Aariya
feat(P08): implement Two-column selector UI (P08-T02)

### `9eac467e` — 2026-11-26 — Aariya
feat(P08): implement catalog endpoint and Redux library/queue/timeline slices

### `02b4fc75` — 2026-11-25 — Aariya
chore: resolve OQs, add UI bindings, and complete P06/P07 prerequisites

### `aae0fa47` — 2026-11-18 — Aariya
fix(book): test-stale no longer reverts green tiles (severity warn -> info)

### `73da8a9c` — 2026-11-18 — Aariya
chore(book): refresh evidence for P07-T02-S01-M04 + mark DONE in tasks.json

### `5afd651c` — 2026-11-18 — Aariya
feat(P07/P08/P11): resolve P08-T04-S01-M02, P08-T04-S02-M03, P11-T05-S01-M01, P07-REG-M02

### `8867e754` — 2026-11-18 — Aariya
chore(p08): start Phase 8 + commit pending infrastructure files

## خلاصه تغییرات بر اساس دسته

### فایل‌های جدید (مهم‌ترین‌ها)

- `.cline/agents/brainstormer.agent.md`
- `.cline/agents/context-architect.agent.md`
- `.cline/agents/expert-react-frontend-engineer.agent.md`
- `.cline/agents/gem-devops.agent.md`
- `.cline/agents/knowledge-graph-agent.agent.md`
- `.cline/agents/plan-executor.agent.md`
- `.cline/agents/plan-reviewer.agent.md`
- `.cline/agents/postgresql-dba.agent.md`
- `.cline/agents/pytest-agent.agent.md`
- `.cline/agents/readme-generator.agent.md`
- `.cline/agents/rug-orchestrator.agent.md`
- `.cline/agents/se-security-reviewer.agent.md`
- `.cline/skills/otomix-architecture/SKILL.md`
- `.cline/skills/otomix-database-postgresql/SKILL.md`
- `.cline/skills/otomix-dsp-audio/SKILL.md`
- `.cline/skills/otomix-frontend-react/SKILL.md`
- `.cline/skills/otomix-security-rbac/SKILL.md`
- `.cline/skills/otomix-testing-vitest/SKILL.md`
- `.github/agents/brainstormer.agent.md`
- `.github/agents/context-architect.agent.md`
- `.github/agents/expert-react-frontend-engineer.agent.md`
- `.github/agents/gem-devops.agent.md`
- `.github/agents/knowledge-graph-agent.agent.md`
- `.github/agents/plan-executor.agent.md`
- `.github/agents/plan-reviewer.agent.md`
- `.github/agents/postgresql-dba.agent.md`
- `.github/agents/pytest-agent.agent.md`
- `.github/agents/readme-generator.agent.md`
- `.github/agents/rug-orchestrator.agent.md`
- `.github/agents/se-security-reviewer.agent.md`
- `deploy/base/README.md`
- `deploy/secrets/README.md`
- `Docs/.Agents/Agent Handoff.md`
- `Docs/ArchitectureBook/_backup_20261114_161529/narratives/ch0-intro.md`
- `Docs/ArchitectureBook/_backup_20261114_161529/narratives/ch1-system-map.md`
- `Docs/ArchitectureBook/_backup_20261114_161529/narratives/P01/README.md`
- `Docs/ArchitectureBook/_backup_20261114_161529/narratives/P02/README.md`
- `Docs/ArchitectureBook/_backup_20261114_161529/narratives/P03/README.md`
- `Docs/ArchitectureBook/_backup_20261114_161529/narratives/P04/README.md`
- `Docs/ArchitectureBook/_backup_20261114_161529/narratives/P05/README.md`
- `Docs/ArchitectureBook/_backup_20261114_161529/narratives/P06/README.md`
- `Docs/ArchitectureBook/_backup_20261114_161529/narratives/P07/README.md`
- `Docs/ArchitectureBook/_backup_20261114_161529/narratives/P08/README.md`
- `Docs/ArchitectureBook/_backup_20261114_161529/narratives/P09/README.md`
- `Docs/ArchitectureBook/_backup_20261114_161529/narratives/P10/README.md`
- `Docs/ArchitectureBook/_backup_20261114_161529/narratives/P11/README.md`
- `Docs/ArchitectureBook/_backup_20261114_161529/narratives_fa/ch0-intro.md`
- `Docs/ArchitectureBook/_backup_20261114_161529/narratives_fa/ch1-system-map.md`
- `Docs/ArchitectureBook/_backup_20261114_161529/narratives_fa/P01/README.md`
- `Docs/ArchitectureBook/_backup_20261114_161529/narratives_fa/P02/README.md`

## وضعیت فعلی (آخرین کامیت‌ها)

- `5339cc55` (2026-12-11): feat: increase file size limit to 100MB and skip oversized files
- `317625cb` (2026-12-11): feat: persistent library clearing and smart re-add logic with hash lookup
- `93a153e6` (2026-12-11): feat(ui): implement source validation, timestamped exports, telemetry, and clean startup
- `8cd8f132` (2026-12-11): feat: add Clear Local Library button and fix start-all.ps1 environment setup
- `5cd0aa6a` (2026-12-11): chore: untrack temporary diagnostic files and update .gitignore
- `4fe5c78c` (2026-12-11): feat(ui): complete TASK-010 to TASK-015 (Fast-to-Deep orchestration, atomic persistence, and E2E smoke tests)
- `94e33404` (2026-12-05): feat: implement two-stage analysis (fast + deep) and wire to UI
- `b95e6b4e` (2026-12-05): perf: add upload queue with max 2 concurrent workers and memory cleanup
- `7011f856` (2026-12-05): perf: optimize analysis speed with 22kHz downsampling and 60s window
- `c1c78fb4` (2026-12-04): fix: resolve Vite alias conflict for @otomix/workers in dsp-chain.ts

