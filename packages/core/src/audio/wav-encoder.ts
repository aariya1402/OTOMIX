import { assertPlanarChannels, floatToInt16 } from './pcm16.js';

const HEADER_BYTES = 44;
const MAX_RIFF_DATA_BYTES = 0xffffffff - (HEADER_BYTES - 8);

/** Encodes planar float PCM as a 16-bit little-endian PCM RIFF/WAVE file (mono or stereo). */
export function encodeWav(channels: readonly Float32Array[], sampleRate: number): Uint8Array {
  const frames = assertPlanarChannels(channels, sampleRate, 2);
  const channelCount = channels.length;
  const dataBytes = frames * channelCount * 2;
  if (dataBytes > MAX_RIFF_DATA_BYTES) {
    throw new RangeError('Audio is too long for a WAV file (RIFF 4 GiB limit)');
  }

  const out = new Uint8Array(HEADER_BYTES + dataBytes);
  const view = new DataView(out.buffer);
  const writeTag = (offset: number, tag: string) => {
    for (let i = 0; i < 4; i++) out[offset + i] = tag.charCodeAt(i);
  };

  writeTag(0, 'RIFF');
  view.setUint32(4, HEADER_BYTES - 8 + dataBytes, true);
  writeTag(8, 'WAVE');
  writeTag(12, 'fmt ');
  view.setUint32(16, 16, true);
  view.setUint16(20, 1, true);
  view.setUint16(22, channelCount, true);
  view.setUint32(24, sampleRate, true);
  view.setUint32(28, sampleRate * channelCount * 2, true);
  view.setUint16(32, channelCount * 2, true);
  view.setUint16(34, 16, true);
  writeTag(36, 'data');
  view.setUint32(40, dataBytes, true);

  let offset = HEADER_BYTES;
  for (let frame = 0; frame < frames; frame++) {
    for (let c = 0; c < channelCount; c++) {
      view.setInt16(offset, floatToInt16(channels[c]![frame]!), true);
      offset += 2;
    }
  }
  return out;
}
