import { assertPlanarChannels, floatToInt16 } from './pcm16.js';

/**
 * Pure TypeScript FLAC encoder (16-bit, 1-8 channels, independent channel coding).
 *
 * Per block and channel it picks CONSTANT, FIXED (order 0-4 polynomial predictor with a
 * partitioned Rice residual) or VERBATIM, whichever is smallest. No third-party code is used,
 * so there is no licence obligation. STREAMINFO carries an all-zero MD5 ("unset", allowed by the
 * FLAC spec); every frame has valid CRC-8 and CRC-16.
 */
export const FLAC_BLOCK_SIZE = 4096;

const BITS_PER_SAMPLE = 16;
const MAX_FIXED_ORDER = 4;
const MAX_RICE_PARAM = 14;
const MAX_PARTITION_ORDER = 6;
const MIN_STREAMINFO_BLOCK = 16;

let crc8Table: Uint8Array | null = null;
let crc16Table: Uint16Array | null = null;

export function flacCrc8(bytes: Uint8Array): number {
  if (!crc8Table) {
    crc8Table = new Uint8Array(256);
    for (let i = 0; i < 256; i++) {
      let crc = i;
      for (let bit = 0; bit < 8; bit++) crc = crc & 0x80 ? ((crc << 1) ^ 0x07) & 0xff : (crc << 1) & 0xff;
      crc8Table[i] = crc;
    }
  }
  let crc = 0;
  for (const byte of bytes) crc = crc8Table[crc ^ byte]!;
  return crc;
}

export function flacCrc16(bytes: Uint8Array): number {
  if (!crc16Table) {
    crc16Table = new Uint16Array(256);
    for (let i = 0; i < 256; i++) {
      let crc = i << 8;
      for (let bit = 0; bit < 8; bit++) crc = crc & 0x8000 ? ((crc << 1) ^ 0x8005) & 0xffff : (crc << 1) & 0xffff;
      crc16Table[i] = crc;
    }
  }
  let crc = 0;
  for (const byte of bytes) crc = ((crc << 8) & 0xffff) ^ crc16Table[((crc >>> 8) ^ byte) & 0xff]!;
  return crc;
}

class BitWriter {
  private bytes: Uint8Array;
  private length = 0;
  private acc = 0;
  private accBits = 0;

  constructor(capacity: number) {
    this.bytes = new Uint8Array(Math.max(16, capacity));
  }

  private pushByte(value: number): void {
    if (this.length === this.bytes.length) {
      const grown = new Uint8Array(this.bytes.length * 2);
      grown.set(this.bytes);
      this.bytes = grown;
    }
    this.bytes[this.length++] = value;
  }

  writeBits(value: number, count: number): void {
    if (count > 24) {
      this.writeBits(Math.floor(value / 2 ** 24), count - 24);
      this.writeBits(value % 2 ** 24, 24);
      return;
    }
    this.acc = (this.acc << count) | (value & ((1 << count) - 1));
    this.accBits += count;
    while (this.accBits >= 8) {
      this.pushByte((this.acc >>> (this.accBits - 8)) & 0xff);
      this.accBits -= 8;
    }
    this.acc &= (1 << this.accBits) - 1;
  }

  writeSigned(value: number, count: number): void {
    this.writeBits(value < 0 ? value + 2 ** count : value, count);
  }

  /** `zeros` zero bits followed by a one bit. */
  writeUnary(zeros: number): void {
    let remaining = zeros;
    while (remaining > 24) {
      this.writeBits(0, 24);
      remaining -= 24;
    }
    this.writeBits(1, remaining + 1);
  }

  finish(): Uint8Array {
    if (this.accBits > 0) this.writeBits(0, 8 - this.accBits);
    return this.bytes.subarray(0, this.length);
  }
}

function utf8Coded(value: number): number[] {
  if (value < 0x80) return [value];
  const length = value < 0x800 ? 2 : value < 0x10000 ? 3 : value < 0x200000 ? 4 : value < 0x4000000 ? 5 : 6;
  const out: number[] = [];
  let rest = value;
  for (let i = 1; i < length; i++) {
    out.unshift(0x80 | (rest % 64));
    rest = Math.floor(rest / 64);
  }
  out.unshift(((0xff << (8 - length)) & 0xff) | rest);
  return out;
}

function fixedResidual(samples: Int32Array, order: number, index: number): number {
  const x0 = samples[index]!;
  switch (order) {
    case 0:
      return x0;
    case 1:
      return x0 - samples[index - 1]!;
    case 2:
      return x0 - 2 * samples[index - 1]! + samples[index - 2]!;
    case 3:
      return x0 - 3 * samples[index - 1]! + 3 * samples[index - 2]! - samples[index - 3]!;
    default:
      return (
        x0 -
        4 * samples[index - 1]! +
        6 * samples[index - 2]! -
        4 * samples[index - 3]! +
        samples[index - 4]!
      );
  }
}

interface PartitionPlan {
  readonly partitionOrder: number;
  readonly params: number[];
  readonly bits: number;
}

/** Cheapest Rice parameter and size for a partition, estimated from its zig-zag sum. */
function estimatePartition(sum: number, count: number): { k: number; bits: number } {
  let bestK = 0;
  let bestBits = Infinity;
  for (let k = 0; k <= MAX_RICE_PARAM; k++) {
    const bits = count * (k + 1) + Math.max(0, sum / 2 ** k - count / 2);
    if (bits < bestBits) {
      bestBits = bits;
      bestK = k;
    }
  }
  return { k: bestK, bits: bestBits + 4 };
}

function planPartitions(prefix: Float64Array, blockSize: number, order: number): PartitionPlan {
  let best: PartitionPlan | null = null;
  for (let partitionOrder = 0; partitionOrder <= MAX_PARTITION_ORDER; partitionOrder++) {
    const partitions = 1 << partitionOrder;
    if (blockSize % partitions !== 0) break;
    const length = blockSize / partitions;
    if (length <= order) break;
    const params: number[] = [];
    let bits = 0;
    for (let p = 0; p < partitions; p++) {
      const from = p === 0 ? 0 : p * length - order;
      const to = (p + 1) * length - order;
      const estimate = estimatePartition(prefix[to]! - prefix[from]!, to - from);
      params.push(estimate.k);
      bits += estimate.bits;
    }
    if (!best || bits < best.bits) best = { partitionOrder, params, bits };
  }
  return best!;
}

function writeVerbatim(writer: BitWriter, samples: Int32Array): void {
  writer.writeBits(1 << 1, 8);
  for (const sample of samples) writer.writeSigned(sample, BITS_PER_SAMPLE);
}

function encodeSubframe(writer: BitWriter, samples: Int32Array): void {
  const blockSize = samples.length;
  let constant = true;
  for (let i = 1; i < blockSize; i++) {
    if (samples[i] !== samples[0]) {
      constant = false;
      break;
    }
  }
  if (constant) {
    writer.writeBits(0, 8);
    writer.writeSigned(samples[0]!, BITS_PER_SAMPLE);
    return;
  }

  const maxOrder = Math.min(MAX_FIXED_ORDER, blockSize - 1);
  let order = 0;
  let bestAbsSum = Infinity;
  for (let candidate = 0; candidate <= maxOrder; candidate++) {
    let absSum = 0;
    for (let i = candidate; i < blockSize; i++) absSum += Math.abs(fixedResidual(samples, candidate, i));
    if (absSum < bestAbsSum) {
      bestAbsSum = absSum;
      order = candidate;
    }
  }

  const residualCount = blockSize - order;
  const zigzag = new Uint32Array(residualCount);
  const prefix = new Float64Array(residualCount + 1);
  for (let i = 0; i < residualCount; i++) {
    const residual = fixedResidual(samples, order, i + order);
    const folded = residual >= 0 ? residual * 2 : -residual * 2 - 1;
    zigzag[i] = folded;
    prefix[i + 1] = prefix[i]! + folded;
  }

  const plan = planPartitions(prefix, blockSize, order);
  const fixedBits = 8 + order * BITS_PER_SAMPLE + 6 + plan.bits;
  const verbatimBits = 8 + blockSize * BITS_PER_SAMPLE;
  if (fixedBits >= verbatimBits) {
    writeVerbatim(writer, samples);
    return;
  }

  writer.writeBits((8 + order) << 1, 8);
  for (let i = 0; i < order; i++) writer.writeSigned(samples[i]!, BITS_PER_SAMPLE);
  writer.writeBits(0, 2);
  writer.writeBits(plan.partitionOrder, 4);
  const partitions = 1 << plan.partitionOrder;
  const length = blockSize / partitions;
  for (let p = 0; p < partitions; p++) {
    const k = plan.params[p]!;
    writer.writeBits(k, 4);
    const from = p === 0 ? 0 : p * length - order;
    const to = (p + 1) * length - order;
    const mask = (1 << k) - 1;
    for (let i = from; i < to; i++) {
      const value = zigzag[i]!;
      writer.writeUnary(value >>> k);
      if (k > 0) writer.writeBits(value & mask, k);
    }
  }
}

const SAMPLE_RATE_CODES = new Map<number, number>([
  [88200, 1],
  [176400, 2],
  [192000, 3],
  [8000, 4],
  [16000, 5],
  [22050, 6],
  [24000, 7],
  [32000, 8],
  [44100, 9],
  [48000, 10],
  [96000, 11],
]);

/** Sample-rate bits and trailing header bytes; every frame carries its own rate so it decodes standalone. */
function sampleRateHeader(sampleRate: number): { code: number; extra: number[] } {
  const known = SAMPLE_RATE_CODES.get(sampleRate);
  if (known !== undefined) return { code: known, extra: [] };
  if (sampleRate % 1000 === 0 && sampleRate / 1000 <= 255) return { code: 12, extra: [sampleRate / 1000] };
  if (sampleRate <= 0xffff) return { code: 13, extra: [sampleRate >>> 8, sampleRate & 0xff] };
  if (sampleRate % 10 === 0 && sampleRate / 10 <= 0xffff) {
    return { code: 14, extra: [sampleRate / 10 >>> 8, (sampleRate / 10) & 0xff] };
  }
  return { code: 0, extra: [] };
}

function encodeFrame(
  channels: readonly Int32Array[],
  from: number,
  to: number,
  frameNumber: number,
  sampleRate: number
): Uint8Array {
  const blockSize = to - from;
  const rate = sampleRateHeader(sampleRate);
  const header: number[] = [0xff, 0xf8];
  header.push(((blockSize === FLAC_BLOCK_SIZE ? 12 : 7) << 4) | rate.code);
  header.push(((channels.length - 1) << 4) | (4 << 1));
  header.push(...utf8Coded(frameNumber));
  if (blockSize !== FLAC_BLOCK_SIZE) header.push(((blockSize - 1) >>> 8) & 0xff, (blockSize - 1) & 0xff);
  header.push(...rate.extra);
  const headerBytes = Uint8Array.from(header);

  const writer = new BitWriter(blockSize * channels.length * 2 + 64);
  for (const byte of headerBytes) writer.writeBits(byte, 8);
  writer.writeBits(flacCrc8(headerBytes), 8);
  for (const channel of channels) encodeSubframe(writer, channel.subarray(from, to));
  const body = writer.finish();

  const frame = new Uint8Array(body.length + 2);
  frame.set(body);
  const crc = flacCrc16(body);
  frame[body.length] = crc >>> 8;
  frame[body.length + 1] = crc & 0xff;
  return frame;
}

/** Encodes planar float PCM as a 16-bit FLAC file. Samples are quantised like the WAV encoder. */
export function encodeFlac(channels: readonly Float32Array[], sampleRate: number): Uint8Array {
  const totalSamples = assertPlanarChannels(channels, sampleRate, 8);
  if (totalSamples === 0) throw new RangeError('No audio to encode');
  if (sampleRate >= 2 ** 20) throw new RangeError(`Sample rate too high for FLAC: ${sampleRate}`);

  const quantised = channels.map((channel) => {
    const out = new Int32Array(totalSamples);
    for (let i = 0; i < totalSamples; i++) out[i] = floatToInt16(channel[i]!);
    return out;
  });

  const frames: Uint8Array[] = [];
  let minFrame = Infinity;
  let maxFrame = 0;
  for (let from = 0, number = 0; from < totalSamples; from += FLAC_BLOCK_SIZE, number++) {
    const frame = encodeFrame(quantised, from, Math.min(from + FLAC_BLOCK_SIZE, totalSamples), number, sampleRate);
    frames.push(frame);
    minFrame = Math.min(minFrame, frame.length);
    maxFrame = Math.max(maxFrame, frame.length);
  }

  const blockSize = Math.max(MIN_STREAMINFO_BLOCK, Math.min(FLAC_BLOCK_SIZE, totalSamples));
  const info = new BitWriter(34);
  info.writeBits(blockSize, 16);
  info.writeBits(blockSize, 16);
  info.writeBits(minFrame, 24);
  info.writeBits(maxFrame, 24);
  info.writeBits(sampleRate, 20);
  info.writeBits(channels.length - 1, 3);
  info.writeBits(BITS_PER_SAMPLE - 1, 5);
  info.writeBits(totalSamples, 36);
  for (let i = 0; i < 4; i++) info.writeBits(0, 32);
  const streamInfo = info.finish();

  const frameBytes = frames.reduce((sum, frame) => sum + frame.length, 0);
  const out = new Uint8Array(4 + 4 + streamInfo.length + frameBytes);
  out.set([0x66, 0x4c, 0x61, 0x43, 0x80, 0x00, 0x00, streamInfo.length]);
  out.set(streamInfo, 8);
  let offset = 8 + streamInfo.length;
  for (const frame of frames) {
    out.set(frame, offset);
    offset += frame.length;
  }
  return out;
}
