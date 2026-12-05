import type { PluginHttpService } from '@orahako/sdk';
import { resolveHttpUrl } from '../config';
import type {
  LyricsResponse,
  RadioCatalogItem,
  RoomCapabilities,
  RoomSummary,
  SearchProvider,
  SearchTrackItem,
} from '../protocol/types';
import { YuzuError } from '../protocol/types';

export interface SearchTracksParams {
  provider?: string;
  q: string;
  category?: string;
  limit?: number;
  offset?: number;
}

export class YuzuHttpApi {
  constructor(
    private readonly http: PluginHttpService,
    private getBaseUrl: () => string,
  ) {}

  setBaseUrlGetter(getter: () => string): void {
    this.getBaseUrl = getter;
  }

  private async getJson<T>(path: string, token?: string): Promise<T> {
    const url = resolveHttpUrl(this.getBaseUrl(), path);
    const headers: Record<string, string> = {
      accept: 'application/json',
    };
    if (token) {
      headers.authorization = `Bearer ${token}`;
    }

    const res = await this.http.send({
      url,
      method: 'GET',
      headers,
      redirect: 'follow',
    });
    const bodyText = await res.text();

    if (res.status < 200 || res.status >= 300) {
      let code = 'internal';
      let message = `HTTP ${res.status}`;
      try {
        const parsed = JSON.parse(bodyText) as { code?: string; message?: string; error?: string };
        if (parsed.code) code = parsed.code;
        if (parsed.message) message = parsed.message;
        else if (parsed.error) message = parsed.error;
      } catch {
        // Ignore non-JSON error body
      }
      throw new YuzuError(code, message);
    }

    try {
      return JSON.parse(bodyText) as T;
    } catch {
      throw new YuzuError('internal', 'Invalid JSON response from Yuzu server');
    }
  }

  async listRooms(token?: string): Promise<RoomSummary[]> {
    const raw = await this.getJson<RoomSummary[] | { rooms?: RoomSummary[] }>('/api/v1/rooms', token);
    if (Array.isArray(raw)) return raw;
    return Array.isArray(raw.rooms) ? raw.rooms : [];
  }

  async getRoomCapabilities(roomId: string, token?: string): Promise<RoomCapabilities> {
    return this.getJson<RoomCapabilities>(
      `/api/v1/rooms/${encodeURIComponent(roomId)}/capabilities`,
      token,
    );
  }

  async listProviders(token?: string): Promise<SearchProvider[]> {
    const raw = await this.getJson<SearchProvider[] | { providers?: SearchProvider[] }>(
      '/api/v1/providers',
      token,
    );
    if (Array.isArray(raw)) return raw;
    return Array.isArray(raw.providers) ? raw.providers : [];
  }

  async searchTracks(params: SearchTracksParams, token?: string): Promise<SearchTrackItem[]> {
    const query = new URLSearchParams();
    query.set('q', params.q);
    if (params.provider) query.set('provider', params.provider);
    if (params.category) query.set('category', params.category);
    if (params.limit !== undefined) query.set('limit', String(params.limit));
    if (params.offset !== undefined) query.set('offset', String(params.offset));

    const raw = await this.getJson<
      SearchTrackItem[] | { items?: SearchTrackItem[]; tracks?: SearchTrackItem[] }
    >(`/api/v1/search?${query.toString()}`, token);
    if (Array.isArray(raw)) return raw;
    if (Array.isArray(raw.items)) return raw.items;
    return Array.isArray(raw.tracks) ? raw.tracks : [];
  }

  async getLyrics(trackRef: string, token?: string): Promise<LyricsResponse> {
    const query = new URLSearchParams({ track_ref: trackRef });
    return this.getJson<LyricsResponse>(`/api/v1/lyrics?${query.toString()}`, token);
  }

  async getRadioCatalog(token?: string): Promise<RadioCatalogItem[]> {
    const raw = await this.getJson<
      RadioCatalogItem[] | { sources?: RadioCatalogItem[]; items?: RadioCatalogItem[] }
    >('/api/v1/radio/catalog', token);
    if (Array.isArray(raw)) return raw;
    if (Array.isArray(raw.sources)) return raw.sources;
    return Array.isArray(raw.items) ? raw.items : [];
  }
}
