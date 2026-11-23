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

function runFfmpeg(args: string[], input: Uint8Array): Promise<{ code: number | null; output: Buffer; stderr: string }> {
  if (!ffmpegPath) throw new Error('FFmpeg executable is unavailable');
  const process = spawn(ffmpegPath, args, { windowsHide: true, stdio: ['pipe', 'pipe', 'pipe'] });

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

describe('ExportEncoder MP3 (P12-T03-S01-M01)', () => {
  it('encodes real PCM at the requested bitrate and independently decodes within 30ms', async () => {
    const sourcePath = path.resolve(__dirname, '../../../MP3', 'Alex Swank - Hope.mp3');
    const sourceBytes = new Uint8Array(await readFile(sourcePath));
    const decoded = await decodeAll(sourceBytes, 'mp3', 'p12-mp3-encoder', 'source-decode');
    expect(decoded.ok).toBe(true);
    if (!decoded.ok) throw new Error(`Could not decode source MP3: ${decoded.message}`);

    const pcm = decoded.value.pcm.slice(0, sliceSamples);
    expect(pcm.length).toBe(sliceSamples);
    const encoder = new ExportEncoder();
    const lowBitrateOutput = await encoder.encode(pcm, 'mp3', sampleRate, 128);
    const highBitrateOutput = await encoder.encode(pcm, 'mp3', sampleRate, 320);
    expect(highBitrateOutput.length).toBeGreaterThan(lowBitrateOutput.length * 2.3);

    for (const encoded of [lowBitrateOutput, highBitrateOutput]) {
      const decodedOutput = await runFfmpeg([
        '-hide_banner', '-loglevel', 'error', '-i', 'pipe:0',
        '-f', 'f32le', '-acodec', 'pcm_f32le', '-ar', String(sampleRate), '-ac', '1', 'pipe:1',
      ], encoded);
      expect(decodedOutput.code, decodedOutput.stderr).toBe(0);
      const decodedDuration = decodedOutput.output.byteLength / Float32Array.BYTES_PER_ELEMENT / sampleRate;
      expect(Math.abs(decodedDuration - 10)).toBeLessThanOrEqual(0.03);
    }

  }, 30000);
});
