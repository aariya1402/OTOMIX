import { useEffect, useState } from 'react';
import type { PreviewController, PreviewStatus } from './controller';

export interface PreviewObserverState {
  readonly status: PreviewStatus;
  readonly degraded: boolean;
  readonly currentBeat: number | null;
  readonly totalBeats: number | null;
  readonly error: string | null;
}

function readObserverState(controller: PreviewController): PreviewObserverState {
  const state = controller.getState();
  return {
    status: state.status,
    degraded: state.degraded,
    currentBeat: controller.getCurrentBeat(),
    totalBeats: state.schedule?.totalBeats ?? null,
    error: state.error,
  };
}

export function usePreviewObserver(controller: PreviewController): PreviewObserverState {
  const [state, setState] = useState(() => readObserverState(controller));

  useEffect(() => {
    let interval: ReturnType<typeof setInterval> | null = null;
    let active = true;

    const update = () => {
      if (!active) return;
      const next = readObserverState(controller);
      setState(next);

      if (next.status === 'playing' && interval === null) {
        interval = setInterval(update, 16);
      } else if (next.status !== 'playing' && interval !== null) {
        clearInterval(interval);
        interval = null;
      }
    };

    const unsubscribe = controller.subscribe(update);
    update();

    return () => {
      active = false;
      if (interval !== null) clearInterval(interval);
      unsubscribe();
    };
  }, [controller]);

  return state;
}
