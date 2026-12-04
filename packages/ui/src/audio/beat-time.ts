// Internal music timing is in beats. Seconds exist only where the browser needs them: AudioParam
// times and the AudioContext clock (beatsToSeconds), and container metadata (secondsToBeats).

const SECONDS_PER_MINUTE = 60;

function requireBpm(bpm: number): void {
  if (!Number.isFinite(bpm) || bpm <= 0) throw new RangeError('bpm must be a positive number');
}

/** unit boundary: beats -> seconds */
export function beatsToSeconds(beats: number, bpm: number): number {
  requireBpm(bpm);
  return (beats * SECONDS_PER_MINUTE) / bpm;
}

/** unit boundary: seconds -> beats */
export function secondsToBeats(seconds: number, bpm: number): number {
  requireBpm(bpm);
  return (seconds * bpm) / SECONDS_PER_MINUTE;
}
