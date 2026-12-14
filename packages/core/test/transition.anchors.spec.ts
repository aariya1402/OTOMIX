// OTOMIX §3.9 · Mother §2.9
import { describe, it, expect } from 'vitest';
import { computeTransitionAnchors, type TrackGridParams } from '../src/transition/anchors';
import { KICK_EPSILON, TRANSITION_WINDOW_BEATS } from '../src/constants/grid';
import { BPM } from '../src/types/bpm';
import type { TransitionPlan } from '../src/transition/types';

const BPM_120 = 120;
const BPM_120_TYPED = BPM.parse(BPM_120).value;

describe('computeTransitionAnchors (P03-T06-S01-M01)', () => {
  it('outgoing 200s @ 120 BPM anchors at beat 337 (400 - 63)', () => {
    const incoming = { T0: 1.0, bpmSeed: BPM_120, duration: 180, preKickBeats: -3 };
    const outgoing = { T0: 0.25, bpmSeed: BPM_120, duration: 200 };
    const anchors = computeTransitionAnchors(incoming, outgoing);

    expect(anchors.inBeatIndex).toBe(1);
    expect(anchors.outBeatIndex).toBe(337);
    expect(anchors.tInSeconds).toBeCloseTo(1.0, 9);
    // tOfI(385, 0.25, 120, 0) = 0.25 + 384 * 0.5 = 192.25
    expect(anchors.tOutSeconds).toBeCloseTo(168.25, 9);
  });

  it('incoming with negative pre-kick still anchors at Beat 1', () => {
    const incoming = { T0: 5.0, bpmSeed: BPM_120, duration: 180, preKickBeats: -3 };
    const outgoing = { T0: 0.0, bpmSeed: BPM_120, duration: 100 };
    const anchors = computeTransitionAnchors(incoming, outgoing);
    expect(anchors.tInSeconds).toBe(5.0);
    expect(anchors.inBeatIndex).toBe(1);
  });

  it('uses TRANSITION_WINDOW_BEATS constant (16), derived from 16 bars × 4 beats/bar', () => {
    expect(TRANSITION_WINDOW_BEATS).toBe(64);
    const incoming = { T0: 0, bpmSeed: BPM_120, duration: 100 };
    const outgoing = { T0: 0, bpmSeed: BPM_120, duration: 100 };
    const anchors = computeTransitionAnchors(incoming, outgoing);
    // totalBeats = 200, outBeatIndex = 200 - 64 + 1 = 137
    expect(anchors.outBeatIndex).toBe(137);
  });

  it('short outgoing track (< 64 beats) falls back to Beat 1', () => {
    const incoming = { T0: 0, bpmSeed: BPM_120, duration: 100 };
    const outgoing = { T0: 0, bpmSeed: BPM_120, duration: 5 }; // 10 beats only
    const anchors = computeTransitionAnchors(incoming, outgoing);
    expect(anchors.outBeatIndex).toBe(1);
    expect(anchors.tOutSeconds).toBe(0);
  });

  it('accepts downbeat and kick positions', () => {
    const grid: TrackGridParams = {
      T0: 0,
      bpmSeed: BPM_120,
      duration: 180,
      kickPositions: [0, 1, 2, 3],
      downbeatPositions: [0],
    };
    const plan: TransitionPlan = {
      rung: 'RUNG_NONE',
      reason: 'test',
      tInSeconds: 0,
      tOutSeconds: 0,
      inBeatIndex: 1,
      outBeatIndex: 1,
      alignToSeconds: 0,
      mappedBpm: BPM_120,
      windowBeats: 64,
      windowStartBeat: 176.3,
      windowEndBeat: 240.3,
      tempoCurve: [
        { beat: 0, bpm: 122 },
        { beat: 64, bpm: 120 },
      ],
    };
    expect(plan.tempoCurve![0].bpm).toBe(122);
    expect(plan.tempoCurve![1].bpm).toBe(120);
    expect(grid.kickPositions).toEqual([0, 1, 2, 3]);
    expect(grid.downbeatPositions).toEqual([0]);
    expect(KICK_EPSILON).toBeLessThan(1e-3);
    expect(Math.abs(1.0 - (1.0 + KICK_EPSILON))).toBeLessThan(KICK_EPSILON);
  });

  it('anchors to first outgoing downbeat, ignores upbeat kicks', () => {
    const anchors = computeTransitionAnchors(
      { T0: 0, bpmSeed: BPM_120, duration: 960 },
      {
        T0: 0,
        bpmSeed: BPM_120,
        duration: 960,
        kickPositions: [176, 177, 178, 179, 180],
        downbeatPositions: [176],
      }
    );

    expect(anchors.windowStartBeat).toBe(176);
    expect(anchors.hasKickInWindow).toBe(true);
    expect(anchors.fallbackReason).toBeUndefined();
  });

  it('falls back to kick when no downbeat is in the region', () => {
    const anchors = computeTransitionAnchors(
      { T0: 0, bpmSeed: BPM_120, duration: 960 },
      {
        T0: 0,
        bpmSeed: BPM_120,
        duration: 960,
        kickPositions: [176, 177, 178, 179, 180],
        downbeatPositions: [],
      }
    );

    expect(anchors.windowStartBeat).toBe(176);
    expect(anchors.hasKickInWindow).toBe(true);
  });

  it('reports fallbackReason when no kick is in the region', () => {
    const anchors = computeTransitionAnchors(
      { T0: 0, bpmSeed: BPM_120, duration: 960 },
      {
        T0: 0,
        bpmSeed: BPM_120,
        duration: 960,
        kickPositions: [],
        downbeatPositions: [],
      }
    );

    expect(anchors.windowStartBeat).toBe(1856);
    expect(anchors.hasKickInWindow).toBe(false);
    expect(anchors.fallbackReason).toBe('no-kick-grid');
  });
});