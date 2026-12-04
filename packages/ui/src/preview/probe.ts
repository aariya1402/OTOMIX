import { fetchAudioBlob } from '../api/client';
import type { AudioTrackSource } from '../audio/AudioPlayerContext';

/**
 * Reads a track's length from its container metadata, without decoding the audio.
 * Local blob URLs are used directly; a server-only track is fetched first.
 */
export async function probeTrackDuration(track: AudioTrackSource, signal: AbortSignal): Promise<number> {
  let sourceUrl = track.localUrl;
  let ownedUrl: string | null = null;
  if (!sourceUrl?.startsWith('blob:')) {
    if (!track.url) throw new Error(`${track.title} has no local audio file`);
    const blob = await fetchAudioBlob(track.url, signal);
    ownedUrl = URL.createObjectURL(blob);
    sourceUrl = ownedUrl;
  }

  const audio = new Audio();
  audio.preload = 'metadata';
  try {
    await new Promise<void>((resolve, reject) => {
      const cleanup = () => {
        audio.removeEventListener('loadedmetadata', onLoaded);
        audio.removeEventListener('error', onError);
        signal.removeEventListener('abort', onAbort);
      };
      const onLoaded = () => {
        cleanup();
        resolve();
      };
      const onError = () => {
        cleanup();
        reject(new Error(`${track.title} could not be decoded`));
      };
      const onAbort = () => {
        cleanup();
        reject(new DOMException('Preview was stopped', 'AbortError'));
      };
      audio.addEventListener('loadedmetadata', onLoaded);
      audio.addEventListener('error', onError);
      signal.addEventListener('abort', onAbort, { once: true });
      if (signal.aborted) {
        onAbort();
        return;
      }
      audio.src = sourceUrl;
      audio.load();
    });
    if (!Number.isFinite(audio.duration) || audio.duration <= 0) {
      throw new Error(`${track.title} has no readable duration`);
    }
    return audio.duration;
  } finally {
    audio.removeAttribute('src');
    audio.load();
    if (ownedUrl) URL.revokeObjectURL(ownedUrl);
  }
}
