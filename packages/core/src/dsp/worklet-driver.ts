import type { AdminTuningConfig, ChopPatternConfig, DspEngineConfig } from '../config/transition-config.js';
import type { TransitionPlan } from '../transition/types.js';
import type { AudioParamAutomation, DspPort } from './port.js';
import { compileTransitionSchedule } from './transition-compile.js';
import type { NativeAutomation } from './transition-compile.js';
import type { DspWorkletMessage } from './transition-schedule.js';

export interface DspMessageSink {
  postMessage(message: DspWorkletMessage): void;
}

/** Native-node side of the driver (EQ / filter). Implemented against a real AudioContext. */
export interface NativeDspSink {
  /** `atTime` is absolute on the context clock. */
  automate(automation: NativeAutomation): void;
  reset(): void;
}

export interface DspClock {
  /** Context time in seconds (AudioContext.currentTime). */
  seconds(): number;
}

export interface WorkletDspDriverOptions {
  readonly sampleRate: number;
  readonly clock: DspClock;
  /** null when AudioWorklet is unavailable: the driver then reports degraded. */
  readonly messages: DspMessageSink | null;
  /** null when native biquad nodes are unavailable. */
  readonly native: NativeDspSink | null;
  readonly adminConfig?: AdminTuningConfig;
}

/** Values used until `initialize()` supplies the admin config. */
export const DEFAULT_ADMIN_TUNING: AdminTuningConfig & { chopPattern: ChopPatternConfig } = {
  enableLiveEffects: true,
  chopGrid: '1/16',
  chopPattern: {
    enabled: false,
    grid: '1/16',
    windowBeats: 8,
    density: 2,
    applyTo: 'both',
  },
  crossfadeBeats: 0.015625,
  rateMin: 0.98,
  rateMax: 1.02,
  swingThreshold: 0.05,
};

/**
 * Real DspPort. Sample-accurate chop and gain events go to the AudioWorklet as messages; EQ and
 * filter automations go to native BiquadFilterNodes. `MockDspDriver` stays the deterministic
 * test double; this class is what the playback path uses.
 */
export class WorkletDspDriver implements DspPort {
  private adminConfig: AdminTuningConfig;
  private started = false;
  private degradedFlag = false;
  private readonly options: WorkletDspDriverOptions;

  constructor(options: WorkletDspDriverOptions) {
    this.options = options;
    this.adminConfig = options.adminConfig ?? DEFAULT_ADMIN_TUNING;
  }

  initialize(config: DspEngineConfig): void {
    this.adminConfig = config.adminConfig;
  }

  start(): void {
    this.started = true;
  }

  stop(): void {
    this.started = false;
    this.flush();
  }

  isStarted(): boolean {
    return this.started;
  }

  setDegraded(degraded: boolean): void {
    this.degradedFlag = degraded;
  }

  /** Degraded when asked to be, or when there is no worklet to run chop/gain events. */
  isDegraded(): boolean {
    return this.degradedFlag || this.options.messages === null;
  }

  /**
   * `startDelay` (context-clock units) offsets beat 0 of the transition from now. It is an extra
   * optional parameter: the preview controller (P08) decides when a transition begins.
   */
  scheduleTransition(
    plan: TransitionPlan,
    automations: readonly AudioParamAutomation[],
    startDelay: number = 0
  ): void {
    if (!(startDelay >= 0)) throw new RangeError('startDelay must be >= 0');
    const { sampleRate, clock, messages, native } = this.options;
    const originTime = clock.seconds() + startDelay;

    const compiled = compileTransitionSchedule(plan, automations, {
      sampleRate,
      originFrame: Math.round(originTime * sampleRate),
      chopGrid: this.adminConfig.chopGrid,
      chopPattern: this.adminConfig.chopPattern ?? DEFAULT_ADMIN_TUNING.chopPattern,
      crossfadeBeats: this.adminConfig.crossfadeBeats,
      degraded: this.degradedFlag,
    });

    if (messages && (compiled.schedule.gain.length > 0 || compiled.schedule.chops.length > 0)) {
      messages.postMessage({ type: 'schedule', schedule: compiled.schedule });
    }
    if (native) {
      for (const automation of compiled.native) {
        native.automate({ ...automation, atTime: originTime + automation.atTime });
      }
    }
  }

  /** Drops scheduled worklet events and resets native EQ/filter automation. */
  flush(): void {
    this.options.messages?.postMessage({ type: 'clear' });
    this.options.native?.reset();
  }
}
