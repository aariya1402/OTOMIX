import { describe, expect, it, vi } from 'vitest';
import { render, screen } from '@testing-library/react';
import { MixPlanApp } from '../src/components/MixPlanApp';
import { emptyLibraryState } from '../src/state/library';
import { emptyQueueState } from '../src/state/queue';

vi.mock('../src/api/client', () => ({
  fetchAudioBlob: vi.fn(),
  fetchTrackByHash: () => new Promise<never>(() => {}),
  fetchTracks: () => new Promise<never>(() => {}),
}));

describe('App smoke test', () => {
  it('renders MixPlanApp without crashing', () => {
    const libraryState = {
      byId: {},
      allIds: [],
    };
    const queueState = {
      queueIds: [],
    };

    const { container } = render(
      <MixPlanApp
        libraryState={libraryState}
        queueState={queueState}
        onAddToQueue={() => {}}
        onRemoveFromQueue={() => {}}
        onReorderQueue={() => {}}
        onSetStarterTrack={() => {}}
        onTrackSelect={() => {}}
      />
    );

    expect(container).toBeInTheDocument();
    expect(screen.getByTestId('mixplan-app')).toBeInTheDocument();
    expect(screen.getByTestId('app-title')).toHaveTextContent('OTOMIX MixPlan');
  });
});