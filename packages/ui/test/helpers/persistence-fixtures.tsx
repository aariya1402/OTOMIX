// Shared fixtures for the Item 6 persistence specs: a real FLAC file, jsdom stand-ins for
// Audio / URL.createObjectURL, and a MixPlanApp renderer bound to an injected LibraryStore.
import * as fs from 'node:fs';
import * as path from 'node:path';
import { render } from '@testing-library/react';
import { MixPlanApp } from '../../src/components/MixPlanApp';
import { emptyLibraryState } from '../../src/state/library';
import { emptyQueueState } from '../../src/state/queue';
import type { LibraryStore } from '../../src/storage/library-store';

const FLAC_FIXTURE = new Uint8Array(
  fs.readFileSync(path.resolve(__dirname, '../../../workers/test/fixtures/5s-48khz-stereo.flac'))
);

export class ImmediateAudio extends EventTarget {
  readonly duration = 4.25;
  preload = '';
  src = '';
  load(): void {
    this.dispatchEvent(new Event('loadedmetadata'));
  }
  removeAttribute(): void {
    this.src = '';
  }
}

let urlCounter = 0;
export class CountingURL extends URL {
  static override createObjectURL(_object: Blob | MediaSource): string {
    urlCounter += 1;
    return `blob:track-${urlCounter}`;
  }
  static override revokeObjectURL(_url: string): void {}
}

export function flacFile(name = 'persisted.flac'): File {
  const file = new File([FLAC_FIXTURE], name, { type: 'audio/flac' });
  const arrayBuffer = new ArrayBuffer(FLAC_FIXTURE.length);
  new Uint8Array(arrayBuffer).set(FLAC_FIXTURE);
  Object.defineProperty(file, 'arrayBuffer', { value: () => Promise.resolve(arrayBuffer) });
  return file;
}

export function renderApp(store: LibraryStore) {
  return render(
    <MixPlanApp
      libraryState={emptyLibraryState()}
      queueState={emptyQueueState()}
      onAddToQueue={() => {}}
      onRemoveFromQueue={() => {}}
      onReorderQueue={() => {}}
      onSetStarterTrack={() => {}}
      onTrackSelect={() => {}}
      store={store}
    />
  );
}
