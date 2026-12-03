import { describe, it, expect } from 'vitest';
import { computeExportPositions } from '../src/export/positions.js';

describe('computeExportPositions (P09-T01-S01-M03)', () => {
  it('computes positions at 16-beat and 16-bar boundaries from Attack Grid', () => {
    // BPM 120, T0=0.25, cues at beats 1, 17, 65
    // Beat duration at 120 BPM = 60/120 = 0.5 seconds
    // Beat 1: T0 + 0 * beat_duration = 0.25s
    // Beat 17: T0 + 16 * beat_duration = 0.25 + 8.0 = 8.25s
    // Beat 65: T0 + 64 * beat_duration = 0.25 + 32.0 = 32.25s
    const result = computeExportPositions({
      bpm: 120,
      t0Seconds: 0.25,
      cueBeats: [1, 17, 65],
    });

    expect(result).toHaveLength(3);
    expect(result[0]).toBeCloseTo(0.25, 2); // within 2ms
    expect(result[1]).toBeCloseTo(8.25, 2);
    expect(result[2]).toBeCloseTo(32.25, 2);
  });

  it('handles different BPM values correctly', () => {
    // BPM 140, T0=0.1, cues at beats 1, 17
    // Beat duration at 140 BPM = 60/140 ≈ 0.42857 seconds
    // Beat 1: 0.1s
    // Beat 17: 0.1 + 16 * 0.42857 ≈ 6.957s
    const result = computeExportPositions({
      bpm: 140,
      t0Seconds: 0.1,
      cueBeats: [1, 17],
    });

    expect(result).toHaveLength(2);
    expect(result[0]).toBeCloseTo(0.1, 2);
    expect(result[1]).toBeCloseTo(0.1 + 16 * (60/140), 2);
  });

  it('handles fractional beat positions', () => {
    // BPM 120, T0=0.0, cues at beat 1.5 (half beat)
    // Formula: t(i) = T0 + (i - 1) * beatDuration
    // For beat 1.5: 0.0 + (1.5 - 1) * 0.5 = 0.25s
    const result = computeExportPositions({
      bpm: 120,
      t0Seconds: 0.0,
      cueBeats: [1.5],
    });

    expect(result).toHaveLength(1);
    expect(result[0]).toBeCloseTo(0.25, 2);
  });

  it('returns empty array for empty cueBeats', () => {
    const result = computeExportPositions({
      bpm: 120,
      t0Seconds: 0.25,
      cueBeats: [],
    });

    expect(result).toEqual([]);
  });

  it('uses Attack Grid t(i) formula: t(i) = T0 + (i-1) * (60/BPM)', () => {
    // Verify the formula matches the spec: t(i) at 16-beat and 16-bar boundaries
    // 16 beats = 1 bar at 4/4 time
    // 16 bars = 64 beats
    const result = computeExportPositions({
      bpm: 120,
      t0Seconds: 0.25,
      cueBeats: [1, 17, 65], // 1, 1+16, 1+64
    });

    // Beat 1 (first beat): T0 = 0.25
    // Beat 17 (16 beats later = 1 bar): T0 + 16 * (60/120) = 0.25 + 8.0 = 8.25
    // Beat 65 (64 beats later = 16 bars): T0 + 64 * (60/120) = 0.25 + 32.0 = 32.25
    expect(result[0]).toBeCloseTo(0.25, 2);
    expect(result[1]).toBeCloseTo(8.25, 2);
    expect(result[2]).toBeCloseTo(32.25, 2);
  });
});