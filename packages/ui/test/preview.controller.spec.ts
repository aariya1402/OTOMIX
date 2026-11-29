// OTOMIX §4.9 · Preview Controller Tests (P08-T06-S01-M01)

import { describe, it, expect, beforeEach, vi, afterEach } from 'vitest';
import { createPreviewController, type PreviewController, type PreviewState } from '../src/mixplan/preview-controller';

describe('Preview Controller (P08-T06-S01-M01)', () => {
  let controller: PreviewController;
  const mockOnStateChange = vi.fn();

  beforeEach(() => {
    vi.clearAllMocks();
    controller = createPreviewController({
      onStateChange: mockOnStateChange,
      sampleRate: 44100,
      bufferSize: 2048
    });
  });

  afterEach(() => {
    controller.destroy();
    vi.clearAllMocks();
  });

  describe('initialization', () => {
    it('creates controller with initial stopped state', () => {
      const state = controller.getState();
      expect(state.status).toBe('stopped');
      expect(state.currentTime).toBe(0);
      expect(state.duration).toBe(0);
    });

    it('accepts custom sample rate and buffer size', () => {
      const customController = createPreviewController({
        sampleRate: 48000,
        bufferSize: 4096
      });
      expect(customController.getConfig().sampleRate).toBe(48000);
      expect(customController.getConfig().bufferSize).toBe(4096);
      customController.destroy();
    });
  });

  describe('loadPlan', () => {
    it('loads a transition plan and sets duration', () => {
      const mockPlan = {
        tracks: ['track-a', 'track-b', 'track-c'],
        transitions: [
          { from: 'track-a', to: 'track-b', startBar: 32, durationBars: 4, rung: 2 },
          { from: 'track-b', to: 'track-c', startBar: 64, durationBars: 4, rung: 1 }
        ],
        totalDurationBars: 96,
        bpm: 128
      };

      controller.loadPlan(mockPlan);

      const state = controller.getState();
      expect(state.status).toBe('ready');
      expect(state.duration).toBeGreaterThan(0);
      expect(state.plan).toEqual(mockPlan);
    });

    it('rejects invalid plan', () => {
      expect(() => controller.loadPlan(null as any)).toThrow('Invalid plan');
      expect(() => controller.loadPlan({} as any)).toThrow('Invalid plan');
    });

    it('resets playback position on new plan', () => {
      const plan1 = { tracks: ['a', 'b'], transitions: [], totalDurationBars: 64, bpm: 128 };
      const plan2 = { tracks: ['c', 'd'], transitions: [], totalDurationBars: 128, bpm: 140 };

      controller.loadPlan(plan1);
      controller.seek(30);
      controller.loadPlan(plan2);

      expect(controller.getState().currentTime).toBe(0);
    });
  });

  describe('playback control', () => {
    const mockPlan = { tracks: ['a', 'b'], transitions: [], totalDurationBars: 64, bpm: 128 };

    beforeEach(() => {
      controller.loadPlan(mockPlan);
    });

    it('starts playback from beginning', () => {
      controller.play();
      expect(controller.getState().status).toBe('playing');
      expect(controller.getState().currentTime).toBe(0);
    });

    it('pauses playback', () => {
      controller.play();
      controller.pause();
      expect(controller.getState().status).toBe('paused');
    });

    it('resumes from paused position', () => {
      controller.play();
      controller.pause();
      const pausedTime = controller.getState().currentTime;
      controller.play();
      expect(controller.getState().currentTime).toBe(pausedTime);
    });

    it('stops and resets to beginning', () => {
      controller.play();
      controller.seek(30);
      controller.stop();
      expect(controller.getState().status).toBe('stopped');
      expect(controller.getState().currentTime).toBe(0);
    });

    it('seeks to specific time', () => {
      controller.play();
      controller.seek(15.5);
      expect(controller.getState().currentTime).toBe(15.5);
    });

    it('clamps seek to valid range', () => {
      controller.loadPlan({ tracks: ['a'], transitions: [], totalDurationBars: 64, bpm: 128 });
      controller.seek(-5);
      expect(controller.getState().currentTime).toBe(0);
      controller.seek(1000);
      expect(controller.getState().currentTime).toBeLessThanOrEqual(controller.getState().duration);
    });
  });

  describe('state change callbacks', () => {
    it('calls onStateChange on play', () => {
      controller.loadPlan({ tracks: ['a'], transitions: [], totalDurationBars: 64, bpm: 128 });
      controller.play();
      expect(mockOnStateChange).toHaveBeenCalledWith(expect.objectContaining({ status: 'playing' }));
    });

    it('calls onStateChange on pause', () => {
      controller.loadPlan({ tracks: ['a'], transitions: [], totalDurationBars: 64, bpm: 128 });
      controller.play();
      mockOnStateChange.mockClear();
      controller.pause();
      expect(mockOnStateChange).toHaveBeenCalledWith(expect.objectContaining({ status: 'paused' }));
    });

    it('calls onStateChange on seek', () => {
      controller.loadPlan({ tracks: ['a'], transitions: [], totalDurationBars: 64, bpm: 128 });
      controller.seek(10);
      expect(mockOnStateChange).toHaveBeenCalledWith(expect.objectContaining({ currentTime: 10 }));
    });
  });

  describe('transition events', () => {
    it('emits transitionStart event at transition points', () => {
      const mockPlan = {
        tracks: ['a', 'b', 'c'],
        transitions: [
          { from: 'a', to: 'b', startBar: 32, durationBars: 4, rung: 2 },
          { from: 'b', to: 'c', startBar: 64, durationBars: 4, rung: 1 }
        ],
        totalDurationBars: 96,
        bpm: 128
      };

      const onTransitionStart = vi.fn();
      const onTransitionEnd = vi.fn();

      controller = createPreviewController({
        onStateChange: mockOnStateChange,
        onTransitionStart,
        onTransitionEnd
      });

      controller.loadPlan(mockPlan);
      controller.play();

      // Simulate time progression to first transition
      controller.seek(32 * (60 / 128) * 4); // 32 bars at 128 BPM

      expect(onTransitionStart).toHaveBeenCalledWith(expect.objectContaining({
        from: 'a',
        to: 'b',
        rung: 2
      }));
    });
  });

  describe('cleanup', () => {
    it('destroys cleanly', () => {
      controller.loadPlan({ tracks: ['a'], transitions: [], totalDurationBars: 64, bpm: 128 });
      controller.play();
      controller.destroy();
      expect(controller.getState().status).toBe('destroyed');
    });

    it('prevents operations after destroy', () => {
      controller.destroy();
      expect(() => controller.play()).toThrow('Controller destroyed');
      expect(() => controller.loadPlan({ tracks: ['a'], transitions: [], totalDurationBars: 64, bpm: 128 })).toThrow('Controller destroyed');
    });
  });
});