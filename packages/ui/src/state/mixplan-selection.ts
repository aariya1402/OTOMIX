import { hasAudioSource } from '../audio/audio-source';
import { isPartial, UNMIXABLE_THRESHOLD } from './library';
import type { LibraryTrack } from './library';

export interface MixPlanFilterState {
  readonly trackCount: number;
  readonly minBpm: number;
  readonly maxBpm: number;
  readonly tolerancePercent: number;
}

export const DEFAULT_MIXPLAN_FILTERS: MixPlanFilterState = {
  trackCount: 10,
  minBpm: 120,
  maxBpm: 140,
  tolerancePercent: 10,
};

export const MIXPLAN_SCORING_WEIGHTS = {
  mixability: 0.5,
  bpm: 0.25,
  camelot: 0.15,
  energy: 0.1,
} as const;

export enum MixPlanSkipReason {
  AlreadyQueued = 'ALREADY_QUEUED',
  Wildcard = 'WILDCARD',
  QcRejected = 'QC_REJECTED',
  MixabilityBelowThreshold = 'MIXABILITY_BELOW_THRESHOLD',
  BpmOutOfRange = 'BPM_OUT_OF_RANGE',
  InvalidBpm = 'INVALID_BPM',
  NoAudioSource = 'NO_AUDIO_SOURCE',
  BpmToleranceExceeded = 'BPM_TOLERANCE_EXCEEDED',
  TrackLimitReached = 'TRACK_LIMIT_REACHED',
}

export interface MixPlanReportTrack {
  readonly trackId: string;
  readonly title: string;
  readonly bpm: number;
  readonly camelotKey: string;
  readonly qcIssueCodes?: readonly string[];
}

export interface MixPlanSkippedGroup {
  readonly reason: MixPlanSkipReason;
  readonly message: string;
  readonly tracks: readonly MixPlanReportTrack[];
}

export interface MixPlanReport {
  readonly requestedTrackCount: number;
  readonly added: readonly MixPlanReportTrack[];
  readonly skipped: readonly MixPlanSkippedGroup[];
}

export interface MixPlanBuildInput {
  readonly candidates: readonly LibraryTrack[];
  readonly queuedTrackIds: ReadonlySet<string>;
  readonly queueTail?: LibraryTrack;
  readonly filters: MixPlanFilterState;
}

export interface MixPlanSkipContext {
  readonly filters: MixPlanFilterState;
  readonly queuedTrackIds: ReadonlySet<string>;
}

const SKIP_MESSAGES: Readonly<Record<MixPlanSkipReason, string>> = {
  [MixPlanSkipReason.AlreadyQueued]: 'This track is already in the queue.',
  [MixPlanSkipReason.Wildcard]: 'Wildcard tracks are not included in automatic mixes.',
  [MixPlanSkipReason.QcRejected]: 'This track has a quality check issue and cannot be mixed.',
  [MixPlanSkipReason.MixabilityBelowThreshold]:
    'This track does not meet the minimum mixability standard for automatic mixing.',
  [MixPlanSkipReason.BpmOutOfRange]: 'This track is outside the selected BPM range.',
  [MixPlanSkipReason.InvalidBpm]: 'This track does not have a valid BPM measurement.',
  [MixPlanSkipReason.NoAudioSource]: 'No playable audio source is available for this track.',
  [MixPlanSkipReason.BpmToleranceExceeded]:
    'This track differs in tempo from the previous track by more than the selected tolerance.',
  [MixPlanSkipReason.TrackLimitReached]: 'The requested number of tracks has already been added.',
};

function toReportTrack(track: LibraryTrack): MixPlanReportTrack {
  return {
    trackId: track.trackId,
    title: track.title,
    bpm: track.bpm,
    camelotKey: track.camelotKey,
    ...((track.qcStatus === 'rejected' ||
      track.qcIssueCodes?.includes('DISCONTINUITY_DETECTED')) && track.qcIssueCodes
      ? { qcIssueCodes: track.qcIssueCodes }
      : {}),
  };
}

function camelotDistance(firstKey: string, secondKey: string): number {
  const first = /^([1-9]|1[0-2])([AB])$/i.exec(firstKey);
  const second = /^([1-9]|1[0-2])([AB])$/i.exec(secondKey);
  if (!first || !second) return 6;

  const firstNumber = Number(first[1]);
  const secondNumber = Number(second[1]);
  const wheelDistance = Math.min(
    Math.abs(firstNumber - secondNumber),
    12 - Math.abs(firstNumber - secondNumber)
  );
  if (first[2]?.toUpperCase() === second[2]?.toUpperCase()) return wheelDistance;
  if (firstNumber === secondNumber) return 0.5;
  return Math.min(6, wheelDistance + 1.5);
}

export function getMixPlanSkipReason(
  track: LibraryTrack,
  context: MixPlanSkipContext
): MixPlanSkipReason | undefined {
  if (context.queuedTrackIds.has(track.trackId)) return MixPlanSkipReason.AlreadyQueued;
  if (track.isWildcard) return MixPlanSkipReason.Wildcard;
  if (
    track.qcStatus === 'rejected' ||
    track.qcIssueCodes?.includes('DISCONTINUITY_DETECTED')
  ) {
    return MixPlanSkipReason.QcRejected;
  }
  if (
    !isPartial(track, 'mixability') &&
    (!Number.isFinite(track.mixability) || track.mixability < UNMIXABLE_THRESHOLD)
  ) {
    return MixPlanSkipReason.MixabilityBelowThreshold;
  }
  if (!Number.isFinite(track.bpm) || track.bpm <= 0) return MixPlanSkipReason.InvalidBpm;
  if (track.bpm < context.filters.minBpm || track.bpm > context.filters.maxBpm) {
    return MixPlanSkipReason.BpmOutOfRange;
  }
  if (!hasAudioSource(track)) return MixPlanSkipReason.NoAudioSource;
  return undefined;
}

export function scoreMixPlanCandidate(
  candidate: LibraryTrack,
  previousTrack: LibraryTrack | undefined,
  filters: MixPlanFilterState
): number {
  const mixability = isPartial(candidate, 'mixability')
    ? 0
    : Number.isFinite(candidate.mixability)
      ? Math.max(0, Math.min(1, candidate.mixability))
      : 0;
  const bpmTolerance = filters.tolerancePercent / 100;
  const bpmProximity = previousTrack
    ? Math.max(
        0,
        1 - Math.abs(candidate.bpm - previousTrack.bpm) / previousTrack.bpm / bpmTolerance
      )
    : Math.max(0, 1 - Math.abs(candidate.bpm - (filters.minBpm + filters.maxBpm) / 2) /
      Math.max(filters.maxBpm - filters.minBpm, 1));
  const camelotProximity = previousTrack
    ? 1 - camelotDistance(candidate.camelotKey, previousTrack.camelotKey) / 6
    : 0.5;
  const energy = Number.isFinite(candidate.energyStars)
    ? Math.max(0, Math.min(1, (candidate.energyStars - 1) / 4))
    : 0;

  return (
    mixability * MIXPLAN_SCORING_WEIGHTS.mixability +
    bpmProximity * MIXPLAN_SCORING_WEIGHTS.bpm +
    camelotProximity * MIXPLAN_SCORING_WEIGHTS.camelot +
    energy * MIXPLAN_SCORING_WEIGHTS.energy
  );
}

export function buildMixPlan(input: MixPlanBuildInput): MixPlanReport {
  const skippedByReason = new Map<MixPlanSkipReason, MixPlanReportTrack[]>();
  const skip = (track: LibraryTrack, reason: MixPlanSkipReason) => {
    const grouped = skippedByReason.get(reason) ?? [];
    grouped.push(toReportTrack(track));
    skippedByReason.set(reason, grouped);
  };

  const remaining: LibraryTrack[] = [];
  const seenTrackIds = new Set<string>();
  const context = { filters: input.filters, queuedTrackIds: input.queuedTrackIds };
  for (const track of input.candidates) {
    if (seenTrackIds.has(track.trackId)) continue;
    seenTrackIds.add(track.trackId);
    const reason = getMixPlanSkipReason(track, context);
    if (reason) skip(track, reason);
    else remaining.push(track);
  }

  const added: MixPlanReportTrack[] = [];
  let previousTrack = input.queueTail &&
    Number.isFinite(input.queueTail.bpm) &&
    input.queueTail.bpm > 0
    ? input.queueTail
    : undefined;
  const requestedTrackCount = Number.isFinite(input.filters.trackCount)
    ? Math.trunc(input.filters.trackCount)
    : DEFAULT_MIXPLAN_FILTERS.trackCount;
  const trackLimit = Math.max(1, Math.min(20, requestedTrackCount));
  const tolerance = input.filters.tolerancePercent / 100;

  while (remaining.length > 0 && added.length < trackLimit) {
    const compatible = remaining
      .map((track, index) => ({ track, index }))
      .filter(({ track }) => {
        if (!previousTrack) return true;
        const difference = Math.abs(track.bpm - previousTrack.bpm) / previousTrack.bpm;
        return Number.isFinite(difference) && difference <= tolerance;
      })
      .sort((first, second) =>
        scoreMixPlanCandidate(second.track, previousTrack, input.filters) -
        scoreMixPlanCandidate(first.track, previousTrack, input.filters)
      );
    const selected = compatible[0];
    if (!selected) {
      for (const track of remaining) skip(track, MixPlanSkipReason.BpmToleranceExceeded);
      remaining.length = 0;
      break;
    }

    added.push(toReportTrack(selected.track));
    previousTrack = selected.track;
    remaining.splice(selected.index, 1);
  }

  for (const track of remaining) skip(track, MixPlanSkipReason.TrackLimitReached);

  const reasonOrder = Object.values(MixPlanSkipReason);
  const skipped = reasonOrder.flatMap((reason) => {
    const tracks = skippedByReason.get(reason);
    return tracks
      ? [{
          reason,
          message: reason === MixPlanSkipReason.QcRejected
            ? `This track has a quality check issue (e.g., ${tracks[0]?.qcIssueCodes?.[0] ?? 'QC_FAILED'}) and cannot be mixed.`
            : SKIP_MESSAGES[reason],
          tracks,
        }]
      : [];
  });

  return { requestedTrackCount: trackLimit, added, skipped };
}
