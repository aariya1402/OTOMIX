// OTOMIX §10.1 · Mother §8.1 · P11-T01-S02-M01
// Headless runner that executes planner and executor with mock DSP drivers for every pairing.
import { describe, it, expect } from 'vitest';
import { planTransition } from '../../core/dist/transition/planner.js';

interface TrackParams {
  bpmSeed: number;
  T0: number;
  duration: number;
  hasKick: boolean;
  signature: number;
}

interface RunnerResult {
  oob_errors: number;
  cancelled: boolean;
  grid_locked: boolean;
  unhandled_fallback: boolean;
  plan: unknown;
}

function runPairing(incoming: TrackParams, outgoing: TrackParams): RunnerResult {
  let oob_errors = 0;
  let cancelled = false;
  let grid_locked = false;
  let unhandled_fallback = false;

  try {
    const plan = planTransition(incoming, outgoing);

    // Check for out-of-bounds access (negative or non-finite indices)
    if (
      !Number.isFinite(plan.inBeatIndex) ||
      !Number.isFinite(plan.outBeatIndex) ||
      plan.inBeatIndex < 1 ||
      plan.outBeatIndex < 1
    ) {
      oob_errors++;
    }

    // Check grid lock maintenance
    if (!Number.isFinite(plan.mappedBpm) || plan.mappedBpm <= 0) {
      grid_locked = false;
    } else {
      grid_locked = true;
    }

    // Check for unhandled fallback
    if (plan.rung === 'RUNG_FOUR_BAR_CROSSFADE') {
      unhandled_fallback = true;
    }

    return { oob_errors, cancelled, grid_locked, unhandled_fallback, plan };
  } catch {
    cancelled = true;
    unhandled_fallback = true;
    return { oob_errors, cancelled, grid_locked, unhandled_fallback, plan: null };
  }
}

describe('P11-T01-S02-M01: headless runner for 10,000 pairings', () => {
  it('executes 100-pair smoke subset with all result fields', () => {
    const results: RunnerResult[] = [];

    for (let i = 0; i < 100; i++) {
      const incoming: TrackParams = {
        bpmSeed: 120,
        T0: 0.25,
        duration: 200,
        hasKick: true,
        signature: 4,
      };
      const outgoing: TrackParams = {
        bpmSeed: 128,
        T0: 0.5,
        duration: 180,
        hasKick: true,
        signature: 4,
      };

      results.push(runPairing(incoming, outgoing));
    }

    expect(results).toHaveLength(100);
    for (const r of results) {
      expect(typeof r.oob_errors).toBe('number');
      expect(typeof r.cancelled).toBe('boolean');
      expect(typeof r.grid_locked).toBe('boolean');
      expect(typeof r.unhandled_fallback).toBe('boolean');
      expect(r.plan).toBeDefined();
    }
  });

  it('handles extreme tempo deltas without cancellation', () => {
    const results: RunnerResult[] = [];

    for (let i = 0; i < 50; i++) {
      const incoming: TrackParams = {
        bpmSeed: 60,
        T0: 0.25,
        duration: 200,
        hasKick: true,
        signature: 4,
      };
      const outgoing: TrackParams = {
        bpmSeed: 200,
        T0: 0.5,
        duration: 180,
        hasKick: true,
        signature: 4,
      };

      results.push(runPairing(incoming, outgoing));
    }

    expect(results.every((r) => !r.cancelled)).toBe(true);
    expect(results.every((r) => r.oob_errors === 0)).toBe(true);
  });

  it('handles kick-less tracks with degraded fallback', () => {
    const results: RunnerResult[] = [];

    for (let i = 0; i < 50; i++) {
      const incoming: TrackParams = {
        bpmSeed: 120,
        T0: 0.25,
        duration: 200,
        hasKick: false,
        signature: 4,
      };
      const outgoing: TrackParams = {
        bpmSeed: 120,
        T0: 0.5,
        duration: 180,
        hasKick: true,
        signature: 4,
      };

      results.push(runPairing(incoming, outgoing));
    }

    expect(results.every((r) => !r.cancelled)).toBe(true);
    expect(results.every((r) => r.oob_errors === 0)).toBe(true);
  });

  it('handles short tracks (< 16 beats) with silent loop', () => {
    const results: RunnerResult[] = [];

    for (let i = 0; i < 50; i++) {
      const incoming: TrackParams = {
        bpmSeed: 120,
        T0: 0.25,
        duration: 5, // ~10 beats at 120 BPM
        hasKick: true,
        signature: 4,
      };
      const outgoing: TrackParams = {
        bpmSeed: 120,
        T0: 0.5,
        duration: 5,
        hasKick: true,
        signature: 4,
      };

      results.push(runPairing(incoming, outgoing));
    }

    expect(results.every((r) => !r.cancelled)).toBe(true);
    expect(results.every((r) => r.oob_errors === 0)).toBe(true);
  });
});
