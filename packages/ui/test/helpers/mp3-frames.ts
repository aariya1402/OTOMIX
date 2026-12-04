const MPEG1_L3_BITRATES_KBPS = [0, 32, 40, 48, 56, 64, 80, 96, 112, 128, 160, 192, 224, 256, 320];
const MPEG1_SAMPLE_RATES = [44100, 48000, 32000];
const SAMPLES_PER_FRAME = 1152;

export interface Mp3Frame {
  readonly offset: number;
  readonly bitrateKbps: number;
  readonly sampleRate: number;
  readonly channelMode: number;
  readonly length: number;
}

/** True for an MPEG audio sync word: eleven set bits. */
export function hasMpegSync(bytes: Uint8Array, offset = 0): boolean {
  return bytes[offset] === 0xff && ((bytes[offset + 1] ?? 0) & 0xe0) === 0xe0;
}

/** Parses one MPEG-1 Layer III frame header, or returns null if the bytes are not one. */
export function parseFrameHeader(bytes: Uint8Array, offset: number): Mp3Frame | null {
  if (!hasMpegSync(bytes, offset)) return null;
  const b1 = bytes[offset + 1]!;
  const b2 = bytes[offset + 2];
  const b3 = bytes[offset + 3];
  if (b2 === undefined || b3 === undefined) return null;
  const version = (b1 >> 3) & 0b11;
  const layer = (b1 >> 1) & 0b11;
  if (version !== 0b11 || layer !== 0b01) return null;
  const bitrateKbps = MPEG1_L3_BITRATES_KBPS[b2 >> 4];
  const sampleRate = MPEG1_SAMPLE_RATES[(b2 >> 2) & 0b11];
  if (!bitrateKbps || !sampleRate) return null;
  const padding = (b2 >> 1) & 1;
  return {
    offset,
    bitrateKbps,
    sampleRate,
    channelMode: b3 >> 6,
    length: Math.floor((144000 * bitrateKbps) / sampleRate) + padding,
  };
}

/** Walks the whole stream frame by frame; throws if the chain of headers breaks. */
export function walkMp3Frames(bytes: Uint8Array): Mp3Frame[] {
  let start = 0;
  if (String.fromCharCode(...bytes.subarray(0, 3)) === 'ID3') {
    start = 10 + (((bytes[6]! & 0x7f) << 21) | ((bytes[7]! & 0x7f) << 14) | ((bytes[8]! & 0x7f) << 7) | (bytes[9]! & 0x7f));
  }
  const frames: Mp3Frame[] = [];
  let offset = start;
  while (offset < bytes.length) {
    const frame = parseFrameHeader(bytes, offset);
    if (!frame) throw new Error(`Frame chain broken at byte ${offset} after ${frames.length} frames`);
    if (offset + frame.length > bytes.length) break;
    frames.push(frame);
    offset += frame.length;
  }
  return frames;
}

/** True when a frame is the LAME/Xing metadata frame rather than audio. */
export function isInfoFrame(bytes: Uint8Array, frame: Mp3Frame): boolean {
  const tag = String.fromCharCode(...bytes.subarray(frame.offset + 36, frame.offset + 40));
  return tag === 'Xing' || tag === 'Info';
}

/** Decoded duration implied by the audio frames (excluding any Xing/Info frame). */
export function mp3DurationSeconds(bytes: Uint8Array): number {
  const frames = walkMp3Frames(bytes);
  const audio = frames.filter((frame) => !isInfoFrame(bytes, frame));
  return (audio.length * SAMPLES_PER_FRAME) / frames[0]!.sampleRate;
}
