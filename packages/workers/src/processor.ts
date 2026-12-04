// @rt-safe
/**
 * Real-time DSP worklet: sample-accurate gain envelope + chop (mute) windows.
 *
 * The per-sample math lives in @otomix/core (transition-schedule / chop-window /
 * gain-envelope) so Node tests exercise the exact code that runs here. EQ and
 * filter are native BiquadFilterNodes in the playback chain, not worklet code.
 *
 * All buffers are pre-allocated (ScheduleBuffers); process() does not allocate.
 * Messages: { type: 'schedule', schedule } | { type: 'clear' }. With no schedule
 * loaded the output is a bit-exact copy of the input.
 */
import {
  ScheduleBuffers,
  renderScheduleBlock,
} from '@otomix/core/dist/dsp/transition-schedule.js';
import type { DspWorkletMessage } from '@otomix/core/dist/dsp/transition-schedule.js';

interface WorkletPort {
  postMessage: (msg: unknown) => void;
  onmessage: ((ev: { data: unknown }) => void) | null;
}

interface AudioWorkletProcessorInstance {
  readonly port: WorkletPort;
}

type AudioWorkletProcessorCtor = new (...args: never[]) => AudioWorkletProcessorInstance;

const globalRef = globalThis as unknown as {
  AudioWorkletProcessor?: AudioWorkletProcessorCtor;
  registerProcessor?: (name: string, ctor: AudioWorkletProcessorCtor) => void;
  currentFrame?: number;
};

const FallbackBase: AudioWorkletProcessorCtor = class {
  readonly port: WorkletPort = {
    postMessage: () => {},
    onmessage: null,
  };
};

const AudioWorkletProcessorBase: AudioWorkletProcessorCtor =
  globalRef.AudioWorkletProcessor ?? FallbackBase;

export class OtomixProcessor extends AudioWorkletProcessorBase {
  private readonly buffers = new ScheduleBuffers();
  private localFrame = 0;

  constructor() {
    super();
    this.port.onmessage = (ev) => this.handleMessage(ev.data as DspWorkletMessage);
  }

  private handleMessage(message: DspWorkletMessage): void {
    if (message.type === 'schedule') {
      try {
        this.buffers.load(message.schedule);
      } catch (error) {
        this.buffers.clear();
        this.port.postMessage({ type: 'error', message: (error as Error).message });
      }
    } else if (message.type === 'clear') {
      this.buffers.clear();
    }
  }

  public process(
    inputs: Float32Array[][],
    outputs: Float32Array[][],
    _parameters?: Record<string, Float32Array>
  ): boolean {
    const input = inputs[0];
    const output = outputs[0];
    const first = output?.[0];
    if (!input || !output || !first) {
      return true;
    }
    const frames = first.length;
    const startFrame =
      typeof globalRef.currentFrame === 'number' ? globalRef.currentFrame : this.localFrame;
    this.localFrame += frames;
    if (input.length === 0) {
      return true;
    }
    renderScheduleBlock(this.buffers, startFrame, input, output, frames);
    return true;
  }
}

if (typeof globalRef.registerProcessor === 'function') {
  globalRef.registerProcessor('otomix-processor', OtomixProcessor);
}
