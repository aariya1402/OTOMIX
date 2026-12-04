import { WorkletDspDriver, eqProfileToBiquadSpecs, filterToBiquadSpec } from '@otomix/core';
import type { BiquadSpec, NativeAutomation, NativeDspSink } from '@otomix/core';
import dspWorkletUrl from '../../../workers/src/processor.ts?worker&url';

export const DSP_WORKLET_NAME = 'otomix-processor';
const FALLBACK_SAMPLE_RATE = 48000;
const FILTER_OPEN_HZ = 20000;

/** Neutral (0 dB) EQ; band corners are fixed here, gains are driven by `eq.*.gainDb` automation. */
const FLAT_EQ = eqProfileToBiquadSpecs({
  low: { frequency: 250, gainDb: 0, q: 0.7 },
  mid: { frequency: 1000, gainDb: 0, q: 1 },
  high: { frequency: 4000, gainDb: 0, q: 0.7 },
});

export interface DspChain {
  /** Connect per-track gains here. */
  readonly input: AudioNode;
  readonly driver: WorkletDspDriver;
  dispose(): void;
}

export interface DspChainOptions {
  readonly workletUrl?: string;
  /** Called when the worklet reports it rejected a message. */
  readonly onWorkletError?: (message: string) => void;
}

function applySpec(node: BiquadFilterNode, spec: BiquadSpec): void {
  node.type = spec.type;
  node.frequency.value = spec.frequency;
  node.gain.value = spec.gainDb;
  node.Q.value = spec.q;
}

function supportsWorklet(context: BaseAudioContext): boolean {
  return typeof context.audioWorklet?.addModule === 'function' && typeof AudioWorkletNode === 'function';
}

/**
 * Native EQ/filter parameters. EQ gains map to the three shelf/peak nodes; `filter.cutoffHz`
 * engages a lowpass that is only wired into the path once a filter automation arrives.
 */
class NativeBiquadSink implements NativeDspSink {
  private readonly tails = new Map<string, number>();
  private filterEngaged = false;

  constructor(
    private readonly context: BaseAudioContext,
    private readonly eq: readonly [BiquadFilterNode, BiquadFilterNode, BiquadFilterNode],
    private readonly filter: BiquadFilterNode,
    private readonly rewire: (filter: BiquadFilterNode | null) => void
  ) {}

  private paramFor(paramId: string): AudioParam | null {
    switch (paramId) {
      case 'eq.low.gainDb':
        return this.eq[0].gain;
      case 'eq.mid.gainDb':
        return this.eq[1].gain;
      case 'eq.high.gainDb':
        return this.eq[2].gain;
      case 'filter.cutoffHz':
        return this.filter.frequency;
      default:
        return null;
    }
  }

  automate(automation: NativeAutomation): void {
    const param = this.paramFor(automation.paramId);
    if (!param) return;
    if (automation.paramId === 'filter.cutoffHz' && !this.filterEngaged) {
      this.filter.frequency.value = FILTER_OPEN_HZ;
      this.rewire(this.filter);
      this.filterEngaged = true;
    }
    const now = this.context.currentTime;
    const tail = this.tails.get(automation.paramId);
    if (tail === undefined || automation.atTime < tail) {
      param.cancelScheduledValues(now);
      param.setValueAtTime(param.value, now);
    }
    if (automation.curve === 'step') {
      param.setValueAtTime(automation.value, automation.atTime);
    } else if (automation.curve === 'exponential' && automation.value > 0 && param.value > 0) {
      param.exponentialRampToValueAtTime(automation.value, automation.atTime);
    } else {
      param.linearRampToValueAtTime(automation.value, automation.atTime);
    }
    this.tails.set(automation.paramId, automation.atTime);
  }

  reset(): void {
    const now = this.context.currentTime;
    for (const node of this.eq) {
      node.gain.cancelScheduledValues(now);
      node.gain.setValueAtTime(0, now);
    }
    this.filter.frequency.cancelScheduledValues(now);
    if (this.filterEngaged) {
      this.rewire(null);
      this.filterEngaged = false;
    }
    this.tails.clear();
  }
}

/**
 * Builds `input -> EQ(low,mid,high) -> [filter] -> worklet -> destination`.
 * Missing capabilities degrade instead of throwing: without AudioWorklet the worklet node is
 * skipped (the driver reports degraded); without biquad nodes there is no native stage.
 */
export async function createDspChain(
  context: BaseAudioContext,
  destination: AudioNode,
  options: DspChainOptions = {}
): Promise<DspChain> {
  const hasBiquad = typeof context.createBiquadFilter === 'function';
  let workletNode: AudioWorkletNode | null = null;
  if (supportsWorklet(context)) {
    try {
      await context.audioWorklet.addModule(options.workletUrl ?? dspWorkletUrl);
      workletNode = new AudioWorkletNode(context, DSP_WORKLET_NAME, {
        numberOfInputs: 1,
        numberOfOutputs: 1,
        channelCount: 2,
        channelCountMode: 'explicit',
        outputChannelCount: [2],
      });
      workletNode.port.onmessage = (event: MessageEvent) => {
        const data = event.data as { type?: string; message?: string } | null;
        if (data?.type === 'error') options.onWorkletError?.(data.message ?? 'DSP worklet error');
      };
    } catch (error) {
      console.warn('AudioWorklet DSP unavailable; using native nodes only', error);
      workletNode = null;
    }
  }

  const tail: AudioNode = workletNode ?? destination;
  if (workletNode) workletNode.connect(destination);

  const created: AudioNode[] = [];
  let input: AudioNode = tail;
  let native: NativeDspSink | null = null;

  if (hasBiquad) {
    const eq = FLAT_EQ.map((spec) => {
      const node = context.createBiquadFilter();
      applySpec(node, spec);
      created.push(node);
      return node;
    }) as unknown as [BiquadFilterNode, BiquadFilterNode, BiquadFilterNode];
    const filter = context.createBiquadFilter();
    applySpec(filter, filterToBiquadSpec('lowpass', FILTER_OPEN_HZ));
    created.push(filter);

    eq[0].connect(eq[1]);
    eq[1].connect(eq[2]);
    eq[2].connect(tail);
    const rewire = (engaged: BiquadFilterNode | null) => {
      eq[2].disconnect();
      filter.disconnect();
      if (engaged) {
        eq[2].connect(filter);
        filter.connect(tail);
      } else {
        eq[2].connect(tail);
      }
    };
    input = eq[0];
    native = new NativeBiquadSink(context, eq, filter, rewire);
  }

  const driver = new WorkletDspDriver({
    sampleRate: Number.isFinite(context.sampleRate) ? context.sampleRate : FALLBACK_SAMPLE_RATE,
    clock: { seconds: () => context.currentTime },
    messages: workletNode ? { postMessage: (message) => workletNode.port.postMessage(message) } : null,
    native,
  });
  driver.start();

  return {
    input,
    driver,
    dispose() {
      driver.stop();
      for (const node of created) node.disconnect();
      workletNode?.disconnect();
      if (workletNode) workletNode.port.onmessage = null;
    },
  };
}
