// OTOMIX §4.9 · Normalized Library Slice (P08-T01-S01-M02)
//
// Redux-shaped state for the track library. Keeps all tracks in a normalized
// byId map with an allIds array for insertion order. Provides a selectableIds
// selector that filters out unmixable tracks (mixability < 0.4); tracks whose
// mixability was not measured are kept selectable and flagged as partial.
//
// Rule: Wildcard tracks are kept in the library but flagged; they are not
//       selectable for normal mixing.

import type { DeepAnalysisFeatures } from '@otomix/workers';

export const UNMIXABLE_THRESHOLD = 0.4;

// A factor listed here was not measured for the track (KI-A8, KI-A9); 'fileQc' marks a track
// that passed ingest with File QC warnings (KI-A10). The numeric field holds no real value
// for mixability/energy, so the UI shows "partial" instead of a score. Item 6 adds two runtime
// markers derived on every load: 'needsFile' (the on-disk file could not be re-opened) and
// 'staleAnalysis' (analysed under a different analysis config, re-analysis recommended), plus
// 'syncPending' / 'syncFailed' for the gateway backup queue.
export type PartialFactor =
  | 'mixability'
  | 'energy'
  | 'fileQc'
  | 'T0'
  | 'hasKick'
  | 'needsFile'
  | 'staleAnalysis'
  | 'syncPending'
  | 'syncFailed';

export function isPartial(track: LibraryTrack, factor: PartialFactor): boolean {
  return track.partialFactors?.includes(factor) ?? false;
}

export type AnalysisStage = 'fast' | 'deep';
export type QcStatus = 'pending' | 'clean' | 'warning' | 'rejected' | 'not-checked';

export interface LibraryTrack {
  readonly trackId: string;
  readonly title: string;
  readonly url?: string | null;
  readonly localUrl?: string;
  readonly bpm: number;
  readonly camelotKey: string;
  readonly energyStars: number;
  readonly mixability: number;
  readonly isWildcard: boolean;
  /** First downbeat position in beats of the track's own tempo. */
  readonly T0Beats: number;
  /** Whether Essentia/PCM analysis found low-frequency kick transients. */
  readonly hasKick: boolean;
  readonly partialFactors?: readonly PartialFactor[];
  /** File QC issue codes behind a 'fileQc' marker, shown in the badge tooltip. */
  readonly qcIssueCodes?: readonly string[];
  /** QC verdict for the track; missing means the QC status has not been checked. */
  readonly qcStatus?: QcStatus;
  /** Analysis stage: 'fast' (60s window) or 'deep' (full track). */
  readonly analysisStage: 'fast' | 'deep';
  /** Deep analysis features (kick positions in beats; body/attack phase offset in seconds). */
  readonly deepAnalysis?: DeepAnalysisFeatures;
}

export interface LibraryState {
  readonly byId: Record<string, LibraryTrack>;
  readonly allIds: readonly string[];
}

export function emptyLibraryState(): LibraryState {
  return {
    byId: {},
    allIds: [],
  };
}

export function addTracks(
  state: LibraryState,
  tracks: readonly LibraryTrack[]
): LibraryState {
  const newById = { ...state.byId };
  const newAllIds = [...state.allIds];

  for (const track of tracks) {
    if (!(track.trackId in newById)) {
      newAllIds.push(track.trackId);
    }
    newById[track.trackId] = track;
  }

  return {
    byId: newById,
    allIds: newAllIds,
  };
}

export function removeTrack(state: LibraryState, trackId: string): LibraryState {
  if (!(trackId in state.byId)) {
    return state;
  }

  const { [trackId]: _removed, ...newById } = state.byId;
  const newAllIds = state.allIds.filter((id) => id !== trackId);

  return {
    byId: newById,
    allIds: newAllIds,
  };
}

export function clearLibrary(): LibraryState {
  return emptyLibraryState();
}

export function selectSelectableIds(state: LibraryState): readonly string[] {
  return state.allIds.filter((id) => {
    const track = state.byId[id];
    if (!track || track.isWildcard) return false;
    // An unmeasured mixability is unknown, not zero, so it cannot mark the track unmixable.
    return isPartial(track, 'mixability') || track.mixability >= UNMIXABLE_THRESHOLD;
  });
}

export function selectWildcardIds(state: LibraryState): readonly string[] {
  return state.allIds.filter((id) => {
    const track = state.byId[id];
    return track && track.isWildcard;
  });
}

export function selectTrackById(
  state: LibraryState,
  trackId: string
): LibraryTrack | undefined {
  return state.byId[trackId];
}

export function selectAllTracks(state: LibraryState): readonly LibraryTrack[] {
  return state.allIds.map((id) => state.byId[id]).filter((track): track is LibraryTrack => track !== undefined);
}