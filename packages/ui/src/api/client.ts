export const ACCESS_TOKEN_STORAGE_KEY = 'otomix.accessToken';

export interface CatalogFeature {
  readonly feature_id: string;
  readonly tenant_id: string;
  readonly track_id: string;
  readonly title: string;
  readonly url: string | null;
  readonly schema_version: string;
  readonly bpm: number;
  readonly camelot_key: string;
  readonly energy_scalar: number;
  readonly energy_stars: number;
  readonly mixability: number;
  readonly groove_mode: string;
  readonly registry_json: Record<string, unknown>;
  readonly analyzed_at: string;
  readonly deep_analysis?: import('@otomix/workers').DeepAnalysisFeatures;
}

export interface TracksResponse {
  readonly items: CatalogFeature[];
  readonly next_cursor: string | null;
}

export interface AudioMetadataPayload {
  readonly content_hash: string;
  readonly filename: string;
  readonly duration_ms: number;
  readonly size_bytes: number;
  readonly title: string;
  readonly bpm: number;
  readonly camelot_key: string;
  readonly energy: number;
  readonly t0_seconds?: number;
  readonly has_kick?: boolean;
}

export interface AudioMetadataResult {
  readonly track_id: string;
  readonly title: string;
  readonly bpm: number;
  readonly camelot_key: string;
  readonly energy: number;
}

function getAccessToken(): string | null {
  if (typeof window === 'undefined') {
    return null;
  }

  const devToken = import.meta.env.DEV ? import.meta.env.VITE_DEV_TOKEN : undefined;
  if (devToken) {
    if (window.localStorage.getItem(ACCESS_TOKEN_STORAGE_KEY) !== devToken) {
      window.localStorage.setItem(ACCESS_TOKEN_STORAGE_KEY, devToken);
    }
    return devToken;
  }

  return window.localStorage.getItem(ACCESS_TOKEN_STORAGE_KEY);
}

function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === 'object' && value !== null && !Array.isArray(value);
}

function readString(record: Record<string, unknown>, key: string, index: number): string {
  const value = record[key];
  if (typeof value !== 'string' || value.length === 0) {
    throw new Error(`Catalog response item ${index} has an invalid ${key}`);
  }
  return value;
}

function readNumber(record: Record<string, unknown>, key: string, index: number): number {
  const value = record[key];
  if (typeof value !== 'number' && typeof value !== 'string') {
    throw new Error(`Catalog response item ${index} has an invalid ${key}`);
  }

  const parsed = typeof value === 'number' ? value : Number(value);
  if (!Number.isFinite(parsed)) {
    throw new Error(`Catalog response item ${index} has an invalid ${key}`);
  }
  return parsed;
}

function parseDeepAnalysis(value: unknown, index: number): import('@otomix/workers').DeepAnalysisFeatures | undefined {
  if (value === undefined || value === null) return undefined;
  if (!isRecord(value)) {
    throw new Error(`Catalog response item ${index} has an invalid deep_analysis`);
  }

  const beatTicks = value.beatTicks;
  const kickPositions = value.kickPositions;
  const segments = value.segments;
  const phaseOffset = value.phaseOffset;
  const vocalRegions = value.vocalRegions;
  const vocalMapAssumedZero = value.vocalMapAssumedZero;
  if (
    !Array.isArray(beatTicks) ||
    !beatTicks.every((beat) => typeof beat === 'number' && Number.isFinite(beat)) ||
    !Array.isArray(kickPositions) ||
    !kickPositions.every((beat) => typeof beat === 'number' && Number.isFinite(beat)) ||
    !Array.isArray(segments)
  ) {
    throw new Error(`Catalog response item ${index} has invalid deep_analysis arrays`);
  }
  if (
    phaseOffset !== undefined &&
    phaseOffset !== null &&
    (typeof phaseOffset !== 'number' || !Number.isFinite(phaseOffset))
  ) {
    throw new Error(`Catalog response item ${index} has an invalid deep_analysis phaseOffset`);
  }
  let parsedVocalRegions: import('@otomix/core').VocalRegion[] | undefined;
  if (vocalRegions !== undefined) {
    if (!Array.isArray(vocalRegions)) {
      throw new Error(`Catalog response item ${index} has invalid deep_analysis vocalRegions`);
    }
    parsedVocalRegions = vocalRegions.map((region) => {
      if (
        !isRecord(region) ||
        typeof region.startBeat !== 'number' ||
        !Number.isFinite(region.startBeat) ||
        typeof region.endBeat !== 'number' ||
        !Number.isFinite(region.endBeat) ||
        region.endBeat <= region.startBeat
      ) {
        throw new Error(`Catalog response item ${index} has an invalid deep_analysis vocal region`);
      }
      return { startBeat: region.startBeat, endBeat: region.endBeat };
    });
  }
  if (vocalMapAssumedZero !== undefined && typeof vocalMapAssumedZero !== 'boolean') {
    throw new Error(`Catalog response item ${index} has an invalid deep_analysis vocalMapAssumedZero`);
  }

  const parsedSegments = segments.map((segment) => {
    if (
      !isRecord(segment) ||
      typeof segment.start !== 'number' ||
      !Number.isFinite(segment.start) ||
      typeof segment.end !== 'number' ||
      !Number.isFinite(segment.end) ||
      (segment.label !== undefined && typeof segment.label !== 'string')
    ) {
      throw new Error(`Catalog response item ${index} has an invalid deep_analysis segment`);
    }
    return {
      start: segment.start,
      end: segment.end,
      label: segment.label as string | undefined,
    };
  });

  const camelotKey = readString(value, 'camelotKey', index);
  if (!/^(?:1[0-2]|[1-9])[AB]$/.test(camelotKey)) {
    throw new Error(`Catalog response item ${index} has an invalid deep_analysis camelotKey`);
  }
  const energy = readNumber(value, 'energy', index);
  if (energy < 0 || energy > 1) {
    throw new Error(`Catalog response item ${index} has an invalid deep_analysis energy`);
  }
  const hasKick = value.hasKick;
  if (typeof hasKick !== 'boolean') {
    throw new Error(`Catalog response item ${index} has an invalid deep_analysis hasKick`);
  }

  return {
    bpm: readNumber(value, 'bpm', index),
    camelotKey,
    energy,
    T0Beats: readNumber(value, 'T0Beats', index),
    hasKick,
    beatTicks,
    segments: parsedSegments,
    kickPositions,
    phaseOffset: typeof phaseOffset === 'number' ? phaseOffset : null,
    ...(parsedVocalRegions !== undefined ? { vocalRegions: parsedVocalRegions } : {}),
    ...(vocalMapAssumedZero !== undefined ? { vocalMapAssumedZero } : {}),
  };
}

function parseFeature(value: unknown, index: number): CatalogFeature {
  if (!isRecord(value)) {
    throw new Error(`Catalog response item ${index} is not an object`);
  }

  const energyStars = readNumber(value, 'energy_stars', index);
  if (!Number.isInteger(energyStars) || energyStars < 0 || energyStars > 5) {
    throw new Error(`Catalog response item ${index} has an invalid energy_stars`);
  }

  const registry = value.registry_json;
  if (!isRecord(registry)) {
    throw new Error(`Catalog response item ${index} has an invalid registry_json`);
  }
  const url = value.url;
  if (url !== undefined && url !== null && typeof url !== 'string') {
    throw new Error(`Catalog response item ${index} has an invalid url`);
  }
  const deepAnalysis = parseDeepAnalysis(value.deep_analysis ?? registry.deep_analysis, index);

  return {
    feature_id: readString(value, 'feature_id', index),
    tenant_id: readString(value, 'tenant_id', index),
    track_id: readString(value, 'track_id', index),
    title:
      typeof value.title === 'string' && value.title.trim().length > 0
        ? value.title
        : 'Untitled Track',
    url: typeof url === 'string' && url.length > 0 ? url : null,
    schema_version: readString(value, 'schema_version', index),
    bpm: readNumber(value, 'bpm', index),
    camelot_key: readString(value, 'camelot_key', index),
    energy_scalar: readNumber(value, 'energy_scalar', index),
    energy_stars: energyStars,
    mixability: readNumber(value, 'mixability', index),
    groove_mode: readString(value, 'groove_mode', index),
    registry_json: registry,
    analyzed_at: readString(value, 'analyzed_at', index),
    ...(deepAnalysis ? { deep_analysis: deepAnalysis } : {}),
  };
}

function parseTracksResponse(value: unknown): TracksResponse {
  if (!isRecord(value) || !Array.isArray(value.items)) {
    throw new Error('Catalog response must contain an items array');
  }

  const nextCursor = value.next_cursor;
  if (nextCursor !== null && typeof nextCursor !== 'string') {
    throw new Error('Catalog response has an invalid next_cursor');
  }

  return {
    items: value.items.map((item, index) => parseFeature(item, index)),
    next_cursor: nextCursor,
  };
}

export async function fetchTracks(
  limit = 100,
  cursor?: string,
  signal?: AbortSignal
): Promise<TracksResponse> {
  const params = new URLSearchParams({ limit: String(limit) });
  if (cursor) {
    params.set('cursor', cursor);
  }

  const request: RequestInit = { method: 'GET', credentials: 'include' };
  const token = getAccessToken();
  if (token) {
    request.headers = { Authorization: `Bearer ${token}` };
  }
  if (signal) {
    request.signal = signal;
  }

  const response = await fetch(`/api/v1/catalog/features?${params.toString()}`, request);
  if (!response.ok) {
    throw new Error(`Catalog request failed: HTTP ${response.status} ${response.statusText}`.trim());
  }

  const body: unknown = await response.json();
  return parseTracksResponse(body);
}

export async function fetchTrackByHash(contentHash: string, signal?: AbortSignal): Promise<CatalogFeature | null> {
  if (!/^[0-9a-f]{64}$/i.test(contentHash)) {
    throw new TypeError('contentHash must be a 64-character SHA-256 hex string');
  }

  const request: RequestInit = { method: 'GET', credentials: 'include' };
  const token = getAccessToken();
  if (token) request.headers = { Authorization: `Bearer ${token}` };
  if (signal) request.signal = signal;

  const response = await fetch(
    `/api/v1/catalog/features/by-hash/${encodeURIComponent(contentHash.toLowerCase())}`,
    request
  );
  if (response.status === 404) return null;
  if (!response.ok) {
    throw new Error(`Track lookup failed: HTTP ${response.status} ${response.statusText}`.trim());
  }

  const body: unknown = await response.json();
  if (!isRecord(body) || !('item' in body)) {
    throw new Error('Track lookup response must contain an item');
  }
  if (body.item === null) return null;
  return parseFeature(body.item, 0);
}

function parseAudioMetadataResult(value: unknown): AudioMetadataResult {
  if (!isRecord(value)) {
    throw new Error('Metadata response must be an object');
  }

  const { track_id: trackId, title, bpm, camelot_key: camelotKey, energy } = value;
  if (
    typeof trackId !== 'string' ||
    trackId.length === 0 ||
    typeof title !== 'string' ||
    title.length === 0 ||
    typeof bpm !== 'number' ||
    !Number.isFinite(bpm) ||
    typeof camelotKey !== 'string' ||
    !/^(?:1[0-2]|[1-9])[AB]$/.test(camelotKey) ||
    typeof energy !== 'number' ||
    !Number.isFinite(energy) ||
    energy < 0 ||
    energy > 1
  ) {
    throw new Error('Metadata response has invalid fields');
  }

  return { track_id: trackId, title, bpm, camelot_key: camelotKey, energy };
}

export async function ingestAudioMetadata(
  metadata: AudioMetadataPayload,
  signal?: AbortSignal
): Promise<AudioMetadataResult> {
  const headers: Record<string, string> = { 'Content-Type': 'application/json' };
  const token = getAccessToken();
  if (token) headers.Authorization = `Bearer ${token}`;
  const request: RequestInit = {
    method: 'POST',
    body: JSON.stringify(metadata),
    credentials: 'include',
    headers,
  };
  if (signal) request.signal = signal;

  const response = await fetch('/api/v1/ingest-metadata', request);
  if (!response.ok) {
    throw new Error(`Metadata ingest failed: HTTP ${response.status} ${response.statusText}`.trim());
  }

  const body: unknown = await response.json();
  return parseAudioMetadataResult(body);
}

export async function fetchAudioBlob(url: string, signal?: AbortSignal): Promise<Blob> {
  const resourceUrl = new URL(url, window.location.origin);
  if (resourceUrl.origin !== window.location.origin) {
    throw new Error('Audio URLs must use the current application origin');
  }
  const request: RequestInit = { method: 'GET', credentials: 'include' };
  const token = getAccessToken();
  if (token) request.headers = { Authorization: `Bearer ${token}` };
  if (signal) request.signal = signal;

  const response = await fetch(resourceUrl, request);
  if (!response.ok) {
    throw new Error(`Audio request failed: HTTP ${response.status} ${response.statusText}`.trim());
  }
  return response.blob();
}
