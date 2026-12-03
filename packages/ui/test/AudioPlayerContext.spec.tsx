import { cleanup, fireEvent, render, screen, waitFor } from '@testing-library/react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

const { fetchAudioBlobMock } = vi.hoisted(() => ({ fetchAudioBlobMock: vi.fn() }));
vi.mock('../src/api/client', () => ({ fetchAudioBlob: fetchAudioBlobMock }));

import {
  AudioPlayerProvider,
  useAudioPlayer,
} from '../src/audio/AudioPlayerContext';
import type { AudioTrackSource } from '../src/audio/AudioPlayerContext';

const tracks: readonly AudioTrackSource[] = [
  { trackId: 'track-a', title: 'Track A', url: '/audio/otomix/a.mp3' },
  { trackId: 'track-b', title: 'Track B', url: '/audio/otomix/b.mp3' },
];

class FakeAudio extends EventTarget {
  static instances: FakeAudio[] = [];
  readonly duration = 1;
  readonly readyState = 1;
  readonly currentSrc = 'blob:audio';
  src = '';
  preload = '';
  paused = true;
  ended = false;
  play = vi.fn(async () => {
    this.paused = false;
  });
  pause = vi.fn(() => {
    this.paused = true;
  });
  load = vi.fn();
  removeAttribute = vi.fn(() => {
    this.src = '';
  });

  constructor() {
    super();
    FakeAudio.instances.push(this);
  }

  finish(): void {
    this.ended = true;
    this.dispatchEvent(new Event('ended'));
  }
}

class FakeGain {
  readonly gain = {
    value: 1,
    setValueAtTime: vi.fn(),
    cancelScheduledValues: vi.fn(),
    linearRampToValueAtTime: vi.fn(),
  };
  connect = vi.fn();
  disconnect = vi.fn();
}

class FakeAudioContext {
  static instances: FakeAudioContext[] = [];
  readonly currentTime = 0;
  readonly destination = {};
  readonly state = 'running';
  readonly gains: FakeGain[] = [];
  resume = vi.fn(async () => {});
  close = vi.fn(async () => {});
  createGain = vi.fn(() => {
    const gain = new FakeGain();
    this.gains.push(gain);
    return gain;
  });
  createMediaStreamDestination = vi.fn(() => ({ stream: {} }));
  createMediaElementSource = vi.fn(() => ({ connect: vi.fn(), disconnect: vi.fn() }));

  constructor() {
    FakeAudioContext.instances.push(this);
  }
}

class FakeMediaRecorder extends EventTarget {
  static instances: FakeMediaRecorder[] = [];
  static isTypeSupported = vi.fn(() => true);
  state: RecordingState = 'inactive';
  readonly mimeType = 'audio/webm';

  constructor(_stream: MediaStream) {
    super();
    FakeMediaRecorder.instances.push(this);
  }

  start(): void {
    this.state = 'recording';
  }

  stop(): void {
    this.state = 'inactive';
    const dataEvent = Object.assign(new Event('dataavailable'), {
      data: new Blob([new Uint8Array([1, 2, 3])], { type: this.mimeType }),
    });
    this.dispatchEvent(dataEvent);
    this.dispatchEvent(new Event('stop'));
  }
}

function AudioPlayerProbe(): React.ReactElement {
  const player = useAudioPlayer();
  return (
    <div>
      <button onClick={() => void player.playTrack(tracks[0]!)}>Play A</button>
      <button onClick={() => void player.playTrack(tracks[1]!)}>Play B</button>
      <button onClick={() => void player.playMix(tracks)}>Play mix</button>
      <button onClick={() => void player.exportMix(tracks)}>Export mix</button>
      <button onClick={player.stop}>Stop</button>
      <output>{player.currentTrackId ?? 'stopped'}</output>
      {player.error && <p role="alert">{player.error}</p>}
    </div>
  );
}

describe('AudioPlayerContext', () => {
  beforeEach(() => {
    FakeAudio.instances = [];
    FakeAudioContext.instances = [];
    FakeMediaRecorder.instances = [];
    fetchAudioBlobMock.mockReset().mockResolvedValue(new Blob([new Uint8Array([1])]));
    vi.stubGlobal('Audio', FakeAudio);
    vi.stubGlobal('AudioContext', FakeAudioContext);
    vi.stubGlobal('MediaRecorder', FakeMediaRecorder);
    vi.stubGlobal('URL', class {
      static createObjectURL = vi.fn(() => 'blob:audio');
      static revokeObjectURL = vi.fn();
    });
    vi.spyOn(HTMLAnchorElement.prototype, 'click').mockImplementation(() => {});
  });

  afterEach(() => {
    cleanup();
    vi.restoreAllMocks();
    vi.unstubAllGlobals();
  });

  function renderPlayer() {
    return render(
      <AudioPlayerProvider>
        <AudioPlayerProbe />
      </AudioPlayerProvider>
    );
  }

  it('plays real track URLs and stops the previous track before starting another', async () => {
    renderPlayer();

    fireEvent.click(screen.getByRole('button', { name: 'Play A' }));
    await waitFor(() => expect(FakeAudio.instances[0]?.play).toHaveBeenCalledOnce());
    expect(screen.getByText('track-a')).toBeInTheDocument();

    fireEvent.click(screen.getByRole('button', { name: 'Play B' }));
    await waitFor(() => expect(FakeAudio.instances[1]?.play).toHaveBeenCalledOnce());
    expect(FakeAudio.instances[0]?.pause).toHaveBeenCalled();
    expect(screen.getByText('track-b')).toBeInTheDocument();
    expect(fetchAudioBlobMock).toHaveBeenNthCalledWith(
      1,
      tracks[0]?.url,
      expect.any(AbortSignal)
    );
  });

  it('crossfades queued tracks through GainNodes', async () => {
    renderPlayer();
    fireEvent.click(screen.getByRole('button', { name: 'Play mix' }));

    await waitFor(() => expect(FakeAudio.instances).toHaveLength(2));
    await waitFor(() => expect(FakeAudio.instances[1]?.play).toHaveBeenCalledOnce());
    FakeAudio.instances[0]?.finish();
    await waitFor(() => expect(screen.getByText('track-b')).toBeInTheDocument());
    expect(FakeAudioContext.instances[0]?.gains.some(
      (gain) => gain.gain.linearRampToValueAtTime.mock.calls.length > 0
    )).toBe(true);

    FakeAudio.instances[1]?.finish();
    await waitFor(() => expect(screen.getByText('stopped')).toBeInTheDocument());
  });

  it('records and downloads the finished mix as WebM', async () => {
    renderPlayer();
    fireEvent.click(screen.getByRole('button', { name: 'Export mix' }));

    await waitFor(() => expect(FakeAudio.instances).toHaveLength(2));
    await waitFor(() => expect(FakeAudio.instances[1]?.play).toHaveBeenCalledOnce());
    FakeAudio.instances[0]?.finish();
    FakeAudio.instances[1]?.finish();

    await waitFor(() => expect(FakeMediaRecorder.instances[0]?.state).toBe('inactive'));
    expect(HTMLAnchorElement.prototype.click).toHaveBeenCalled();
    expect(FakeMediaRecorder.instances[0]?.state).toBe('inactive');
  });
});
