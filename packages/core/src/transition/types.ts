// OTOMIX §3.9 · Mother §2.9
// Mirrors otodsp.core.v1.ExecutionFallback.Rung

export type TransitionRung =
  | 'RUNG_NONE'
  | 'RUNG_GLOBAL_AVG_BPM'
  | 'RUNG_STATIC_120_GRID'
  | 'RUNG_FOUR_BAR_CROSSFADE'
  | 'RUNG_SILENT_LOOP'
  | 'RUNG_STANDARD_CROSSFADE'
  | 'RUNG_WSOLA_LEGACY';

export interface TempoCurvePoint {
  readonly beat: number;
  readonly bpm: number;
}

export interface TransitionPlan {
  rung: TransitionRung;
  reason: string;
  tInSeconds: number;
  tOutSeconds: number;
  inBeatIndex: number;
  outBeatIndex: number;
  alignToSeconds: number;
  /**
   * @deprecated When tempoCurve is present, use tempoCurve[0].bpm.
   * Kept for backward compatibility with plans that predate the curve.
   */
  mappedBpm: number;
  windowBeats: number;
  /** Reason a transition used the final 4-bar fallback window, when applicable. */
  windowFallbackReason?: string;
  /** Beat within outgoing track where the transition window starts. */
  windowStartBeat?: number;
  /** Beat within outgoing track where the transition window ends. */
  windowEndBeat?: number;
  /**
   * Shared beat-domain BPM curve for the transition window.
   * M(0) = outgoing BPM, M(last) = incoming BPM.
   * Interpolation is linear in beat coordinates.
   */
  tempoCurve?: readonly TempoCurvePoint[];
  /** For RUNG_SILENT_LOOP: beats of silence padding needed (render-time). */
  paddingBeats?: number;
  /** Beat position in the OUTGOING track's grid (outgoing.bpmSeed). */
  tInBeats?: number;
  /** Beat position in the OUTGOING track's grid (outgoing.bpmSeed). */
  tOutBeats?: number;
  /** Beat position in the OUTGOING track's grid (outgoing.bpmSeed). */
  alignToBeat?: number;
}

declare module './anchors.js' {
  interface TrackGridParams {
    /** Beat position of the track's first anchor. */
    T0Beats?: number;
    /** Track duration in beats. */
    durationBeats?: number;
  }
}
