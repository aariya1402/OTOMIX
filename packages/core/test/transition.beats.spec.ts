import { describe, expect, it } from 'vitest';
import { planSafetyNetCrossfade, planTransition } from '../src/transition/planner';

describe('transition beat fields', () => {
  it('derives beat fields from seconds-only track inputs', () => {
    const track = { T0: 0, duration: 100, bpmSeed: 120 };
    const plan = planTransition(track, track);

    expect(plan.tInBeats).toBeCloseTo((plan.tInSeconds * 120) / 60);
    expect(plan.tOutBeats).toBeCloseTo((plan.tOutSeconds * 120) / 60);
    expect(plan.alignToBeat).toBeCloseTo((plan.alignToSeconds * 120) / 60);
  });

  it('normalizes beat-only track inputs and preserves the rung', () => {
    const secondsTrack = { T0: 0, duration: 100, bpmSeed: 120 };
    const beatTrack = { T0Beats: 0, durationBeats: 200, bpmSeed: 120 };
    const secondsPlan = planTransition(secondsTrack, secondsTrack);
    const beatPlan = planTransition(beatTrack, beatTrack);

    expect(beatPlan.tInBeats).toEqual(expect.any(Number));
    expect(beatPlan.tOutBeats).toEqual(expect.any(Number));
    expect(beatPlan.alignToBeat).toEqual(expect.any(Number));
    expect(beatPlan.tInSeconds).toBeCloseTo(((beatPlan.tInBeats ?? Number.NaN) * 60) / 120);
    expect(beatPlan.tOutSeconds).toBeCloseTo(((beatPlan.tOutBeats ?? Number.NaN) * 60) / 120);
    expect(beatPlan.alignToSeconds).toBeCloseTo(((beatPlan.alignToBeat ?? Number.NaN) * 60) / 120);
    expect(beatPlan.rung).toBe(secondsPlan.rung);
  });

  it('returns seconds and beat fields from the safety net', () => {
    const track = { T0: 0, duration: 100, bpmSeed: 120 };
    const plan = planSafetyNetCrossfade(track, track);

    expect(plan.tInSeconds).toBe(0);
    expect(plan.tOutSeconds).toBe(0);
    expect(plan.alignToSeconds).toBe(0);
    expect(plan.tInBeats).toBe(0);
    expect(plan.tOutBeats).toBe(0);
    expect(plan.alignToBeat).toBe(0);
  });
});
