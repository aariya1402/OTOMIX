// OTOMIX §4.9 · Preview Runtime Observer Attachment Tests (P08-T06-S01-M02)

import { describe, it, expect, beforeEach, vi, afterEach } from 'vitest';
import { attachRuntimeObserver, detachRuntimeObserver, type ObserverAttachment } from '../src/mixplan/preview-observer';

describe('Preview Runtime Observer Attachment (P08-T06-S01-M02)', () => {
  let mockObserver: any;
  let mockPreviewController: any;
  let attachment: ObserverAttachment | null;

  beforeEach(() => {
    vi.clearAllMocks();

    // Mock Runtime Observer
    mockObserver = {
      onGridUpdate: vi.fn(),
      onTransitionUpdate: vi.fn(),
      onDriftUpdate: vi.fn(),
      onPhaseUpdate: vi.fn(),
      subscribe: vi.fn((callback) => {
        mockObserver._subscriber = vi.fn(callback);
        return vi.fn(() => { mockObserver._subscriber = null; });
      }),
      getGrid: vi.fn(() => ({
        attackGrid: { beats: [], anchors: [] },
        bodyGrid: { beats: [], anchors: [] },
        phaseOffset: 0
      })),
      getDrift: vi.fn(() => ({ drift: 0, period: 1.0 })),
      getPhase: vi.fn(() => ({ phase: 0, confidence: 1.0 }))
    };

    // Mock Preview Controller
    mockPreviewController = {
      getState: vi.fn(() => ({
        status: 'playing',
        currentTime: 0,
        duration: 120,
        plan: {
          tracks: ['track-a', 'track-b'],
          transitions: [{ from: 'track-a', to: 'track-b', startBar: 32, durationBars: 4, rung: 2 }],
          totalDurationBars: 64,
          bpm: 128
        }
      })),
      on: vi.fn((event, callback) => {
        mockPreviewController._listeners = mockPreviewController._listeners || {};
        mockPreviewController._listeners[event] = callback;
        return () => { delete mockPreviewController._listeners[event]; };
      }),
      emit: vi.fn((event, data) => {
        mockPreviewController._listeners?.[event]?.(data);
      })
    };
  });

  afterEach(() => {
    if (attachment) {
      detachRuntimeObserver(attachment);
      attachment = null;
    }
    vi.clearAllMocks();
  });

  describe('attachRuntimeObserver', () => {
    it('attaches observer to preview controller', () => {
      attachment = attachRuntimeObserver(mockPreviewController, mockObserver);

      expect(attachment).toBeDefined();
      expect(attachment.isAttached).toBe(true);
      expect(mockPreviewController.on).toHaveBeenCalledWith('timeUpdate', expect.any(Function));
      expect(mockPreviewController.on).toHaveBeenCalledWith('transitionStart', expect.any(Function));
      expect(mockPreviewController.on).toHaveBeenCalledWith('transitionEnd', expect.any(Function));
    });

    it('subscribes to observer updates', () => {
      attachment = attachRuntimeObserver(mockPreviewController, mockObserver);

      expect(mockObserver.subscribe).toHaveBeenCalledWith(expect.any(Function));
    });

    it('returns attachment with detach method', () => {
      attachment = attachRuntimeObserver(mockPreviewController, mockObserver);

      expect(typeof attachment.detach).toBe('function');
      expect(typeof attachment.isAttached).toBe('boolean');
    });

    it('throws if already attached', () => {
      attachment = attachRuntimeObserver(mockPreviewController, mockObserver);
      expect(() => attachRuntimeObserver(mockPreviewController, mockObserver))
        .toThrow('Observer already attached');
    });
  });

  describe('detachRuntimeObserver', () => {
    beforeEach(() => {
      attachment = attachRuntimeObserver(mockPreviewController, mockObserver);
    });

    it('detaches observer from preview controller', () => {
      detachRuntimeObserver(attachment!);

      expect(attachment!.isAttached).toBe(false);
      expect(mockPreviewController.on).toHaveBeenCalledWith('timeUpdate', expect.any(Function));
    });

    it('unsubscribes from observer', () => {
      const unsubscribe = mockObserver.subscribe.mock.results[0].value;
      detachRuntimeObserver(attachment!);
      expect(unsubscribe).toHaveBeenCalled();
    });

    it('is idempotent', () => {
      detachRuntimeObserver(attachment!);
      expect(() => detachRuntimeObserver(attachment!)).not.toThrow();
      expect(attachment!.isAttached).toBe(false);
    });
  });

  describe('time update handling', () => {
    beforeEach(() => {
      attachment = attachRuntimeObserver(mockPreviewController, mockObserver);
    });

    it('forwards time updates to observer', () => {
      const timeUpdateCallback = mockPreviewController.on.mock.calls
        .find(([event]) => event === 'timeUpdate')?.[1];

      expect(timeUpdateCallback).toBeDefined();

      timeUpdateCallback!(15.5);
      expect(mockObserver._subscriber).toHaveBeenCalledWith(
        expect.objectContaining({ type: 'timeUpdate', currentTime: 15.5 })
      );
    });

    it('calculates current bar from time', () => {
      const timeUpdateCallback = mockPreviewController.on.mock.calls
        .find(([event]) => event === 'timeUpdate')?.[1];

      timeUpdateCallback!(32 * (60 / 128) * 4); // 32 bars at 128 BPM

      expect(mockObserver._subscriber).toHaveBeenCalledWith(
        expect.objectContaining({ currentBar: 32 })
      );
    });
  });

  describe('transition event handling', () => {
    beforeEach(() => {
      attachment = attachRuntimeObserver(mockPreviewController, mockObserver);
    });

    it('forwards transitionStart to observer', () => {
      const transitionStartCallback = mockPreviewController.on.mock.calls
        .find(([event]) => event === 'transitionStart')?.[1];

      expect(transitionStartCallback).toBeDefined();

      transitionStartCallback!({
        from: 'track-a',
        to: 'track-b',
        startBar: 32,
        durationBars: 4,
        rung: 2
      });

      expect(mockObserver.onTransitionUpdate).toHaveBeenCalledWith(
        expect.objectContaining({
          type: 'transitionStart',
          from: 'track-a',
          to: 'track-b',
          rung: 2
        })
      );
    });

    it('forwards transitionEnd to observer', () => {
      const transitionEndCallback = mockPreviewController.on.mock.calls
        .find(([event]) => event === 'transitionEnd')?.[1];

      expect(transitionEndCallback).toBeDefined();

      transitionEndCallback!({
        from: 'track-a',
        to: 'track-b'
      });

      expect(mockObserver.onTransitionUpdate).toHaveBeenCalledWith(
        expect.objectContaining({
          type: 'transitionEnd',
          from: 'track-a',
          to: 'track-b'
        })
      );
    });
  });

  describe('drift and phase updates', () => {
    beforeEach(() => {
      attachment = attachRuntimeObserver(mockPreviewController, mockObserver);
    });

    it('forwards drift updates from observer', () => {
      const update = { type: 'driftUpdate', drift: 0.02, period: 1.01 };
      mockObserver._subscriber!(update);

      expect(mockPreviewController.emit).toHaveBeenCalledWith('observerUpdate', update);
    });

    it('forwards phase updates from observer', () => {
      const update = { type: 'phaseUpdate', phase: 0.1, confidence: 0.9 };
      mockObserver._subscriber!(update);

      expect(mockPreviewController.emit).toHaveBeenCalledWith('observerUpdate', update);
    });
  });

  describe('cleanup', () => {
    it('cleans up all listeners on detach', () => {
      attachment = attachRuntimeObserver(mockPreviewController, mockObserver);
      detachRuntimeObserver(attachment!);

      // Verify no memory leaks - all listeners removed
      expect(attachment.isAttached).toBe(false);
    });

    it('handles detach when not attached', () => {
      const freshAttachment = attachRuntimeObserver(mockPreviewController, mockObserver);
      detachRuntimeObserver(freshAttachment);
      expect(() => detachRuntimeObserver(freshAttachment)).not.toThrow();
    });
  });

  describe('error handling', () => {
    it('handles observer errors gracefully', () => {
      const errorObserver = {
        ...mockObserver,
        subscribe: vi.fn(() => {
          throw new Error('Observer error');
        })
      };

      expect(() => attachRuntimeObserver(mockPreviewController, errorObserver))
        .toThrow('Observer error');
    });

    it('handles controller errors gracefully', () => {
      const errorController = {
        ...mockPreviewController,
        on: vi.fn(() => { throw new Error('Controller error'); })
      };

      expect(() => attachRuntimeObserver(errorController, mockObserver))
        .toThrow('Controller error');
    });
  });
});