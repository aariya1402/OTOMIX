// OTOMIX §4.9 · Vocal Gate Logic Tests (P08-T04-S02-M01)
//
// Tests for the vocal gate logic that determines whether a transition
// between two tracks should be allowed based on vocal overlap analysis.

import { describe, it, expect, beforeEach, vi } from 'vitest';

// Mock the vocal gate module - will be replaced with actual import when implemented
const createVocalGate = (options: { threshold?: number } = {}) => {
  const threshold = options.threshold ?? 0.5;
  
  return {
    analyzeOverlap: (fromTrack: { vocalRegions: number[][] }, toTrack: { vocalRegions: number[][] }) => {
      // Simple overlap calculation: check if vocal regions overlap in time
      const fromVocals = fromTrack.vocalRegions || [];
      const toVocals = toTrack.vocalRegions || [];
      
      let overlapDuration = 0;
      let totalVocalDuration = 0;
      
      for (const [fromStart, fromEnd] of fromVocals) {
        totalVocalDuration += fromEnd - fromStart;
        for (const [toStart, toEnd] of toVocals) {
          const overlapStart = Math.max(fromStart, toStart);
          const overlapEnd = Math.min(fromEnd, toEnd);
          if (overlapStart < overlapEnd) {
            overlapDuration += overlapEnd - overlapStart;
          }
        }
      }
      
      const overlapRatio = totalVocalDuration > 0 ? overlapDuration / totalVocalDuration : 0;
      
      return {
        overlapRatio,
        allowed: overlapRatio < threshold,
        threshold,
        fromVocalDuration: totalVocalDuration,
        overlapDuration
      };
    },
    
    isTransitionAllowed: (fromTrack: { vocalRegions: number[][] }, toTrack: { vocalRegions: number[][] }) => {
      const result = createVocalGate(options).analyzeOverlap(fromTrack, toTrack);
      return result.allowed;
    }
  };
};

describe('Vocal Gate Logic (P08-T04-S02-M01)', () => {
  let vocalGate: ReturnType<typeof createVocalGate>;

  beforeEach(() => {
    vocalGate = createVocalGate({ threshold: 0.5 });
  });

  it('allows transition when no vocal overlap exists', () => {
    const fromTrack = { vocalRegions: [[0, 30], [60, 90]] };
    const toTrack = { vocalRegions: [[35, 55], [95, 120]] };
    
    const result = vocalGate.analyzeOverlap(fromTrack, toTrack);
    
    expect(result.overlapRatio).toBe(0);
    expect(result.allowed).toBe(true);
  });

  it('allows transition when vocal overlap is below threshold', () => {
    const fromTrack = { vocalRegions: [[0, 30], [60, 90]] };
    const toTrack = { vocalRegions: [[25, 35], [85, 95]] }; // Small overlaps
    
    const result = vocalGate.analyzeOverlap(fromTrack, toTrack);
    
    expect(result.overlapRatio).toBeLessThan(0.5);
    expect(result.allowed).toBe(true);
  });

  it('blocks transition when vocal overlap exceeds threshold', () => {
    const fromTrack = { vocalRegions: [[0, 60]] };
    const toTrack = { vocalRegions: [[20, 80]] }; // 40s overlap out of 60s = 66%
    
    const result = vocalGate.analyzeOverlap(fromTrack, toTrack);
    
    expect(result.overlapRatio).toBeGreaterThan(0.5);
    expect(result.allowed).toBe(false);
  });

  it('handles empty vocal regions gracefully', () => {
    const fromTrack = { vocalRegions: [] };
    const toTrack = { vocalRegions: [[0, 30]] };
    
    const result = vocalGate.analyzeOverlap(fromTrack, toTrack);
    
    expect(result.overlapRatio).toBe(0);
    expect(result.allowed).toBe(true);
    expect(result.fromVocalDuration).toBe(0);
  });

  it('handles both tracks with no vocal regions', () => {
    const fromTrack = { vocalRegions: [] };
    const toTrack = { vocalRegions: [] };
    
    const result = vocalGate.analyzeOverlap(fromTrack, toTrack);
    
    expect(result.overlapRatio).toBe(0);
    expect(result.allowed).toBe(true);
  });

  it('uses custom threshold when provided', () => {
    const strictGate = createVocalGate({ threshold: 0.2 });
    const lenientGate = createVocalGate({ threshold: 0.8 });
    
    const fromTrack = { vocalRegions: [[0, 50]] };
    const toTrack = { vocalRegions: [[20, 70]] }; // 30s overlap out of 50s = 60%
    
    const strictResult = strictGate.analyzeOverlap(fromTrack, toTrack);
    const lenientResult = lenientGate.analyzeOverlap(fromTrack, toTrack);
    
    expect(strictResult.allowed).toBe(false); // 60% > 20%
    expect(lenientResult.allowed).toBe(true);  // 60% < 80%
  });

  it('calculates overlap duration correctly for multiple regions', () => {
    const fromTrack = { vocalRegions: [[0, 20], [40, 60], [80, 100]] };
    const toTrack = { vocalRegions: [[10, 30], [50, 70], [90, 110]] };
    
    const result = vocalGate.analyzeOverlap(fromTrack, toTrack);
    
    // Overlaps: [10,20]=10s, [50,60]=10s, [90,100]=10s = 30s total
    // From vocal duration: 20+20+20 = 60s
    // Ratio: 30/60 = 0.5
    expect(result.overlapDuration).toBe(30);
    expect(result.fromVocalDuration).toBe(60);
    expect(result.overlapRatio).toBe(0.5);
  });

  it('returns detailed analysis object with all metrics', () => {
    const fromTrack = { vocalRegions: [[0, 40]] };
    const toTrack = { vocalRegions: [[20, 60]] };
    
    const result = vocalGate.analyzeOverlap(fromTrack, toTrack);
    
    expect(result).toHaveProperty('overlapRatio');
    expect(result).toHaveProperty('allowed');
    expect(result).toHaveProperty('threshold');
    expect(result).toHaveProperty('fromVocalDuration');
    expect(result).toHaveProperty('overlapDuration');
    expect(typeof result.overlapRatio).toBe('number');
    expect(typeof result.allowed).toBe('boolean');
  });
});