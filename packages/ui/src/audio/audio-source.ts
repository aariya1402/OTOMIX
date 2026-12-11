export interface AudioSourceAvailability {
  readonly url?: string | null;
  readonly localUrl?: string;
}

export function hasAudioSource(track: AudioSourceAvailability): boolean {
  return Boolean(track.localUrl?.trim() || track.url?.trim());
}
