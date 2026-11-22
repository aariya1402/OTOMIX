# OTOMIX Real Audio Validation & Diagnostic Audit

**Audit date:** 2026-11-22 19:48:15 +03:30  
**Git HEAD:** `dc2a81b65b53`  
**Branch:** `P08-start`  
**Node.js:** `v24.20.0`  
**pnpm:** `12.15.0`  
**Platform:** Windows x64  
**Independent decoder:** bundled `ffmpeg-static` / FFmpeg binary  
**Repository state before audit:** clean except a pre-existing modification in `Docs/OtoMix Todo-Plan/OTOMIX_Audit_Report.md`

## 1. Executive Assessment

**Final assessment: NOT READY for production audio analysis or export.**

OTOMIX's ingestion and MP3 decode pipeline accepted all six real tracks and produced 44.1 kHz mono/stereo PCM without exceptions. Independent FFmpeg decoding also succeeded for all six files. This proves that input handling and basic decode integrity are operational.

It does **not** prove real audio analysis:

- The isolated analysis worker returned fixed values of `BPM 120`, `key_temperley 8`, and `onset_rate 4.5` regardless of the real PCM supplied.
- Ingest/database feature rows still contain fixed BPM `120`, key `1A`, and `placeholder` status.
- Structure detection always returns empty arrays.
- Realignment is a configuration-derived stub, not measured grid realignment.
- MP3 and FLAC export return 100-byte dummy arrays with fake sync bytes.
- The real-time worklet still uses placeholder transition logic.

## 2. Test Counts

| Status | Count |
|---|---:|
| PASS | 14 |
| FAIL | 5 |
| PARTIAL | 2 |
| UNVERIFIED | 1 |

### Focused implementation suite

- `6` test files passed.
- `28` tests passed.
- Covered decoder, isolated worker, encoder, structure, realignment, and transition paths.

## 3. Test Environment

The following real files were used directly. No synthetic audio was substituted.

| File | Size | FFmpeg duration | Stream | OTOMIX duration | OTOMIX sample rate | OTOMIX mono samples | OTOMIX peak | OTOMIX RMS | Status |
|---|---:|---:|---|---:|---:|---:|---:|---:|---|
| `Agustin Pietrocola - Another Galaxy.mp3` | 16,635,392 bytes | 00:06:52.73 | mp3, 44100 Hz, stereo, 320 kb/s | 412.684444 s | 44100 Hz | 18,199,384 | 0.997288 | 0.277116 | PASS |
| `Alex Swank - Hope.mp3` | 7,372,046 bytes | 00:03:00.04 | mp3, 44100 Hz, stereo, 320 kb/s | 180.000000 s | 44100 Hz | 7,938,000 | 0.983074 | 0.320945 | PASS |
| `Cook   Stans - World Switch.mp3` | 7,971,582 bytes | 00:03:15.16 | mp3, 44100 Hz, stereo, 320 kb/s | 195.121156 s | 44100 Hz | 8,604,843 | 0.922189 | 0.298028 | PASS |
| `Dj Meoz - Midnight Musing.mp3` | 9,645,012 bytes | 00:03:58.13 | mp3, 44100 Hz, stereo, 320 kb/s | 238.099909 s | 44100 Hz | 10,500,206 | 1.040828 | 0.266326 | FAIL (PCM over-unity) |
| `Haft - Magenta (Kebin Van Reeken   Integral Bread Remix).mp3` | 11,816,834 bytes | 00:04:51.03 | mp3, 44100 Hz, stereo, 320 kb/s | 291.000000 s | 44100 Hz | 12,833,100 | 0.997763 | 0.322914 | PASS |
| `Juan Deminicis - Oscillations.mp3` | 18,979,948 bytes | 00:07:50.05 | mp3, 44100 Hz, stereo, 320 kb/s | 470.000000 s | 44100 Hz | 20,727,000 | 1.053077 | 0.317834 | FAIL (PCM over-unity) |

## 4. Independent and OTOMIX Decode Results

### Independent FFmpeg pass

All six files returned exit code `0`, produced decodable audio streams, and completed a full `-f null -` decode pass.

- Independent decode durations matched OTOMIX durations within 30-46 ms for the measured tracks.
- Small differences are consistent with MP3 frame/sample rounding and independent duration reporting; exact sample/frame alignment was not independently proved byte-for-byte.

### OTOMIX `decodeAll` pass

All six calls returned `{ ok: true }` with:

- target sample rate `44100 Hz`;
- mono PCM;
- stereo channels returned as two channels;
- nonempty output;
- unique SHA-256 values for all files;
- no decode exceptions.

OTOMIX timings ranged from `367 ms` to `991 ms` for the tested MP3 files.

| File | Independent FFmpeg elapsed | OTOMIX decode elapsed | SHA-256 |
|---|---:|---:|---|
| `Agustin Pietrocola - Another Galaxy.mp3` | 1293 ms | 896 ms | `8e952156288f21741597a9c3ef1328b91257edee7482e869094cb790f2133f34` |
| `Alex Swank - Hope.mp3` | 244 ms | 367 ms | `9b1739109439ded6b75e8d4a7e8d6ecb8c7e028283871e370a347a63715ec337` |
| `Cook   Stans - World Switch.mp3` | 264 ms | 417 ms | `a4c115731f0068162f581a1840633818925de5cb3d5c4d05267669d6040cd565` |
| `Dj Meoz - Midnight Musing.mp3` | 315 ms | 482 ms | `7803e27bb43689ef4def582527a3f3a15b6c3bb3a1422763fff4a4652e60a18a` |
| `Haft - Magenta (Kebin Van Reeken   Integral Bread Remix).mp3` | 375 ms | 605 ms | `a516ebec9655eb4c5c3247c5488cb171d35471f612063cef5cdd83bfe68af75a` |
| `Juan Deminicis - Oscillations.mp3` | 584 ms | 991 ms | `441cfaf95ad86e8d6cb28f4fca21787cae9bcf77becd051e805b070117f715a4` |

## 5. Actual Worker and Analysis Validation

A real 10-second slice of `Alex Swank - Hope.mp3` was decoded, converted to 441,000 samples of Float32 PCM, and sent to `EngineClient` and `engine-isolated.ts`.

Observed response:

```json
{
  "status": "success",
  "features": {
    "bpm": 120,
    "key_temperley": 8,
    "onset_rate": 4.5,
    "received_length": 441000,
    "received_channels": 1,
    "received_bytes": 1764000
  }
}
```

The worker only proves that it transported and accepted actual PCM bytes. Its BPM/key/onset values do not vary with input data and are hardcoded.

## 6. Export Validation

A real 10-second PCM slice was passed to `ExportEncoder`.

| Format | Observed result | Verification |
|---|---|---|
| WAV | 882,044 bytes, valid RIFF/WAVE, 44,100 Hz, mono | PASS; real PCM-based output with RMS `0.107058` |
| MP3 | 100 bytes, first byte `0xFF`, remaining first bytes zero | FAIL; dummy/stub output |
| FLAC | 100 bytes, first byte `0xFF`, remaining first bytes zero | FAIL; dummy/stub output |

## 7. Structure, Grid and Transition Validation

- `detectStructure()` with real PCM-shaped input returned all section arrays empty.
- `resolveRealignmentStrategy()` returned `16 bars / 64 beats` because configuration/default resolution supplied the values. No input-derived realignment measurement was performed.
- `planTransition()` on synthesized grid parameters returned `RUNG_NONE`, `mappedBpm: 120`, `tOutSeconds: 148`, and `outBeatIndex: 297`. It did not demonstrate real analysis or synchronization against any pair of decoded tracks.
- A kick-less fallback is implemented as `RUNG_STATIC_120_GRID`, which is explicitly a static BPM fallback.
- `OtomixWorkletProcessor` contains placeholder logic and passes input directly through in transition and non-transition branches.

## 8. Defect Registry

### AUDIO-001 — Isolated analysis engine returns fixed music features

- **Severity:** CRITICAL
- **Subsystem:** Analysis worker / feature extraction
- **File:** `packages/workers/src/engine-isolated.ts`
- **Symbol:** worker message handler
- **Location:** lines 31-49
- **Observed Behavior:** With a real 10-second PCM slice, the worker returned `bpm=120`, `key_temperley=8`, `onset_rate=4.5`.
- **Expected Behavior:** BPM, key and onset values derived from actual PCM, or an explicit unimplemented/error status.
- **Evidence:** Real audio worker execution above. `received_bytes=1764000` proves PCM transport, while feature values remain static.
- **Root Cause:** Confirmed mock implementation; comments and code explicitly describe a stand-in for Essentia/Librosa.
- **Reproduction:** Decode `Alex Swank - Hope.mp3` with `decodeAll`, send a real PCM base64 slice to `EngineClient.runAnalysis`, inspect the response.
- **Suggested Microtask:** Replace the mock with a reviewed real Essentia/Librosa analysis adapter and remove fixed feature values.
- **Dependencies:** PCM normalization, extraction contract, real BPM/key/onset algorithms.

### AUDIO-002 — Ingest commits hardcoded feature placeholders

- **Severity:** CRITICAL
- **Subsystem:** Ingestion / database feature persistence
- **Files:**
  - `packages/gateway/src/routes/ingest-local.ts`, lines 250-261
  - `packages/gateway/src/ingest/commit.ts`, lines 47-58
- **Symbol:** ingest feature insert
- **Observed Behavior:** New tracks receive fixed `bpm=120`, `camelot_key=1A`, zero energy, straight groove and `analysis_status=placeholder`.
- **Expected Behavior:** Persist features only after genuine, versioned analysis succeeds; if not ready, persist explicit pending/error status without fabricated musical values.
- **Evidence:** Literal fixed SQL values in both insertion paths.
- **Root Cause:** Confirmed placeholder persistence implementation.
- **Reproduction:** Insert a real track through the local ingest route and inspect the `features` row.
- **Suggested Microtask:** Remove fixed feature insertion and implement a real pending/enrichment state contract.
- **Dependencies:** AUDIO-001.

### AUDIO-003 — Enrichment fallback silently fabricates analysis

- **Severity:** HIGH
- **Subsystem:** Enrichment / adapter fallback
- **File:** `packages/gateway/src/enrichment-consumer.ts`, lines 102-111
- **Symbol:** enrichment consumer `rawFeatures` fallback
- **Observed Behavior:** Missing engine BPM defaults to `120`; missing key defaults to `1A`; missing energy and mixability default to `0`.
- **Expected Behavior:** Missing or invalid analysis fields must be rejected or marked unavailable, not silently converted to plausible values.
- **Evidence:** Literal fallback expressions in production enrichment code.
- **Root Cause:** Confirmed fallback behavior.
- **Reproduction:** Let enrichment receive a raw feature object omitting BPM/key/energy and inspect persisted fields.
- **Suggested Microtask:** Replace defaults with explicit unavailable/error semantics and add source/quality metadata.
- **Dependencies:** AUDIO-001.

### AUDIO-004 — MP3 export is fabricated

- **Severity:** CRITICAL
- **Subsystem:** Offline export encoder
- **File:** `packages/core/src/dsp/encoder.ts`, lines 21-27
- **Symbol:** `ExportEncoder.encode`
- **Observed Behavior:** MP3 output is a 100-byte array beginning with `0xFF`; no encoded MP3 audio exists.
- **Expected Behavior:** A valid MP3 frame/container encoding the supplied PCM with correct duration and sample rate.
- **Evidence:** Real encoder execution plus DataView/byte inspection; 100 dummy bytes; source comment labels MP3 as P09 stub.
- **Root Cause:** Confirmed placeholder implementation.
- **Reproduction:** Run `ExportEncoder.encode(realPcm, 'mp3', 44100)` and inspect/file-analyze the result.
- **Suggested Microtask:** Integrate a real MP3 encoder and add independent FFmpeg decode/playback verification.
- **Dependencies:** Real DSP pipeline/export contract.

### AUDIO-005 — FLAC export is fabricated

- **Severity:** CRITICAL
- **Subsystem:** Offline export encoder
- **File:** `packages/core/src/dsp/encoder.ts`, lines 21-27
- **Symbol:** `ExportEncoder.encode`
- **Observed Behavior:** FLAC output is a 100-byte array beginning with `0xFF`; no valid FLAC stream exists.
- **Expected Behavior:** A valid FLAC stream preserving real PCM and metadata.
- **Evidence:** Real encoder execution and source comment labels FLAC as P09 stub.
- **Root Cause:** Confirmed placeholder implementation.
- **Reproduction:** Run `ExportEncoder.encode(realPcm, 'flac', 44100)` and inspect with FFmpeg.
- **Suggested Microtask:** Integrate a real FLAC encoder and add independent format validation.
- **Dependencies:** Real DSP pipeline/export contract.

### AUDIO-006 — Track structure detection always empty

- **Severity:** HIGH
- **Subsystem:** Structure analysis
- **File:** `packages/core/src/features/structure.ts`, lines 35-43
- **Symbol:** `detectStructure`
- **Observed Behavior:** Any input, including real PCM-shaped data, returns empty intro/outro/verse/chorus/drop/break/bridge/buildup arrays.
- **Expected Behavior:** Beat-indexed structure sections derived from the input.
- **Evidence:** Direct execution and source comment explicitly identifying the function as a stub.
- **Root Cause:** Confirmed unimplemented algorithm.
- **Reproduction:** Call `detectStructure(realPcm)` and inspect each section array.
- **Suggested Microtask:** Implement structure analysis or expose explicit `UNIMPLEMENTED` status and prevent downstream structural cue claims.
- **Dependencies:** Real BPM/grid and feature extraction.

### AUDIO-007 — Realignment strategy is configuration-derived stub

- **Severity:** HIGH
- **Subsystem:** Grid realignment
- **File:** `packages/core/src/grid/realign-strategy.ts`, lines 12-19
- **Symbol:** `resolveRealignmentStrategy`
- **Observed Behavior:** Function returns configured/default `windowBars/windowBeats` and ignores `_deltaQuanta`.
- **Expected Behavior:** Resolve strategy using real measured grid drift and transition state.
- **Evidence:** Direct execution; source comment is explicit about P11 TODO and `_deltaQuanta` is unused.
- **Root Cause:** Confirmed stub.
- **Reproduction:** Call the function with different `_deltaQuanta` values and observe no output change.
- **Suggested Microtask:** Implement measured drift realignment and preserve a fallback policy only when analysis confidence is insufficient.
- **Dependencies:** AUDIO-001; beat/grid analysis.

### AUDIO-008 — Real-time worklet contains placeholder transition behavior

- **Severity:** HIGH
- **Subsystem:** DSP / real-time transition
- **File:** `packages/core/src/dsp/worklet-skeleton.ts`, lines 23-49
- **Symbol:** `OtomixWorkletProcessor.process`
- **Observed Behavior:** Both transition branches copy input directly to output; transitionStartBeat is placeholder logic.
- **Expected Behavior:** Genuine beat-synchronized chopping/crossfade/DSP behavior.
- **Evidence:** Source and focused implementation inspection.
- **Root Cause:** Confirmed mock/skeleton implementation.
- **Reproduction:** Instantiate processor and send real input with a transition window.
- **Suggested Microtask:** Replace skeleton with tested DSP transition implementation and independently verify output beats/duration.
- **Dependencies:** REAL BPM/grid, DSP mixer.

### AUDIO-009 — Decoded mono PCM may exceed normalized unit range

- **Severity:** MEDIUM
- **Subsystem:** PCM normalization / MP3 decoder
- **Files:**
  - `packages/core/src/audio/normalize.ts`, lines 55-63
  - `packages/workers/src/decode.ts`, lines 216-244
- **Symbol:** `normalizeChannels` / `decodeAll`
- **Observed Behavior:** Real MP3s by `Dj Meoz` and `Juan Deminicis` produced measured peaks `1.040828` and `1.053077`.
- **Expected Behavior:** Floating PCM is generally kept in `[-1,1]`, or over-range is explicitly normalized/clipped before DSP/export.
- **Evidence:** Independent OTOMIX decode measurements above.
- **Root Cause:** Suspected decoder over-range combined with no final clamp in `downmixToMono`/normalization. Confirmed there is no clamp in the normalization path.
- **Reproduction:** Decode the named files and inspect maximum absolute sample of `decoded.value.pcm`.
- **Suggested Microtask:** Add explicit normalization/clipping policy and tests for peak > 1.0.
- **Dependencies:** Export/DSP validation.

### AUDIO-010 — Static-grid fallback is explicit in transition planner

- **Severity:** HIGH
- **Subsystem:** Transition planning
- **File:** `packages/core/src/transition/planner.ts`, lines 36-73
- **Symbol:** `planTransition` / `planSafetyNetCrossfade`
- **Observed Behavior:** Incoming tracks without kick use `RUNG_STATIC_120_GRID` and unknown/error conditions fall back to a four-bar 120 BPM crossfade.
- **Expected Behavior:** Static safety fallback may exist but must not be reported as real synchronization or musically aligned output.
- **Evidence:** Direct source and planner execution.
- **Root Cause:** Confirmed fallback design.
- **Reproduction:** Call planner with `incoming.hasKick=false`, then call it with invalid BPM/duration values.
- **Suggested Microtask:** Add explicit degraded/fallback status to API/UI and require no false real-grid synchronization claim.
- **Dependencies:** Beat/kick analysis and UI protocol.

## 9. Additional Observations

- `package.json` has a duplicate `module` key in `tsconfig.json`: `ESNext` followed by `NodeNext`. TypeScript accepted the effective latter key, but the configuration is ambiguous and should be corrected.
- The prior full-suite audit reported stale tracker metadata and 16 db lint findings. These were not changed during this real-audio audit.
- The repository worktree has a pre-existing modification; no production or test source was edited.
- No live database or object-storage stack was required or assumed for these real PCM and worker checks. Database placeholders are confirmed by source, not live database execution.

## 10. Reproducibility

### Independent decode

```powershell
$ffmpeg = 'C:\Oto Dj - Oto Mix\Oto Mix\node_modules\.pnpm\ffmpeg-static@5.3.0_supports-color@11.0.0\node_modules\ffmpeg-static\ffmpeg.exe'
Get-ChildItem 'C:\Oto Dj - Oto Mix\Oto Mix\MP3' -Filter '*.mp3' | ForEach-Object {
  & $ffmpeg -hide_banner -i $_.FullName -f null -
}
```

### OTOMIX decoder

```powershell
pnpm exec tsx -e "import fs from 'node:fs'; import path from 'node:path'; import { decodeAll } from './packages/workers/src/decode.ts'; void (async()=>{ const dir='C:\\Oto Dj - Oto Mix\\Oto Mix\\MP3'; for(const name of fs.readdirSync(dir).filter(n=>n.toLowerCase().endsWith('.mp3'))){ const b=new Uint8Array(fs.readFileSync(path.join(dir,name))); console.log(name, await decodeAll(b,'mp3','audit','audit')); } })();"
```

### Focused tests

```powershell
pnpm exec vitest run packages/workers/test/decode.spec.ts packages/adapter/test/engine-isolation.spec.ts packages/core/test/dsp-encoder.spec.ts packages/core/test/features.structure.spec.ts packages/core/test/grid.realign-strategy.spec.ts packages/core/test/transition.static120.spec.ts packages/core/test/transition.safety.spec.ts
```

## 11. Prioritized Microtasks

1. `AUDIO-001` — Replace isolated mock engine with real Essentia/Librosa-derived features.
2. `AUDIO-002` — Remove hardcoded ingest feature rows and implement pending/error states.
3. `AUDIO-004` — Implement real MP3 encoding.
4. `AUDIO-005` — Implement real FLAC encoding.
5. `AUDIO-009` — Clamp/normalize PCM and add over-unity regression tests.
6. `AUDIO-006` — Implement structure detection or return explicit unavailable status.
7. `AUDIO-007` + `AUDIO-010` — Implement real grid realignment and degrade fallback labeling.
8. `AUDIO-003` — Remove silent enrichment fallback values.
9. `AUDIO-008` — Replace worklet placeholder with genuine transition DSP.

## 12. Verified vs. Not Verified

### Verified against real audio

- File discovery and independent format parsing.
- FFmpeg full decode of all six MP3 files.
- OTOMIX MP3 decode success for all six files.
- PCM presence and non-silent RMS/peak measurements.
- 44.1 kHz mono normalization and stereo channel preservation.
- SHA-256 generation.
- Real PCM transport through the isolated worker.
- WAV encoding validity and independent header inspection.
- Reproducible hardcoded worker features.
- Reproducible dummy MP3/FLAC export bytes.
- Structure, realignment and transition stub behavior in source/direct execution.

### Not verified

- Live database ingestion end-to-end with authentication and PostgreSQL.
- Real BPM detection accuracy.
- Real musical key detection accuracy.
- Beat positions and grid alignment.
- Mixability/compatibility derived from music features.
- Real transition point quality.
- MP3 and FLAC playback.
- Audio synchronization between two real tracks.
- Real-time worker DSP rendering.
- Live memory/resource/timeout behavior under the complete production ingestion workflow.

## 13. Final Verdict

OTOMIX is operational as a real-file ingestion and PCM transport prototype, and its WAV export path produces structurally valid PCM/WAV output. However, the central analysis engine is still a mock, database feature records are placeholders, structure and realignment are incomplete, MP3/FLAC export is fabricated, and real-time DSP is a skeleton.

`NOT READY` for production-level music analysis or export. It should remain explicitly marked as prototype/mock-only until AUDIO-001 through AUDIO-008 are implemented and independently revalidated with the real six-track set.
