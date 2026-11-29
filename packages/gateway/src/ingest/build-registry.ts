export interface BuildRegistryInput {
  t0Seconds: number;
  bpmSeed: number;
  grooveMode: string;
  preKickBeats?: number;
  hasKick?: boolean | undefined;
  warnings?: string[] | undefined;
}

export function buildRegistryJson(input: BuildRegistryInput): Record<string, unknown> {
  const grid: Record<string, unknown> = {
    t0_seconds: input.t0Seconds,
    bpm_seed: input.bpmSeed,
    groove_mode: input.grooveMode,
    pre_kick_beats: input.preKickBeats ?? 0,
  };

  if (input.hasKick !== undefined) {
    grid.has_kick = input.hasKick;
  }

  const registry: Record<string, unknown> = { grid };

  if (input.warnings && input.warnings.length > 0) {
    registry._warnings = input.warnings;
  }

  return registry;
}