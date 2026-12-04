// OTOMIX Item 6 · File System Access helpers (feature-detected; never assumed).
//
// A FileSystemFileHandle can be stored in IndexedDB (Chromium), which lets a refreshed page
// re-open the original file without re-uploading or re-analysing it. Browsers without the
// API simply never produce handles and every reloaded track is marked "needs file".

export type PermissionStateLike = 'granted' | 'denied' | 'prompt';

export interface FileHandleLike {
  readonly kind: 'file';
  readonly name: string;
  getFile(): Promise<File>;
  queryPermission?(descriptor: { mode: 'read' }): Promise<PermissionStateLike>;
  requestPermission?(descriptor: { mode: 'read' }): Promise<PermissionStateLike>;
}

export type NeedsFileReason = 'no-handle' | 'permission-prompt' | 'permission-denied' | 'unavailable';

export type ReattachResult =
  | { readonly status: 'attached'; readonly file: File }
  | { readonly status: 'needs-file'; readonly reason: NeedsFileReason };

export function supportsFileSystemAccess(scope: object = globalThis): boolean {
  const candidate = scope as { showOpenFilePicker?: unknown; showSaveFilePicker?: unknown };
  return typeof candidate.showOpenFilePicker === 'function' || typeof candidate.showSaveFilePicker === 'function';
}

export function isFileHandleLike(value: unknown): value is FileHandleLike {
  return (
    typeof value === 'object' &&
    value !== null &&
    (value as { kind?: unknown }).kind === 'file' &&
    typeof (value as { getFile?: unknown }).getFile === 'function'
  );
}

/**
 * Starts getAsFileSystemHandle() for every dropped file. It must run synchronously inside the
 * drop event (DataTransfer items are only valid there); returns null when the browser has no
 * such API so callers keep the synchronous path.
 */
export function collectDroppedHandles(
  items: DataTransferItemList | undefined
): Promise<(FileHandleLike | undefined)[]> | null {
  if (!items) return null;
  const pending: Promise<FileHandleLike | undefined>[] = [];
  let supported = false;
  for (const item of Array.from(items)) {
    if (item.kind !== 'file') continue;
    const getHandle = (item as { getAsFileSystemHandle?: () => Promise<unknown> }).getAsFileSystemHandle;
    if (typeof getHandle !== 'function') {
      pending.push(Promise.resolve(undefined));
      continue;
    }
    supported = true;
    pending.push(
      getHandle.call(item).then(
        (handle) => (isFileHandleLike(handle) ? handle : undefined),
        () => undefined
      )
    );
  }
  return supported ? Promise.all(pending) : null;
}

/**
 * Re-opens a stored handle. Without `interactive` only an already-granted permission is used
 * (page load has no user gesture); with `interactive` (a click) the browser may prompt.
 */
export async function reattachHandle(
  handle: FileHandleLike | undefined,
  options: { readonly interactive: boolean }
): Promise<ReattachResult> {
  if (!handle) return { status: 'needs-file', reason: 'no-handle' };

  try {
    if (handle.queryPermission) {
      let state = await handle.queryPermission({ mode: 'read' });
      if (state !== 'granted' && options.interactive && handle.requestPermission) {
        state = await handle.requestPermission({ mode: 'read' });
      }
      if (state === 'denied') return { status: 'needs-file', reason: 'permission-denied' };
      if (state !== 'granted') return { status: 'needs-file', reason: 'permission-prompt' };
    }
    return { status: 'attached', file: await handle.getFile() };
  } catch {
    return { status: 'needs-file', reason: 'unavailable' };
  }
}
