/**
 * MP3 encoding via wasm-media-encoders (MIT wrapper around the LGPL LAME encoder). It lives in the
 * UI package and is imported dynamically so the roughly 780 KB WASM chunk is fetched only when the
 * user exports an MP3.
 */
export const MP3_BITRATE_KBPS = 320;

/** Constant 320 kbit/s is only valid for MPEG-1 Layer III, which covers these rates. */
const MPEG1_SAMPLE_RATES: readonly number[] = [32000, 44100, 48000];
const ENCODE_CHUNK_FRAMES = 32768;

function clamp(samples: Float32Array, from: number, to: number): Float32Array {
  const out = new Float32Array(to - from);
  for (let i = from; i < to; i++) {
    const sample = samples[i]!;
    out[i - from] = sample > 1 ? 1 : sample < -1 ? -1 : Number.isNaN(sample) ? 0 : sample;
  }
  return out;
}

/** Encodes planar float PCM (1 or 2 channels) to a constant-bitrate MPEG-1 Layer III stream. */
export async function encodeMp3(channels: readonly Float32Array[], sampleRate: number): Promise<Uint8Array> {
  if (channels.length < 1 || channels.length > 2) throw new RangeError('MP3 export supports mono or stereo only');
  if (!MPEG1_SAMPLE_RATES.includes(sampleRate)) {
    throw new RangeError(`MP3 export supports ${MPEG1_SAMPLE_RATES.join(', ')} Hz, got ${sampleRate}`);
  }
  const frames = channels[0]!.length;
  if (channels.some((channel) => channel.length !== frames)) throw new RangeError('All channels must have the same length');

  const { createMp3Encoder } = await import('wasm-media-encoders');
  const encoder = await createMp3Encoder();
  encoder.configure({
    sampleRate,
    channels: channels.length as 1 | 2,
    bitrate: MP3_BITRATE_KBPS,
    outputSampleRate: sampleRate as 32000 | 44100 | 48000,
  });

  // The encoder owns the returned buffers, so each one is copied before the next call.
  const parts: Uint8Array[] = [];
  for (let start = 0; start < frames; start += ENCODE_CHUNK_FRAMES) {
    const end = Math.min(frames, start + ENCODE_CHUNK_FRAMES);
    parts.push(encoder.encode(channels.map((channel) => clamp(channel, start, end))).slice());
  }
  parts.push(encoder.finalize().slice());

  const bytes = new Uint8Array(parts.reduce((total, part) => total + part.length, 0));
  let offset = 0;
  for (const part of parts) {
    bytes.set(part, offset);
    offset += part.length;
  }
  return bytes;
}
