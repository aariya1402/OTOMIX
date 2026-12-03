---
name: otomix-architecture
description: Use when you need to understand OTOMIX platform architecture, 11-phase micro-task plan, monorepo structure, package conventions, or phase boundaries before making code changes.
---

# OTOMIX Architecture Skill

Use this skill when working on OTO Mix platform code, understanding phase boundaries, or navigating the monorepo.

## Project Overview

OTO Mix (OTOMIX) is a DJ/music mixing platform built on a shared Core Command Center. The codebase is a pnpm monorepo with 11 implementation phases (P01-P11).

## Monorepo Structure

```
packages/
  core/           - Core engine: grid, timing, resilience, telemetry, types, constants
  access/         - Access control, auth, RBAC constants
  adapter/        - Abstract API Adapter for feature extraction
  gateway/        - Domain Gateway (REST), idempotency, status mapping
  workers/        - WASM Web Workers for audio analysis
  ui/             - React/Redux frontend (MixPlan, catalog, waveform)
  db/             - PostgreSQL migrations, RLS, withTenant, receiver dedup
  proto/          - Protobuf contracts (otodsp.core.v1)
  contracts/      - JSON Schema (Feature Registry v1.2), SemVer gate
```

## 11 Phases

| Phase | Name | Focus |
|-------|------|-------|
| P01 | Foundation & Shared Contracts | Repo, constants, types, Protobuf, DB foundation, idempotency, resilience, telemetry |
| P02 | Beat-Index Engine & Absolute Locked Grid | t(i) mapping, drift, anchor sync, variable BPM, zero-RAM arithmetic |
| P03 | Dual Grid & Runtime Observer | Attack/Body grids, phase offset, realignment, Runtime Observer, transition planner |
| P04 | DSP Port & Real-Time Safety | Tempo glide, chopping engine, real-time contract, EQ-Mastering-Exports port |
| P05 | Feature Extraction & Analysis Pipeline | Abstract API Adapter, feature computation, vocal map, pipeline persistence |
| P06 | Security, RBAC & Tenant Isolation | JWT, scoped RBAC, tier grants, tenant isolation, browser hardening, secrets |
| P07 | Local Ingestion & Hostile-File Handling | Format detection, size limits, sandboxed decoding, de-dup, ingest endpoint |
| P08 | MixPlan, UI & Redux Architecture | Catalog endpoint, React/Redux UI, two-column selector, MixPlan generator |
| P09 | XML Export & Set Shop | Set persistence, XML export (Rekordbox, Traktor, VirtualDJ, Serato), Set Shop |
| P10 | Observability, Deployment & DR | Metrics, tracing, logging, K8s Blue/Green, LaunchDarkly, DR |
| P11 | Hardening, Determinism Proof & Acceptance | Determinism matrix, zero-RAM proof, DSP quality, load tests, acceptance run |

## Key Conventions

- **TypeScript strict mode** across all packages
- **Vitest** for testing (90% branch coverage for core, 100% for access)
- **pnpm** workspace with `pnpm -r build` and `pnpm -r test`
- **Protobuf** contracts in `proto/core/v1/core.proto`
- **Feature Registry** schema v1.2 in `packages/contracts/schemas/`
- **RLS** on all tenant-carrying tables via `withTenant(tx, tenantId)`
- **Idempotency-Key** (UUIDv4) required on POST/PUT/PATCH/DELETE
- **Retry**: max 3 retries, base 200ms, multiplier 2, full jitter, 5s cap
- **Degraded mode**: standard crossfade without micro-chopping on pool exhaustion

## Clineignore

Audio files (MP3, WAV, FLAC, etc.), node_modules, dist, coverage, .env, .git are ignored by Cline.

## When to Use

- Before starting any implementation task
- When you need to understand which package a file belongs to
- When checking phase dependencies or entry criteria
- When verifying code conventions match the project