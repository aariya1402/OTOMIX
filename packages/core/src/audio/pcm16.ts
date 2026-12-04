/** Validates equal-length planar channels and returns the frame count. */
export function assertPlanarChannels(
  channels: readonly Float32Array[],
  sampleRate: number,
  maxChannels: number
): number {
  if (channels.length < 1 || channels.length > maxChannels) {
    throw new RangeError(`Expected 1-${maxChannels} channels, got ${channels.length}`);
  }
  if (!Number.isInteger(sampleRate) || sampleRate <= 0) {
    throw new RangeError(`Invalid sample rate: ${sampleRate}`);
  }
  const frames = channels[0]!.length;
  for (const channel of channels) {
    if (channel.length !== frames) throw new RangeError('All channels must have the same length');
  }
  return frames;
}

/** Float [-1, 1] to signed 16-bit. Out-of-range values clip; NaN becomes silence. */
export function floatToInt16(sample: number): number {
  if (!(sample === sample)) return 0;
  const clamped = sample > 1 ? 1 : sample < -1 ? -1 : sample;
  return Math.round(clamped < 0 ? clamped * 0x8000 : clamped * 0x7fff);
}
