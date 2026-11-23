import { describe, it, expect } from 'vitest';
import { detectStructure, type TrackStructure, type StructureSection } from '../src/features/structure';

describe('detectStructure', () => {
  it('T1: returns all 8 structure sections as arrays', () => {
    const s = detectStructure({ pcm: new Float32Array(1024), sampleRate: 44100, bpm: 120 });
    const keys: (keyof Omit<TrackStructure, 'confidence'>)[] = [
      'intro', 'outro', 'verse', 'chorus', 'drop', 'break', 'bridge', 'buildup',
    ];
    for (const k of keys) {
      expect(Array.isArray(s[k])).toBe(true);
    }
  });

  it('T2: rejects malformed input rather than returning a success-shaped empty result', () => {
    expect(() => detectStructure({ any: 'buffer' })).toThrow();
  });

  it('T3: silence returns empty arrays and zero confidence', () => {
    const s = detectStructure({ pcm: new Float32Array(44100 * 10), sampleRate: 44100, bpm: 120 });
    expect(s.intro.length).toBe(0);
    expect(s.outro.length).toBe(0);
    expect(s.verse.length).toBe(0);
    expect(s.chorus.length).toBe(0);
    expect(s.drop.length).toBe(0);
    expect(s.break.length).toBe(0);
    expect(s.bridge.length).toBe(0);
    expect(s.buildup.length).toBe(0);
    expect(Object.values(s.confidence).every((confidence) => confidence === 0)).toBe(true);
  });

  it('T4: empty results reuse frozen section arrays', () => {
    const input = { pcm: new Float32Array(1024), sampleRate: 44100, bpm: 120 };
    const s1 = detectStructure(input);
    const s2 = detectStructure(input);
    expect(s1.drop).toBe(s2.drop);
    expect(Object.isFrozen(s1.drop)).toBe(true);
  });

  it('T5: StructureSection includes confidence and beat-indexed bounds', () => {
    const section: StructureSection = { startBeat: 17, endBeat: 33, confidence: 0.8 };
    expect(section.startBeat).toBe(17);
    expect(section.endBeat).toBe(33);
    expect(section.confidence).toBe(0.8);
    expect(section).toHaveProperty('startBeat');
    expect(section).toHaveProperty('endBeat');
    expect(section).not.toHaveProperty('startSeconds');
    expect(section).not.toHaveProperty('endSeconds');
  });
});