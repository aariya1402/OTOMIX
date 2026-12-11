/** A linear per-track gain ramp, in beats from the start of the mix (`PlaybackSchedule.startAt`). */
export interface PlaybackGainRamp {
  readonly trackIndex: number;
  readonly startBeat: number;
  readonly endBeat: number;
  readonly startGain: number;
  readonly endGain: number;
}

/**
 * Timeline for `playMix`: when set, the schedule owns track starts and gains, so the player's
 * built-in crossfade is off. Positions are beats from `startAt`; the player converts them to
 * AudioContext seconds at `bpm`, once, when it sets AudioParam times.
 */
export interface PlaybackSchedule {
  /** AudioContext clock time (seconds) at which beat 0 of the mix plays. */
  readonly startAt: number;
  /** Tempo of the schedule's beats. */
  readonly bpm: number;
  /** Start position (beats) of each queued track, index-aligned with the tracks passed to `playMix`. */
  readonly trackStartsBeats: readonly number[];
  /** Source seek position (seconds) for each queued track, normally its analyzed first downbeat. */
  readonly trackStartOffsetsSeconds?: readonly number[];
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
