import { describe, expect, it } from 'vitest';
import { buildRegistryJson } from '../src/ingest/build-registry.js';

describe('buildRegistryJson', () => {
  it('builds basic grid with required fields', () => {
    const result = buildRegistryJson({
      t0Seconds: 0.5,
      bpmSeed: 120,
      grooveMode: 'straight',
    });

    expect(result).toEqual({
      grid: {
        t0_seconds: 0.5,
        bpm_seed: 120,
        groove_mode: 'straight',
        pre_kick_beats: 0,
      },
    });
  });

  it('includes pre_kick_beats when provided', () => {
    const result = buildRegistryJson({
      t0Seconds: 0.5,
      bpmSeed: 120,
      grooveMode: 'straight',
      preKickBeats: 3,
    });

    expect(result.grid).toEqual({
      t0_seconds: 0.5,
      bpm_seed: 120,
      groove_mode: 'straight',
      pre_kick_beats: 3,
    });
  });

  it('includes has_kick when provided', () => {
    const result = buildRegistryJson({
      t0Seconds: 0.5,
      bpmSeed: 120,
      grooveMode: 'straight',
      hasKick: true,
    });

    expect(result.grid).toEqual({
      t0_seconds: 0.5,
      bpm_seed: 120,
      groove_mode: 'straight',
      pre_kick_beats: 0,
      has_kick: true,
    });
  });

  it('includes warnings when provided', () => {
    const result = buildRegistryJson({
      t0Seconds: 0.5,
      bpmSeed: 120,
      grooveMode: 'straight',
      warnings: ['bpm_missing'],
    });

    expect(result).toEqual({
      grid: {
        t0_seconds: 0.5,
        bpm_seed: 120,
        groove_mode: 'straight',
        pre_kick_beats: 0,
      },
      _warnings: ['bpm_missing'],
    });
  });

  it('includes has_kick false when explicitly false', () => {
    const result = buildRegistryJson({
      t0Seconds: 0.5,
      bpmSeed: 120,
      grooveMode: 'straight',
      hasKick: false,
    });

    expect(result.grid).toEqual({
      t0_seconds: 0.5,
      bpm_seed: 120,
      groove_mode: 'straight',
      pre_kick_beats: 0,
      has_kick: false,
    });
  });
});