/** A linear per-track gain ramp, in beats from the start of the mix (`PlaybackSchedule.startAt`). */
export interface PlaybackGainRamp {
  readonly trackIndex: number;
  readonly startBeat: number;
  readonly endBeat: number;
  readonly startGain: number;
  readonly endGain: number;
}

export interface TempoMapPoint {
  readonly beat: number;
  readonly bpm: number;
}

export const PREVIEW_TIMELINE_FALLBACK_BPM = 120;

/** Timing metadata for a track; beat positions are measured on that track's own grid. */
export interface TrackTiming {
  readonly trackId?: string;
  readonly bpm: number;
  /** Length of the track in its own beats (`seconds * bpm / 60`). */
  readonly durationBeats: number;
  /** First downbeat in beats of the track's own tempo. */
  readonly T0Beats?: number;
  /** Low-frequency kick presence measured by Essentia/PCM analysis. */
  readonly hasKick?: boolean;
  /** Track-relative kick positions in beats, used to create chop slices. */
  readonly kickPositions?: readonly number[];
  /** Track-relative beat intervals containing vocals, when measured. */
  readonly vocalRegions?: readonly { readonly startBeat: number; readonly endBeat: number }[];
  /** True when vocal analysis used the explicit zero-map fallback instead of inference. */
  readonly vocalMapAssumedZero?: boolean;
}

/** One track source slice; every time value is in beats, never seconds. */
export interface SliceEvent {
  readonly trackId: string;
  /** Beat position at which the containing transition begins on the mix timeline. */
  readonly transitionStartBeat: number;
  /** Position on the transition timeline, measured on the outgoing track's beat grid. */
  readonly startBeat: number;
  /** Duration of the slice on the transition timeline. */
  readonly timelineDurationBeats: number;
  /** Source position and duration, measured on this track's own beat grid. */
  readonly sourceStartBeat: number;
  readonly durationBeats: number;
  /** Source beats per timeline beat at the slice start and end. */
  readonly playbackRateStart: number;
  readonly playbackRateEnd: number;
  /** Raised-cosine edge crossfade, measured on this track's own beat grid. */
  readonly crossfadeBeats: number;
}

/** A per-track EQ target; `time` is transition-relative and measured in beats. */
export interface EqAutomationEvent {
  readonly trackId: string;
  readonly band: 'low' | 'mid' | 'high';
  /** Beat position at which this transition begins on the mix timeline. */
  readonly transitionStartBeat: number;
  /** Beat position relative to `transitionStartBeat`. */
  readonly time: number;
  readonly targetGainDb: number;
}

/** Shared contract for preview and export transition scheduling. */
export interface TransitionSchedule {
  /** Actual transition window size in timeline beats. */
  readonly windowBeats: number;
  readonly sampleRate: number;
  /** Tempo of the timeline beats: every position below is in beats of this grid. */
  readonly bpm: number;
  /** Tempo points on the mix timeline; omitted by legacy schedules. */
  readonly tempoMap?: readonly TempoMapPoint[];
  readonly totalBeats: number;
  readonly trackStartsBeats: readonly number[];
  /** Source position (seconds) to seek to before each track starts. */
  readonly trackStartOffsetsSeconds: readonly number[];
  readonly gainRamps: readonly PlaybackGainRamp[];
  readonly slices: readonly SliceEvent[];
  readonly eqAutomations: readonly EqAutomationEvent[];
}

/**
 * Timeline for `playMix`: when set, the schedule owns track starts and gains, so the player's
 * built-in crossfade is off. Positions are beats from `startAt`; the player converts them to
 * AudioContext seconds at `bpm`, once, when it sets AudioParam times.
 */
export interface PlaybackSchedule {
  /** AudioContext clock time (seconds) at which beat 0 of the mix plays. */
  readonly startAt: number;
  /** Tempo of the schedule's beats; retained for legacy callers. */
  readonly bpm?: number;
  /** Actual transition window size in timeline beats. */
  readonly windowBeats?: number;
  /** Tempo points on the mix timeline; omitted by legacy schedules. */
  readonly tempoMap?: readonly TempoMapPoint[];
  /** Start position (beats) of each queued track, index-aligned with the tracks passed to `playMix`. */
  readonly trackStartsBeats: readonly number[];
  /** Source seek position (seconds) for each queued track, normally its analyzed first downbeat. */
  readonly trackStartOffsetsSeconds?: readonly number[];
  readonly gainRamps: readonly PlaybackGainRamp[];
  /** Track source slices to schedule on the Web Audio clock. */
  readonly slices?: readonly SliceEvent[];
  /** Tracks using buffer sources because they participate in a sliced transition. */
  readonly bufferTrackIds?: readonly string[];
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
