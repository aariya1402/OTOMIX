import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import {
  ACCESS_TOKEN_STORAGE_KEY,
  fetchAudioBlob,
  fetchTrackByHash,
  fetchTracks,
  ingestAudioMetadata,
} from '../src/api/client';

describe('fetchTracks', () => {
  const fetchMock = vi.fn<typeof fetch>();
  const storage = new Map<string, string>();

  beforeEach(() => {
    fetchMock.mockReset();
    vi.stubGlobal('fetch', fetchMock);
    vi.stubGlobal('window', {
      localStorage: {
        getItem: (key: string) => storage.get(key) ?? null,
        setItem: (key: string, value: string) => storage.set(key, value),
      },
      location: { origin: 'http://localhost:5173' },
    });
    storage.set(ACCESS_TOKEN_STORAGE_KEY, 'test-access-token');
  });

  afterEach(() => {
    vi.unstubAllGlobals();
    vi.unstubAllEnvs();
    storage.clear();
  });

  it('fetches catalog features through the API proxy with the saved bearer token', async () => {
    fetchMock.mockResolvedValue(
      new Response(
        JSON.stringify({
          items: [
            {
              feature_id: 'feature-1',
              tenant_id: 'otomix',
              track_id: 'track-1',
              title: 'Live Track.mp3',
              schema_version: '1.0',
              bpm: '128.250',
              camelot_key: '8A',
              energy_scalar: '0.9200',
              energy_stars: 4,
              mixability: '0.8000',
              groove_mode: 'straight',
              registry_json: {},
              analyzed_at: '2026-11-29T22:00:49.595Z',
            },
          ],
          next_cursor: null,
        }),
        { status: 200, headers: { 'content-type': 'application/json' } }
      )
    );

    const result = await fetchTracks(200);
    const call = fetchMock.mock.calls[0];

    expect(call?.[0]).toBe('/api/v1/catalog/features?limit=200');
    expect(new Headers(call?.[1]?.headers).get('Authorization')).toBe('Bearer test-access-token');
    expect(result.items[0]?.bpm).toBe(128.25);
    expect(result.items[0]?.title).toBe('Live Track.mp3');
    expect(result.items[0]?.mixability).toBe(0.8);
    expect(result.next_cursor).toBeNull();
  });

  it('syncs JSON audio metadata with the saved bearer token', async () => {
    const metadata = {
      content_hash: 'c'.repeat(64),
      filename: 'live.mp3',
      duration_ms: 187_500,
      size_bytes: 3,
      title: 'Live Track',
      bpm: 128.5,
      camelot_key: '8A',
      energy: 0.42,
    };
    const result = {
      track_id: 'track-1',
      title: metadata.title,
      bpm: metadata.bpm,
      camelot_key: metadata.camelot_key,
      energy: metadata.energy,
    };
    fetchMock.mockResolvedValue(
      new Response(JSON.stringify(result), {
        status: 201,
        headers: { 'content-type': 'application/json' },
      })
    );

    await expect(ingestAudioMetadata(metadata)).resolves.toEqual(result);

    const [url, init] = fetchMock.mock.calls[0] ?? [];
    expect(url).toBe('/api/v1/ingest-metadata');
    expect(init?.method).toBe('POST');
    expect(init?.body).toBe(JSON.stringify(metadata));
    expect(new Headers(init?.headers).get('Content-Type')).toBe('application/json');
    expect(new Headers(init?.headers).get('Authorization')).toBe('Bearer test-access-token');
  });

  it('fetches a single track by its raw content hash', async () => {
    const item = {
      feature_id: 'feature-1',
      tenant_id: 'otomix',
      track_id: 'track-1',
      title: 'Cached Track.flac',
      url: null,
      schema_version: '1.2.0',
      bpm: 128,
      camelot_key: '8A',
      energy_scalar: 0.5,
      energy_stars: 3,
      mixability: 0.5,
      groove_mode: 'straight',
      registry_json: { grid: { t0_seconds: 0.5, has_kick: true } },
      analyzed_at: '2026-12-01T00:00:00.000Z',
      deep_analysis: {
        bpm: 128,
        camelotKey: '8A',
        energy: 0.5,
        T0Beats: 2,
        hasKick: true,
        beatTicks: [2, 4, 6],
        segments: [{ start: 0, end: 8, label: 'intro' }],
        kickPositions: [2, 4, 6],
        phaseOffset: 0.012,
        vocalRegions: [{ startBeat: 12, endBeat: 20 }],
        vocalMapAssumedZero: false,
      },
    };
    fetchMock.mockResolvedValue(
      new Response(JSON.stringify({ item }), { status: 200, headers: { 'content-type': 'application/json' } })
    );

    const result = await fetchTrackByHash('A'.repeat(64));

    expect(fetchMock.mock.calls[0]?.[0]).toBe(`/api/v1/catalog/features/by-hash/${'a'.repeat(64)}`);
    expect(new Headers(fetchMock.mock.calls[0]?.[1]?.headers).get('Authorization')).toBe('Bearer test-access-token');
    expect(result?.track_id).toBe('track-1');
    expect(result?.deep_analysis?.beatTicks).toEqual([2, 4, 6]);
    expect(result?.deep_analysis?.phaseOffset).toBe(0.012);
    expect(result?.deep_analysis?.vocalRegions).toEqual([{ startBeat: 12, endBeat: 20 }]);
    expect(result?.deep_analysis?.vocalMapAssumedZero).toBe(false);
  });

  it('returns null when no track matches a valid content hash', async () => {
    fetchMock.mockResolvedValue(new Response(JSON.stringify({ error: 'NOT_FOUND' }), { status: 404 }));
    await expect(fetchTrackByHash('d'.repeat(64))).resolves.toBeNull();
  });

  it('returns null when the catalog returns a successful cache miss', async () => {
    fetchMock.mockResolvedValue(
      new Response(JSON.stringify({ item: null }), {
        status: 200,
        headers: { 'content-type': 'application/json' },
      })
    );

    await expect(fetchTrackByHash('e'.repeat(64))).resolves.toBeNull();
  });

  it('fetches protected audio with the saved bearer token', async () => {
    const audio = new Blob([new Uint8Array([1, 2, 3])], { type: 'audio/mpeg' });
    fetchMock.mockResolvedValue(new Response(audio, { status: 200 }));

    const result = await fetchAudioBlob('/audio/otomix/123e4567-e89b-42d3-a456-426614174000.mp3');

    expect(result.type).toBe('audio/mpeg');
    expect(result.size).toBe(3);
    expect(new Headers(fetchMock.mock.calls[0]?.[1]?.headers).get('Authorization')).toBe(
      'Bearer test-access-token'
    );
  });

  it('rejects audio URLs from a different origin', async () => {
    await expect(fetchAudioBlob('https://other.example/audio/file.mp3')).rejects.toThrow(
      'Audio URLs must use the current application origin'
    );
    expect(fetchMock).not.toHaveBeenCalled();
  });

  it('stores the development token when local storage has no access token', async () => {
    storage.delete(ACCESS_TOKEN_STORAGE_KEY);
    vi.stubEnv('DEV', true);
    vi.stubEnv('VITE_DEV_TOKEN', 'local-development-token');
    fetchMock.mockResolvedValue(
      new Response(JSON.stringify({ items: [], next_cursor: null }), { status: 200 })
    );

    await fetchTracks();

    expect(storage.get(ACCESS_TOKEN_STORAGE_KEY)).toBe('local-development-token');
    expect(new Headers(fetchMock.mock.calls[0]?.[1]?.headers).get('Authorization')).toBe(
      'Bearer local-development-token'
    );
  });

  it('replaces a stale local token with the current development token', async () => {
    vi.stubEnv('DEV', true);
    vi.stubEnv('VITE_DEV_TOKEN', 'fresh-development-token');
    storage.set(ACCESS_TOKEN_STORAGE_KEY, 'expired-local-token');
    fetchMock.mockResolvedValue(
      new Response(JSON.stringify({ items: [], next_cursor: null }), { status: 200 })
    );

    await fetchTracks();

    expect(storage.get(ACCESS_TOKEN_STORAGE_KEY)).toBe('fresh-development-token');
    expect(new Headers(fetchMock.mock.calls[0]?.[1]?.headers).get('Authorization')).toBe(
      'Bearer fresh-development-token'
    );
  });

  it('does not inject a development token outside development mode', async () => {
    storage.delete(ACCESS_TOKEN_STORAGE_KEY);
    vi.stubEnv('DEV', false);
    vi.stubEnv('VITE_DEV_TOKEN', 'local-development-token');
    fetchMock.mockResolvedValue(
      new Response(JSON.stringify({ items: [], next_cursor: null }), { status: 200 })
    );

    await fetchTracks();

    expect(storage.has(ACCESS_TOKEN_STORAGE_KEY)).toBe(false);
    expect(fetchMock.mock.calls[0]?.[1]?.headers).toBeUndefined();
  });

  it.each([null, ''])('uses a default title for a null or empty API title (%s)', async (title) => {
    fetchMock.mockResolvedValue(
      new Response(
        JSON.stringify({
          items: [
            {
              feature_id: 'feature-1',
              tenant_id: 'otomix',
              track_id: 'track-1',
              title,
              schema_version: '1.0',
              bpm: 128,
              camelot_key: '8A',
              energy_scalar: 0.9,
              energy_stars: 4,
              mixability: 0.8,
              groove_mode: 'straight',
              registry_json: {},
              analyzed_at: '2026-11-29T22:00:49.595Z',
            },
          ],
          next_cursor: null,
        }),
        { status: 200, headers: { 'content-type': 'application/json' } }
      )
    );

    const result = await fetchTracks();

    expect(result.items[0]?.title).toBe('Untitled Track');
  });

  it('surfaces an HTTP failure instead of treating it as an empty library', async () => {
    fetchMock.mockResolvedValue(new Response('{}', { status: 401, statusText: 'Unauthorized' }));

    await expect(fetchTracks()).rejects.toThrow('Catalog request failed: HTTP 401 Unauthorized');
  });
});
