import { cleanup, fireEvent, render, screen, waitFor } from '@testing-library/react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { MixPlanApp } from '../src/components/MixPlanApp';
import { emptyLibraryState } from '../src/state/library';
import { addToQueue, emptyQueueState, setStarterTrack } from '../src/state/queue';
import { fetchAudioBlob, fetchTracks } from '../src/api/client';
import type { CatalogFeature } from '../src/api/client';

vi.mock('../src/api/client', () => ({
  fetchTrackByHash: vi.fn().mockResolvedValue(null),
  fetchTracks: vi.fn(),
  fetchAudioBlob: vi.fn(),
}));

class FakeNode {
  connect = vi.fn();
  disconnect = vi.fn();
}

class FakeParam {
  value = 1;
  setValueAtTime = vi.fn();
  cancelScheduledValues = vi.fn();
  linearRampToValueAtTime = vi.fn();
  exponentialRampToValueAtTime = vi.fn();
}

class FakeGain extends FakeNode {
  readonly gain = new FakeParam();
}

class FakeBiquad extends FakeNode {
  type = '';
  readonly frequency = new FakeParam();
  readonly gain = new FakeParam();
  readonly Q = new FakeParam();
}

let withWorklet = true;

class FakeAudioContext {
  readonly currentTime = 10;
  readonly sampleRate = 48000;
  readonly destination = new FakeNode();
  readonly state = 'running';
  readonly audioWorklet = withWorklet ? { addModule: vi.fn(async () => {}) } : undefined;
  resume = vi.fn(async () => {});
  close = vi.fn(async () => {});
  createGain = vi.fn(() => new FakeGain());
  createBiquadFilter = vi.fn(() => new FakeBiquad());
  createMediaStreamDestination = vi.fn(() => Object.assign(new FakeNode(), { stream: {} }));
  createMediaElementSource = vi.fn(() => new FakeNode());
}

class FakeWorkletNode extends FakeNode {
  readonly port = { postMessage: vi.fn(), onmessage: null as unknown };
}

let probeFails = false;

class FakeAudio extends EventTarget {
  static instances: FakeAudio[] = [];
  readonly duration = 0.3;
  readonly readyState = 1;
  readonly currentSrc = 'blob:audio';
  src = '';
  preload = '';
  paused = true;
  ended = false;
  play = vi.fn(async () => {
    this.paused = false;
  });
  pause = vi.fn();
  removeAttribute = vi.fn();
  load = vi.fn(() => {
    if (!this.src) return;
    queueMicrotask(() => this.dispatchEvent(new Event(probeFails ? 'error' : 'loadedmetadata')));
  });
  constructor() {
    super();
    FakeAudio.instances.push(this);
  }
}

const catalogFeature = (trackId: string): CatalogFeature => ({
  feature_id: `feature-${trackId}`,
  tenant_id: 'tenant-test',
  track_id: trackId,
  title: `Track ${trackId}`,
  url: `/audio/${trackId}.mp3`,
  schema_version: '1.0',
  bpm: 124,
  camelot_key: '8A',
  energy_scalar: 0.6,
  energy_stars: 3,
  mixability: 0.8,
  groove_mode: 'straight',
  registry_json: {},
  analyzed_at: '2026-01-01T00:00:00.000Z',
});

function renderApp() {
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
}

describe('MixPlanApp Preview button (P08-T06-S01-M01)', () => {
  beforeEach(() => {
    withWorklet = true;
    probeFails = false;
    FakeAudio.instances = [];
    vi.mocked(fetchTracks).mockResolvedValue({ items: [catalogFeature('a'), catalogFeature('b')], next_cursor: null });
    vi.mocked(fetchAudioBlob).mockResolvedValue(new Blob(['audio']));
    vi.stubGlobal('URL', Object.assign(URL, { createObjectURL: vi.fn(() => 'blob:fetched'), revokeObjectURL: vi.fn() }));
    vi.stubGlobal('Audio', FakeAudio);
    vi.stubGlobal('AudioContext', FakeAudioContext);
    vi.stubGlobal('AudioWorkletNode', FakeWorkletNode);
    vi.spyOn(console, 'warn').mockImplementation(() => {});
  });

  afterEach(() => {
    cleanup();
    vi.restoreAllMocks();
    vi.unstubAllGlobals();
  });

  it('plays the queued tracks through the preview controller and Stop ends it', async () => {
    renderApp();
    const playMix = await screen.findByRole('button', { name: 'Play Mix' });
    await waitFor(() => expect(playMix).toBeEnabled());
    fireEvent.click(playMix);

    await waitFor(() => expect(FakeAudio.instances.some((audio) => audio.play.mock.calls.length > 0)).toBe(true));
    expect(screen.getByRole('button', { name: /Playing Mix/ })).toBeInTheDocument();
    expect(screen.queryByTestId('preview-degraded')).toBeNull();

    fireEvent.click(document.querySelector('.stop-audio')!);
    await waitFor(() => expect(screen.getByRole('button', { name: 'Play Mix' })).toBeInTheDocument());
    expect(screen.queryByRole('alert')).toBeNull();
  });

  it('(d) a track that cannot be decoded shows an alert and starts nothing', async () => {
    probeFails = true;
    renderApp();
    const playMix = await screen.findByRole('button', { name: 'Play Mix' });
    await waitFor(() => expect(playMix).toBeEnabled());
    fireEvent.click(playMix);

    expect(await screen.findByTestId('preview-error')).toHaveTextContent(/could not be decoded/);
    expect(screen.getByTestId('preview-error')).toHaveAttribute('role', 'alert');
    expect(FakeAudio.instances.every((audio) => audio.play.mock.calls.length === 0)).toBe(true);
  });

  it('(f) shows the degraded marker when the AudioWorklet is unavailable', async () => {
    withWorklet = false;
    renderApp();
    const playMix = await screen.findByRole('button', { name: 'Play Mix' });
    await waitFor(() => expect(playMix).toBeEnabled());
    fireEvent.click(playMix);

    expect(await screen.findByTestId('preview-degraded')).toHaveTextContent(/chop windows skipped/);
    fireEvent.click(document.querySelector('.stop-audio')!);
    await waitFor(() => expect(screen.queryByTestId('preview-degraded')).toBeNull());
  });
});
