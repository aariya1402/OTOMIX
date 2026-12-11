import { describe, expect, it } from 'vitest';
import { buildMixPlan, DEFAULT_MIXPLAN_FILTERS, MixPlanSkipReason } from '../src/state/mixplan-selection';
import type { LibraryTrack } from '../src/state/library';

const createTrack = (overrides: Partial<LibraryTrack> = {}): LibraryTrack => ({
  trackId: 'track',
  title: 'Track',
  url: '/audio/track.wav',
  bpm: 128,
  camelotKey: '8A',
  energyStars: 3,
  mixability: 0.8,
  isWildcard: false,
  T0Beats: 0,
  hasKick: true,
  analysisStage: 'fast',
  ...overrides,
});

function reasonsFor(report: ReturnType<typeof buildMixPlan>): Map<string, MixPlanSkipReason> {
  return new Map(report.skipped.flatMap((group) =>
    group.tracks.map((track) => [track.trackId, group.reason] as const)
  ));
}

describe('buildMixPlan', () => {
  it('uses the approved defaults and appends the requested number by score', () => {
    const report = buildMixPlan({
      candidates: [
        createTrack({ trackId: 'first', bpm: 128, mixability: 0.7 }),
        createTrack({ trackId: 'higher-mixability', bpm: 130, mixability: 0.95 }),
      ],
      queuedTrackIds: new Set(),
      filters: DEFAULT_MIXPLAN_FILTERS,
    });

    expect(DEFAULT_MIXPLAN_FILTERS).toEqual({
      trackCount: 10,
      minBpm: 120,
      maxBpm: 140,
      tolerancePercent: 10,
    });
    expect(report.added.map((track) => track.trackId)).toEqual(['higher-mixability', 'first']);
  });

  it('groups candidates by every hard-filter skip reason', () => {
    const tracks = [
      createTrack({ trackId: 'queued' }),
      createTrack({ trackId: 'wildcard', isWildcard: true }),
      createTrack({ trackId: 'qc-rejected', qcStatus: 'rejected', qcIssueCodes: ['DISCONTINUITY_DETECTED'] }),
      createTrack({ trackId: 'low-mixability', mixability: 0.39 }),
      createTrack({ trackId: 'outside-bpm', bpm: 141 }),
      createTrack({ trackId: 'invalid-bpm', bpm: Number.NaN }),
      createTrack({ trackId: 'no-audio', url: null }),
    ];
    const report = buildMixPlan({
      candidates: tracks,
      queuedTrackIds: new Set(['queued']),
      filters: DEFAULT_MIXPLAN_FILTERS,
    });
    const reasons = reasonsFor(report);

    expect(reasons).toEqual(new Map([
      ['queued', MixPlanSkipReason.AlreadyQueued],
      ['wildcard', MixPlanSkipReason.Wildcard],
      ['qc-rejected', MixPlanSkipReason.QcRejected],
      ['low-mixability', MixPlanSkipReason.MixabilityBelowThreshold],
      ['outside-bpm', MixPlanSkipReason.BpmOutOfRange],
      ['invalid-bpm', MixPlanSkipReason.InvalidBpm],
      ['no-audio', MixPlanSkipReason.NoAudioSource],
    ]));
    const qcGroup = report.skipped.find((group) => group.reason === MixPlanSkipReason.QcRejected);
    expect(qcGroup?.message).toContain(
      'This track has a quality check issue (e.g., DISCONTINUITY_DETECTED) and cannot be mixed.'
    );
  });

  it('uses the queue tail and then each selected track for the BPM tolerance gate', () => {
    const report = buildMixPlan({
      candidates: [
        createTrack({ trackId: 'within-tolerance', bpm: 122, mixability: 0.9 }),
        createTrack({ trackId: 'too-far-from-tail', bpm: 130, mixability: 1 }),
      ],
      queueTail: createTrack({ trackId: 'queue-tail', bpm: 120 }),
      queuedTrackIds: new Set(['queue-tail']),
      filters: { ...DEFAULT_MIXPLAN_FILTERS, tolerancePercent: 2 },
    });

    expect(report.added.map((track) => track.trackId)).toEqual(['within-tolerance']);
    expect(reasonsFor(report).get('too-far-from-tail')).toBe(MixPlanSkipReason.BpmToleranceExceeded);
  });

  it('reports candidates beyond the append limit', () => {
    const report = buildMixPlan({
      candidates: [
        createTrack({ trackId: 'one', bpm: 128, mixability: 0.9 }),
        createTrack({ trackId: 'two', bpm: 129, mixability: 0.8 }),
      ],
      queuedTrackIds: new Set(),
      filters: { ...DEFAULT_MIXPLAN_FILTERS, trackCount: 1 },
    });

    expect(report.added.map((track) => track.trackId)).toEqual(['one']);
    expect(reasonsFor(report).get('two')).toBe(MixPlanSkipReason.TrackLimitReached);
  });
});
