import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { encodeWav } from '@otomix/core';
import { encodeMp3, MP3_BITRATE_KBPS } from '../src/audio/mp3-encoder';
import { exportMixToBytes } from '../src/audio/offline-export';
import { hasMpegSync, mp3DurationSeconds, parseFrameHeader, walkMp3Frames } from './helpers/mp3-frames';
import { installOfflineStub, removeOfflineStub } from './helpers/offline-audio-stub';

const RATE = 44100;

function tone(seconds: number, freq = 440, amp = 0.5): Float32Array {
  const out = new Float32Array(Math.round(seconds * RATE));
  for (let i = 0; i < out.length; i++) out[i] = amp * Math.sin((2 * Math.PI * freq * i) / RATE);
  return out;
}

function wavFile(samples: Float32Array): ArrayBuffer {
  const wav = encodeWav([samples], RATE);
  return wav.buffer.slice(wav.byteOffset, wav.byteOffset + wav.byteLength) as ArrayBuffer;
}

describe('encodeMp3 (real wasm-media-encoders)', () => {
  it('(a) starts with an MPEG-1 Layer III sync word', async () => {
    const bytes = await encodeMp3([tone(2), tone(2)], RATE);
    expect(bytes.length).toBeGreaterThan(1000);
    expect(hasMpegSync(bytes)).toBe(true);
    expect(bytes[0]).toBe(0xff);
    expect(bytes[1]! & 0xfe).toBe(0xfa);
  });

  it('(c) every frame is constant 320 kbps at the source sample rate', async () => {
    const bytes = await encodeMp3([tone(2), tone(2, 660)], RATE);
    const frames = walkMp3Frames(bytes);
    expect(MP3_BITRATE_KBPS).toBe(320);
    expect(frames.length).toBeGreaterThan(70);
    expect(new Set(frames.map((frame) => frame.bitrateKbps))).toEqual(new Set([320]));
    expect(new Set(frames.map((frame) => frame.sampleRate))).toEqual(new Set([RATE]));
    expect(parseFrameHeader(bytes, 0)?.bitrateKbps).toBe(320);
  });

  it('(b) the frame chain is intact and the duration is within 50 ms of the source', async () => {
    for (const seconds of [1, 2.5]) {
      const bytes = await encodeMp3([tone(seconds), tone(seconds)], RATE);
      expect(Math.abs(mp3DurationSeconds(bytes) - seconds)).toBeLessThan(0.05);
    }
  });

  it('encodes mono input as a single-channel stream', async () => {
    const frames = walkMp3Frames(await encodeMp3([tone(1)], RATE));
    expect(new Set(frames.map((frame) => frame.channelMode))).toEqual(new Set([3]));
  });

  it('rejects input the CBR 320 MPEG-1 path cannot represent', async () => {
    await expect(encodeMp3([tone(0.1)], 22050)).rejects.toThrow(/Hz/);
    await expect(encodeMp3([], RATE)).rejects.toThrow(/mono or stereo/);
    await expect(encodeMp3([tone(0.1), tone(0.2)], RATE)).rejects.toThrow(/same length/);
  });
});

describe('exportMixToBytes with format mp3', () => {
  let createContext: ReturnType<typeof installOfflineStub>;
  beforeEach(() => {
    createContext = installOfflineStub();
  });
  afterEach(() => removeOfflineStub());

  it('(a)(b)(c) exports a 320 kbps MP3 whose duration matches the render', async () => {
    const exported = await exportMixToBytes({ sources: [wavFile(tone(2))], createContext, format: 'mp3' });
    expect(exported.sampleRate).toBe(RATE);
    expect(hasMpegSync(exported.bytes)).toBe(true);
    expect(new Set(walkMp3Frames(exported.bytes).map((frame) => frame.bitrateKbps))).toEqual(new Set([320]));
    expect(Math.abs(mp3DurationSeconds(exported.bytes) - exported.duration)).toBeLessThan(0.05);
    expect(Array.from(exported.bytes.subarray(0, 4))).not.toEqual([0x1a, 0x45, 0xdf, 0xa3]);
  });
});
