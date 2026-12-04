// OTOMIX Item 5 · Hostile audio fixtures, generated as real 16-bit mono WAV bytes.
// 44.1 kHz so the decoder keeps the sample-level artefacts intact (no resampler smoothing);
// the 48 kHz resampling path is covered by the clean repo fixtures.

export type HostileKind =
  | 'clicks'
  | 'saturation'
  | 'discontinuity'
  | 'truePeakFlag'
  | 'truePeakReject';

export const HOSTILE_SAMPLE_RATE = 44100;
const SECONDS = 6;
const CLICK_COUNT = 12;

function baseTone(time: number): number {
  return 0.3 * Math.sin(2 * Math.PI * 220 * time) + 0.2 * Math.sin(2 * Math.PI * 330 * time);
}

export function hostilePcm(kind: HostileKind): Float32Array {
  const length = HOSTILE_SAMPLE_RATE * SECONDS;
  const pcm = new Float32Array(length);
  for (let index = 0; index < length; index++) {
    const time = index / HOSTILE_SAMPLE_RATE;
    switch (kind) {
      case 'clicks':
        pcm[index] = baseTone(time);
        break;
      case 'saturation':
        // Gain 2.0 then clamp: a hard-clipped sine.
        pcm[index] = Math.max(-1, Math.min(1, 2 * 0.8 * Math.sin(2 * Math.PI * 220 * time)));
        break;
      case 'discontinuity':
        // One hard +0.3 FS jump at the midpoint of an otherwise smooth tone.
        pcm[index] = baseTone(time) + (index >= length / 2 ? 0.3 : 0);
        break;
      case 'truePeakFlag':
      case 'truePeakReject': {
        // fs/4 at 45 degrees: every sample sits at 0.707 of the real crest, so the
        // reconstructed peak (amplitude) is well above the largest stored sample.
        const amplitude = kind === 'truePeakFlag' ? 1.1 : 1.3;
        pcm[index] = amplitude * Math.sin(2 * Math.PI * (HOSTILE_SAMPLE_RATE / 4) * time + Math.PI / 4);
        break;
      }
    }
  }
  if (kind === 'clicks') {
    for (let click = 0; click < CLICK_COUNT; click++) {
      const position = 10000 + click * 20000;
      pcm[position] = (pcm[position] as number) + 0.6;
    }
  }
  return pcm;
}

export function encodeWav16Mono(pcm: Float32Array, sampleRate: number): Uint8Array {
  const dataBytes = pcm.length * 2;
  const buffer = new ArrayBuffer(44 + dataBytes);
  const view = new DataView(buffer);
  const writeText = (offset: number, text: string) => {
    for (let index = 0; index < text.length; index++) view.setUint8(offset + index, text.charCodeAt(index));
  };
  writeText(0, 'RIFF');
  view.setUint32(4, 36 + dataBytes, true);
  writeText(8, 'WAVE');
  writeText(12, 'fmt ');
  view.setUint32(16, 16, true);
  view.setUint16(20, 1, true);
  view.setUint16(22, 1, true);
  view.setUint32(24, sampleRate, true);
  view.setUint32(28, sampleRate * 2, true);
  view.setUint16(32, 2, true);
  view.setUint16(34, 16, true);
  writeText(36, 'data');
  view.setUint32(40, dataBytes, true);
  for (let index = 0; index < pcm.length; index++) {
    const clamped = Math.max(-1, Math.min(32767 / 32768, pcm[index] as number));
    view.setInt16(44 + index * 2, Math.round(clamped * 32768), true);
  }
  return new Uint8Array(buffer);
}

export function hostileWav(kind: HostileKind): Uint8Array {
  return encodeWav16Mono(hostilePcm(kind), HOSTILE_SAMPLE_RATE);
}
