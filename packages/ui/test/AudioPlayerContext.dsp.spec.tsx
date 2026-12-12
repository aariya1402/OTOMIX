import { cleanup, fireEvent, render, screen, waitFor } from '@testing-library/react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import type { TransitionPlan } from '@otomix/core';

const { fetchAudioBlobMock } = vi.hoisted(() => ({ fetchAudioBlobMock: vi.fn() }));
vi.mock('../src/api/client', () => ({ fetchAudioBlob: fetchAudioBlobMock }));

import { AudioPlayerProvider, useAudioPlayer } from '../src/audio/AudioPlayerContext';

const track = { trackId: 'local-1', title: 'Local', localUrl: 'blob:local-1' };
const incomingTrack = { trackId: 'local-2', title: 'Incoming', localUrl: 'blob:local-2' };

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

class FakeParam {
  value: number;
  setValueAtTime = vi.fn();
  cancelScheduledValues = vi.fn();
  linearRampToValueAtTime = vi.fn();
  exponentialRampToValueAtTime = vi.fn();
  constructor(value = 0) {
    this.value = value;
  }
}

class FakeNode {
  readonly outputs: unknown[] = [];
  connect = vi.fn((target: unknown) => {
    this.outputs.push(target);
  });
  disconnect = vi.fn(() => {
    this.outputs.length = 0;
  });
}

class FakeGain extends FakeNode {
  readonly gain = new FakeParam(1);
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
  constructor(
    readonly context: unknown,
    readonly name: string,
    readonly options: Record<string, unknown>
  ) {
    super();
    FakeWorkletNode.instances.push(this);
  }
}

class FakeAudio extends EventTarget {
  static instances: FakeAudio[] = [];
  readonly duration = 1;
  readonly readyState = 1;
  readonly currentSrc = 'blob:audio';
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

interface ContextOptions {
  readonly withWorklet: boolean;
  readonly addModule?: () => Promise<void>;
}
let contextOptions: ContextOptions = { withWorklet: true };

class FakeAudioContext {
  static instances: FakeAudioContext[] = [];
  readonly currentTime = 10;
  readonly sampleRate = 48000;
  readonly destination = new FakeNode();
  readonly state = 'running';
  readonly gains: FakeGain[] = [];
  readonly biquads: FakeBiquad[] = [];
  readonly sources: FakeNode[] = [];
  readonly audioWorklet: { addModule: ReturnType<typeof vi.fn> } | undefined;
  resume = vi.fn(async () => {});
  close = vi.fn(async () => {});
  createGain = vi.fn(() => {
    const gain = new FakeGain();
    this.gains.push(gain);
    return gain;
  });
  createBiquadFilter = vi.fn(() => {
    const biquad = new FakeBiquad();
    this.biquads.push(biquad);
    return biquad;
  });
  createMediaStreamDestination = vi.fn(() => Object.assign(new FakeNode(), { stream: {} }));
  createMediaElementSource = vi.fn(() => {
    const source = new FakeNode();
    this.sources.push(source);
    return source;
  });

  constructor() {
    this.audioWorklet = contextOptions.withWorklet
      ? { addModule: vi.fn(contextOptions.addModule ?? (async () => {})) }
      : undefined;
    FakeAudioContext.instances.push(this);
  }
}

function Probe(): React.ReactElement {
  const player = useAudioPlayer();
  return (
    <div>
      <button onClick={() => void player.playTrack(track)}>Play</button>
      <button onClick={() => void player.playMix([track, incomingTrack])}>Play both</button>
      <button onClick={player.stop}>Stop</button>
      <button
        onClick={() =>
          player.scheduleTransition({
            plan,
            automations: [
              { paramId: 'gain', targetValue: 0, time: 2, curve: 'linear' },
              { paramId: 'chop.mute', targetValue: 0.5, time: 4, curve: 'step' },
              { paramId: 'eq.low.gainDb', targetValue: -12, time: 4, curve: 'linear' },
              { paramId: 'filter.cutoffHz', targetValue: 800, time: 4, curve: 'exponential' },
            ],
          })
        }
      >
        Schedule
      </button>
      <button
        onClick={() =>
          player.scheduleTransition({
            plan,
            automations: [
              { paramId: 'eq.local-1.low.gainDb', targetValue: -24, time: 4, curve: 'linear' },
            ],
          })
        }
      >
        Schedule keyed EQ
      </button>
      <output data-testid="degraded">{String(player.isDspDegraded)}</output>
      <output data-testid="track">{player.currentTrackId ?? 'stopped'}</output>
      {player.error && <p role="alert">{player.error}</p>}
    </div>
  );
}

describe('AudioPlayerContext DSP chain (Item 7)', () => {
  beforeEach(() => {
    contextOptions = { withWorklet: true };
    FakeAudio.instances = [];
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

  async function startPlayback() {
    render(
      <AudioPlayerProvider>
        <Probe />
      </AudioPlayerProvider>
    );
    fireEvent.click(screen.getByRole('button', { name: 'Play' }));
    await waitFor(() => expect(FakeAudio.instances[0]?.play).toHaveBeenCalledOnce());
    return FakeAudioContext.instances[0]!;
  }

  async function startPairPlayback() {
    render(
      <AudioPlayerProvider>
        <Probe />
      </AudioPlayerProvider>
    );
    fireEvent.click(screen.getByRole('button', { name: 'Play both' }));
    await waitFor(() => expect(FakeAudio.instances[1]?.play).toHaveBeenCalledOnce());
    return FakeAudioContext.instances[0]!;
  }

  it('loads the worklet module and routes tracks through EQ and the worklet to the master gain', async () => {
    const context = await startPlayback();
    expect(context.audioWorklet!.addModule).toHaveBeenCalledOnce();
    expect(typeof context.audioWorklet!.addModule.mock.calls[0]![0]).toBe('string');

    const worklet = FakeWorkletNode.instances[0]!;
    expect(worklet.name).toBe('otomix-processor');
    expect(worklet.options).toMatchObject({ channelCount: 2, channelCountMode: 'explicit', outputChannelCount: [2] });

    const [eqLow, eqMid, eqHigh] = context.biquads.filter((node) => node.type !== 'lowpass') as [
      FakeBiquad,
      FakeBiquad,
      FakeBiquad,
    ];
    expect([eqLow.type, eqMid.type, eqHigh.type]).toEqual(['lowshelf', 'peaking', 'highshelf']);
    expect(eqLow.outputs).toEqual([eqMid]);
    expect(eqMid.outputs).toEqual([eqHigh]);
    expect(eqHigh.outputs).toEqual([worklet]);

    const masterGain = context.gains[0]!;
    expect(worklet.outputs).toEqual([masterGain]);
    const trackGain = context.gains[1]!;
    expect(trackGain.outputs).toEqual([eqLow]);
    expect(screen.getByTestId('degraded')).toHaveTextContent('false');
  });

  it('scheduleTransition reaches the worklet port and the native EQ/filter params', async () => {
    const context = await startPlayback();
    fireEvent.click(screen.getByRole('button', { name: 'Schedule' }));

    const worklet = FakeWorkletNode.instances[0]!;
    const message = worklet.port.postMessage.mock.calls.at(-1)![0] as {
      type: string;
      schedule: { gain: { startFrame: number; endFrame: number; endGain: number }[]; chops: { startFrame: number }[] };
    };
    expect(message.type).toBe('schedule');
    // context.currentTime = 10 s at 48 kHz, 120 bpm -> 24000 frames per beat.
    expect(message.schedule.gain[0]).toMatchObject({ startFrame: 480000, endFrame: 480000 + 48000, endGain: 0 });
    expect(message.schedule.chops[0]!.startFrame).toBe(480000 + 96000);

    const eqLow = context.biquads.find((node) => node.type === 'lowshelf')!;
    expect(eqLow.gain.linearRampToValueAtTime).toHaveBeenCalledWith(-12, 12);

    const filter = context.biquads.find((node) => node.type === 'lowpass')!;
    expect(filter.frequency.exponentialRampToValueAtTime).toHaveBeenCalledWith(800, 12);
    const eqHigh = context.biquads.find((node) => node.type === 'highshelf')!;
    expect(eqHigh.outputs).toEqual([filter]);
    expect(filter.outputs).toEqual([FakeWorkletNode.instances[0]]);
  });

  it('stopping playback flushes the worklet schedule and releases the filter', async () => {
    const context = await startPlayback();
    fireEvent.click(screen.getByRole('button', { name: 'Schedule' }));
    const worklet = FakeWorkletNode.instances[0]!;
    fireEvent.click(screen.getByRole('button', { name: 'Stop' }));
    expect(worklet.port.postMessage).toHaveBeenLastCalledWith({ type: 'clear' });
    expect(context.biquads.find((node) => node.type === 'highshelf')!.outputs).toEqual([worklet]);
    expect(context.biquads.find((node) => node.type === 'lowshelf')!.gain.setValueAtTime).toHaveBeenLastCalledWith(0, 10);
  });

  it('routes each track through an independent EQ branch and applies keyed EQ to only that track', async () => {
    const context = await startPairPlayback();
    const lows = context.biquads.filter((node) => node.type === 'lowshelf');
    expect(lows).toHaveLength(2);
    expect(context.gains[1]!.outputs).toEqual([lows[0]]);
    expect(context.gains[2]!.outputs).toEqual([lows[1]]);
    expect(lows[0]).not.toBe(lows[1]);

    fireEvent.click(screen.getByRole('button', { name: 'Schedule keyed EQ' }));
    expect(lows[0]!.gain.linearRampToValueAtTime).toHaveBeenCalledWith(-24, 12);
    expect(lows[1]!.gain.linearRampToValueAtTime).not.toHaveBeenCalled();
    expect(lows[1]!.gain.value).toBe(0);
  });

  it('(f) without AudioWorklet it still plays, reports degraded, and scheduleTransition does not crash', async () => {
    contextOptions = { withWorklet: false };
    const context = await startPlayback();
    expect(FakeWorkletNode.instances).toHaveLength(0);
    expect(screen.getByTestId('degraded')).toHaveTextContent('true');
    expect(screen.getByTestId('track')).toHaveTextContent('local-1');

    const eqHigh = context.biquads.find((node) => node.type === 'highshelf')!;
    expect(eqHigh.outputs).toEqual([context.gains[0]]);

    fireEvent.click(screen.getByRole('button', { name: 'Schedule' }));
    expect(screen.queryByRole('alert')).toBeNull();
    expect(context.biquads.find((node) => node.type === 'lowshelf')!.gain.linearRampToValueAtTime).toHaveBeenCalledWith(-12, 12);
  });

  it('(f) if the worklet module fails to load it falls back to native-only and plays', async () => {
    contextOptions = { withWorklet: true, addModule: async () => Promise.reject(new Error('module blocked')) };
    await startPlayback();
    expect(FakeWorkletNode.instances).toHaveLength(0);
    expect(screen.getByTestId('degraded')).toHaveTextContent('true');
    expect(screen.getByTestId('track')).toHaveTextContent('local-1');
  });

  it('asks the user to start playback before scheduling a transition', () => {
    render(
      <AudioPlayerProvider>
        <Probe />
      </AudioPlayerProvider>
    );
    fireEvent.click(screen.getByRole('button', { name: 'Schedule' }));
    expect(screen.getByRole('alert')).toHaveTextContent('Start playback before scheduling a transition');
  });
});
