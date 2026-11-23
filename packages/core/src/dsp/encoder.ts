import { spawn } from 'node:child_process';
import { mkdtemp, readFile, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import * as path from 'node:path';
import ffmpegPath from 'ffmpeg-static';

/**
 * Export Encoder (Offline).
 * Rule 23: Not @rt-safe, can allocate memory.
 * Rule 26: Works on samples and sampleRate (boundary values).
 * WAV is encoded natively; MP3 and FLAC use the pinned FFmpeg executable.
 */
export type ExportFormat = 'wav' | 'mp3' | 'flac';

function float32ToS24AlignedS32(sample: number): number {
  if (!Number.isFinite(sample)) throw new RangeError('PCM samples must be finite');
  const scaled = sample * 0x800000;
  if (scaled <= -0x800000) return -0x800000 * 0x100;
  if (scaled >= 0x7fffff) return 0x7fffff * 0x100;

  const floor = Math.floor(scaled);
  const fraction = scaled - floor;
  const rounded = fraction < 0.5 ? floor
    : fraction > 0.5 ? floor + 1
      : floor % 2 === 0 ? floor : floor + 1;
  return rounded * 0x100;
}

export class ExportEncoder {
  /**
   * Encodes a Float32Array buffer to the specified format.
   * WAV is encoded natively; MP3 and FLAC use FFmpeg.
   */
  public async encode(
    buffer: Float32Array,
    format: ExportFormat,
    sampleRate: number,
    bitrateKbps?: number,
  ): Promise<Uint8Array> {
    if (buffer.length === 0) throw new Error('Buffer is empty');
    if (!Number.isFinite(sampleRate) || sampleRate <= 0) throw new Error('Invalid sampleRate');

    if (format === 'wav') {
      return this.encodeWav(buffer, sampleRate);
    }
    if (format === 'mp3') {
      if (typeof bitrateKbps !== 'number' || !Number.isInteger(bitrateKbps) || bitrateKbps <= 0) {
        throw new Error('A positive integer bitrateKbps is required for MP3');
      }
      return this.encodeMp3(buffer, sampleRate, bitrateKbps);
    }
    if (format === 'flac') {
      return this.encodeFlac(buffer, sampleRate);
    }
    throw new Error(`Unsupported format: ${format}`);
  }

  private encodeMp3(buffer: Float32Array, sampleRate: number, bitrateKbps: number): Promise<Uint8Array> {
    const pcm = new Uint8Array(buffer.buffer, buffer.byteOffset, buffer.byteLength);
    return this.encodeWithFfmpeg(pcm, 'f32le', sampleRate, 'mp3', [
      '-codec:a', 'libmp3lame', '-b:a', `${bitrateKbps}k`,
    ]);
  }

  private encodeFlac(buffer: Float32Array, sampleRate: number): Promise<Uint8Array> {
    const pcm = Int32Array.from(buffer, float32ToS24AlignedS32);
    const pcmBytes = new Uint8Array(pcm.buffer, pcm.byteOffset, pcm.byteLength);
    return this.encodeWithFfmpeg(pcmBytes, 's32le', sampleRate, 'flac', [
      '-sample_fmt', 's32', '-bits_per_raw_sample', '24',
    ]);
  }

  private async encodeWithFfmpeg(
    pcm: Uint8Array,
    inputFormat: 'f32le' | 's32le',
    sampleRate: number,
    format: 'mp3' | 'flac',
    codecArgs: string[],
  ): Promise<Uint8Array> {
    const executable = ffmpegPath;
    if (!executable) throw new Error('FFmpeg executable is unavailable');

    const temporaryDirectory = await mkdtemp(path.join(tmpdir(), `otomix-${format}-`));
    const outputPath = path.join(temporaryDirectory, `encoded.${format}`);
    try {
      await new Promise<void>((resolve, reject) => {
        const ffmpegProcess = spawn(executable, [
          '-hide_banner', '-loglevel', 'error',
          '-f', inputFormat, '-ar', String(sampleRate), '-ac', '1', '-i', 'pipe:0',
          ...codecArgs, '-f', format, outputPath,
        ], { windowsHide: true, stdio: ['pipe', 'ignore', 'pipe'] as const });
        let stderr = '';
        let inputError: Error | undefined;

        ffmpegProcess.stderr.on('data', (chunk: Buffer) => { stderr += chunk.toString(); });
        ffmpegProcess.stdin.on('error', (error: Error) => { inputError = error; });
        ffmpegProcess.on('error', (error) => reject(new Error(`Unable to start FFmpeg: ${error.message}`)));
        ffmpegProcess.on('close', (code) => {
          if (code !== 0 || inputError) {
            reject(new Error(`FFmpeg ${format.toUpperCase()} encoding failed (${code}): ${stderr || inputError?.message || 'no diagnostic output'}`));
            return;
          }
          resolve();
        });

        ffmpegProcess.stdin.end(Buffer.from(pcm.buffer, pcm.byteOffset, pcm.byteLength));
      });
      const output = await readFile(outputPath);
      if (output.length === 0) throw new Error(`FFmpeg ${format.toUpperCase()} encoder produced no output`);
      return new Uint8Array(output);
    } finally {
      await rm(temporaryDirectory, { recursive: true, force: true });
    }
  }

  private encodeWav(buffer: Float32Array, sampleRate: number): Uint8Array {
    const numChannels = 1; // Mono output
    const bytesPerSample = 2; // 16-bit
    const blockAlign = numChannels * bytesPerSample;
    const byteRate = sampleRate * blockAlign;
    const dataSize = buffer.length * bytesPerSample;
    const chunkSize = 36 + dataSize;

    const ab = new ArrayBuffer(44 + dataSize);
    const view = new DataView(ab);

    // RIFF chunk descriptor
    this.writeString(view, 0, 'RIFF');
    view.setUint32(4, chunkSize, true);
    this.writeString(view, 8, 'WAVE');

    // fmt sub-chunk
    this.writeString(view, 12, 'fmt ');
    view.setUint32(16, 16, true); // Subchunk1Size (16 for PCM)
    view.setUint16(20, 1, true); // AudioFormat (1 for PCM)
    view.setUint16(22, numChannels, true);
    view.setUint32(24, sampleRate, true);
    view.setUint32(28, byteRate, true);
    view.setUint16(32, blockAlign, true);
    view.setUint16(34, 16, true); // BitsPerSample

    // data sub-chunk
    this.writeString(view, 36, 'data');
    view.setUint32(40, dataSize, true);

    // Write PCM samples (Float to Int16)
    let offset = 44;
    for (let i = 0; i < buffer.length; i++) {
      let s = Math.max(-1, Math.min(1, buffer[i]));
      s = s < 0 ? s * 0x8000 : s * 0x7FFF;
      view.setInt16(offset, s, true);
      offset += 2;
    }

    return new Uint8Array(ab);
  }

  private writeString(view: DataView, offset: number, string: string): void {
    for (let i = 0; i < string.length; i++) {
      view.setUint8(offset + i, string.charCodeAt(i));
    }
  }
}