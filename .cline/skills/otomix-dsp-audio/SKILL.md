---
name: otomix-dsp-audio
description: Use when working on DSP port, real-time audio callback, tempo glide, transition chopping, EQ/compression/limiting, or Web Audio API code in the OTOMIX platform.
---

# OTOMIX DSP & Audio Skill

Use this skill when working on DSP port, real-time audio callback, tempo glide, transition chopping, EQ/compression/limiting, or Web Audio API code.

## Real-Time Safety Contract (Critical)

**Never** inside the audio callback (`AudioWorkletProcessor.process`):
- No locks, no heap allocation, no syscalls or file/log I/O
- No unbounded work
- Everything pre-allocated at preparation time (grid-state structs, Float32Array slice buffers, smoothing state, ring buffers)

**Required:**
- Flush-to-zero / denormals-are-zero on audio thread
- Lock-free parameter passing via SharedArrayBuffer SPSC ring buffers or atomics
- Per-sample one-pole smoothing for zipper-free parameters (EQ gains, limiter threshold)
- `crossfadeMs` and `chopGrid` changes take effect only at next slice boundary

## DSP Port Signal Chain (Stage Order)

1. Input gain / inter-track normalization (from `loudness_ebu128`) — Gain stage
2. Three-band EQ and filtering — Cascaded IIR biquads (minimum-phase)
3. Multi-band compression — Band-split biquads + detector/gain-computer per band
4. Dynamic limiter — Look-ahead peak limiter, 4x oversampled
5. Export encoding — MP3/WAV/FLAC (terminal stage, outside real-time callback)

## Tempo Glide

- `BPM_target = (BPM_out + BPM_in) / 2` (arithmetic mean)
- Linear ramp duration matches transition window duration
- Max ±8% playbackRate bounds (±1 semitone)
- Beyond ±8% → secondary WASM pitch-shifting node
- Half-time/double-time: halve or double incoming BPM_in mapping

## Transition Window Chopping Engine

- WSOLA removed from primary engine
- Localized audio buffer chopping within 16-bar transition window
- `Float32Array` buffers only
- Zero-click crossfade: `F_fade = 0.5 × (1 + cos(π · t / crossfadeMs))`
- `crossfadeMs ≤ (60 / BPM × chopGrid_fraction / 4)`
- `chopGrid ∈ {1/8, 1/16, 1/32}`
- Load shedding: widen chopGrid from 1/32 to 1/8 under high load

## Runtime Observer

- Async background thread, loop cycle well under 1 ms
- Drift compensation: if drift > 4 ms, micro-scale playbackRate (±0.5%/s, range [0.98, 1.02])
- Buffer degradation: 2048 → 4096 samples when frame processing > 10 ms
- Post-transition realignment: logarithmic shift over 16-bar window, pitch shift < 0.05 semitones

## Latency Budget

| Item | Value |
|------|-------|
| DSP port latency | <10 ms (1024-sample buffer at 44.1 kHz) |
| Observer loop cycle | well under 1 ms |
| Drift threshold | 4 ms |
| Scheduler lookahead | 50 ms, accuracy ±2 ms |
| Grid drift bound | ±0.05 s |
| WASM feature extraction | <2500 ms |

## When to Use

- Working on DSP port interface or mock drivers
- Implementing EQ, multi-band compression, limiter
- Tempo glide automation
- Transition chopping engine
- Real-time safety audit
- Web Audio AudioWorkletProcessor code