import { cleanup, fireEvent, render, screen, waitFor } from '@testing-library/react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

const { fetchTracksMock, previewMock, previewControllerBinding } = vi.hoisted(() => {
  const previewMock = vi.fn();
  const state = Object.freeze({
    status: 'idle' as const,
    degraded: false,
    error: null,
    schedule: null,
  });
  const controller = Object.freeze({
    getState: () => state,
    getCurrentBeat: () => null,
    subscribe: vi.fn(() => () => {}),
  });

  return {
    fetchTracksMock: vi.fn(),
    previewMock,
    previewControllerBinding: Object.freeze({
      preview: previewMock,
      stop: vi.fn(),
      state,
      controller,
    }),
  };
});

vi.mock('../src/api/client', async (importOriginal) => {
  const actual = await importOriginal<typeof import('../src/api/client')>();
  return { ...actual, fetchTracks: fetchTracksMock };
});

vi.mock('../src/preview/controller', () => ({
  usePreviewController: () => previewControllerBinding,
}));

import { MixPlanApp } from '../src/components/MixPlanApp';
import { emptyLibraryState } from '../src/state/library';
import { addToQueue, emptyQueueState, setStarterTrack } from '../src/state/queue';

describe('MixPlanApp catalog beat-grid mapping', () => {
  beforeEach(() => {
    fetchTracksMock.mockReset().mockResolvedValue({
      items: [
        {
          feature_id: 'feature-a',
          tenant_id: 'tenant-test',
          track_id: 'a',
          title: 'Track A',
          url: '/audio/a.mp3',
          schema_version: '1.0',
          bpm: 120,
          camelot_key: '8A',
          energy_scalar: 0.5,
          energy_stars: 3,
          mixability: 0.8,
          groove_mode: 'straight',
          registry_json: { grid: { t0_seconds: 0.5, has_kick: true } },
          analyzed_at: '2026-01-01T00:00:00.000Z',
        },
        {
          feature_id: 'feature-b',
          tenant_id: 'tenant-test',
          track_id: 'b',
          title: 'Track B',
          url: '/audio/b.mp3',
          schema_version: '1.0',
          bpm: 128,
          camelot_key: '9A',
          energy_scalar: 0.6,
          energy_stars: 3,
          mixability: 0.8,
          groove_mode: 'straight',
          registry_json: { grid: { t0_seconds: 0.25, has_kick: false } },
          analyzed_at: '2026-01-01T00:00:00.000Z',
        },
      ],
      next_cursor: null,
    });
    previewMock.mockReset().mockResolvedValue(undefined);
  });

  afterEach(() => {
    cleanup();
  });

  it('passes catalog T0 seconds as track-own beats and preserves measured hasKick', async () => {
    let queueState = setStarterTrack(emptyQueueState(), 'a');
    queueState = addToQueue(queueState, 'b');
    render(
      <MixPlanApp
        libraryState={emptyLibraryState()}
        queueState={queueState}
        onAddToQueue={vi.fn()}
        onRemoveFromQueue={vi.fn()}
        onReorderQueue={vi.fn()}
        onSetStarterTrack={vi.fn()}
        onTrackSelect={vi.fn()}
      />
    );

    const playMix = await screen.findByRole('button', { name: 'Play Mix' });
    await waitFor(() => expect(playMix).toBeEnabled());
    fireEvent.click(playMix);

    await waitFor(() => expect(previewMock).toHaveBeenCalledOnce());
    expect(previewMock).toHaveBeenCalledWith([
      expect.objectContaining({ trackId: 'a', T0Beats: 1, hasKick: true }),
      expect.objectContaining({ trackId: 'b', T0Beats: 0.25 * 128 / 60, hasKick: false }),
    ]);
  });
});
