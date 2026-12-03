import { fetchTracks } from '../api/client';
import type { TracksResponse } from '../api/client';

export type CatalogTrack = TracksResponse['items'][number];
export type CatalogResponse = TracksResponse;

export async function fetchCatalog(
  limit: number = 100,
  cursor?: string
): Promise<CatalogResponse> {
  return fetchTracks(limit, cursor);
}