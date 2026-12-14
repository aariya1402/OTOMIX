import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import * as fs from 'node:fs';
import * as path from 'node:path';
import { cleanup, fireEvent, render, screen, waitFor } from '@testing-library/react';
import { MixPlanApp } from '../src/components/MixPlanApp';
import { emptyLibraryState } from '../src/state/library';
import { emptyQueueState } from '../src/state/queue';
import { fetchTracks, ingestAudioMetadata } from '../src/api/client';
import { ingestLocal } from '../../adapter/src/ingest/ingest-local';
import {
  runAnalysisWorkerLocal,
  runDecodeWorkerLocal,
  runDeepAnalysisWorkerLocal,
  runQcWorkerLocal,
} from '../../adapter/src/ingest/decode-worker';
import type { AnalysisResult, DecodeResult, FileQcResult } from '../../adapter/src/ingest/decode-worker';

vi.mock('../src/api/client', () => ({
  fetchAudioBlob: vi.fn(),
  fetchTrackByHash: vi.fn().mockResolvedValue(null),
  fetchTracks: vi.fn(),
  ingestAudioMetadata: vi.fn(),
}));

vi.mock('../../adapter/src/ingest/ingest-local', async (importOriginal) => {
  const actual = await importOriginal<typeof import('../../adapter/src/ingest/ingest-local')>();
  return { ...actual, ingestLocal: vi.fn(actual.ingestLocal) };
});

vi.mock('../../adapter/src/ingest/decode-worker', () => ({
  runDecodeWorkerLocal: vi.fn(),
  runAnalysisWorkerLocal: vi.fn(),
  runQcWorkerLocal: vi.fn(),
  runDeepAnalysisWorkerLocal: vi.fn(),
}));

const mockedFetchTracks = vi.mocked(fetchTracks);
const mockedIngestAudioMetadata = vi.mocked(ingestAudioMetadata);
const mockedIngestLocal = vi.mocked(ingestLocal);
const mockedRunDecodeWorkerLocal = vi.mocked(runDecodeWorkerLocal);
const mockedRunAnalysisWorkerLocal = vi.mocked(runAnalysisWorkerLocal);
const mockedRunQcWorkerLocal = vi.mocked(runQcWorkerLocal);
const mockedRunDeepAnalysisWorkerLocal = vi.mocked(runDeepAnalysisWorkerLocal);

const FLAC_FIXTURE = new Uint8Array(
  fs.readFileSync(path.resolve(__dirname, '../../workers/test/fixtures/5s-48khz-stereo.flac'))
);

class ImmediateAudio extends EventTarget {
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

class TestURL extends URL {
  static override createObjectURL(_object: Blob | MediaSource): string {
    return 'blob:local-track';
  }

  static override revokeObjectURL(_url: string): void {}
}

function renderApp(): void {
  render(
    <MixPlanApp
      libraryState={emptyLibraryState()}
      queueState={emptyQueueState()}
      onAddToQueue={() => {}}
      onRemoveFromQueue={() => {}}
      onReorderQueue={() => {}}
      onSetStarterTrack={() => {}}
      onTrackSelect={() => {}}
    />
  );
}

describe('MixPlanApp deep analysis failure', () => {
  beforeEach(() => {
    mockedFetchTracks.mockReset();
    mockedFetchTracks.mockResolvedValue({ items: [], next_cursor: null });
    mockedIngestAudioMetadata.mockReset();
    mockedIngestAudioMetadata.mockResolvedValue({
      track_id: 'server-track',
      title: 'deep-failure.flac',
      bpm: 128,
      camelot_key: '8A',
      energy: 0.5,
    });
    mockedIngestLocal.mockClear();
    mockedRunDecodeWorkerLocal.mockReset();
    mockedRunDecodeWorkerLocal.mockResolvedValue({
      ok: true,
      value: {
        pcm: new Float32Array(44100 * 4),
        sampleRate: 44100,
        sha256: 'deep-failure-sha',
      },
    } as DecodeResult);
    mockedRunAnalysisWorkerLocal.mockReset();
    mockedRunAnalysisWorkerLocal.mockResolvedValue({
      ok: true,
      value: {
        bpm: 128,
        camelotKey: '8A',
        energy: 0.5,
        T0Beats: 0,
        hasKick: true,
      },
    } as AnalysisResult);
    mockedRunQcWorkerLocal.mockReset();
    mockedRunQcWorkerLocal.mockResolvedValue({
      ok: true,
      value: { issues: [] },
    } as FileQcResult);
    mockedRunDeepAnalysisWorkerLocal.mockReset();
  });

  afterEach(() => {
    cleanup();
    vi.unstubAllGlobals();
  });

  it('preserves the fast track when deep analysis fails', async () => {
    vi.stubGlobal('fetch', vi.fn<typeof fetch>());
    vi.stubGlobal('Audio', ImmediateAudio);
    vi.stubGlobal('URL', TestURL);
    mockedRunDeepAnalysisWorkerLocal.mockResolvedValue({
      ok: false,
      error: { code: 'ANALYSIS_FAILED', message: 'mock deep failure' },
    });

    renderApp();
    await screen.findByTestId('audio-upload-dropzone');

    const file = new File([FLAC_FIXTURE], 'deep-failure.flac', { type: 'audio/flac' });
    const arrayBuffer = new ArrayBuffer(FLAC_FIXTURE.length);
    new Uint8Array(arrayBuffer).set(FLAC_FIXTURE);
    Object.defineProperty(file, 'arrayBuffer', {
      value: () => Promise.resolve(arrayBuffer),
    });

    fireEvent.change(screen.getByLabelText('Browse audio files'), {
      target: { files: [file] },
    });

    const row = await screen.findByTestId(/^track-row-local-/);
    expect(row).toHaveAttribute('data-analysis-stage', 'fast');
    await waitFor(() => expect(mockedRunDeepAnalysisWorkerLocal).toHaveBeenCalledOnce());
    expect(row).toHaveAttribute('data-analysis-stage', 'fast');
  }, 30000);
});
