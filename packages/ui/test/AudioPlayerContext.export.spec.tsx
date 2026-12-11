import { cleanup, fireEvent, render, screen, waitFor } from '@testing-library/react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { encodeWav } from '@otomix/core';
import type { ExportFormatId } from '@otomix/core';

const { fetchAudioBlobMock } = vi.hoisted(() => ({ fetchAudioBlobMock: vi.fn() }));
vi.mock('../src/api/client', () => ({ fetchAudioBlob: fetchAudioBlobMock }));

import { AudioPlayerProvider, useAudioPlayer } from '../src/audio/AudioPlayerContext';
import type { AudioTrackSource } from '../src/audio/AudioPlayerContext';
import { StubOfflineContext, StubWorkletNode, decodeWavForTest } from './helpers/offline-audio-stub';

const RATE = 44100;
// Captured before any test stubs fetch, so the encoder's data: URL read can reach the real one.
const realFetch = globalThis.fetch;

function toneWav(seconds: number): Blob {
  const samples = new Float32Array(Math.round(seconds * RATE));
  for (let i = 0; i < samples.length; i++) samples[i] = 0.4 * Math.sin((2 * Math.PI * 440 * i) / RATE);
  return new Blob([encodeWav([samples], RATE) as BlobPart], { type: 'audio/wav' });
}

const tracks: readonly AudioTrackSource[] = [
  { trackId: 'a', title: 'Track A', url: '/audio/otomix/a.wav' },
  { trackId: 'b', title: 'Track B', url: '/audio/otomix/b.wav' },
];

function Probe({ format }: { readonly format?: ExportFormatId }): React.ReactElement {
  const player = useAudioPlayer();
  return (
    <div>
      <button onClick={() => void player.exportMix(tracks, format ? { format } : {})}>Export</button>
      <output data-testid="stage">{player.exportStage ?? 'idle'}</output>
      <output data-testid="busy">{String(player.isExporting)}</output>
      {player.error && <p role="alert">{player.error}</p>}
    </div>
  );
}

describe('AudioPlayerContext export (OfflineAudioContext)', () => {
  let picker: ReturnType<typeof vi.fn>;
  let written: Uint8Array[];
  let fetchSpy: ReturnType<typeof vi.fn>;
  const recorder = vi.fn(() => {
    throw new Error('MediaRecorder must not be used for export');
  });

  beforeEach(() => {
    written = [];
    StubOfflineContext.instances = [];
    StubWorkletNode.instances = [];
    fetchAudioBlobMock.mockReset().mockImplementation(async () => toneWav(1));
    fetchSpy = vi.fn(async () => new Response('{}'));
    picker = vi.fn(async () => ({
      createWritable: async () => ({
        write: async (blob: Blob) => void written.push(new Uint8Array(await blob.arrayBuffer())),
        close: async () => {},
      }),
    }));
    Object.defineProperty(window, 'showSaveFilePicker', { value: picker, configurable: true, writable: true });
    vi.stubGlobal('OfflineAudioContext', StubOfflineContext);
    vi.stubGlobal('AudioWorkletNode', StubWorkletNode);
    vi.stubGlobal('MediaRecorder', recorder);
    vi.stubGlobal('fetch', fetchSpy);
  });

  afterEach(() => {
    cleanup();
    delete (window as unknown as Record<string, unknown>).showSaveFilePicker;
    vi.unstubAllGlobals();
    vi.restoreAllMocks();
    recorder.mockClear();
  });

  function renderProbe(format?: ExportFormatId) {
    return render(
      <AudioPlayerProvider>
        <Probe {...(format ? { format } : {})} />
      </AudioPlayerProvider>
    );
  }

  it('(a)(d) renders the queue offline and saves a real WAV (not WebM) through the picker', async () => {
    renderProbe();
    fireEvent.click(screen.getByRole('button', { name: 'Export' }));

    await waitFor(() => expect(written).toHaveLength(1));
    expect(picker).toHaveBeenCalledOnce();
    expect((picker.mock.calls[0]![0] as { suggestedName: string }).suggestedName)
      .toMatch(/^otomix-mix-\d{4}-\d{2}-\d{2}_\d{2}-\d{2}-\d{2}\.wav$/);

    const file = written[0]!;
    expect(String.fromCharCode(...file.subarray(0, 4))).toBe('RIFF');
    expect(Array.from(file.subarray(0, 4))).not.toEqual([0x1a, 0x45, 0xdf, 0xa3]);
    const decoded = decodeWavForTest(file.buffer.slice(file.byteOffset, file.byteOffset + file.byteLength) as ArrayBuffer);
    expect(decoded.channels).toHaveLength(2);
    // 1 s + 1 s tracks cross-fade over min(4 s, lengths) = 1 s, so the mix is 1 s long.
    expect(decoded.channels[0]!.length).toBe(RATE);

    expect(StubOfflineContext.instances.length).toBeGreaterThan(0);
    expect(recorder).not.toHaveBeenCalled();
    await waitFor(() => expect(screen.getByTestId('busy')).toHaveTextContent('false'));
    expect(screen.getByTestId('stage')).toHaveTextContent('idle');
    expect(screen.queryByRole('alert')).toBeNull();
  });

  it('exports FLAC when selected', async () => {
    renderProbe('flac');
    fireEvent.click(screen.getByRole('button', { name: 'Export' }));

    await waitFor(() => expect(written).toHaveLength(1));
    expect((picker.mock.calls[0]![0] as { suggestedName: string }).suggestedName)
      .toMatch(/^otomix-mix-\d{4}-\d{2}-\d{2}_\d{2}-\d{2}-\d{2}\.flac$/);
    expect(String.fromCharCode(...written[0]!.subarray(0, 4))).toBe('fLaC');
  });

  it('(g) never sends audio bytes to /api/v1/ingest', async () => {
    renderProbe();
    fireEvent.click(screen.getByRole('button', { name: 'Export' }));
    await waitFor(() => expect(written).toHaveLength(1));

    const urls = fetchSpy.mock.calls.map(([input]) => String(input));
    expect(urls.filter((url) => url.includes('/api/v1/ingest'))).toEqual([]);
    expect(fetchSpy).not.toHaveBeenCalled();
  });

  it('(g) an MP3 export saves a real 320 kbps MP3 and still never touches /api/v1/ingest', async () => {
    // The encoder inlines its WASM as a data: URL and reads it with fetch; that is local, not a network call.
    fetchSpy.mockImplementation(async (input: unknown) =>
      String(input).startsWith('data:') ? realFetch(String(input)) : new Response('{}')
    );
    renderProbe('mp3');
    fireEvent.click(screen.getByRole('button', { name: 'Export' }));

    await waitFor(() => expect(written).toHaveLength(1), { timeout: 5000 });
    expect((picker.mock.calls[0]![0] as { suggestedName: string }).suggestedName)
      .toMatch(/^otomix-mix-\d{4}-\d{2}-\d{2}_\d{2}-\d{2}-\d{2}\.mp3$/);
    const file = written[0]!;
    expect(file[0]).toBe(0xff);
    expect(file[1]! & 0xe0).toBe(0xe0);
    expect(file[2]! >> 4).toBe(0xe);
    expect(String.fromCharCode(...file.subarray(0, 4))).not.toBe('RIFF');
    expect(screen.queryByRole('alert')).toBeNull();
    const networkCalls = fetchSpy.mock.calls.map(([input]) => String(input)).filter((url) => !url.startsWith('data:'));
    expect(networkCalls).toEqual([]);
  });

  it('does nothing further when the user cancels the save dialog', async () => {
    picker.mockImplementationOnce(async () => {
      throw new DOMException('cancelled', 'AbortError');
    });
    renderProbe();
    fireEvent.click(screen.getByRole('button', { name: 'Export' }));

    await waitFor(() => expect(picker).toHaveBeenCalledOnce());
    await waitFor(() => expect(screen.getByTestId('busy')).toHaveTextContent('false'));
    expect(fetchAudioBlobMock).not.toHaveBeenCalled();
    expect(written).toHaveLength(0);
    expect(screen.queryByRole('alert')).toBeNull();
  });

  it('surfaces a decode failure as an alert', async () => {
    fetchAudioBlobMock.mockImplementation(async () => new Blob([new Uint8Array(64)]));
    renderProbe();
    fireEvent.click(screen.getByRole('button', { name: 'Export' }));

    expect(await screen.findByRole('alert')).toHaveTextContent(/could not be decoded/);
    expect(written).toHaveLength(0);
  });

  it('rejects empty source audio before saving a file', async () => {
    fetchAudioBlobMock.mockResolvedValueOnce(new Blob());
    renderProbe();
    fireEvent.click(screen.getByRole('button', { name: 'Export' }));

    expect(await screen.findByRole('alert')).toHaveTextContent(/audio source is empty/);
    expect(written).toHaveLength(0);
  });

  it('reads blob: localUrl tracks from the browser instead of the server', async () => {
    const samples = new Float32Array(RATE);
    for (let i = 0; i < samples.length; i++) samples[i] = 0.4 * Math.sin((2 * Math.PI * 440 * i) / RATE);
    const wavBytes = encodeWav([samples], RATE);
    fetchSpy.mockImplementation(async () => new Response(wavBytes as BodyInit));
    const local: AudioTrackSource[] = [{ trackId: 'l', title: 'Local', localUrl: 'blob:http://localhost/xyz' }];
    function LocalProbe(): React.ReactElement {
      const player = useAudioPlayer();
      return <button onClick={() => void player.exportMix(local)}>Export local</button>;
    }
    render(
      <AudioPlayerProvider>
        <LocalProbe />
      </AudioPlayerProvider>
    );
    fireEvent.click(screen.getByRole('button', { name: 'Export local' }));

    await waitFor(() => expect(written).toHaveLength(1));
    expect(fetchSpy.mock.calls.map(([input]) => String(input))).toEqual(['blob:http://localhost/xyz']);
    expect(fetchAudioBlobMock).not.toHaveBeenCalled();
  });
});
