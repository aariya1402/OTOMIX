import { describe, expect, it } from 'vitest';
import { planTransition } from '../src/transition/planner';

describe('planTransition degraded response (P12-T06-S02-M01)', () => {
  const outgoing = { T0: 0.25, bpmSeed: 120, duration: 200 };

  it('labels static-grid fallback as degraded', () => {
    const plan = planTransition(
      { T0: 1, bpmSeed: 100, duration: 200, hasKick: false },
      outgoing,
    );

    expect(plan.rung).toBe('RUNG_STATIC_120_GRID');
    expect(plan.degraded).toBe(true);
    expect(plan.syncQuality).toBe('fallback');
  });

  it('labels invalid-BPM safety-net fallback as degraded', () => {
    const plan = planTransition(
      { T0: 1, bpmSeed: Number.NaN, duration: 200, hasKick: true },
      outgoing,
    );

    expect(plan.rung).toBe('RUNG_FOUR_BAR_CROSSFADE');
    expect(plan.degraded).toBe(true);
    expect(plan.syncQuality).toBe('fallback');
  });

  it('labels a normal kick-locked plan as measured', () => {
    const plan = planTransition(
      { T0: 1, bpmSeed: 100, duration: 200, hasKick: true },
      outgoing,
    );

    expect(plan.rung).toBe('RUNG_NONE');
    expect(plan.degraded).toBe(false);
    expect(plan.syncQuality).toBe('measured');
  });
});
