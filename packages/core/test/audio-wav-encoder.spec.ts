import { describe, expect, it } from 'vitest';
import { encodeWav } from '../src/audio/wav-encoder';

const RATE = 44100;

function tone(frames: number, freq: number, amp = 0.5): Float32Array {
  const out = new Float32Array(frames);
  for (let i = 0; i < frames; i++) out[i] = amp * Math.sin((2 * Math.PI * freq * i) / RATE);
  return out;
}

const tag = (bytes: Uint8Array, offset: number) => String.fromCharCode(...bytes.subarray(offset, offset + 4));

describe('encodeWav', () => {
  it('writes a correct 16-bit PCM RIFF header for stereo', () => {
    const wav = encodeWav([tone(1000, 440), tone(1000, 660)], RATE);
    const view = new DataView(wav.buffer, wav.byteOffset, wav.byteLength);

    expect(tag(wav, 0)).toBe('RIFF');
    expect(view.getUint32(4, true)).toBe(wav.length - 8);
    expect(tag(wav, 8)).toBe('WAVE');
    expect(tag(wav, 12)).toBe('fmt ');
    expect(view.getUint32(16, true)).toBe(16);
    expect(view.getUint16(20, true)).toBe(1);
    expect(view.getUint16(22, true)).toBe(2);
    expect(view.getUint32(24, true)).toBe(RATE);
    expect(view.getUint32(28, true)).toBe(RATE * 4);
    expect(view.getUint16(32, true)).toBe(4);
    expect(view.getUint16(34, true)).toBe(16);
    expect(tag(wav, 36)).toBe('data');
    expect(view.getUint32(40, true)).toBe(1000 * 4);
    expect(wav.length).toBe(44 + 4000);
  });

  it('round-trips PCM within one 16-bit step and keeps channels interleaved', () => {
    const left = tone(2000, 440);
    const right = tone(2000, 1000, 0.25);
    const wav = encodeWav([left, right], RATE);
    const view = new DataView(wav.buffer, wav.byteOffset, wav.byteLength);

    let maxError = 0;
    for (let i = 0; i < 2000; i++) {
      maxError = Math.max(
        maxError,
        Math.abs(view.getInt16(44 + i * 4, true) / 32768 - left[i]!),
        Math.abs(view.getInt16(44 + i * 4 + 2, true) / 32768 - right[i]!)
      );
    }
    expect(maxError).toBeLessThan(1 / 32768 + 1e-6);
    expect(view.getInt16(44 + 100 * 4, true)).not.toBe(view.getInt16(44 + 100 * 4 + 2, true));
  });

  it('clips out-of-range samples and turns NaN into silence', () => {
    const wav = encodeWav([Float32Array.of(2, -2, NaN, 1, -1)], RATE);
    const view = new DataView(wav.buffer, wav.byteOffset, wav.byteLength);
    const samples = [0, 1, 2, 3, 4].map((i) => view.getInt16(44 + i * 2, true));
    expect(samples).toEqual([32767, -32768, 0, 32767, -32768]);
    expect(view.getUint16(22, true)).toBe(1);
  });

  it('rejects unsupported layouts', () => {
    expect(() => encodeWav([], RATE)).toThrow(RangeError);
    expect(() => encodeWav([tone(10, 1), tone(10, 1), tone(10, 1)], RATE)).toThrow(RangeError);
    expect(() => encodeWav([tone(10, 1), tone(11, 1)], RATE)).toThrow(/same length/);
    expect(() => encodeWav([tone(10, 1)], 0)).toThrow(RangeError);
  });
});
