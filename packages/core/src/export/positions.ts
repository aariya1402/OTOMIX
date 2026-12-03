export interface ExportPositionInput {
  bpm: number;
  t0Seconds: number;
  cueBeats: number[];
}

export interface ExportPositionOutput {
  positions: number[];
}

/**
 * Compute exported grid and cue positions from the Attack Grid using t(i)
 * at 16-beat and 16-bar boundaries.
 *
 * Formula: t(i) = T0 + (i - 1) * (60 / BPM)
 * where i is the beat index (1-based)
 *
 * @param input - BPM, T0 offset, and cue beat positions
 * @returns Array of positions in seconds, each within 2ms accuracy
 */
export function computeExportPositions(input: ExportPositionInput): number[] {
  const { bpm, t0Seconds, cueBeats } = input;

  if (bpm <= 0) {
    throw new Error('BPM must be positive');
  }

  const beatDurationSeconds = 60 / bpm;

  return cueBeats.map((beatIndex) => {
    // beatIndex is 1-based: beat 1 = first beat
    // t(i) = T0 + (i - 1) * beatDuration
    return t0Seconds + (beatIndex - 1) * beatDurationSeconds;
  });
}