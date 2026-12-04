import { encodeFlac } from './flac-encoder.js';
import { encodeWav } from './wav-encoder.js';

export type ExportFormatId = 'wav' | 'flac' | 'mp3';

export interface ExportFormatDescriptor {
  readonly id: ExportFormatId;
  readonly label: string;
  readonly extension: string;
  readonly mimeType: string;
  readonly available: boolean;
  /** Present when `available` is false. */
  readonly unavailableReason?: string;
}

export const DEFAULT_EXPORT_FORMAT: ExportFormatId = 'wav';

export const EXPORT_FORMATS: readonly ExportFormatDescriptor[] = [
  { id: 'wav', label: 'WAV', extension: '.wav', mimeType: 'audio/wav', available: true },
  { id: 'flac', label: 'FLAC', extension: '.flac', mimeType: 'audio/flac', available: true },
  { id: 'mp3', label: 'MP3', extension: '.mp3', mimeType: 'audio/mpeg', available: true },
];

export class ExportFormatUnavailableError extends Error {
  constructor(readonly format: ExportFormatDescriptor) {
    super(`${format.label} export is unavailable: ${format.unavailableReason ?? 'no encoder'}`);
    this.name = 'ExportFormatUnavailableError';
  }
}

export function getExportFormat(id: ExportFormatId): ExportFormatDescriptor {
  const format = EXPORT_FORMATS.find((candidate) => candidate.id === id);
  if (!format) throw new RangeError(`Unknown export format: ${String(id)}`);
  return format;
}

export function exportFileName(id: ExportFormatId, baseName: string = 'otomix-mix'): string {
  return `${baseName}${getExportFormat(id).extension}`;
}

/**
 * Encodes planar float PCM into the chosen container with the dependency-free encoders.
 * Throws for formats that are not available. MP3 is available but encoded by the UI package
 * (lazy WASM), so it is rejected here.
 */
export function encodeExport(id: ExportFormatId, channels: readonly Float32Array[], sampleRate: number): Uint8Array {
  const format = getExportFormat(id);
  if (!format.available) throw new ExportFormatUnavailableError(format);
  if (id === 'mp3') throw new Error('MP3 is encoded by the UI package (encodeMp3), not by core');
  return id === 'flac' ? encodeFlac(channels, sampleRate) : encodeWav(channels, sampleRate);
}
