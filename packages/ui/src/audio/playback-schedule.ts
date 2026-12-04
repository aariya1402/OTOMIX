/** A linear per-track gain ramp, in seconds from the start of the mix (`PlaybackSchedule.startAt`). */
export interface PlaybackGainRamp {
  readonly trackIndex: number;
  readonly startTime: number;
  readonly endTime: number;
  readonly startGain: number;
  readonly endGain: number;
}

/**
 * Timeline for `playMix`: when set, the schedule owns track starts and gains, so the player's
 * built-in crossfade is off. Offsets are seconds from `startAt`.
 */
export interface PlaybackSchedule {
  /** AudioContext clock time at which the first track starts. */
  readonly startAt: number;
  /** Start offset of each queued track, index-aligned with the tracks passed to `playMix`. */
  readonly trackStarts: readonly number[];
  readonly gainRamps: readonly PlaybackGainRamp[];
}

export interface PlayMixOptions {
  readonly schedule?: PlaybackSchedule;
}

/** Engine-ready handle from `preparePreview`: the audio engine exists, nothing is playing yet. */
export interface PreviewHandle {
  readonly sampleRate: number;
  /** True when the AudioWorklet DSP is unavailable (chop windows are skipped). */
  readonly isDegraded: boolean;
  /** Current AudioContext clock time, in seconds. */
  readonly now: () => number;
}
