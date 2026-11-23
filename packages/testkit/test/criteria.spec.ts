// OTOMIX §10.1 · §10.7 · Mother §8.1 · P11-T01-S02-M02
// Evaluate pass criteria: 0% out-of-bounds errors, 0% cancellations,
// 100% grid-lock maintenance and zero unhandled-exception fallbacks.
import { describe, it, expect } from 'vitest';

interface RunnerResult {
  oob_errors: number;
  cancelled: boolean;
  grid_locked: boolean;
  unhandled_fallback: boolean;
}

interface CriteriaEvaluation {
  passed: boolean;
  oobRate: number;
  cancelRate: number;
  gridLockRate: number;
  fallbackRate: number;
}

function evaluateCriteria(results: RunnerResult[]): CriteriaEvaluation {
  const total = results.length;
  const oobCount = results.filter((r) => r.oob_errors > 0).length;
  const cancelCount = results.filter((r) => r.cancelled).length;
  const gridLockCount = results.filter((r) => r.grid_locked).length;
  const fallbackCount = results.filter((r) => r.unhandled_fallback).length;

  const oobRate = oobCount / total;
  const cancelRate = cancelCount / total;
  const gridLockRate = gridLockCount / total;
  const fallbackRate = fallbackCount / total;

  const passed =
    oobRate === 0 && cancelRate === 0 && gridLockRate === 1 && fallbackRate === 0;

  return { passed, oobRate, cancelRate, gridLockRate, fallbackRate };
}

describe('P11-T01-S02-M02: pass criteria evaluation', () => {
  it('passes for clean result set', () => {
    const results: RunnerResult[] = [];
    for (let i = 0; i < 100; i++) {
      results.push({ oob_errors: 0, cancelled: false, grid_locked: true, unhandled_fallback: false });
    }

    const evalResult = evaluateCriteria(results);
    expect(evalResult.passed).toBe(true);
    expect(evalResult.oobRate).toBe(0);
    expect(evalResult.cancelRate).toBe(0);
    expect(evalResult.gridLockRate).toBe(1);
    expect(evalResult.fallbackRate).toBe(0);
  });

  it('fails with one OOB error', () => {
    const results: RunnerResult[] = [];
    for (let i = 0; i < 99; i++) {
      results.push({ oob_errors: 0, cancelled: false, grid_locked: true, unhandled_fallback: false });
    }
    results.push({ oob_errors: 1, cancelled: false, grid_locked: true, unhandled_fallback: false });

    const evalResult = evaluateCriteria(results);
    expect(evalResult.passed).toBe(false);
    expect(evalResult.oobRate).toBeGreaterThan(0);
  });

  it('fails with one cancellation', () => {
    const results: RunnerResult[] = [];
    for (let i = 0; i < 99; i++) {
      results.push({ oob_errors: 0, cancelled: false, grid_locked: true, unhandled_fallback: false });
    }
    results.push({ oob_errors: 0, cancelled: true, grid_locked: true, unhandled_fallback: false });

    const evalResult = evaluateCriteria(results);
    expect(evalResult.passed).toBe(false);
    expect(evalResult.cancelRate).toBeGreaterThan(0);
  });

  it('fails with grid_locked 99.99%', () => {
    const results: RunnerResult[] = [];
    for (let i = 0; i < 9999; i++) {
      results.push({ oob_errors: 0, cancelled: false, grid_locked: true, unhandled_fallback: false });
    }
    results.push({ oob_errors: 0, cancelled: false, grid_locked: false, unhandled_fallback: false });

    const evalResult = evaluateCriteria(results);
    expect(evalResult.passed).toBe(false);
    expect(evalResult.gridLockRate).toBeLessThan(1);
  });

  it('fails with one unhandled fallback', () => {
    const results: RunnerResult[] = [];
    for (let i = 0; i < 99; i++) {
      results.push({ oob_errors: 0, cancelled: false, grid_locked: true, unhandled_fallback: false });
    }
    results.push({ oob_errors: 0, cancelled: false, grid_locked: true, unhandled_fallback: true });

    const evalResult = evaluateCriteria(results);
    expect(evalResult.passed).toBe(false);
    expect(evalResult.fallbackRate).toBeGreaterThan(0);
  });
});
