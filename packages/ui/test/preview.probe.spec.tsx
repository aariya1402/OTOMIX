import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

const { fetchAudioBlobMock } = vi.hoisted(() => ({ fetchAudioBlobMock: vi.fn() }));
vi.mock('../src/api/client', () => ({ fetchAudioBlob: fetchAudioBlobMock }));

import { probeTrackDurationBeats } from '../src/preview/probe';

class FakeAudio extends EventTarget {
  static instances: FakeAudio[] = [];
  static outcome: 'loaded' | 'error' | 'silent' = 'loaded';
  static duration = 42.5;
  duration = Number.NaN;
  preload = '';
  removeAttribute = vi.fn();
  constructor() {
    super();
    FakeAudio.instances.push(this);
  }
  load = vi.fn(() => {
    if (!this.src) return;
    queueMicrotask(() => {
      if (FakeAudio.outcome === 'loaded') {
        this.duration = FakeAudio.duration;
        this.dispatchEvent(new Event('loadedmetadata'));
      } else if (FakeAudio.outcome === 'error') {
        this.dispatchEvent(new Event('error'));
      }
    });
  });
  src = '';
}

describe('probeTrackDurationBeats (P08-T06-S01-M01)', () => {
  beforeEach(() => {
    FakeAudio.instances = [];
    FakeAudio.outcome = 'loaded';
    FakeAudio.duration = 42.5;
    fetchAudioBlobMock.mockReset();
    vi.stubGlobal('Audio', FakeAudio);
  });

  afterEach(() => {
    vi.unstubAllGlobals();
  });

  it('(e) returns beats, not seconds: a 4-minute track at 120 BPM is 480 beats', async () => {
    FakeAudio.duration = 240;
    const beats = await probeTrackDurationBeats({ trackId: 'a', title: 'A', localUrl: 'blob:a', bpm: 120 }, new AbortController().signal);
    expect(beats).toBe(480);
    const slower = await probeTrackDurationBeats({ trackId: 'a', title: 'A', localUrl: 'blob:a', bpm: 90 }, new AbortController().signal);
    expect(slower).toBe(360);
  });

  it('rejects a track without a usable BPM before touching the file', async () => {
    await expect(
      probeTrackDurationBeats({ trackId: 'a', title: 'NoBpm', localUrl: 'blob:a', bpm: 0 }, new AbortController().signal)
    ).rejects.toThrow('NoBpm has no valid BPM');
    expect(FakeAudio.instances).toHaveLength(0);
  });

  it('reads a blob URL directly, never fetching audio from the server', async () => {
    const beats = await probeTrackDurationBeats({ trackId: 'a', title: 'A', localUrl: 'blob:a', bpm: 120 }, new AbortController().signal);
    expect(beats).toBe(85);
    expect(FakeAudio.instances[0]!.src).toBe('blob:a');
    expect(FakeAudio.instances[0]!.preload).toBe('metadata');
    expect(fetchAudioBlobMock).not.toHaveBeenCalled();
    expect(FakeAudio.instances[0]!.removeAttribute).toHaveBeenCalledWith('src');
  });

  it('reports a track with no audio source', async () => {
    await expect(probeTrackDurationBeats({ trackId: 'a', title: 'Ghost', bpm: 120 }, new AbortController().signal)).rejects.toThrow(
      'Ghost has no local audio file'
    );
  });

  it('reports a file the browser cannot decode', async () => {
    FakeAudio.outcome = 'error';
    await expect(
      probeTrackDurationBeats({ trackId: 'a', title: 'Broken', localUrl: 'blob:a', bpm: 120 }, new AbortController().signal)
    ).rejects.toThrow('Broken could not be decoded');
  });

  it('reports metadata without a usable duration', async () => {
    FakeAudio.duration = Number.POSITIVE_INFINITY;
    await expect(
      probeTrackDurationBeats({ trackId: 'a', title: 'Stream', localUrl: 'blob:a', bpm: 120 }, new AbortController().signal)
    ).rejects.toThrow('Stream has no readable duration');
  });

  it('rejects with AbortError when stopped while waiting', async () => {
    FakeAudio.outcome = 'silent';
    const controller = new AbortController();
    const pending = probeTrackDurationBeats({ trackId: 'a', title: 'A', localUrl: 'blob:a', bpm: 120 }, controller.signal);
    controller.abort();
    await expect(pending).rejects.toMatchObject({ name: 'AbortError' });
  });
});
