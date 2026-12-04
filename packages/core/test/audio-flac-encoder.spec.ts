import { describe, expect, it } from 'vitest';
import { FLAC_BLOCK_SIZE, encodeFlac, flacCrc16, flacCrc8 } from '../src/audio/flac-encoder';

const RATE = 44100;

function tone(frames: number, freq: number): Float32Array {
  const out = new Float32Array(frames);
  for (let i = 0; i < frames; i++) out[i] = 0.5 * Math.sin((2 * Math.PI * freq * i) / RATE);
  return out;
}

function noise(frames: number): Float32Array {
  const out = new Float32Array(frames);
  let state = 12345;
  for (let i = 0; i < frames; i++) {
    state = (Math.imul(state, 1664525) + 1013904223) >>> 0;
    out[i] = (state / 0x100000000) * 2 - 1;
  }
  return out;
}

/** Splits a one-frame file into its STREAMINFO block and the single frame. */
function parseSingleFrame(flac: Uint8Array) {
  const view = new DataView(flac.buffer, flac.byteOffset, flac.byteLength);
  const frame = flac.subarray(42);
  return { view, frame };
}

describe('encodeFlac', () => {
  it('writes a valid STREAMINFO block', () => {
    const flac = encodeFlac([tone(1000, 440), tone(1000, 660)], RATE);
    const view = new DataView(flac.buffer, flac.byteOffset, flac.byteLength);

    expect(String.fromCharCode(...flac.subarray(0, 4))).toBe('fLaC');
    expect(flac[4]).toBe(0x80);
    expect((flac[5]! << 16) | (flac[6]! << 8) | flac[7]!).toBe(34);
    expect(view.getUint16(8, false)).toBe(1000);
    expect(view.getUint16(10, false)).toBe(1000);
    const packed = view.getUint32(18, false);
    expect(packed >>> 12).toBe(RATE);
    expect((packed >>> 9) & 7).toBe(1);
    expect((packed >>> 4) & 31).toBe(15);
    expect(((packed & 15) * 2 ** 32 + view.getUint32(22, false))).toBe(1000);
  });

  it.each([
    ['tone', tone(3000, 440)],
    ['silence', new Float32Array(3000)],
    ['noise', noise(3000)],
  ])('emits a frame with valid CRC-8 and CRC-16 for %s', (_name, samples) => {
    const { frame } = parseSingleFrame(encodeFlac([samples], RATE));
    expect(frame[0]).toBe(0xff);
    expect(frame[1]).toBe(0xf8);
    expect(frame[2]! >> 4).toBe(7);
    expect(frame[2]! & 15).toBe(9);
    expect(frame[3]! & 0xfe).toBe(1 << 3);
    const headerLength = 4 + 1 + 2;
    expect(frame[headerLength]).toBe(flacCrc8(frame.subarray(0, headerLength)));
    const body = frame.subarray(0, frame.length - 2);
    expect((frame[frame.length - 2]! << 8) | frame[frame.length - 1]!).toBe(flacCrc16(body));
  });

  it('chooses CONSTANT for silence, FIXED for tones and falls back to VERBATIM for noise', () => {
    const size = (samples: Float32Array) => encodeFlac([samples], RATE).length - 42;
    const rawBytes = 3000 * 2;
    expect(size(new Float32Array(3000))).toBeLessThan(20);
    expect(size(tone(3000, 440))).toBeLessThan(rawBytes * 0.5);
    expect(size(noise(3000))).toBeGreaterThanOrEqual(rawBytes);
    expect(size(noise(3000))).toBeLessThan(rawBytes + 16);
  });

  it('splits long audio into fixed-size blocks with a short final block', () => {
    const flac = encodeFlac([tone(FLAC_BLOCK_SIZE * 2 + 100, 440)], RATE);
    const view = new DataView(flac.buffer, flac.byteOffset, flac.byteLength);
    expect(view.getUint16(8, false)).toBe(FLAC_BLOCK_SIZE);
    const packed = view.getUint32(18, false);
    expect(((packed & 15) * 2 ** 32 + view.getUint32(22, false))).toBe(FLAC_BLOCK_SIZE * 2 + 100);
    expect(view.getUint16(12, false) * 256 + flac[14]!).toBeGreaterThan(0);
  });

  it('rejects empty audio and unsupported layouts', () => {
    expect(() => encodeFlac([new Float32Array(0)], RATE)).toThrow(/No audio/);
    expect(() => encodeFlac([], RATE)).toThrow(RangeError);
    expect(() => encodeFlac(Array.from({ length: 9 }, () => tone(10, 1)), RATE)).toThrow(RangeError);
  });
});
