import { describe, expect, it } from 'vitest';
import { planSafetyNetCrossfade, planTransition } from '../src/transition/planner';

describe('transition beat fields', () => {
  it('derives beat fields from seconds-only track inputs', () => {
    const incoming = { T0: 1, duration: 100, bpmSeed: 100 };
    const outgoing = { T0: 0, duration: 100, bpmSeed: 120 };
    const plan = planTransition(incoming, outgoing);

    expect(plan.tInBeats).toBeCloseTo((plan.tInSeconds * outgoing.bpmSeed) / 60);
    expect(plan.tOutBeats).toBeCloseTo((plan.tOutSeconds * outgoing.bpmSeed) / 60);
    expect(plan.alignToBeat).toBeCloseTo((plan.alignToSeconds * outgoing.bpmSeed) / 60);
  });

  it('normalizes beat-only track inputs and preserves the rung', () => {
    const secondsIncoming = { T0: 0, duration: 100, bpmSeed: 100 };
    const secondsOutgoing = { T0: 0, duration: 100, bpmSeed: 120 };
    const beatIncoming = { T0Beats: 0, durationBeats: 200, bpmSeed: 100 };
    const beatOutgoing = { T0Beats: 0, durationBeats: 200, bpmSeed: 120 };
    const secondsPlan = planTransition(secondsIncoming, secondsOutgoing);
    const beatPlan = planTransition(beatIncoming, beatOutgoing);

    expect(beatPlan.tInBeats).toEqual(expect.any(Number));
    expect(beatPlan.tOutBeats).toEqual(expect.any(Number));
    expect(beatPlan.alignToBeat).toEqual(expect.any(Number));
    expect(beatPlan.tInBeats).toBeCloseTo((beatPlan.tInSeconds * beatOutgoing.bpmSeed) / 60);
    expect(beatPlan.tOutBeats).toBeCloseTo((beatPlan.tOutSeconds * beatOutgoing.bpmSeed) / 60);
    expect(beatPlan.alignToBeat).toBeCloseTo((beatPlan.alignToSeconds * beatOutgoing.bpmSeed) / 60);
    expect(beatPlan.rung).toBe(secondsPlan.rung);
  });

  it('returns seconds and beat fields from the safety net', () => {
    const incoming = { T0: 0, duration: 100, bpmSeed: 100 };
    const outgoing = { T0: 0, duration: 100, bpmSeed: 140 };
    const plan = planSafetyNetCrossfade(incoming, outgoing);

    expect(plan.tInSeconds).toBe(0);
    expect(plan.tOutSeconds).toBe(0);
    expect(plan.alignToSeconds).toBe(0);
    expect(plan.tInBeats).toBeCloseTo((plan.tInSeconds * outgoing.bpmSeed) / 60);
    expect(plan.tOutBeats).toBeCloseTo((plan.tOutSeconds * outgoing.bpmSeed) / 60);
    expect(plan.alignToBeat).toBeCloseTo((plan.alignToSeconds * outgoing.bpmSeed) / 60);
  });

  it('uses the outgoing grid for kickless tracks, not incoming or mapped BPM', () => {
    const kicklessIncoming = { T0: 10, duration: 300, bpmSeed: 100, hasKick: false };
    const outgoingAt120 = { T0: 0, duration: 300, bpmSeed: 120 };
    const planAt120 = planTransition(kicklessIncoming, outgoingAt120);

    expect(planAt120.rung).toBe('RUNG_STATIC_120_GRID');
    expect(planAt120.mappedBpm).toBe(120);
    expect(planAt120.tInSeconds).toBe(10);
    expect(planAt120.tInBeats).toBe(20);
    expect(planAt120.tInBeats).not.toBeCloseTo((10 * kicklessIncoming.bpmSeed) / 60);

    const outgoingAt140 = { T0: 0, duration: 300, bpmSeed: 140 };
    const planAt140 = planTransition(kicklessIncoming, outgoingAt140);

    expect(planAt140.rung).toBe('RUNG_STATIC_120_GRID');
    expect(planAt140.mappedBpm).toBe(outgoingAt140.bpmSeed);
    expect(planAt140.tInSeconds).toBe(10);
    expect(planAt140.tInBeats).toBeCloseTo((10 * outgoingAt140.bpmSeed) / 60);
    expect(planAt140.tInBeats).toBeCloseTo((10 * planAt140.mappedBpm) / 60);
  });
});
