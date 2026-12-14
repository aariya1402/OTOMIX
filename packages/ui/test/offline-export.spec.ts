import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { buildChopSchedule, encodeWav, EXPORT_FORMATS } from '@otomix/core';
import type { TransitionPlan } from '@otomix/core';
import {
  exportMixToBytes,
  renderMixOffline,
} from '../src/audio/offline-export';
import {
  MAX_BUFFER_SLICES_PER_TRACK,
  scheduleBufferSlices,
} from '../src/audio/slice-scheduler';
import { beatsToSeconds } from '../src/audio/beat-time';
import { buildPreviewSchedule } from '../src/preview/schedule';
import {
  StubAudioBuffer,
  StubBufferSource,
  StubWorkletNode,
  decodeWavForTest,
  installOfflineStub,
  removeOfflineStub,
  rms,
  StubOfflineContext,
} from './helpers/offline-audio-stub';

const RATE = 44100;

const plan: TransitionPlan = {
  rung: 'RUNG_FOUR_BAR_CROSSFADE',
  reason: 'test',
  tInSeconds: 0,
  tOutSeconds: 8,
  inBeatIndex: 0,
  outBeatIndex: 16,
  alignToSeconds: 0,
  mappedBpm: 120,
  windowBeats: 8,
};

function tone(seconds: number, freq: number, amp = 0.5): Float32Array {
  const frames = Math.round(seconds * RATE);
  const out = new Float32Array(frames);
  for (let i = 0; i < frames; i++) out[i] = amp * Math.sin((2 * Math.PI * freq * i) / RATE);
  return out;
}

/** A fresh encoded file each call, because decoding consumes the buffer. */
function wavFile(samples: Float32Array): ArrayBuffer {
  const wav = encodeWav([samples], RATE);
  return wav.buffer.slice(wav.byteOffset, wav.byteOffset + wav.byteLength) as ArrayBuffer;
}

function maxDifference(a: Float32Array, b: Float32Array, from = 0, to = Math.min(a.length, b.length)): number {
  let max = 0;
  for (let i = from; i < to; i++) max = Math.max(max, Math.abs(a[i]! - b[i]!));
  return max;
}

let createContext: ReturnType<typeof installOfflineStub>;

beforeEach(() => {
  createContext = installOfflineStub();
});

afterEach(() => {
  removeOfflineStub();
});

describe('renderMixOffline', () => {
  it('reports increasing render progress at suspension points and completes at 100%', async () => {
    const progress: Array<{ stage: string; percent: number | null }> = [];
    await renderMixOffline({
      sources: [wavFile(tone(8, 440))],
      createContext,
      onProgress: ({ stage, percent }) => progress.push({ stage, percent }),
    });

    const renderProgress = progress.filter((update) => update.stage === 'rendering');
    expect(renderProgress.length).toBeGreaterThan(2);
    expect(renderProgress[0]?.percent).toBe(0);
    expect(renderProgress[renderProgress.length - 1]?.percent).toBe(100);
    expect(renderProgress.slice(1).every((update, index) =>
      update.percent! >= renderProgress[index]!.percent!
    )).toBe(true);
    expect(StubOfflineContext.instances.find((context) => context.length > 1)!.suspendCalls.length)
      .toBeGreaterThan(1);
  });

  it('(d) an identity schedule leaves the signal unchanged (no accidental gain)', async () => {
    const dry = decodeWavForTest(wavFile(tone(1, 440))).channels[0]!;
    const rendered = await renderMixOffline({ sources: [wavFile(tone(1, 440))], createContext });

    expect(rendered.channels).toHaveLength(2);
    expect(rendered.channels[0]!.length).toBe(RATE);
    expect(rendered.dspDegraded).toBe(false);
    expect(maxDifference(rendered.channels[0]!, dry)).toBeLessThan(1e-5);
    expect(maxDifference(rendered.channels[1]!, dry)).toBeLessThan(1e-5);
    expect(StubWorkletNode.instances).toHaveLength(1);
  });

  it('routes each track through its own EQ branch and applies keyed EQ to only that track', async () => {
    await renderMixOffline({
      sources: [wavFile(tone(1, 100)), wavFile(tone(1, 100))],
      trackTimings: [{ trackId: 'outgoing' }, { trackId: 'incoming' }],
      createContext,
      settleDelayMs: 0,
      transitions: [{
        plan,
        automations: [{ paramId: 'eq.outgoing.low.gainDb', targetValue: -24, time: 0, curve: 'step' }],
      }],
    });

    const context = StubOfflineContext.instances.at(-1)!;
    const lows = context.biquads.filter((node) => node.type === 'lowshelf');
    expect(lows).toHaveLength(2);
    expect(lows[0]).not.toBe(lows[1]);
    expect(StubBufferSource.instances[0]!.hasOutput(context.gains[1]!)).toBe(true);
    expect(StubBufferSource.instances[1]!.hasOutput(context.gains[2]!)).toBe(true);
    expect(context.gains[1]!.hasOutput(lows[0]!)).toBe(true);
    expect(context.gains[2]!.hasOutput(lows[1]!)).toBe(true);
    expect(lows[0]!.gain.scheduledValues).toContain(-24);
    expect(lows[1]!.gain.scheduledValues).not.toContain(-24);
    expect(lows[1]!.gain.value).toBe(0);
  });

  it('renders generated source slices and applies generated track-keyed EQ sweeps', async () => {
    const kickPositions = Array.from({ length: 40 }, (_, beat) => beat);
    const schedule = buildPreviewSchedule([
      { trackId: 'outgoing', bpm: 120, durationBeats: 40, T0Beats: 0, hasKick: true, kickPositions },
      { trackId: 'incoming', bpm: 120, durationBeats: 40, T0Beats: 0, hasKick: true, kickPositions },
    ], RATE);
    await renderMixOffline({
      sources: [wavFile(tone(20, 100)), wavFile(tone(20, 100))],
      trackTimings: [
        { trackId: 'outgoing', bpm: 120, T0Beats: 0, hasKick: true, kickPositions },
        { trackId: 'incoming', bpm: 120, T0Beats: 0, hasKick: true, kickPositions },
      ],
      createContext,
      settleDelayMs: 0,
    });

    const sliceSources = StubBufferSource.instances.filter((source) => source.startDuration !== undefined);
    const firstScheduledSlice = schedule.slices.find((slice) => slice.trackId === 'outgoing')!;
    const expectedStartTime = beatsToSeconds(
      firstScheduledSlice.transitionStartBeat + firstScheduledSlice.startBeat,
      120
    );
    const expectedSourceOffset = beatsToSeconds(firstScheduledSlice.sourceStartBeat, 120);
    const nominalSliceDuration = beatsToSeconds(firstScheduledSlice.timelineDurationBeats, 120);
    const sliceCrossfadeDuration = Math.min(
      beatsToSeconds(firstScheduledSlice.crossfadeBeats, 120),
      nominalSliceDuration / 2
    );
    const expectedSourceDuration = nominalSliceDuration + sliceCrossfadeDuration / 2;
    expect(sliceSources.length).toBeGreaterThan(0);
    // The offline scheduler must honor the preview schedule's offsets.
    // The anchor selection is a heuristic and can shift; this asserts the
    // invariant, not a specific beat.
    expect(sliceSources[0]!.startTime).toBeCloseTo(expectedStartTime, 6);
    expect(sliceSources[0]!.startOffset).toBeCloseTo(expectedSourceOffset, 6);
    expect(sliceSources[0]!.startDuration).toBeCloseTo(expectedSourceDuration, 6);

    const context = StubOfflineContext.instances.at(-1)!;
    const lows = context.biquads.filter((node) => node.type === 'lowshelf');
    expect(lows).toHaveLength(2);
    expect(lows[0]!.gain.scheduledValues).toContain(-24);
    expect(lows[1]!.gain.scheduledValues).toContain(-24);
    expect(lows[1]!.gain.scheduledValues).toContain(0);
  }, 15_000);

  it('stops outgoing source at window end', () => {
    const bufferLength = RATE * 6;
    const channels = [new Float32Array(bufferLength), new Float32Array(bufferLength)];
    const buffer = new StubAudioBuffer(channels, RATE);
    const windowBeats = 4;
    const timelineBpm = 120;
    const windowEndSeconds = (windowBeats * 60) / timelineBpm;
    const makeSlices = (trackId: string) => Array.from({ length: 4 }, (_, index) => ({
      trackId,
      transitionStartBeat: 0,
      startBeat: index,
      sourceStartBeat: index,
      durationBeats: 1,
      timelineDurationBeats: 1,
      playbackRateStart: 1,
      playbackRateEnd: 1,
      crossfadeBeats: 0,
    }));
    const scheduleTrack = (trackId: string, stopAtWindowEnd: boolean) => {
      const context = new StubOfflineContext(2, bufferLength, RATE);
      const gain = context.createGain();
      const firstSourceIndex = StubBufferSource.instances.length;
      scheduleBufferSlices(
        context as unknown as BaseAudioContext,
        buffer as unknown as AudioBuffer,
        gain as unknown as GainNode,
        makeSlices(trackId),
        timelineBpm,
        timelineBpm,
        0,
        { stopAtWindowEnd }
      );
      return StubBufferSource.instances.slice(firstSourceIndex);
    };

    const outgoingSources = scheduleTrack('outgoing', true);
    const incomingSources = scheduleTrack('incoming', false);
    const outgoingSlices = outgoingSources.filter(source => source.startDuration !== undefined);
    const incomingSlices = incomingSources.filter(source => source.startDuration !== undefined);
    const lastOutgoingSlice = outgoingSlices[outgoingSlices.length - 1]!;
    const lastIncomingSlice = incomingSlices[incomingSlices.length - 1]!;
    const incomingContinuation = incomingSources.find(source => source.startDuration === undefined)!;

    expect(lastOutgoingSlice.stopTime).toBeCloseTo(windowEndSeconds, 6);
    expect(outgoingSlices.every(source => source.stopTime! <= windowEndSeconds)).toBe(true);
    expect(lastIncomingSlice.startTime + lastIncomingSlice.startDuration!).toBeGreaterThanOrEqual(
      windowEndSeconds - 1e-6
    );
    expect(incomingContinuation.stopCalls).toEqual([]);
  });

  it('schedules a 16-bar default 1/16 grid for both tracks', () => {
    const grid = Array.from({ length: 65 }, (_, beat) => beat);
    const pairedSlices = buildChopSchedule(
      { trackId: 'outgoing', bpm: 120, grid, downbeatPositions: [0] },
      { trackId: 'incoming', bpm: 120, grid, downbeatPositions: [0] },
      64,
      {
        windowStartBeat: 0,
        tempoCurve: [
          { beat: 0, bpm: 120 },
          { beat: 64, bpm: 120 },
        ],
      }
    );
    const trackSlices = ['outgoing', 'incoming'].map((trackId) =>
      pairedSlices
        .filter((slice) => slice.trackId === trackId)
        .map((slice) => ({
          trackId: slice.trackId,
          transitionStartBeat: 0,
          startBeat: slice.startBeat,
          sourceStartBeat: slice.sourceStartBeat,
          durationBeats: slice.durationBeats,
          timelineDurationBeats: slice.timelineDurationBeats,
          playbackRateStart: slice.playbackRateStart,
          playbackRateEnd: slice.playbackRateEnd,
          crossfadeBeats: slice.crossfadeBeats,
        }))
    );

    expect(trackSlices.map((slices) => slices.length)).toEqual([256, 256]);
    expect(trackSlices[0]!.length + trackSlices[1]!.length).toBe(512);
    expect(trackSlices.every((slices) => slices.length <= MAX_BUFFER_SLICES_PER_TRACK)).toBe(true);
    expect(trackSlices[0]!.length + trackSlices[1]!.length).toBeLessThanOrEqual(
      MAX_BUFFER_SLICES_PER_TRACK * 2
    );

    const context = new StubOfflineContext(2, 1, RATE);
    const buffer = { duration: 64 } as AudioBuffer;
    const scheduled = trackSlices.map((slices) =>
      scheduleBufferSlices(
        context as unknown as BaseAudioContext,
        buffer,
        context.createGain() as unknown as GainNode,
        slices,
        120,
        120
      )
    );

    expect(StubBufferSource.instances.filter((source) => source.startDuration !== undefined)).toHaveLength(512);
    expect(scheduled.flatMap((result) => result.sources)).toHaveLength(514);

    const middleTrackSlices = [
      ...trackSlices[0]!,
      ...trackSlices[0]!.map((slice) => ({ ...slice, transitionStartBeat: 64 })),
    ];
    expect(middleTrackSlices).toHaveLength(MAX_BUFFER_SLICES_PER_TRACK);
    expect(() =>
      scheduleBufferSlices(
        context as unknown as BaseAudioContext,
        buffer,
        context.createGain() as unknown as GainNode,
        middleTrackSlices,
        120,
        120
      )
    ).not.toThrow();
  });

  it('(c) a chop window from DspPort.scheduleTransition silences exactly that range and nothing else', async () => {
    const source = tone(2, 440);
    const dry = (await renderMixOffline({ sources: [wavFile(source)], createContext })).channels[0]!;
    const chopped = await renderMixOffline({
      sources: [wavFile(source)],
      createContext,
      settleDelayMs: 0,
      transitions: [{ plan, automations: [{ paramId: 'chop.mute', targetValue: 0.25, time: 1, curve: 'step' }] }],
    });

    const message = StubWorkletNode.instances.at(-1)!.received[0] as {
      type: string;
      schedule: { chops: { startFrame: number; endFrame: number }[] };
    };
    expect(message.type).toBe('schedule');
    const { startFrame, endFrame } = message.schedule.chops[0]!;
    expect(startFrame).toBe(22050);
    expect(endFrame - startFrame).toBeGreaterThanOrEqual(5512);
    expect(endFrame - startFrame).toBeLessThanOrEqual(5513);

    const wet = chopped.channels[0]!;
    const ramp = 400;
    expect(rms(dry, startFrame + ramp, endFrame - ramp)).toBeGreaterThan(0.3);
    expect(rms(wet, startFrame + ramp, endFrame - ramp)).toBe(0);
    expect(maxDifference(wet, dry, 0, startFrame - 1)).toBeLessThan(1e-5);
    expect(maxDifference(wet, dry, endFrame + 1, dry.length)).toBeLessThan(1e-5);
  });

  it('applies native filter automation through the same graph as playback', async () => {
    const source = tone(1, 4000);
    const rendered = await renderMixOffline({
      sources: [wavFile(source)],
      createContext,
      settleDelayMs: 0,
      transitions: [{ plan, automations: [{ paramId: 'filter.cutoffHz', targetValue: 200, time: 0, curve: 'step' }] }],
    });
    const wet = rendered.channels[0]!;
    expect(rms(wet, 20000, 40000)).toBeLessThan(rms(source, 20000, 40000) / 10);
  });

  it('crossfades queued tracks with the live player timeline (fade = min(4 s, both lengths))', async () => {
    const a = tone(5, 440);
    const b = tone(5, 880);
    const rendered = await renderMixOffline({ sources: [wavFile(a), wavFile(b)], createContext });
    const left = rendered.channels[0]!;
    const dryA = decodeWavForTest(wavFile(a)).channels[0]!;
    const dryB = decodeWavForTest(wavFile(b)).channels[0]!;

    expect(rendered.duration).toBeCloseTo(6, 9);
    expect(left.length).toBe(6 * RATE);
    expect(StubBufferSource.instances.map((source) => source.startTime)).toEqual([0, 1]);
    expect(maxDifference(left, dryA, 0, RATE - 10)).toBeLessThan(1e-5);
    const bStart = RATE;
    const tailFrom = 5 * RATE + 1000;
    for (let i = tailFrom; i < left.length - 1; i += 997) {
      expect(Math.abs(left[i]! - dryB[i - bStart]!)).toBeLessThan(1e-5);
    }
    const mid = 3 * RATE;
    expect(Math.abs(left[mid]! - 0.5 * (dryA[mid]! + dryB[mid - bStart]!))).toBeLessThan(1e-4);
  });

  it('uses the preview beat schedule and seeks each source to its first downbeat', async () => {
    // MT-15: both tracks align to the outgoing anchor
    // (windowStartBeat = T0Beats = 4). Crossfade runs 0–4s;
    // mix length reflects both sources' remaining playable durations.
    const a = tone(10, 440);
    const b = tone(10, 880);
    const rendered = await renderMixOffline({
      sources: [wavFile(a), wavFile(b)],
      trackTimings: [
        { bpm: 120, T0Beats: 4, hasKick: false },
        { bpm: 120, T0Beats: 4, hasKick: false },
      ],
      createContext,
    });

    expect(StubBufferSource.instances.map((source) => source.startTime)).toEqual([0, 0]);
    expect(StubBufferSource.instances.map((source) => source.startOffset)).toEqual([2, 2]);
    expect(rendered.duration).toBe(8);
    expect(rendered.channels[0]).toHaveLength(8 * RATE);
    const midpointFrame = 2 * RATE + 137;
    const midpointTime = midpointFrame / RATE;
    const incomingGain = midpointTime / 4;
    const dryA = decodeWavForTest(wavFile(a)).channels[0]!;
    const dryB = decodeWavForTest(wavFile(b)).channels[0]!;
    const expectedBlend =
      (1 - incomingGain) * dryA[4 * RATE + 137]! +
      incomingGain * dryB[4 * RATE + 137]!;
    expect(rendered.channels[0]![midpointFrame]).toBeCloseTo(expectedBlend, 5);
  });

  it('uses the duration-based crossfade when BPM or downbeat metadata is missing', async () => {
    await renderMixOffline({
      sources: [wavFile(tone(10, 440)), wavFile(tone(12, 880))],
      trackTimings: [
        { bpm: 120, T0Beats: 4, hasKick: false },
        { bpm: 120, hasKick: false },
      ],
      createContext,
    });

    expect(StubBufferSource.instances.map((source) => source.startTime)).toEqual([0, 6]);
    expect(StubBufferSource.instances.map((source) => source.startOffset)).toEqual([0, 0]);
  });

  it('(f) keeps rendering and reports degraded DSP when AudioWorklet is unavailable', async () => {
    removeOfflineStub();
    const noWorklet = installOfflineStub({ withWorklet: false });
    delete (globalThis as Record<string, unknown>).AudioWorkletNode;
    const source = tone(2, 440);
    const rendered = await renderMixOffline({
      sources: [wavFile(source)],
      createContext: noWorklet,
      settleDelayMs: 0,
      transitions: [{ plan, automations: [{ paramId: 'chop.mute', targetValue: 0.25, time: 1, curve: 'step' }] }],
    });
    const dry = decodeWavForTest(wavFile(source)).channels[0]!;
    expect(rendered.dspDegraded).toBe(true);
    expect(maxDifference(rendered.channels[0]!, dry)).toBeLessThan(1e-5);
  });

  it('fails clearly for no tracks, undecodable tracks, and a cancelled export', async () => {
    await expect(renderMixOffline({ sources: [], createContext })).rejects.toThrow(RangeError);
    await expect(renderMixOffline({ sources: [new ArrayBuffer(64)], createContext })).rejects.toThrow(
      /Track 1 could not be decoded/
    );
    const controller = new AbortController();
    controller.abort();
    await expect(
      renderMixOffline({ sources: [wavFile(tone(1, 440))], createContext, signal: controller.signal })
    ).rejects.toMatchObject({ name: 'AbortError' });
  });

  it('rejects a rendered AudioBuffer with no duration or samples', async () => {
    const emptyContextFactory = (channels: number, frames: number, sampleRate: number) => {
      const context = createContext(channels, frames, sampleRate);
      if (frames > 1) {
        context.startRendering = async () => ({
          length: 0,
          duration: 0,
          numberOfChannels: 2,
          getChannelData: () => new Float32Array(0),
        } as unknown as AudioBuffer);
      }
      return context;
    };

    await expect(renderMixOffline({
      sources: [wavFile(tone(1, 440))],
      createContext: emptyContextFactory,
    })).rejects.toThrow(
      'Export failed: The generated mix is empty. Check if the queued tracks have valid audio.'
    );
  });
});

describe('exportMixToBytes', () => {
  it('exports a non-empty mix with a 16-bar default 1/16 transition', async () => {
    const source = wavFile(tone(0.5, 440));
    const decodedBuffer = new StubAudioBuffer(
      [Float32Array.of(0.25), Float32Array.of(0.25)],
      RATE
    );
    Object.defineProperty(decodedBuffer, 'duration', { value: 64 });
    const renderedSamples = tone(1, 440);
    const renderedBuffer = new StubAudioBuffer(
      [renderedSamples, new Float32Array(renderedSamples)],
      RATE
    );
    const transitionContextFactory = (channels: number, frames: number, sampleRate: number) => {
      const context = createContext(channels, frames, sampleRate);
      if (frames === 1) {
        vi.spyOn(context, 'decodeAudioData').mockResolvedValue(
          decodedBuffer as unknown as AudioBuffer
        );
      } else {
        vi.spyOn(context, 'startRendering').mockResolvedValue(
          renderedBuffer as unknown as AudioBuffer
        );
      }
      return context;
    };
    const kickPositions = Array.from({ length: 129 }, (_, beat) => beat);
    const downbeatPositions = Array.from({ length: 33 }, (_, index) => index * 4);

    const exported = await exportMixToBytes({
      sources: [source, source.slice(0)],
      trackTimings: [
        {
          trackId: 'outgoing',
          bpm: 120,
          T0Beats: 0,
          downbeatPositions,
          hasKick: true,
          kickPositions,
        },
        {
          trackId: 'incoming',
          bpm: 120,
          T0Beats: 0,
          downbeatPositions,
          hasKick: true,
          kickPositions,
        },
      ],
      createContext: transitionContextFactory,
      format: 'wav',
    });

    expect(StubBufferSource.instances.filter((bufferSource) =>
      bufferSource.startDuration !== undefined
    )).toHaveLength(512);
    expect(exported.bytes.byteLength).toBeGreaterThan(RATE * 4);
    expect(exported.duration).toBeCloseTo(96);
  });

  it('reports loading, rendering, and encoding stages', async () => {
    const stages: string[] = [];

    await exportMixToBytes({
      sources: [wavFile(tone(0.5, 440))],
      createContext,
      format: 'wav',
      onStage: (stage) => stages.push(stage),
    });

    expect(stages).toEqual(['loading', 'rendering', 'encoding']);
  });

  it('exports mixes longer than 30 minutes through encoding', async () => {
    const longDuration = 31 * 60;
    const decodedBuffer = new StubAudioBuffer([Float32Array.of(0.25)], RATE);
    Object.defineProperty(decodedBuffer, 'duration', { value: longDuration });
    const renderedBuffer = new StubAudioBuffer([Float32Array.of(0.25), Float32Array.of(0.25)], RATE);
    const longDurationContextFactory = (channels: number, frames: number, sampleRate: number) => {
      const context = createContext(channels, frames, sampleRate);
      if (frames === 1) {
        vi.spyOn(context, 'decodeAudioData').mockResolvedValue(decodedBuffer as unknown as AudioBuffer);
      } else {
        vi.spyOn(context, 'startRendering').mockResolvedValue(renderedBuffer as unknown as AudioBuffer);
      }
      return context;
    };
    const stages: string[] = [];

    const exported = await exportMixToBytes({
      sources: [wavFile(tone(0.5, 440))],
      createContext: longDurationContextFactory,
      format: 'wav',
      onStage: (stage) => stages.push(stage),
    });

    expect(exported.duration).toBe(longDuration);
    expect(exported.bytes.byteLength).toBeGreaterThan(0);
    expect(stages).toEqual(['loading', 'rendering', 'encoding']);
  });

  it('(a) WAV: RIFF header is correct and PCM matches the offline render', async () => {
    const source = tone(1, 440);
    const exported = await exportMixToBytes({ sources: [wavFile(source)], createContext, format: 'wav' });
    const rendered = await renderMixOffline({ sources: [wavFile(source)], createContext });

    const view = new DataView(exported.bytes.buffer, exported.bytes.byteOffset, exported.bytes.byteLength);
    expect(String.fromCharCode(...exported.bytes.subarray(0, 4))).toBe('RIFF');
    expect(String.fromCharCode(...exported.bytes.subarray(8, 12))).toBe('WAVE');
    expect(view.getUint16(22, true)).toBe(2);
    expect(view.getUint32(24, true)).toBe(RATE);
    expect(view.getUint32(40, true)).toBe(RATE * 4);

    const decoded = decodeWavForTest(exported.bytes.buffer.slice(exported.bytes.byteOffset) as ArrayBuffer);
    expect(decoded.channels).toHaveLength(2);
    for (let channel = 0; channel < 2; channel++) {
      expect(maxDifference(decoded.channels[channel]!, rendered.channels[channel]!)).toBeLessThanOrEqual(2 / 32768);
    }
  });

  it('(c) the exported file contains silence in the chop window and audio around it', async () => {
    const exported = await exportMixToBytes({
      sources: [wavFile(tone(2, 440))],
      createContext,
      format: 'wav',
      settleDelayMs: 0,
      transitions: [{ plan, automations: [{ paramId: 'chop.mute', targetValue: 0.25, time: 1, curve: 'step' }] }],
    });
    const left = decodeWavForTest(exported.bytes.buffer.slice(exported.bytes.byteOffset) as ArrayBuffer).channels[0]!;
    const before = rms(left, 0, 22000);
    const inside = rms(left, 22050 + 400, 22050 + 5512 - 400);
    const after = rms(left, 28000, 44100);
    expect(before).toBeGreaterThan(0.3);
    expect(inside).toBe(0);
    expect(after).toBeGreaterThan(0.3);
  });

  it('(d) the output is a WAV/FLAC container, never WebM and never a Blob', async () => {
    for (const format of ['wav', 'flac'] as const) {
      const exported = await exportMixToBytes({ sources: [wavFile(tone(0.5, 440))], createContext, format });
      expect(exported.bytes).toBeInstanceOf(Uint8Array);
      expect(exported.bytes).not.toBeInstanceOf(Blob);
      expect(Array.from(exported.bytes.subarray(0, 4))).not.toEqual([0x1a, 0x45, 0xdf, 0xa3]);
      expect(String.fromCharCode(...exported.bytes.subarray(0, 4))).toBe(format === 'wav' ? 'RIFF' : 'fLaC');
    }
  });

  it('(f) refuses a format flagged unavailable before rendering anything', async () => {
    const mp3 = EXPORT_FORMATS.find((format) => format.id === 'mp3')!;
    const original = { ...mp3 };
    Object.assign(mp3, { available: false, unavailableReason: 'disabled for test' });
    try {
      const factory = vi.fn(createContext);
      await expect(
        exportMixToBytes({ sources: [wavFile(tone(0.5, 440))], createContext: factory, format: 'mp3' })
      ).rejects.toThrow(/MP3 export is unavailable/);
      expect(factory).not.toHaveBeenCalled();
    } finally {
      Object.assign(mp3, original);
    }
  });
});
