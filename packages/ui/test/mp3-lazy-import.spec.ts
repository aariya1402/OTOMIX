import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { encodeWav } from '@otomix/core';
import { exportMixToBytes } from '../src/audio/offline-export';
import { installOfflineStub, removeOfflineStub } from './helpers/offline-audio-stub';

const RATE = 44100;

const { loaded, createMp3Encoder } = vi.hoisted(() => {
  const loaded = vi.fn();
  const encoder = {
    configure: vi.fn(),
    encode: vi.fn(() => new Uint8Array([0xff, 0xfb, 0x00, 0x00])),
    finalize: vi.fn(() => new Uint8Array([1, 2])),
  };
  return { loaded, createMp3Encoder: vi.fn(async () => encoder) };
});

// The factory runs only when the module is first imported, so `loaded` records the lazy load.
vi.mock('wasm-media-encoders', () => {
  loaded();
  return { createMp3Encoder };
});

function wavFile(): ArrayBuffer {
  const wav = encodeWav([new Float32Array(RATE / 2).fill(0.1)], RATE);
  return wav.buffer.slice(wav.byteOffset, wav.byteOffset + wav.byteLength) as ArrayBuffer;
}

describe('MP3 encoder is loaded lazily (d)', () => {
  let createContext: ReturnType<typeof installOfflineStub>;
  beforeEach(() => {
    createContext = installOfflineStub();
  });
  afterEach(() => removeOfflineStub());

  it('does not import wasm-media-encoders for WAV or FLAC, only when format is mp3', async () => {
    await exportMixToBytes({ sources: [wavFile()], createContext, format: 'wav' });
    await exportMixToBytes({ sources: [wavFile()], createContext, format: 'flac' });
    expect(loaded).not.toHaveBeenCalled();
    expect(createMp3Encoder).not.toHaveBeenCalled();

    const exported = await exportMixToBytes({ sources: [wavFile()], createContext, format: 'mp3' });
    expect(loaded).toHaveBeenCalledOnce();
    expect(createMp3Encoder).toHaveBeenCalledOnce();
    expect(Array.from(exported.bytes.subarray(0, 2))).toEqual([0xff, 0xfb]);
  });
});
