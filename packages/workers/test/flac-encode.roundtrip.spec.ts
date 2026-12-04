import { describe, expect, it } from 'vitest';
import { encodeFlac } from '@otomix/core';
import { FLACDecoder } from '@wasm-audio-decoders/flac';

const RATE = 44100;

function tone(frames: number, freq: number, amp = 0.5): Float32Array {
  const out = new Float32Array(frames);
  for (let i = 0; i < frames; i++) out[i] = amp * Math.sin((2 * Math.PI * freq * i) / RATE);
  return out;
}

function noise(frames: number): Float32Array {
  const out = new Float32Array(frames);
  let state = 987654321;
  for (let i = 0; i < frames; i++) {
    state = (Math.imul(state, 1664525) + 1013904223) >>> 0;
    out[i] = (state / 0x100000000) * 2 - 1;
  }
  return out;
}

// The wasm decoder returns every 16-bit sample divided by 32767 (so -32768 becomes -1.00003).
function toInt16(sample: number): number {
  const clamped = Math.max(-1, Math.min(1, sample));
  return Math.round(clamped < 0 ? clamped * 0x8000 : clamped * 0x7fff);
}

function fromDecoderFloat(value: number): number {
  return Math.round(value * 0x7fff);
}

async function decode(bytes: Uint8Array) {
  const decoder = new FLACDecoder();
  await decoder.ready;
  try {
    return await decoder.decodeFile(bytes);
  } finally {
    decoder.free();
  }
}

describe('encodeFlac round-trip through the real libFLAC decoder', () => {
  it.each([
    ['stereo tone, partial last block', [tone(9000, 440), tone(9000, 1250, 0.3)], RATE],
    ['stereo noise (verbatim subframes)', [noise(5000), noise(5000)], RATE],
    ['silence (constant subframes)', [new Float32Array(6000), new Float32Array(6000)], RATE],
    ['mono tone with a 2-sample final frame', [tone(4098, 220)], RATE],
    ['mono at 48 kHz', [tone(5000, 330)], 48000],
    ['mono at an unlisted rate (explicit Hz field)', [tone(5000, 330)], 12345],
    ['mono at a whole-kHz rate (kHz field)', [tone(5000, 330)], 22000],
    ['clipped full-scale square', [Float32Array.from({ length: 4500 }, (_, i) => (i % 100 < 50 ? 1.5 : -1.5))], RATE],
  ] as [string, Float32Array[], number][])('decodes %s sample-exactly', async (_name, channels, rate) => {
    const decoded = await decode(encodeFlac(channels, rate));

    expect(decoded.errors).toEqual([]);
    expect(decoded.sampleRate).toBe(rate);
    expect(decoded.bitDepth).toBe(16);
    expect(decoded.channelData).toHaveLength(channels.length);

    channels.forEach((source, channel) => {
      const out = decoded.channelData[channel]!;
      expect(out.length).toBe(source.length);
      let mismatches = 0;
      for (let i = 0; i < source.length; i++) {
        if (fromDecoderFloat(out[i]!) !== toInt16(source[i]!)) mismatches++;
      }
      expect(mismatches).toBe(0);
    });
  });
});
