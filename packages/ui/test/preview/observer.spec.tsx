import { act, cleanup, render, screen } from '@testing-library/react';
import { useEffect, type ReactElement } from 'react';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { createPreviewController } from '../../src/preview/controller';
import type { PreviewController, PreviewPlayer, PreviewTrack } from '../../src/preview/controller';
import { usePreviewObserver } from '../../src/preview/usePreviewObserver';

const tracks: PreviewTrack[] = [{ trackId: 'track-a', title: 'Track A', bpm: 120 }];

function createFixture(options: {
  now?: () => number;
  isDegraded?: boolean;
  probeDuration?: (track: PreviewTrack, signal: AbortSignal) => Promise<number>;
} = {}) {
  let finishPlayback: () => void = () => {};
  const player = {
    preparePreview: vi.fn(async () => ({
      sampleRate: 48000,
      isDegraded: options.isDegraded ?? false,
      now: options.now ?? (() => 100),
    })),
    scheduleTransition: vi.fn(),
    playMix: vi.fn(
      () =>
        new Promise<void>((resolve) => {
          finishPlayback = resolve;
        })
    ),
    stop: vi.fn(() => finishPlayback()),
    clearSchedule: vi.fn(),
  } satisfies PreviewPlayer;
  const controller = createPreviewController({
    player,
    probeDuration: options.probeDuration ?? (async () => 100),
    leadBeats: 0,
  });
  return { controller, player };
}

async function flushPromises(): Promise<void> {
  for (let i = 0; i < 10; i++) await Promise.resolve();
}

function ObserverView({
  controller,
  onState,
}: {
  readonly controller: PreviewController;
  readonly onState?: (state: ReturnType<typeof usePreviewObserver>) => void;
}): ReactElement {
  const state = usePreviewObserver(controller);
  useEffect(() => onState?.(state), [onState, state]);

  return (
    <div>
      <output data-testid="observer-status">{state.status}</output>
      <output data-testid="observer-degraded">{String(state.degraded)}</output>
      {state.currentBeat !== null && state.totalBeats !== null && (
        <output data-testid="preview-progress">
          {state.currentBeat} / {state.totalBeats}
        </output>
      )}
      {state.status === 'playing' && state.degraded && (
        <span data-testid="preview-degraded">Degraded preview</span>
      )}
      {state.error && <span data-testid="observer-error">{state.error}</span>}
    </div>
  );
}

describe('preview runtime observer (P08-T06-S01-M02)', () => {
  afterEach(() => {
    cleanup();
    vi.useRealTimers();
  });

  it('(a) reflects idle -> preparing -> playing -> idle', async () => {
    let resolveDuration!: (durationBeats: number) => void;
    const { controller } = createFixture({
      probeDuration: () => new Promise((resolve) => {
        resolveDuration = resolve;
      }),
    });
    render(<ObserverView controller={controller} />);

    expect(screen.getByTestId('observer-status')).toHaveTextContent('idle');

    let running!: Promise<void>;
    await act(async () => {
      running = controller.preview(tracks);
      await flushPromises();
    });
    expect(screen.getByTestId('observer-status')).toHaveTextContent('preparing');

    await act(async () => {
      resolveDuration(100);
      await flushPromises();
    });
    expect(screen.getByTestId('observer-status')).toHaveTextContent('playing');

    await act(async () => {
      controller.stop();
      await flushPromises();
    });
    await running;
    expect(screen.getByTestId('observer-status')).toHaveTextContent('idle');
  });

  it('(b) injected starvation degrades the UI; a 4 ms frame does not', async () => {
    const { controller } = createFixture();
    render(<ObserverView controller={controller} />);

    let running!: Promise<void>;
    await act(async () => {
      running = controller.preview(tracks);
      await flushPromises();
    });

    act(() => controller.injectFrameTiming(4));
    expect(screen.getByTestId('observer-degraded')).toHaveTextContent('false');
    expect(screen.queryByTestId('preview-degraded')).toBeNull();

    act(() => controller.injectFrameTiming(12));
    expect(screen.getByTestId('observer-degraded')).toHaveTextContent('true');
    expect(screen.getByTestId('preview-degraded')).toBeInTheDocument();

    await act(async () => {
      controller.stop();
      await flushPromises();
    });
    await running;
  });

  it('(c) derives a monotonically advancing beat from the injected clock', async () => {
    vi.useFakeTimers();
    let now = 100;
    const { controller } = createFixture({ now: () => now });
    render(<ObserverView controller={controller} />);

    let running!: Promise<void>;
    await act(async () => {
      running = controller.preview(tracks);
      await flushPromises();
    });
    expect(Number(screen.getByTestId('preview-progress').textContent?.split(' / ')[0])).toBe(0);

    now = 100.5;
    act(() => {
      vi.advanceTimersByTime(16);
    });
    const firstBeat = Number(screen.getByTestId('preview-progress').textContent?.split(' / ')[0]);
    expect(firstBeat).toBeCloseTo(1);

    now = 101;
    act(() => {
      vi.advanceTimersByTime(16);
    });
    const secondBeat = Number(screen.getByTestId('preview-progress').textContent?.split(' / ')[0]);
    expect(secondBeat).toBeCloseTo(2);
    expect(secondBeat).toBeGreaterThan(firstBeat);

    await act(async () => {
      controller.stop();
      await flushPromises();
    });
    await running;
  });

  it('(d) stop clears the beat and timer updates', async () => {
    vi.useFakeTimers();
    const onState = vi.fn();
    const { controller } = createFixture();
    render(<ObserverView controller={controller} onState={onState} />);

    let running!: Promise<void>;
    await act(async () => {
      running = controller.preview(tracks);
      await flushPromises();
    });
    act(() => {
      vi.advanceTimersByTime(16);
    });

    await act(async () => {
      controller.stop();
      await flushPromises();
    });
    await running;
    expect(screen.getByTestId('observer-status')).toHaveTextContent('idle');
    expect(screen.queryByTestId('preview-progress')).toBeNull();

    const updatesAfterStop = onState.mock.calls.length;
    act(() => {
      vi.advanceTimersByTime(64);
    });
    expect(onState).toHaveBeenCalledTimes(updatesAfterStop);
  });

  it('(e) surfaces preview errors while returning to idle', async () => {
    const { controller } = createFixture({
      probeDuration: async () => {
        throw new Error('duration unavailable');
      },
    });
    render(<ObserverView controller={controller} />);

    await act(async () => {
      await controller.preview(tracks);
    });

    expect(screen.getByTestId('observer-status')).toHaveTextContent('idle');
    expect(screen.getByTestId('observer-error')).toHaveTextContent('duration unavailable');
  });

  it('(f) unsubscribes on unmount', () => {
    const { controller } = createFixture();
    const subscribe = controller.subscribe.bind(controller);
    let listenerCount = 0;
    vi.spyOn(controller, 'subscribe').mockImplementation((listener) => {
      const unsubscribe = subscribe(listener);
      listenerCount++;
      return () => {
        listenerCount--;
        unsubscribe();
      };
    });

    const { unmount } = render(<ObserverView controller={controller} />);
    expect(listenerCount).toBe(1);

    unmount();
    expect(listenerCount).toBe(0);
  });
});
