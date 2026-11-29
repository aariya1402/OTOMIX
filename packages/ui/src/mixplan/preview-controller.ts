// OTOMIX §4.9 · Preview Controller (P08-T06-S01-M01)
//
// Manages playback state and transition events for mix plan preview.

// Polyfill for requestAnimationFrame in test environment
const raf = typeof requestAnimationFrame !== 'undefined' 
  ? requestAnimationFrame 
  : (callback: FrameRequestCallback) => setTimeout(() => callback(performance.now()), 16) as unknown as number;
const caf = typeof cancelAnimationFrame !== 'undefined'
  ? cancelAnimationFrame
  : (id: number) => clearTimeout(id);

export interface TransitionPlan {
  readonly tracks: readonly string[];
  readonly transitions: readonly Transition[];
  readonly totalDurationBars: number;
  readonly bpm: number;
}

export interface Transition {
  readonly from: string;
  readonly to: string;
  readonly startBar: number;
  readonly durationBars: number;
  readonly rung: number;
}

export interface PreviewConfig {
  readonly onStateChange?: (state: PreviewState) => void;
  readonly onTransitionStart?: (transition: Transition) => void;
  readonly onTransitionEnd?: (transition: Transition) => void;
  readonly sampleRate?: number;
  readonly bufferSize?: number;
}

export interface PreviewState {
  readonly status: 'stopped' | 'ready' | 'playing' | 'paused' | 'destroyed';
  readonly currentTime: number;
  readonly duration: number;
  readonly plan: TransitionPlan | null;
}

export interface PreviewController {
  readonly getState: () => PreviewState;
  readonly getConfig: () => Required<PreviewConfig>;
  readonly loadPlan: (plan: TransitionPlan) => void;
  readonly play: () => void;
  readonly pause: () => void;
  readonly stop: () => void;
  readonly seek: (time: number) => void;
  readonly destroy: () => void;
  readonly on: (event: string, callback: (...args: any[]) => void) => () => void;
  readonly emit: (event: string, data: any) => void;
}

function createEventEmitter() {
  const listeners: Record<string, Set<Function>> = {};

  return {
    on(event: string, callback: Function) {
      if (!listeners[event]) {
        listeners[event] = new Set();
      }
      listeners[event].add(callback);
      return () => {
        listeners[event]?.delete(callback);
      };
    },
    emit(event: string, data: any) {
      listeners[event]?.forEach(cb => cb(data));
    },
    removeAllListeners() {
      Object.keys(listeners).forEach(key => listeners[key].clear());
    }
  };
}

export function createPreviewController(config: PreviewConfig = {}): PreviewController {
  const {
    onStateChange,
    onTransitionStart,
    onTransitionEnd,
    sampleRate = 44100,
    bufferSize = 2048
  } = config;

  const emitter = createEventEmitter();
  let destroyed = false;

  let state: PreviewState = {
    status: 'stopped',
    currentTime: 0,
    duration: 0,
    plan: null
  };

  let animationFrameId: number | null = null;
  let lastTimestamp = 0;
  let transitionStartTimes: Map<string, number> = new Map();

  function updateState(partial: Partial<PreviewState>) {
    if (destroyed) return;
    state = { ...state, ...partial };
    onStateChange?.(state);
    emitter.emit('stateChange', state);
  }

  function calculateDuration(plan: TransitionPlan): number {
    // Duration in seconds: totalDurationBars * (60 / bpm) * 4 (4 beats per bar)
    return plan.totalDurationBars * (60 / plan.bpm) * 4;
  }

  function getCurrentBar(time: number, plan: TransitionPlan): number {
    const secondsPerBar = (60 / plan.bpm) * 4;
    return Math.floor(time / secondsPerBar);
  }

  function checkTransitions(currentTime: number) {
    if (!state.plan) return;

    const currentBar = getCurrentBar(currentTime, state.plan);

    for (const transition of state.plan.transitions) {
      const transitionStartTime = transition.startBar * (60 / state.plan.bpm) * 4;
      const transitionEndTime = transitionStartTime + transition.durationBars * (60 / state.plan.bpm) * 4;

      // Check for transition start
      if (currentTime >= transitionStartTime && currentTime < transitionStartTime + 0.05) {
        const key = `${transition.from}-${transition.to}-start`;
        if (!transitionStartTimes.has(key)) {
          transitionStartTimes.set(key, currentTime);
          onTransitionStart?.(transition);
          emitter.emit('transitionStart', transition);
        }
      }

      // Check for transition end
      if (currentTime >= transitionEndTime && currentTime < transitionEndTime + 0.05) {
        const key = `${transition.from}-${transition.to}-end`;
        if (!transitionStartTimes.has(key)) {
          transitionStartTimes.set(key, currentTime);
          onTransitionEnd?.(transition);
          emitter.emit('transitionEnd', transition);
        }
      }
    }
  }

  function animationLoop(timestamp: number) {
    if (destroyed || state.status !== 'playing' || !state.plan) {
      return;
    }

    const deltaTime = (timestamp - lastTimestamp) / 1000; // Convert to seconds
    lastTimestamp = timestamp;

    let newTime = state.currentTime + deltaTime;
    const duration = state.duration;

    if (newTime >= duration) {
      newTime = duration;
      updateState({ status: 'stopped', currentTime: 0 });
      transitionStartTimes.clear();
      cancelAnimationFrame(animationFrameId!);
      animationFrameId = null;
      return;
    }

    updateState({ currentTime: newTime });
    checkTransitions(newTime);
    emitter.emit('timeUpdate', newTime);

    animationFrameId = requestAnimationFrame(animationLoop);
  }

  const controller: PreviewController = {
    getState() {
      return state;
    },

    getConfig() {
      return {
        onStateChange: onStateChange ?? (() => {}),
        onTransitionStart: onTransitionStart ?? (() => {}),
        onTransitionEnd: onTransitionEnd ?? (() => {}),
        sampleRate,
        bufferSize
      };
    },

    loadPlan(plan: TransitionPlan) {
      if (destroyed) throw new Error('Controller destroyed');
      if (!plan || !plan.tracks || !plan.transitions || typeof plan.totalDurationBars !== 'number' || typeof plan.bpm !== 'number') {
        throw new Error('Invalid plan');
      }

      const duration = calculateDuration(plan);
      transitionStartTimes.clear();

      updateState({
        status: 'ready',
        currentTime: 0,
        duration,
        plan
      });
    },

    play() {
      if (destroyed) throw new Error('Controller destroyed');
      if (state.status === 'playing') return;
      if (!state.plan) return;

      if (state.status === 'stopped') {
        updateState({ currentTime: 0 });
      }

      updateState({ status: 'playing' });
      lastTimestamp = performance.now();
      animationFrameId = raf(animationLoop);
    },

    pause() {
      if (destroyed) throw new Error('Controller destroyed');
      if (state.status !== 'playing') return;

      if (animationFrameId) {
        caf(animationFrameId);
        animationFrameId = null;
      }
      updateState({ status: 'paused' });
    },

    stop() {
      if (destroyed) throw new Error('Controller destroyed');

      if (animationFrameId) {
        caf(animationFrameId);
        animationFrameId = null;
      }
      transitionStartTimes.clear();
      updateState({ status: 'stopped', currentTime: 0 });
    },

    seek(time: number) {
      if (destroyed) throw new Error('Controller destroyed');
      if (!state.plan) return;

      const clampedTime = Math.max(0, Math.min(time, state.duration));
      updateState({ currentTime: clampedTime });
      emitter.emit('timeUpdate', clampedTime);
      checkTransitions(clampedTime);
    },

    destroy() {
      if (destroyed) return;
      destroyed = true;

      if (animationFrameId) {
        caf(animationFrameId);
        animationFrameId = null;
      }
      transitionStartTimes.clear();
      emitter.removeAllListeners();
      // Directly set state to destroyed without going through updateState (which checks destroyed flag)
      state = { ...state, status: 'destroyed' };
      onStateChange?.(state);
      emitter.emit('stateChange', state);
    },

    on(event: string, callback: Function) {
      return emitter.on(event, callback);
    },

    emit(event: string, data: any) {
      emitter.emit(event, data);
    }
  };

  return controller;
}