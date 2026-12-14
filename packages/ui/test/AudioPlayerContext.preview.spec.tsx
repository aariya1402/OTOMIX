import { act, cleanup, render, screen, waitFor } from '@testing-library/react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

const { fetchAudioBlobMock } = vi.hoisted(() => ({ fetchAudioBlobMock: vi.fn() }));
vi.mock('../src/api/client', () => ({ fetchAudioBlob: fetchAudioBlobMock }));

import { AudioPlayerProvider, useAudioPlayer } from '../src/audio/AudioPlayerContext';
import { PREVIEW_TIMELINE_FALLBACK_BPM } from '../src/audio/playback-schedule';
import type { PlaybackSchedule } from '../src/audio/playback-schedule';
import { createPreviewController, toPlaybackSchedule } from '../src/preview/controller';
import { buildPreviewSchedule } from '../src/preview/schedule';
import { scheduleBufferSlices } from '../src/audio/slice-scheduler';

const CONTEXT_TIME = 10;
const SAMPLE_RATE = 48000;

const tracks = [
  { trackId: 'a', title: 'Track A', localUrl: 'blob:a' },
  { trackId: 'b', title: 'Track B', localUrl: 'blob:b' },
];

class FakeParam {
  value: number;
  setValueAtTime = vi.fn();
  cancelScheduledValues = vi.fn();
  linearRampToValueAtTime = vi.fn();
  exponentialRampToValueAtTime = vi.fn();
  setValueCurveAtTime = vi.fn();
  constructor(value = 0) {
    this.value = value;
  }
}

class FakeNode extends EventTarget {
  connect = vi.fn();
  disconnect = vi.fn();
}

class FakeGain extends FakeNode {
  readonly gain = new FakeParam(1);
}

class FakeBufferSource extends FakeNode {
  static instances: FakeBufferSource[] = [];
  buffer: { duration: number } | null = null;
  readonly playbackRate = new FakeParam(1);
  start = vi.fn();
  stop = vi.fn();
  constructor() {
    super();
    FakeBufferSource.instances.push(this);
  }
}

class FakeBiquad extends FakeNode {
  type = '';
  readonly frequency = new FakeParam();
  readonly gain = new FakeParam();
  readonly Q = new FakeParam();
}

class FakeWorkletNode extends FakeNode {
  static instances: FakeWorkletNode[] = [];
  readonly port = { postMessage: vi.fn(), onmessage: null as unknown };
  constructor() {
    super();
    FakeWorkletNode.instances.push(this);
  }
}

class FakeAudio extends EventTarget {
  static instances: FakeAudio[] = [];
  readonly duration = 1;
  readonly readyState = 1;
  readonly currentSrc = 'blob:audio';
  private currentTimeValue = 0;
  get currentTime(): number {
    return this.currentTimeValue;
  }
  set currentTime(value: number) {
    this.currentTimeValue = value;
    this.dispatchEvent(new Event('seeked'));
  }
  src = '';
  preload = '';
  paused = true;
  ended = false;
  play = vi.fn(async () => {
    this.paused = false;
  });
  pause = vi.fn();
  load = vi.fn();
  removeAttribute = vi.fn();
  constructor() {
    super();
    FakeAudio.instances.push(this);
  }
}

let withWorklet = true;

class FakeAudioContext {
  static instances: FakeAudioContext[] = [];
  readonly currentTime = CONTEXT_TIME;
  readonly sampleRate = SAMPLE_RATE;
  readonly destination = new FakeNode();
  readonly state = 'running';
  readonly gains: FakeGain[] = [];
  readonly audioWorklet: { addModule: ReturnType<typeof vi.fn> } | undefined;
  resume = vi.fn(async () => {});
  close = vi.fn(async () => {});
  createGain = vi.fn(() => {
    const gain = new FakeGain();
    this.gains.push(gain);
    return gain;
  });
  createBiquadFilter = vi.fn(() => new FakeBiquad());
  createMediaStreamDestination = vi.fn(() => Object.assign(new FakeNode(), { stream: {} }));
  createMediaElementSource = vi.fn(() => new FakeNode());
  createBufferSource = vi.fn(() => new FakeBufferSource());
  decodeAudioData = vi.fn(async () => ({ duration: 8 }) as AudioBuffer);

  constructor() {
    this.audioWorklet = withWorklet ? { addModule: vi.fn(async () => {}) } : undefined;
    FakeAudioContext.instances.push(this);
  }
}

let api: ReturnType<typeof useAudioPlayer>;

function Probe(): React.ReactElement {
  api = useAudioPlayer();
  return <div>{api.error && <p role="alert">{api.error}</p>}</div>;
}

function renderPlayer() {
  render(
    <AudioPlayerProvider>
      <Probe />
    </AudioPlayerProvider>
  );
}

/** A real compiled schedule over two very short tracks (0.4 beats = 0.2 s at 120 BPM) so the starts stay within a few ms. */
function shortSchedule(): PlaybackSchedule {
  const compiled = buildPreviewSchedule(
    [
      { bpm: 120, durationBeats: 0.4 },
      { bpm: 120, durationBeats: 0.4 },
    ],
    SAMPLE_RATE
  );
  return {
    startAt: CONTEXT_TIME,
    bpm: compiled.bpm,
    trackStartsBeats: compiled.trackStartsBeats,
    gainRamps: compiled.gainRamps,
  };
}

/** Seconds for `beats` at `bpm`, written out independently of the production helper. */
function secondsAt(beats: number, bpm: number): number {
  return (beats * 60) / bpm;
}

function endAudio(index: number): void {
  const audio = FakeAudio.instances[index]!;
  audio.ended = true;
  audio.dispatchEvent(new Event('ended'));
}

describe('AudioPlayerContext scheduled playback (P08-T06-S01-M01)', () => {
  beforeEach(() => {
    withWorklet = true;
    FakeAudio.instances = [];
    FakeBufferSource.instances = [];
    FakeAudioContext.instances = [];
    FakeWorkletNode.instances = [];
    fetchAudioBlobMock.mockReset();
    vi.stubGlobal('Audio', FakeAudio);
    vi.stubGlobal('AudioContext', FakeAudioContext);
    vi.stubGlobal('AudioWorkletNode', FakeWorkletNode);
    vi.spyOn(console, 'warn').mockImplementation(() => {});
  });

  afterEach(() => {
    cleanup();
    vi.restoreAllMocks();
    vi.unstubAllGlobals();
  });

  it('preparePreview builds the engine without starting playback and reports the clock', async () => {
    renderPlayer();
    const handle = await act(() => api.preparePreview());
    expect(handle.sampleRate).toBe(SAMPLE_RATE);
    expect(handle.now()).toBe(CONTEXT_TIME);
    expect(handle.isDegraded).toBe(false);
    expect(FakeAudio.instances).toHaveLength(0);
    expect(FakeAudioContext.instances).toHaveLength(1);
  });

  it('uses buffer sources and source offsets for tracks in a sliced transition', async () => {
    fetchAudioBlobMock.mockResolvedValue(new Blob([new Uint8Array([1, 2, 3])]));
    renderPlayer();
    await act(() => api.preparePreview());
    const bufferTracks = [
      { trackId: 'out', title: 'Outgoing', url: '/out.wav', bpm: 120 },
      { trackId: 'in', title: 'Incoming', url: '/in.wav', bpm: 120 },
    ];
    await act(() => api.prepareSlicePlayback(bufferTracks, ['out', 'in'], new AbortController().signal));

    let playback: Promise<void> | undefined;
    await act(async () => {
      playback = api.playMix(bufferTracks, {
        schedule: {
          startAt: CONTEXT_TIME,
          bpm: 120,
          trackStartsBeats: [0, 0],
          trackStartOffsetsSeconds: [0, 0],
          gainRamps: [],
          bufferTrackIds: ['out', 'in'],
          slices: [{
            trackId: 'in',
            transitionStartBeat: 0,
            startBeat: 0,
            timelineDurationBeats: 1,
            sourceStartBeat: 1,
            durationBeats: 1,
            playbackRateStart: 1,
            playbackRateEnd: 1,
            crossfadeBeats: 1 / 64,
          }],
        },
      });
      await Promise.resolve();
    });

    await waitFor(() => expect(FakeBufferSource.instances).toHaveLength(3));
    const sliceSource = FakeBufferSource.instances.find((source) => source.start.mock.calls[0]?.length === 3)!;
    expect(sliceSource.start).toHaveBeenCalledWith(CONTEXT_TIME, 0.5, 0.5);
    expect(FakeAudioContext.instances[0]!.createMediaElementSource).not.toHaveBeenCalled();

    await act(async () => {
      for (const source of FakeBufferSource.instances) source.dispatchEvent(new Event('ended'));
      await playback;
    });
  });

  it('uses tempoMap fallback for legacy schedules', async () => {
    fetchAudioBlobMock.mockResolvedValue(new Blob([new Uint8Array([1, 2, 3])]));
    renderPlayer();
    await act(() => api.preparePreview());
    const bufferTracks = [
      { trackId: 'out', title: 'Outgoing', url: '/out.wav', bpm: 120 },
      { trackId: 'in', title: 'Incoming', url: '/in.wav', bpm: 120 },
    ];
    await act(() => api.prepareSlicePlayback(bufferTracks, ['out', 'in'], new AbortController().signal));

    const legacySchedule: PlaybackSchedule = {
      startAt: CONTEXT_TIME,
      trackStartsBeats: [0, 0],
      gainRamps: [],
      bufferTrackIds: ['out', 'in'],
      slices: [{
        trackId: 'in',
        transitionStartBeat: 2,
        startBeat: 0,
        timelineDurationBeats: 1,
        sourceStartBeat: 0,
        durationBeats: 1,
        playbackRateStart: 1,
        playbackRateEnd: 1,
        crossfadeBeats: 0,
      }],
    };

    let playback: Promise<void> | undefined;
    await act(async () => {
      playback = api.playMix(bufferTracks, { schedule: legacySchedule });
      await Promise.resolve();
    });

    await waitFor(() => expect(FakeBufferSource.instances).toHaveLength(3));
    const sliceSource = FakeBufferSource.instances.find((source) => source.start.mock.calls[0]?.length === 3)!;
    expect(sliceSource.start).toHaveBeenCalledWith(
      CONTEXT_TIME + secondsAt(2, PREVIEW_TIMELINE_FALLBACK_BPM),
      0,
      secondsAt(1, PREVIEW_TIMELINE_FALLBACK_BPM)
    );

    await act(async () => {
      for (const source of FakeBufferSource.instances) source.dispatchEvent(new Event('ended'));
      await playback;
    });
  });

  it('preserves tempoMap through controller', () => {
    const builtSchedule = buildPreviewSchedule(
      [
        { bpm: 122, durationBeats: 100 },
        { bpm: 120, durationBeats: 100 },
      ],
      SAMPLE_RATE
    );
    expect(builtSchedule.windowBeats).toBe(16);
    expect(builtSchedule.tempoMap?.[0]?.bpm).toBe(122);
    expect(builtSchedule.tempoMap?.some((point) => point.bpm === 120)).toBe(true);

    const tempoMap = [
      { beat: 0, bpm: 122 },
      { beat: 64, bpm: 120 },
    ] as const;
    const previewSchedule = { ...builtSchedule, tempoMap };
    const playbackSchedule = toPlaybackSchedule(previewSchedule, CONTEXT_TIME);

    expect(playbackSchedule.tempoMap).toBe(tempoMap);
    expect(playbackSchedule.tempoMap?.[0]?.bpm).toBe(122);
    expect(playbackSchedule.tempoMap?.[1]?.bpm).toBe(120);
    expect(playbackSchedule.bpm).toBe(previewSchedule.bpm);
    expect(playbackSchedule.windowBeats).toBe(previewSchedule.windowBeats);
    expect(playbackSchedule.slices).toBe(previewSchedule.slices);
    expect(playbackSchedule.trackStartsBeats).toBe(previewSchedule.trackStartsBeats);
    expect(playbackSchedule.trackStartOffsetsSeconds).toBe(previewSchedule.trackStartOffsetsSeconds);
    expect(playbackSchedule.gainRamps).toBe(previewSchedule.gainRamps);
    expect(playbackSchedule.bufferTrackIds).toBe(previewSchedule.bufferTrackIds);
  });

  it('crossfades symmetric overlap on both tracks', () => {
    const crossfadeBeats = 0.006;
    const crossfadeSeconds = secondsAt(crossfadeBeats, 120);
    const buffer = { duration: 1 } as AudioBuffer;
    const makeSlices = (trackId: string) => [
      {
        trackId,
        transitionStartBeat: 0,
        startBeat: 0,
        timelineDurationBeats: 1,
        sourceStartBeat: 0,
        durationBeats: 1,
        playbackRateStart: 1,
        playbackRateEnd: 1,
        crossfadeBeats,
      },
      {
        trackId,
        transitionStartBeat: 0,
        startBeat: 1,
        timelineDurationBeats: 1,
        sourceStartBeat: 1,
        durationBeats: 1,
        playbackRateStart: 1,
        playbackRateEnd: 1,
        crossfadeBeats,
      },
    ];
    const outgoingContext = new FakeAudioContext();
    const outgoingGain = outgoingContext.createGain();
    scheduleBufferSlices(
      outgoingContext as unknown as BaseAudioContext,
      buffer,
      outgoingGain as unknown as GainNode,
      makeSlices('outgoing'),
      120,
      120
    );
    const incomingContext = new FakeAudioContext();
    const incomingGain = incomingContext.createGain();
    scheduleBufferSlices(
      incomingContext as unknown as BaseAudioContext,
      buffer,
      incomingGain as unknown as GainNode,
      makeSlices('incoming'),
      120,
      120
    );

    for (const context of [outgoingContext, incomingContext]) {
      const [firstSliceGain, secondSliceGain] = context.gains.slice(1);
      const overlapStart = secondsAt(1, 120) - crossfadeSeconds / 2;
      const overlapEnd = overlapStart + crossfadeSeconds;

      expect(firstSliceGain!.gain.setValueAtTime.mock.calls[1]![0]).toBe(1);
      expect(firstSliceGain!.gain.setValueAtTime.mock.calls[1]![1]).toBeCloseTo(overlapStart);
      expect(firstSliceGain!.gain.linearRampToValueAtTime.mock.calls[1]![0]).toBe(0);
      expect(firstSliceGain!.gain.linearRampToValueAtTime.mock.calls[1]![1]).toBeCloseTo(overlapEnd);
      expect(secondSliceGain!.gain.setValueAtTime.mock.calls[0]![0]).toBe(0);
      expect(secondSliceGain!.gain.setValueAtTime.mock.calls[0]![1]).toBeCloseTo(overlapStart);
      expect(secondSliceGain!.gain.linearRampToValueAtTime.mock.calls[0]![0]).toBe(1);
      expect(secondSliceGain!.gain.linearRampToValueAtTime.mock.calls[0]![1]).toBeCloseTo(overlapEnd);
      expect(overlapEnd - overlapStart).toBeCloseTo(crossfadeSeconds);
    }
  });

  it('ramps both track playbackRates through M(t)/track BPM', () => {
    const buffer = { duration: 2 } as AudioBuffer;
    const scheduleTrackSlice = (
      trackId: string,
      trackBpm: number,
      playbackRateStart: number,
      playbackRateEnd: number
    ): FakeBufferSource => {
      const context = new FakeAudioContext();
      const trackGain = context.createGain();
      const firstSourceIndex = FakeBufferSource.instances.length;
      scheduleBufferSlices(
        context as unknown as BaseAudioContext,
        buffer,
        trackGain as unknown as GainNode,
        [{
          trackId,
          transitionStartBeat: 0,
          startBeat: 0,
          timelineDurationBeats: 1,
          sourceStartBeat: 0,
          durationBeats: 1,
          playbackRateStart,
          playbackRateEnd,
          crossfadeBeats: 0,
        }],
        trackBpm,
        122,
        CONTEXT_TIME
      );
      return FakeBufferSource.instances
        .slice(firstSourceIndex)
        .find(source => source.start.mock.calls[0]?.length === 3)!;
    };

    const outgoingSource = scheduleTrackSlice('outgoing', 122, 1.0, 0.9836);
    const incomingSource = scheduleTrackSlice('incoming', 120, 1.0167, 1.0);
    const outgoingStart = outgoingSource.start.mock.calls[0]!;
    const incomingStart = incomingSource.start.mock.calls[0]!;
    const outgoingEndTime = outgoingStart[0]! + outgoingStart[2]!;
    const incomingEndTime = incomingStart[0]! + incomingStart[2]!;

    expect(outgoingSource.playbackRate.setValueAtTime).toHaveBeenCalledWith(1.0, CONTEXT_TIME);
    expect(incomingSource.playbackRate.setValueAtTime).toHaveBeenCalledWith(1.0167, CONTEXT_TIME);
    expect(outgoingSource.playbackRate.linearRampToValueAtTime).toHaveBeenCalledWith(
      0.9836,
      outgoingEndTime
    );
    expect(incomingSource.playbackRate.linearRampToValueAtTime).toHaveBeenCalledWith(
      1.0,
      incomingEndTime
    );
    expect(outgoingEndTime).toBeCloseTo(CONTEXT_TIME + secondsAt(1, 122), 8);
    expect(incomingEndTime).toBeCloseTo(CONTEXT_TIME + secondsAt(1, 122), 8);
  });

  it('incoming continuation is exactly rate 1.0 at window exit', () => {
    const buffer = { duration: 20 } as AudioBuffer;
    const windowBeats = 4;
    const timelineBpm = 122;
    const sourcePositionAt = (startSourceBeat: number, trackBpm: number, beat: number) =>
      startSourceBeat + (122 * beat - 0.25 * beat * beat) / trackBpm;
    const makeSlices = (trackId: string, trackBpm: number, startSourceBeat: number) =>
      Array.from({ length: windowBeats }, (_, index) => ({
        trackId,
        transitionStartBeat: 0,
        startBeat: index,
        sourceStartBeat: sourcePositionAt(startSourceBeat, trackBpm, index),
        durationBeats:
          sourcePositionAt(startSourceBeat, trackBpm, index + 1) -
          sourcePositionAt(startSourceBeat, trackBpm, index),
        timelineDurationBeats: 1,
        playbackRateStart: (122 - 0.5 * index) / trackBpm,
        playbackRateEnd: (122 - 0.5 * (index + 1)) / trackBpm,
        crossfadeBeats: 0,
      }));
    const scheduleTrack = (trackId: string, trackBpm: number, startSourceBeat: number) => {
      const context = new FakeAudioContext();
      const trackGain = context.createGain();
      const firstSourceIndex = FakeBufferSource.instances.length;
      scheduleBufferSlices(
        context as unknown as BaseAudioContext,
        buffer,
        trackGain as unknown as GainNode,
        makeSlices(trackId, trackBpm, startSourceBeat),
        trackBpm,
        timelineBpm,
        CONTEXT_TIME,
        { stopAtWindowEnd: trackId === 'outgoing' }
      );
      const sources = FakeBufferSource.instances.slice(firstSourceIndex);
      return {
        slices: sources.filter(source => source.start.mock.calls[0]?.length === 3),
        continuation: sources.find(source => source.start.mock.calls[0]?.length === 2)!,
      };
    };

    scheduleTrack('outgoing', 122, 0);
    const incoming = scheduleTrack('incoming', 120, 10);
    const lastIncomingSlice = incoming.slices[incoming.slices.length - 1]!;
    const lastSliceStart = lastIncomingSlice.start.mock.calls[0]!;
    const lastSliceEndTime = lastSliceStart[0]! + lastSliceStart[2]!;
    const continuationStart = incoming.continuation.start.mock.calls[0]!;
    const lastIncomingEvent = makeSlices('incoming', 120, 10)[windowBeats - 1]!;
    const expectedSourceEndSeconds = secondsAt(
      lastIncomingEvent.sourceStartBeat + lastIncomingEvent.durationBeats,
      120
    );

    expect(incoming.continuation.playbackRate.setValueAtTime).toHaveBeenCalledWith(
      1.0,
      continuationStart[0]
    );
    expect(incoming.continuation.playbackRate.linearRampToValueAtTime).not.toHaveBeenCalled();
    expect(continuationStart[0]).toBeCloseTo(lastSliceEndTime, 6);
    expect(continuationStart[1]).toBeCloseTo(expectedSourceEndSeconds, 6);
    expect(incoming.continuation.stop).not.toHaveBeenCalled();
  });

  it('(f) preparePreview reports degraded when the AudioWorklet is unavailable', async () => {
    withWorklet = false;
    renderPlayer();
    const handle = await act(() => api.preparePreview());
    expect(handle.isDegraded).toBe(true);
  });

  it('plays each track at its scheduled start, applies the schedule ramps and skips the built-in 4 s ramp', async () => {
    renderPlayer();
    const schedule = shortSchedule();
    let finished = false;
    const playing = act(async () => {
      void api.playMix(tracks, { schedule }).then(() => {
        finished = true;
      });
    });
    await playing;

    await waitFor(() => expect(FakeAudio.instances[1]?.play).toHaveBeenCalledOnce());
    expect(FakeAudio.instances[0]!.play).toHaveBeenCalledOnce();

    const context = FakeAudioContext.instances[0]!;
    // gains[0] is the master gain; gains[1] and gains[2] are the per-track gains.
    const [, gainA, gainB] = context.gains as [FakeGain, FakeGain, FakeGain];
    const [rampA, rampB] = schedule.gainRamps;
    expect(gainA.gain.setValueAtTime).toHaveBeenCalledWith(1, CONTEXT_TIME);
    expect(gainA.gain.setValueAtTime).toHaveBeenCalledWith(rampA!.startGain, CONTEXT_TIME + secondsAt(rampA!.startBeat, 120));
    expect(gainA.gain.linearRampToValueAtTime.mock.calls).toEqual([[rampA!.endGain, CONTEXT_TIME + secondsAt(rampA!.endBeat, 120)]]);
    expect(gainB.gain.setValueAtTime).toHaveBeenCalledWith(0, CONTEXT_TIME);
    expect(gainB.gain.linearRampToValueAtTime.mock.calls).toEqual([[rampB!.endGain, CONTEXT_TIME + secondsAt(rampB!.endBeat, 120)]]);
    // The legacy path would ramp over CROSSFADE_SECONDS (4 s) from "now".
    for (const gain of [gainA, gainB]) {
      expect(gain.gain.cancelScheduledValues).not.toHaveBeenCalled();
      expect(gain.gain.linearRampToValueAtTime).not.toHaveBeenCalledWith(expect.anything(), CONTEXT_TIME + 4);
    }

    expect(finished).toBe(false);
    await act(async () => endAudio(1));
    await waitFor(() => expect(finished).toBe(true));
  });

  it('seeks to each analyzed downbeat and crossfades on the scheduled beat', async () => {
    renderPlayer();
    const controller = createPreviewController({ player: api, leadBeats: 0 });
    const previewTracks = [
      { ...tracks[0]!, bpm: 120, durationBeats: 0.4, T0Beats: 0.1, hasKick: false },
      { ...tracks[1]!, bpm: 120, durationBeats: 0.4, T0Beats: 0.15, hasKick: false },
    ];
    const running = controller.preview(previewTracks);

    await waitFor(() => expect(FakeAudio.instances[1]?.play).toHaveBeenCalledOnce());
    expect(FakeAudio.instances[0]!.currentTime).toBeCloseTo(0.05);
    expect(FakeAudio.instances[1]!.currentTime).toBeCloseTo(0.075);

    const schedule = controller.getState().schedule!;
    expect(schedule.gainRamps).toHaveLength(2);
    const context = FakeAudioContext.instances[0]!;
    const [, gainA, gainB] = context.gains as [FakeGain, FakeGain, FakeGain];
    expect(gainA.gain.linearRampToValueAtTime).toHaveBeenCalledWith(
      0,
      CONTEXT_TIME + secondsAt(schedule.gainRamps[0]!.endBeat, schedule.bpm)
    );
    expect(gainB.gain.linearRampToValueAtTime).toHaveBeenCalledWith(
      1,
      CONTEXT_TIME + secondsAt(schedule.gainRamps[1]!.endBeat, schedule.bpm)
    );

    await act(async () => endAudio(1));
    await running;
  });

  it('(f) without an AudioWorklet the gain ramps still apply to the native track gains', async () => {
    withWorklet = false;
    renderPlayer();
    const schedule = shortSchedule();
    await act(async () => {
      void api.playMix(tracks, { schedule });
    });
    await waitFor(() => expect(FakeAudio.instances[1]?.play).toHaveBeenCalledOnce());

    expect(FakeWorkletNode.instances).toHaveLength(0);
    const context = FakeAudioContext.instances[0]!;
    const [, gainA, gainB] = context.gains as [FakeGain, FakeGain, FakeGain];
    expect(gainA.gain.linearRampToValueAtTime).toHaveBeenCalledWith(0, CONTEXT_TIME + secondsAt(schedule.gainRamps[0]!.endBeat, 120));
    expect(gainB.gain.linearRampToValueAtTime).toHaveBeenCalledWith(1, CONTEXT_TIME + secondsAt(schedule.gainRamps[1]!.endBeat, 120));
    await act(async () => endAudio(1));
  });

  it('(c) converts beats to AudioParam seconds once: beat 100 at 120 BPM is contextNow + 50 s, at 60 BPM + 100 s', async () => {
    for (const [bpm, expectedOffset] of [[120, 50], [60, 100]] as const) {
      FakeAudio.instances = [];
      FakeAudioContext.instances = [];
      renderPlayer();
      await act(async () => {
        void api.playMix(tracks.slice(0, 1), {
          schedule: {
            startAt: CONTEXT_TIME,
            bpm,
            trackStartsBeats: [0],
            gainRamps: [{ trackIndex: 0, startBeat: 100, endBeat: 116, startGain: 1, endGain: 0 }],
          },
        });
      });
      await waitFor(() => expect(FakeAudio.instances[0]?.play).toHaveBeenCalledOnce());
      const [, gainA] = FakeAudioContext.instances[0]!.gains as [FakeGain, FakeGain];
      expect(gainA.gain.setValueAtTime).toHaveBeenCalledWith(1, CONTEXT_TIME + expectedOffset);
      expect(gainA.gain.linearRampToValueAtTime.mock.calls).toEqual([[0, CONTEXT_TIME + (expectedOffset * 116) / 100]]);
      await act(async () => api.stop());
      cleanup();
    }
  });

  it('(c) scheduleTransition takes its start in beats and hands the driver seconds: 8 beats at 120 BPM lands 4 s after now', async () => {
    renderPlayer();
    await act(() => api.preparePreview());
    const plan = { ...buildPreviewSchedule([{ bpm: 120, durationBeats: 100 }, { bpm: 120, durationBeats: 100 }], SAMPLE_RATE).transitions[0]!.plan };
    act(() => {
      api.scheduleTransition({
        plan,
        automations: [{ paramId: 'gain', targetValue: 0, time: 4, curve: 'linear' }],
        startDelayBeats: 8,
      });
    });
    const message = FakeWorkletNode.instances[0]!.port.postMessage.mock.calls
      .map(([m]) => m as { type: string; schedule?: { gain: { startFrame: number; endFrame: number }[] } })
      .find((m) => m.type === 'schedule');
    // origin = (now + 8 beats * 0.5 s) * sampleRate; the ramp lasts 4 beats = 2 s.
    expect(message!.schedule!.gain[0]).toMatchObject({
      startFrame: (CONTEXT_TIME + 4) * SAMPLE_RATE,
      endFrame: (CONTEXT_TIME + 4 + 2) * SAMPLE_RATE,
    });
  });

  it('(e) stop resolves a scheduled playMix, clears the worklet schedule and leaves no pending timer', async () => {
    const pending = new Set<number>();
    const realSet = window.setTimeout.bind(window);
    const realClear = window.clearTimeout.bind(window);
    vi.spyOn(window, 'setTimeout').mockImplementation(((handler: TimerHandler, delay?: number, ...args: unknown[]) => {
      const id = realSet(handler as () => void, delay, ...args);
      if ((delay ?? 0) >= 30_000) pending.add(id);
      return id;
    }) as typeof window.setTimeout);
    vi.spyOn(window, 'clearTimeout').mockImplementation(((id?: number) => {
      if (id !== undefined) pending.delete(id);
      realClear(id);
    }) as typeof window.clearTimeout);

    renderPlayer();
    let finished = false;
    await act(async () => {
      void api.playMix(tracks, { schedule: { startAt: CONTEXT_TIME, bpm: 120, trackStartsBeats: [0, 120], gainRamps: [] } }).then(() => {
        finished = true;
      });
    });
    await waitFor(() => expect(FakeAudio.instances[0]?.play).toHaveBeenCalledOnce());
    await waitFor(() => expect(pending.size).toBe(1));

    await act(async () => api.stop());
    await waitFor(() => expect(finished).toBe(true));

    expect(pending.size).toBe(0);
    expect(FakeAudio.instances[1]?.play).not.toHaveBeenCalled();
    expect(FakeWorkletNode.instances[0]!.port.postMessage).toHaveBeenLastCalledWith({ type: 'clear' });
    expect(screen.queryByRole('alert')).toBeNull();
  });

  it('clearSchedule flushes the worklet without touching playback', async () => {
    renderPlayer();
    await act(() => api.preparePreview());
    api.clearSchedule();
    expect(FakeWorkletNode.instances[0]!.port.postMessage).toHaveBeenLastCalledWith({ type: 'clear' });
  });

  it('rejects a schedule that does not match the queue instead of playing part of it', async () => {
    renderPlayer();
    await act(async () => {
      void api.playMix(tracks, { schedule: { startAt: CONTEXT_TIME, bpm: 120, trackStartsBeats: [0], gainRamps: [] } });
    });
    await waitFor(() => expect(screen.getByRole('alert')).toHaveTextContent('Preview schedule does not match'));
    expect(FakeAudio.instances.every((audio) => audio.play.mock.calls.length === 0)).toBe(true);
  });

  it('the real controller drives the real player end to end without sending audio to /api/v1/ingest', async () => {
    const fetchSpy = vi.spyOn(globalThis, 'fetch').mockRejectedValue(new Error('network must not be used'));
    renderPlayer();
    const controller = createPreviewController({
      player: api,
      probeDuration: async () => 0.4,
      leadBeats: 0,
    });

    const running = controller.preview(tracks.map((track) => ({ ...track, bpm: 120 })));
    await waitFor(() => expect(FakeAudio.instances[1]?.play).toHaveBeenCalledOnce());

    const worklet = FakeWorkletNode.instances[0]!;
    const posted = worklet.port.postMessage.mock.calls.map(([message]) => (message as { type: string }).type);    // The worklet gain is a master gain: the per-track crossfade must never reach it, and with no
    // chop automations (KI-A16) the driver posts nothing, so the master stays at unity.
    expect(posted).not.toContain('schedule');
    expect(controller.getState()).toMatchObject({ status: 'playing', degraded: false });

    await act(async () => endAudio(1));
    await running;
    expect(controller.getState().status).toBe('idle');
    expect(fetchSpy.mock.calls.filter(([input]) => String(input).includes('/api/v1/ingest'))).toEqual([]);
    expect(fetchSpy).not.toHaveBeenCalled();
    expect(fetchAudioBlobMock).not.toHaveBeenCalled();
  });
});
