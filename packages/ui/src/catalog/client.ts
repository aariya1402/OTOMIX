export interface CatalogTrack {
  track_id: string;
  bpm: number;
  camelot_key: string;
  energy_stars: number;
  mixability: number;
  groove_mode: string;
  registry_json: object;
  analyzed_at: string;
}

export interface CatalogResponse {
  items: CatalogTrack[];
  next_cursor: string | null;
}

export async function fetchCatalog(
  limit: number = 100,
  cursor?: string
): Promise<CatalogResponse> {
  const params = new URLSearchParams();
  params.set('limit', String(limit));
  if (cursor) {
    params.set('cursor', cursor);
  }

  const response = await fetch(`/api/v1/catalog/features?${params.toString()}`, {
    credentials: 'include',
  });

  if (!response.ok) {
    throw new Error(`Catalog fetch failed: ${response.status}`);
  }

  return response.json();
}