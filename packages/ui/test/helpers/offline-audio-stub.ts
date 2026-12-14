import { Biquad, webAudioBiquadCoeffs } from '@otomix/core';
import type { BiquadSpec } from '@otomix/core';
import { OtomixProcessor } from '../../../workers/src/processor';

/**
 * A functional stand-in for OfflineAudioContext. It really renders: gains follow their automation
 * events, biquads run the Web Audio reference coefficients through the repo's Biquad, and the DSP
 * worklet node wraps the real OtomixProcessor. Only the browser plumbing is simulated.
 */
const BLOCK = 128;

type Channels = Float32Array[];

interface ParamEvent {
  readonly type: 'set' | 'ramp' | 'curve';
  readonly time: number;
  readonly value: number;
  readonly duration?: number;
  readonly curve?: Float32Array;
}

export class StubParam {
  private initial: number;
  private events: ParamEvent[] = [];
  private readonly history: number[] = [];

  constructor(value: number) {
    this.initial = value;
  }

  get value(): number {
    return this.initial;
  }

  get scheduledValues(): readonly number[] {
    return [...this.history];
  }

  get scheduledEvents(): readonly { readonly value: number; readonly time: number }[] {
    return this.events.map(({ value, time }) => ({ value, time }));
  }

  set value(next: number) {
    this.initial = next;
  }

  setValueAtTime(value: number, time: number): this {
    this.events.push({ type: 'set', time, value });
    this.history.push(value);
    this.events.sort((a, b) => a.time - b.time);
    return this;
  }

  linearRampToValueAtTime(value: number, time: number): this {
    this.events.push({ type: 'ramp', time, value });
    this.history.push(value);
    this.events.sort((a, b) => a.time - b.time);
    return this;
  }

  setValueCurveAtTime(curve: Float32Array, time: number, duration: number): this {
    const values = new Float32Array(curve);
    this.events.push({
      type: 'curve',
      time,
      value: values[values.length - 1]!,
      duration,
      curve: values,
    });
    this.history.push(values[values.length - 1]!);
    this.events.sort((a, b) => a.time - b.time);
    return this;
  }

  exponentialRampToValueAtTime(value: number, time: number): this {
    return this.linearRampToValueAtTime(value, time);
  }

  cancelScheduledValues(): this {
    this.events = [];
    return this;
  }

  valueAt(time: number): number {
    let previous: ParamEvent | null = null;
    let next: ParamEvent | null = null;
    for (const event of this.events) {
      if (event.time <= time) previous = event;
      else {
        next = event;
        break;
      }
    }
    if (previous?.type === 'curve' && previous.curve && previous.duration) {
      const progress = Math.min(1, Math.max(0, (time - previous.time) / previous.duration));
      const position = progress * (previous.curve.length - 1);
      const lower = Math.floor(position);
      const upper = Math.min(previous.curve.length - 1, lower + 1);
      const fraction = position - lower;
      return previous.curve[lower]! + (previous.curve[upper]! - previous.curve[lower]!) * fraction;
    }
    if (next?.type === 'curve' && next.curve) return next.curve[0]!;
    if (next?.type === 'ramp') {
      const fromTime = previous?.time ?? 0;
      const fromValue = previous?.value ?? this.initial;
      if (next.time === fromTime) return next.value;
      return fromValue + ((next.value - fromValue) * (time - fromTime)) / (next.time - fromTime);
    }
    return previous?.value ?? this.initial;
  }
}

abstract class StubNode {
  private readonly inputs = new Set<StubNode>();
  private readonly outputs = new Set<StubNode>();
  private cache: { block: number; out: Channels } | null = null;

  connect(target: StubNode): StubNode {
    this.outputs.add(target);
    target.inputs.add(this);
    return target;
  }

  hasOutput(target: StubNode): boolean {
    return this.outputs.has(target);
  }

  disconnect(): void {
    for (const target of this.outputs) target.inputs.delete(this);
    this.outputs.clear();
  }

  pull(block: number, frames: number, context: StubOfflineContext): Channels {
    if (this.cache?.block === block) return this.cache.out;
    const mixed: Channels = [new Float32Array(frames), new Float32Array(frames)];
    for (const input of this.inputs) {
      const out = input.pull(block, frames, context);
      for (let channel = 0; channel < 2; channel++) {
        const from = out[channel] ?? out[0]!;
        const into = mixed[channel]!;
        for (let i = 0; i < frames; i++) into[i]! += from[i]!;
      }
    }
    const result = this.compute(mixed, block, frames, context);
    this.cache = { block, out: result };
    return result;
  }

  protected abstract compute(input: Channels, block: number, frames: number, context: StubOfflineContext): Channels;
}

class StubDestination extends StubNode {
  protected compute(input: Channels): Channels {
    return input;
  }
}

export class StubGain extends StubNode {
  readonly gain = new StubParam(1);

  protected compute(input: Channels, block: number, frames: number, context: StubOfflineContext): Channels {
    const out: Channels = input.map((channel) => new Float32Array(channel));
    for (let i = 0; i < frames; i++) {
      const gain = this.gain.valueAt((block * BLOCK + i) / context.sampleRate);
      for (const channel of out) channel[i]! *= gain;
    }
    return out;
  }
}

export class StubBiquad extends StubNode {
  type: BiquadSpec['type'] = 'lowpass';
  readonly frequency = new StubParam(350);
  readonly gain = new StubParam(0);
  readonly Q = new StubParam(1);
  private readonly filters = [new Biquad({ b0: 1, b1: 0, b2: 0, a1: 0, a2: 0 }), new Biquad({ b0: 1, b1: 0, b2: 0, a1: 0, a2: 0 })];

  protected compute(input: Channels, block: number, frames: number, context: StubOfflineContext): Channels {
    const time = (block * BLOCK) / context.sampleRate;
    const coeffs = webAudioBiquadCoeffs(
      { type: this.type, frequency: this.frequency.valueAt(time), gainDb: this.gain.valueAt(time), q: this.Q.valueAt(time) },
      context.sampleRate
    );
    return input.map((channel, index) => {
      const filter = this.filters[index]!;
      filter.setCoeffs(coeffs);
      const out = new Float32Array(frames);
      for (let i = 0; i < frames; i++) out[i] = filter.process(channel[i]!);
      return out;
    });
  }
}

export class StubBufferSource extends StubNode {
  static instances: StubBufferSource[] = [];
  buffer: StubAudioBuffer | null = null;
  readonly playbackRate = new StubParam(1);
  startTime = Infinity;
  startOffset = 0;
  startDuration: number | undefined;
  stopTime: number | undefined;
  readonly stopCalls: number[] = [];

  constructor() {
    super();
    StubBufferSource.instances.push(this);
  }

  start(when = 0, offset = 0, duration?: number): void {
    this.startTime = when;
    this.startOffset = offset;
    this.startDuration = duration;
  }

  stop(when = 0): void {
    this.stopTime = when;
    this.stopCalls.push(when);
  }

  protected compute(_input: Channels, block: number, frames: number, context: StubOfflineContext): Channels {
    const out: Channels = [new Float32Array(frames), new Float32Array(frames)];
    if (!this.buffer) return out;
    const startFrame = Math.round(this.startTime * context.sampleRate);
    const sourceOffset = Math.round(this.startOffset * context.sampleRate);
    for (let i = 0; i < frames; i++) {
      const index = block * BLOCK + i - startFrame + sourceOffset;
      if (
        this.startDuration !== undefined &&
        block * BLOCK + i - startFrame >= this.startDuration * context.sampleRate
      ) continue;
      if (this.stopTime !== undefined && (block * BLOCK + i) / context.sampleRate >= this.stopTime) continue;
      if (index < 0 || index >= this.buffer.length) continue;
      out[0]![i] = this.buffer.getChannelData(0)[index]!;
      out[1]![i] = this.buffer.getChannelData(this.buffer.numberOfChannels > 1 ? 1 : 0)[index]!;
    }
    return out;
  }
}

export class StubWorkletNode extends StubNode {
  static instances: StubWorkletNode[] = [];
  readonly port: { postMessage: (message: unknown) => void; onmessage: ((event: { data: unknown }) => void) | null };
  readonly processor = new OtomixProcessor();
  readonly received: unknown[] = [];

  constructor(_context: unknown, readonly name: string, readonly options: Record<string, unknown> = {}) {
    super();
    this.port = {
      postMessage: (message) => {
        this.received.push(message);
        this.processor.port.onmessage?.({ data: message });
      },
      onmessage: null,
    };
    this.processor.port.postMessage = (message) => this.port.onmessage?.({ data: message });
    StubWorkletNode.instances.push(this);
  }

  protected compute(input: Channels, _block: number, frames: number): Channels {
    const out: Channels = [new Float32Array(frames), new Float32Array(frames)];
    this.processor.process([input], [out]);
    return out;
  }
}

export class StubAudioBuffer {
  readonly numberOfChannels: number;
  readonly length: number;
  readonly duration: number;

  constructor(private readonly channels: Channels, readonly sampleRate: number) {
    this.numberOfChannels = channels.length;
    this.length = channels[0]!.length;
    this.duration = this.length / sampleRate;
  }

  getChannelData(channel: number): Float32Array {
    return this.channels[channel]!;
  }
}

/** Independent 16-bit PCM WAV reader so decoding does not depend on the encoder under test. */
export function decodeWavForTest(bytes: ArrayBuffer): { channels: Channels; sampleRate: number } {
  const view = new DataView(bytes);
  const tag = (offset: number) => String.fromCharCode(...new Uint8Array(bytes, offset, 4));
  if (tag(0) !== 'RIFF' || tag(8) !== 'WAVE') throw new Error('Not a RIFF/WAVE file');
  const channelCount = view.getUint16(22, true);
  const sampleRate = view.getUint32(24, true);
  const dataSize = view.getUint32(40, true);
  const frames = dataSize / (2 * channelCount);
  const channels = Array.from({ length: channelCount }, () => new Float32Array(frames));
  for (let i = 0; i < frames; i++) {
    for (let channel = 0; channel < channelCount; channel++) {
      channels[channel]![i] = view.getInt16(44 + (i * channelCount + channel) * 2, true) / 32768;
    }
  }
  return { channels, sampleRate };
}

export interface StubContextOptions {
  readonly withWorklet?: boolean;
}

export class StubOfflineContext {
  static instances: StubOfflineContext[] = [];
  static autoResumeSuspensions = true;
  currentTime = 0;
  readonly destination = new StubDestination();
  readonly audioWorklet: { addModule: (url: string) => Promise<void> } | undefined;
  readonly addModuleCalls: string[] = [];
  readonly gains: StubGain[] = [];
  readonly biquads: StubBiquad[] = [];
  readonly suspendCalls: number[] = [];
  resumeCalls = 0;
  private readonly pendingSuspensions: Array<{ time: number; resolve: () => void }> = [];
  private finishRendering: (() => void) | null = null;

  constructor(readonly channels: number, readonly length: number, readonly sampleRate: number, options: StubContextOptions = {}) {
    this.audioWorklet =
      options.withWorklet === false
        ? undefined
        : {
            addModule: async (url) => {
              this.addModuleCalls.push(url);
            },
          };
    StubOfflineContext.instances.push(this);
  }

  createGain(): StubGain {
    const gain = new StubGain();
    this.gains.push(gain);
    return gain;
  }

  createBiquadFilter(): StubBiquad {
    const biquad = new StubBiquad();
    this.biquads.push(biquad);
    return biquad;
  }

  createBufferSource(): StubBufferSource {
    return new StubBufferSource();
  }

  suspend(time: number): Promise<void> {
    this.suspendCalls.push(time);
    if (StubOfflineContext.autoResumeSuspensions) {
      return Promise.resolve().then(() => {
        this.currentTime = time;
      });
    }
    return new Promise((resolve) => this.pendingSuspensions.push({ time, resolve }));
  }

  resume(): Promise<void> {
    this.resumeCalls += 1;
    if (StubOfflineContext.autoResumeSuspensions && this.pendingSuspensions.length > 0) {
      this.resolveNextSuspension();
    } else if (this.pendingSuspensions.length === 0) {
      this.finishRendering?.();
    }
    return Promise.resolve();
  }

  resolveNextSuspension(): void {
    const suspension = this.pendingSuspensions.shift();
    if (!suspension) return;
    this.currentTime = suspension.time;
    suspension.resolve();
  }

  async decodeAudioData(bytes: ArrayBuffer): Promise<StubAudioBuffer> {
    const decoded = decodeWavForTest(bytes);
    if (decoded.sampleRate !== this.sampleRate) throw new Error('stub does not resample');
    return new StubAudioBuffer(decoded.channels, decoded.sampleRate);
  }

  startRendering(): Promise<StubAudioBuffer> {
    const out: Channels = [new Float32Array(this.length), new Float32Array(this.length)];
    for (let block = 0; block * BLOCK < this.length; block++) {
      const frames = Math.min(BLOCK, this.length - block * BLOCK);
      const rendered = this.destination.pull(block, frames, this);
      out[0]!.set(rendered[0]!.subarray(0, frames), block * BLOCK);
      out[1]!.set(rendered[1]!.subarray(0, frames), block * BLOCK);
    }
    const rendered = new StubAudioBuffer(out, this.sampleRate);
    return new Promise((resolve) => {
      this.finishRendering = () => resolve(rendered);
      if (this.pendingSuspensions.length > 0) {
        if (StubOfflineContext.autoResumeSuspensions) this.resolveNextSuspension();
      } else {
        this.finishRendering();
      }
    });
  }
}

/** Installs AudioWorkletNode and returns a factory to hand to renderMixOffline. */
export function installOfflineStub(options: StubContextOptions = {}) {
  StubOfflineContext.instances = [];
  StubOfflineContext.autoResumeSuspensions = true;
  StubBufferSource.instances = [];
  StubWorkletNode.instances = [];
  (globalThis as Record<string, unknown>).AudioWorkletNode = StubWorkletNode;
  return (channels: number, frames: number, sampleRate: number): OfflineAudioContext =>
    new StubOfflineContext(channels, frames, sampleRate, options) as unknown as OfflineAudioContext;
}

export function removeOfflineStub(): void {
  delete (globalThis as Record<string, unknown>).AudioWorkletNode;
}

export function rms(samples: Float32Array, from: number, to: number): number {
  let sum = 0;
  for (let i = from; i < to; i++) sum += samples[i]! * samples[i]!;
  return Math.sqrt(sum / Math.max(1, to - from));
}
