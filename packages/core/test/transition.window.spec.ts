import { describe, it, expect } from 'vitest';
import { resolveTransitionWindow } from '../src/transition/window';
import { planTransition } from '../src/transition/planner';

describe('resolveTransitionWindow (P05-ADD-T03-S02-M01)', () => {
  it('T1: no override → returns config default (16 bars * 4 = 64 beats)', () => {
    expect(resolveTransitionWindow()).toBe(64);
  });

  describe('vocal-aware transition window selection', () => {
    const outgoing = { T0: 0, bpmSeed: 120, duration: 100 };
    const incoming = { T0: 0, bpmSeed: 120, duration: 100 };

    it('uses the configured default 16-bar window when both tracks have room and no vocals', () => {
      const plan = planTransition(incoming, outgoing);

      expect(plan.windowBeats).toBe(64);
      expect(plan.rung).toBe('RUNG_NONE');
    });

    it('falls back from 16 bars to 8 when the preferred window overlaps a vocal region', () => {
      const plan = planTransition(
        { ...incoming, vocalRegions: [{ startBeat: 40, endBeat: 50 }] },
        outgoing
      );

      expect(plan.windowBeats).toBe(32);
      expect(plan.reason).toContain('selected 8 bars');
    });

    it('falls back from 8 bars to 4 when both larger windows overlap vocals', () => {
      const plan = planTransition(
        { ...incoming, vocalRegions: [{ startBeat: 20, endBeat: 25 }] },
        outgoing
      );

      expect(plan.windowBeats).toBe(16);
      expect(plan.rung).toBe('RUNG_FOUR_BAR_CROSSFADE');
    });

    it('uses the largest fallback window that fits the incoming track', () => {
      const plan = planTransition(
        { ...incoming, duration: 24 },
        outgoing
      );

      expect(plan.windowBeats).toBe(32);
    });

    it('uses the preferred window when vocal data is explicitly assumed-zero', () => {
      const plan = planTransition(
        {
          ...incoming,
          vocalMapAssumedZero: true,
          vocalRegions: [{ startBeat: 40, endBeat: 50 }],
        },
        outgoing
      );

      expect(plan.windowBeats).toBe(64);
      expect(plan.rung).toBe('RUNG_NONE');
    });

    it('honors an Admin-configured 8-bar preferred window', () => {
      const plan = planTransition(incoming, outgoing, { preferredWindowBars: 8 });

      expect(plan.windowBeats).toBe(32);
    });
  });

  it('T2: override 32 → returns 32', () => {
    expect(resolveTransitionWindow(32)).toBe(32);
  });

  it('T3: override 16 → returns 16', () => {
    expect(resolveTransitionWindow(16)).toBe(16);
  });

  it('T4: zero/negative override → falls back to default (64), no throw', () => {
    expect(() => resolveTransitionWindow(0)).not.toThrow();
    expect(() => resolveTransitionWindow(-8)).not.toThrow();
    expect(resolveTransitionWindow(0)).toBe(64);
    expect(resolveTransitionWindow(-8)).toBe(64);
  });
});