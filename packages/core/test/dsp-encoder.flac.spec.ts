import { spawn } from 'node:child_process';
import { readFile } from 'node:fs/promises';
import * as path from 'node:path';
import { fileURLToPath } from 'node:url';
import { describe, expect, it } from 'vitest';
import ffmpegPath from 'ffmpeg-static';
import { decodeAll } from '../../workers/src/decode';
import { ExportEncoder } from '../src/dsp/encoder';

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const sampleRate = 44100;
const sliceSamples = sampleRate * 10;

function decodeWithFfmpeg(input: Uint8Array): Promise<{ code: number | null; output: Buffer; stderr: string }> {
  if (!ffmpegPath) throw new Error('FFmpeg executable is unavailable');
  const process = spawn(ffmpegPath, [
    '-hide_banner', '-loglevel', 'error', '-i', 'pipe:0',
    '-f', 's32le', '-acodec', 'pcm_s32le', '-ar', String(sampleRate), '-ac', '1', 'pipe:1',
  ], { windowsHide: true, stdio: ['pipe', 'pipe', 'pipe'] });

  return new Promise((resolve, reject) => {
    const output: Buffer[] = [];
    let stderr = '';
    let inputError: Error | undefined;
    process.stdout.on('data', (chunk: Buffer) => output.push(chunk));
    process.stderr.on('data', (chunk: Buffer) => { stderr += chunk.toString(); });
    process.stdin.on('error', (error: Error) => { inputError = error; });
    process.on('error', reject);
    process.on('close', (code) => {
      if (inputError) {
        reject(inputError);
        return;
      }
      resolve({ code, output: Buffer.concat(output), stderr });
    });
    process.stdin.end(input);
  });
}

function float32ToS24AlignedS32(sample: number): number {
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

describe('ExportEncoder FLAC (P12-T03-S01-M02)', () => {
  it('round-trips real PCM exactly as signed 24-bit samples through independent FFmpeg decode', async () => {
    const sourcePath = path.resolve(__dirname, '../../../MP3', 'Alex Swank - Hope.mp3');
    const sourceBytes = new Uint8Array(await readFile(sourcePath));
    const decoded = await decodeAll(sourceBytes, 'mp3', 'p12-flac-encoder', 'source-decode');
    expect(decoded.ok).toBe(true);
    if (!decoded.ok) throw new Error(`Could not decode source MP3: ${decoded.message}`);

    const pcm = decoded.value.pcm.slice(0, sliceSamples);
    expect(pcm.length).toBe(sliceSamples);
    const encoded = await new ExportEncoder().encode(pcm, 'flac', sampleRate);
    expect(String.fromCharCode(...encoded.subarray(0, 4))).toBe('fLaC');

    const roundTrip = await decodeWithFfmpeg(encoded);
    expect(roundTrip.code, roundTrip.stderr).toBe(0);
    const expectedPcm = Int32Array.from(pcm, float32ToS24AlignedS32);
    const expectedPcmBytes = Buffer.from(expectedPcm.buffer, expectedPcm.byteOffset, expectedPcm.byteLength);
    expect(roundTrip.output.byteLength).toBe(expectedPcmBytes.byteLength);
    const roundTripPcm = new Int32Array(
      roundTrip.output.buffer,
      roundTrip.output.byteOffset,
      roundTrip.output.byteLength / Int32Array.BYTES_PER_ELEMENT,
    );
    const firstMismatch = expectedPcm.findIndex((sample, index) => sample !== roundTripPcm[index]);
    expect(firstMismatch, firstMismatch < 0 ? undefined : `sample ${firstMismatch}: ${expectedPcm[firstMismatch]} != ${roundTripPcm[firstMismatch]}`)
      .toBe(-1);
    expect(roundTrip.output.equals(expectedPcmBytes)).toBe(true);
  }, 30000);
});
