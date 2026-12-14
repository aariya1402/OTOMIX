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

    it('falls back to 8 bars when the 16-bar downbeat is not vocal-free', () => {
      const plan = planTransition(incoming, {
        ...outgoing,
        kickPositions: [120, 152, 168, 180],
        downbeatPositions: [120, 152, 168],
        vocalRegions: [{ startBeat: 120, endBeat: 130 }],
      });

      expect(plan.windowBeats).toBe(32);
      expect(plan.windowFallbackReason).toBeUndefined();
    });

    it('falls back to 4 bars when the 8-bar downbeat is not vocal-free', () => {
      const plan = planTransition(incoming, {
        ...outgoing,
        kickPositions: [120, 152, 168, 180],
        downbeatPositions: [120, 152, 168],
        vocalRegions: [{ startBeat: 152, endBeat: 160 }],
      });

      expect(plan.windowBeats).toBe(16);
    });

    it('keeps 4 bars and records reason when no downbeat exists', () => {
      const plan = planTransition(incoming, {
        ...outgoing,
        kickPositions: [166, 170, 174, 178, 180],
        downbeatPositions: [],
      });

      expect(plan.windowBeats).toBe(16);
      expect(plan.windowFallbackReason).toBeDefined();
      expect(plan.windowStartBeat).toBe(166);
    });

    it('preserves 16-bar window length even if it exceeds track end', () => {
      const plan = planTransition(incoming, {
        T0: 0,
        bpmSeed: 120,
        duration: 120,
        kickPositions: [176.3, 208.3, 224.3, 240.3],
        downbeatPositions: [176.3, 208.3, 224.3],
      });

      expect(plan.windowStartBeat).toBe(176.3);
      expect(plan.windowEndBeat).toBe(176.3 + 64);
      expect(plan.windowEndBeat! - plan.windowStartBeat!).toBe(64);
      expect(plan.windowEndBeat).toBeLessThanOrEqual(240 + 1.0);
    });

    it('preserves 8-bar window length', () => {
      const plan = planTransition(
        incoming,
        {
          T0: 0,
          bpmSeed: 120,
          duration: 120,
          kickPositions: [176.3, 208.3, 224.3, 240.3],
          downbeatPositions: [176.3, 208.3, 224.3],
        },
        { preferredWindowBars: 8 }
      );

      expect(plan.windowStartBeat).toBe(208.3);
      expect(plan.windowEndBeat! - plan.windowStartBeat!).toBe(32);
    });

    it('preserves 4-bar window length', () => {
      const plan = planTransition(
        incoming,
        {
          T0: 0,
          bpmSeed: 120,
          duration: 120,
          kickPositions: [176.3, 208.3, 224.3, 240.3],
          downbeatPositions: [176.3, 208.3, 224.3],
        },
        { preferredWindowBars: 4 }
      );

      expect(plan.windowStartBeat).toBe(224.3);
      expect(plan.windowEndBeat! - plan.windowStartBeat!).toBe(16);
    });

    it('builds shared outgoing-to-incoming tempoCurve', () => {
      const plan = planTransition(
        { ...incoming, bpmSeed: 120 },
        { ...outgoing, bpmSeed: 122 }
      );

      expect(plan.windowBeats).toBe(64);
      expect(plan.tempoCurve).toBeDefined();
      expect(plan.tempoCurve).toHaveLength(2);
      expect(plan.tempoCurve![0].beat).toBe(0);
      expect(plan.tempoCurve![0].bpm).toBe(122);
      expect(plan.tempoCurve![1].beat).toBe(64);
      expect(plan.tempoCurve![1].bpm).toBe(120);
      expect(plan.mappedBpm).toBe(122);
    });

    it('full pipeline: 122 to 120 produces a 16-bar window ending on the incoming downbeat', () => {
      const outgoing = {
        T0: 0,
        bpmSeed: 122,
        duration: (240 * 60) / 122,
        hasKick: true,
        kickPositions: Array.from({ length: 65 }, (_, index) => 176 + index),
        downbeatPositions: Array.from({ length: 17 }, (_, index) => 176 + index * 4),
      };
      const incoming = {
        T0: 0,
        bpmSeed: 120,
        duration: (240 * 60) / 120,
        hasKick: true,
        kickPositions: Array.from({ length: 65 }, (_, index) => index),
        downbeatPositions: Array.from({ length: 17 }, (_, index) => index * 4),
      };

      const plan = planTransition(incoming, outgoing);

      expect(plan.windowBeats).toBe(64);
      expect(plan.windowStartBeat).toBe(176);
      expect(plan.windowEndBeat).toBe(240);
      expect(plan.tempoCurve).toEqual([
        { beat: 0, bpm: 122 },
        { beat: 64, bpm: 120 },
      ]);
      expect(plan.mappedBpm).toBe(122);
      expect(incoming.downbeatPositions[0]).toBe(0);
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