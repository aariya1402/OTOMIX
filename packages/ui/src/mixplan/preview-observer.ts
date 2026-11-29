// OTOMIX §4.9 · Preview Runtime Observer (P08-T06-S01-M02)
//
// Attaches runtime observer to preview controller for real-time updates.

export interface RuntimeObserver {
  readonly onGridUpdate: (grid: GridData) => void;
  readonly onTransitionUpdate: (transition: TransitionUpdate) => void;
  readonly onDriftUpdate: (drift: DriftData) => void;
  readonly onPhaseUpdate: (phase: PhaseData) => void;
  readonly subscribe: (callback: (update: ObserverUpdate) => void) => () => void;
  readonly getGrid: () => GridData;
  readonly getDrift: () => DriftData;
  readonly getPhase: () => PhaseData;
}

export interface GridData {
  readonly attackGrid: { readonly beats: readonly number[]; readonly anchors: readonly number[] };
  readonly bodyGrid: { readonly beats: readonly number[]; readonly anchors: readonly number[] };
  readonly phaseOffset: number;
}

export interface DriftData {
  readonly drift: number;
  readonly period: number;
}

export interface PhaseData {
  readonly phase: number;
  readonly confidence: number;
}

export interface TransitionUpdate {
  readonly type: 'transitionStart' | 'transitionEnd';
  readonly from: string;
  readonly to: string;
  readonly rung?: number;
}

export interface ObserverUpdate {
  readonly type: 'timeUpdate' | 'transitionStart' | 'transitionEnd' | 'gridUpdate' | 'driftUpdate' | 'phaseUpdate';
  readonly currentTime?: number;
  readonly currentBar?: number;
  readonly from?: string;
  readonly to?: string;
  readonly rung?: number;
  readonly grid?: GridData;
  readonly drift?: DriftData;
  readonly phase?: PhaseData;
}

export interface PreviewControllerLike {
  readonly getState: () => { readonly status: string; readonly currentTime: number; readonly duration: number; readonly plan: { readonly tracks: readonly string[]; readonly transitions: readonly Transition[]; readonly totalDurationBars: number; readonly bpm: number } | null };
  readonly on: (event: string, callback: (...args: any[]) => void) => () => void;
  readonly emit: (event: string, data: any) => void;
}

export interface Transition {
  readonly from: string;
  readonly to: string;
  readonly startBar: number;
  readonly durationBars: number;
  readonly rung: number;
}

export interface ObserverAttachment {
  readonly isAttached: boolean;
  readonly detach: () => void;
}

let currentAttachment: ObserverAttachment | null = null;

function calculateCurrentBar(currentTime: number, plan: { readonly totalDurationBars: number; readonly bpm: number }): number {
  const secondsPerBar = (60 / plan.bpm) * 4;
  return Math.floor(currentTime / secondsPerBar);
}

export function attachRuntimeObserver(
  previewController: PreviewControllerLike,
  observer: RuntimeObserver
): ObserverAttachment {
  if (currentAttachment && currentAttachment.isAttached) {
    throw new Error('Observer already attached');
  }

  let isAttached = true;

  // Subscribe to observer updates
  const unsubscribe = observer.subscribe((update: ObserverUpdate) => {
    // Forward observer updates to preview controller if needed
    previewController.emit('observerUpdate', update);
  });

  // Listen to preview controller events
  const unsubscribeTimeUpdate = previewController.on('timeUpdate', (currentTime: number) => {
    if (!isAttached) return;

    const state = previewController.getState();
    if (state.plan) {
      const currentBar = calculateCurrentBar(currentTime, state.plan);
      observer.onGridUpdate?.(observer.getGrid());
      observer.onDriftUpdate?.(observer.getDrift());
      observer.onPhaseUpdate?.(observer.getPhase());

      // Notify subscriber
      const subscriber = (observer as any)._subscriber;
      if (subscriber) {
        subscriber({
          type: 'timeUpdate',
          currentTime,
          currentBar
        });
      }
    }
  });

  const unsubscribeTransitionStart = previewController.on('transitionStart', (transition: Transition) => {
    if (!isAttached) return;

    observer.onTransitionUpdate?.({
      type: 'transitionStart',
      from: transition.from,
      to: transition.to,
      rung: transition.rung
    });

    const subscriber = (observer as any)._subscriber;
    if (subscriber) {
      subscriber({
        type: 'transitionStart',
        from: transition.from,
        to: transition.to,
        rung: transition.rung
      });
    }
  });

  const unsubscribeTransitionEnd = previewController.on('transitionEnd', (transition: Transition) => {
    if (!isAttached) return;

    observer.onTransitionUpdate?.({
      type: 'transitionEnd',
      from: transition.from,
      to: transition.to
    });

    const subscriber = (observer as any)._subscriber;
    if (subscriber) {
      subscriber({
        type: 'transitionEnd',
        from: transition.from,
        to: transition.to
      });
    }
  });

  const attachment: ObserverAttachment = {
    get isAttached() {
      return isAttached;
    },
    detach() {
      if (!isAttached) return;
      isAttached = false;
      unsubscribe();
      unsubscribeTimeUpdate();
      unsubscribeTransitionStart();
      unsubscribeTransitionEnd();
      currentAttachment = null;
    }
  };

  currentAttachment = attachment;
  return attachment;
}

export function detachRuntimeObserver(attachment: ObserverAttachment): void {
  if (attachment) {
    attachment.detach();
  }
}