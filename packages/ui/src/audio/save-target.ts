import type { ExportFormatDescriptor } from '@otomix/core';

export interface SaveTarget {
  /** `file-system`: the user picked a file (File System Access API). `download`: browser download fallback. */
  readonly kind: 'file-system' | 'download';
  write(bytes: Uint8Array): Promise<void>;
}

interface WritableFile {
  write(data: Blob): Promise<void>;
  close(): Promise<void>;
  abort?(): Promise<void>;
}

interface SaveFilePickerOptions {
  readonly suggestedName: string;
  readonly types: readonly { readonly description: string; readonly accept: Record<string, string[]> }[];
}

type SaveFilePicker = (options: SaveFilePickerOptions) => Promise<{ createWritable(): Promise<WritableFile> }>;

const REVOKE_DELAY_MS = 1000;

function getPicker(): SaveFilePicker | null {
  const picker = (window as unknown as { showSaveFilePicker?: unknown }).showSaveFilePicker;
  return typeof picker === 'function' ? (picker as SaveFilePicker) : null;
}

function toBlob(bytes: Uint8Array, mimeType: string): Blob {
  return new Blob([bytes as BlobPart], { type: mimeType });
}

function anchorTarget(format: ExportFormatDescriptor, fileName: string): SaveTarget {
  return {
    kind: 'download',
    async write(bytes) {
      const url = URL.createObjectURL(toBlob(bytes, format.mimeType));
      const link = document.createElement('a');
      link.href = url;
      link.download = fileName;
      link.style.display = 'none';
      document.body.appendChild(link);
      link.click();
      link.remove();
      window.setTimeout(() => URL.revokeObjectURL(url), REVOKE_DELAY_MS);
    },
  };
}

/**
 * Chooses where the finished mix goes. Must be called right after the user's click, before any
 * long await: `showSaveFilePicker` needs a transient user activation, which a render would outlive.
 * Returns null when the user cancels the picker. Falls back to an anchor download when the File
 * System Access API is missing or refuses (e.g. cross-origin frame).
 */
export async function openSaveTarget(format: ExportFormatDescriptor, fileName: string): Promise<SaveTarget | null> {
  const picker = getPicker();
  if (picker) {
    try {
      const handle = await picker.call(window, {
        suggestedName: fileName,
        types: [{ description: `${format.label} audio`, accept: { [format.mimeType]: [format.extension] } }],
      });
      return {
        kind: 'file-system',
        async write(bytes) {
          const writable = await handle.createWritable();
          try {
            await writable.write(toBlob(bytes, format.mimeType));
          } catch (error) {
            await writable.abort?.().catch(() => undefined);
            throw error;
          }
          await writable.close();
          console.log('[EXPORT] final saved size:', bytes.byteLength);
        },
      };
    } catch (error) {
      if (error instanceof DOMException && error.name === 'AbortError') return null;
    }
  }
  return anchorTarget(format, fileName);
}
