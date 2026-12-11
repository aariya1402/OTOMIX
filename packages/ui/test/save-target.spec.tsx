import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { getExportFormat } from '@otomix/core';
import { openSaveTarget } from '../src/audio/save-target';

const wav = getExportFormat('wav');
const flac = getExportFormat('flac');
const bytes = new Uint8Array([1, 2, 3, 4]);

function stubPicker(impl: (options: unknown) => Promise<unknown>) {
  const picker = vi.fn(impl);
  Object.defineProperty(window, 'showSaveFilePicker', { value: picker, configurable: true, writable: true });
  return picker;
}

describe('openSaveTarget', () => {
  beforeEach(() => {
    delete (window as unknown as Record<string, unknown>).showSaveFilePicker;
    vi.spyOn(HTMLAnchorElement.prototype, 'click').mockImplementation(() => {});
    URL.createObjectURL = vi.fn(() => 'blob:mix');
    URL.revokeObjectURL = vi.fn();
  });

  afterEach(() => {
    delete (window as unknown as Record<string, unknown>).showSaveFilePicker;
    vi.restoreAllMocks();
    vi.useRealTimers();
  });

  it('(e) uses showSaveFilePicker with the file name and mime type, then writes the bytes', async () => {
    const written: Blob[] = [];
    const writable = {
      write: vi.fn(async (data: Blob) => void written.push(data)),
      close: vi.fn(async () => {}),
    };
    const picker = stubPicker(async () => ({
      createWritable: async () => writable,
      getFile: async () => new File([written[0]!], 'otomix-mix.flac'),
    }));

    const target = await openSaveTarget(flac, 'otomix-mix.flac');
    expect(target?.kind).toBe('file-system');
    expect(picker).toHaveBeenCalledWith({
      suggestedName: 'otomix-mix.flac',
      types: [{ description: 'FLAC audio', accept: { 'audio/flac': ['.flac'] } }],
    });

    await target!.write(bytes);
    expect(written).toHaveLength(1);
    expect(written[0]!.type).toBe('audio/flac');
    expect(new Uint8Array(await written[0]!.arrayBuffer())).toEqual(bytes);
    expect(writable.close).toHaveBeenCalledOnce();
    expect(URL.createObjectURL).not.toHaveBeenCalled();
  });

  it('(e) falls back to an anchor download with the correct name when the picker is unavailable', async () => {
    const anchors: HTMLAnchorElement[] = [];
    vi.mocked(HTMLAnchorElement.prototype.click).mockImplementation(function (this: HTMLAnchorElement) {
      anchors.push(this);
    });
    vi.useFakeTimers();

    const target = await openSaveTarget(wav, 'otomix-mix.wav');
    expect(target?.kind).toBe('download');
    await target!.write(bytes);

    expect(anchors).toHaveLength(1);
    expect(anchors[0]!.download).toBe('otomix-mix.wav');
    expect(anchors[0]!.href).toBe('blob:mix');
    const blob = vi.mocked(URL.createObjectURL).mock.calls[0]![0] as Blob;
    expect(blob.type).toBe('audio/wav');
    expect(document.querySelector('a[download]')).toBeNull();

    vi.advanceTimersByTime(1000);
    expect(URL.revokeObjectURL).toHaveBeenCalledWith('blob:mix');
  });

  it('returns null when the user cancels the picker and does not download', async () => {
    stubPicker(async () => {
      throw new DOMException('cancelled', 'AbortError');
    });
    expect(await openSaveTarget(wav, 'otomix-mix.wav')).toBeNull();
    expect(HTMLAnchorElement.prototype.click).not.toHaveBeenCalled();
  });

  it('falls back to the download when the picker is refused for another reason', async () => {
    stubPicker(async () => {
      throw new DOMException('blocked in cross-origin frame', 'SecurityError');
    });
    const target = await openSaveTarget(wav, 'otomix-mix.wav');
    expect(target?.kind).toBe('download');
  });

  it('aborts the file write and rethrows when writing fails', async () => {
    const writable = {
      write: vi.fn(async () => {
        throw new Error('disk full');
      }),
      close: vi.fn(async () => {}),
      abort: vi.fn(async () => {}),
    };
    stubPicker(async () => ({
      createWritable: async () => writable,
      getFile: async () => new File([bytes], 'otomix-mix.wav'),
    }));

    const target = await openSaveTarget(wav, 'otomix-mix.wav');
    await expect(target!.write(bytes)).rejects.toThrow('disk full');
    expect(writable.abort).toHaveBeenCalledOnce();
    expect(writable.close).not.toHaveBeenCalled();
  });
});
