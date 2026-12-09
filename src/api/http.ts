import type { PluginHttpService } from '@orahako/sdk';
import { resolveHttpUrl } from '../config.ts';
import type {
  AuthOk,
  LyricsResponse,
  OidcConfig,
  Playback,
  RadioCatalogItem,
  RoomCapabilities,
  RoomSummary,
  SearchProvider,
  SearchTrackItem,
} from '../protocol/types';
import { YuzuError } from '../protocol/types.ts';

export interface SearchTracksParams {
  provider?: string;
  q: string;
  category?: string;
  limit?: number;
  offset?: number;
}

export class YuzuHttpApi {
  readonly http: PluginHttpService;
  private getBaseUrl: () => string;
  private onUnauthorized?: (token: string) => void;

  constructor(http: PluginHttpService, getBaseUrl: () => string) {
    this.http = http;
    this.getBaseUrl = getBaseUrl;
  }

  setBaseUrlGetter(getter: () => string): void {
    this.getBaseUrl = getter;
  }

  setUnauthorizedHandler(handler: (token: string) => void): void {
    this.onUnauthorized = handler;
  }

  private async sendJson<T>(
    method: 'GET' | 'POST',
    path: string,
    options?: { token?: string; body?: unknown },
  ): Promise<T> {
    const url = resolveHttpUrl(this.getBaseUrl(), path);
    const headers: Record<string, string> = {
      accept: 'application/json',
    };
    if (options?.token) {
      headers.authorization = `Bearer ${options.token}`;
    }
    let body: string | undefined;
    if (options?.body !== undefined) {
      headers['content-type'] = 'application/json';
      body = JSON.stringify(options.body);
    }

    const res = await this.http.send({
      url,
      method,
      headers,
      body,
      redirect: 'follow',
      transport: 'direct',
    });
    const bodyText = await res.text();

    if (res.status < 200 || res.status >= 300) {
      if (res.status === 401 && options?.token) this.onUnauthorized?.(options.token);
      let code = 'internal';
      let message = `HTTP ${res.status}`;
      try {
        const parsed = JSON.parse(bodyText) as {
          code?: string;
          message?: string;
          error?: string | { code?: string; message?: string };
        };
        if (typeof parsed.code === 'string') code = parsed.code;
        if (typeof parsed.error === 'string') {
          message = parsed.error;
        } else if (parsed.error !== null && typeof parsed.error === 'object') {
          if (typeof parsed.error.code === 'string') code = parsed.error.code;
          if (typeof parsed.error.message === 'string') message = parsed.error.message;
        }
        if (typeof parsed.message === 'string') message = parsed.message;
      } catch {
        // Ignore non-JSON error body
      }
      throw new YuzuError(code, message);
    }
    if (res.status === 204) return undefined as T;

    try {
      return JSON.parse(bodyText) as T;
    } catch {
      throw new YuzuError('internal', 'Invalid JSON response from Yuzu server');
    }
  }
  private async getJson<T>(path: string, token?: string): Promise<T> {
    return this.sendJson<T>('GET', path, { token });
  }
  async listRooms(token?: string): Promise<RoomSummary[]> {
    const raw = await this.getJson<RoomSummary[] | { rooms?: RoomSummary[] }>('/api/v1/rooms', token);
    if (Array.isArray(raw)) return raw;
    return Array.isArray(raw.rooms) ? raw.rooms : [];
  }

  async getRoomCapabilities(roomId: string, token?: string): Promise<RoomCapabilities> {
    const raw = await this.getJson<RoomCapabilities | { capabilities?: RoomCapabilities }>(
      `/api/v1/rooms/${encodeURIComponent(roomId)}/capabilities`,
      token,
    );
    if (raw !== null && typeof raw === 'object' && 'capabilities' in raw) {
      const nested: unknown = raw.capabilities;
      if (nested !== null && typeof nested === 'object') {
        return nested as RoomCapabilities;
      }
    }
    return raw as RoomCapabilities;
  }

  async getRoomPlayback(roomId: string, token?: string): Promise<Playback> {
    const raw = await this.getJson<{ playback: Playback }>(
      `/api/v1/rooms/${encodeURIComponent(roomId)}/state`,
      token,
    );
    return raw.playback;
  }

  async listProviders(token?: string): Promise<SearchProvider[]> {
    const raw = await this.getJson<ProviderWire[] | { providers?: ProviderWire[] }>(
      '/api/v1/providers',
      token,
    );
    const items = Array.isArray(raw) ? raw : Array.isArray(raw.providers) ? raw.providers : [];
    return items.map((item) => ({
      ...item,
      name: item.name || item.id,
    }));
  }

  async searchTracks(params: SearchTracksParams, token?: string): Promise<SearchTrackItem[]> {
    if (!params.provider) {
      const providers = await this.listProviders(token).catch(() => []);
      if (providers.length > 0) {
        const settled = await Promise.allSettled(
          providers.map((provider) => this.searchTracks({ ...params, provider: provider.id }, token)),
        );
        const seen = new Set<string>();
        const merged: SearchTrackItem[] = [];
        for (const result of settled) {
          if (result.status !== 'fulfilled') continue;
          for (const item of result.value) {
            if (seen.has(item.track_ref)) continue;
            seen.add(item.track_ref);
            merged.push(item);
          }
        }
        return merged;
      }
    }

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
    const raw = await this.getJson<RadioCatalogWire | RadioCatalogEnvelope>(
      '/api/v1/radio/catalog',
      token,
    );
    const items: RadioCatalogWire = Array.isArray(raw) ? raw : raw.entries ?? raw.sources ?? raw.items ?? [];
    return items
      .map((item) => {
        const source = item.source || item.spec || '';
        return {
          source,
          name: item.name || source,
          description: item.description ?? item.detail,
          finite: item.finite,
        };
      })
      .filter((item) => item.source.length > 0);
  }
  async getOidcConfig(): Promise<OidcConfig | null> {
    try {
      return await this.getJson<OidcConfig>('/api/v1/auth/oidc/config');
    } catch (error) {
      if (error instanceof YuzuError && error.code === 'not_found') {
        return null;
      }
      throw error;
    }
  }

  async oidcAuth(idToken: string, accessToken?: string): Promise<AuthOk> {
    return this.sendJson<AuthOk>('POST', '/api/v1/auth/oidc', {
      body: {
        id_token: idToken,
        ...(accessToken ? { access_token: accessToken } : {}),
      },
    });
  }

  async revokeSession(token: string, baseUrl = this.getBaseUrl()): Promise<void> {
    const response = await this.http.send({
      url: resolveHttpUrl(baseUrl, '/api/v1/auth/session'),
      method: 'DELETE',
      headers: { accept: 'application/json', authorization: `Bearer ${token}` },
      redirect: 'follow',
      transport: 'direct',
    });
    if (response.status === 401) {
      this.onUnauthorized?.(token);
      return;
    }
    if (response.status < 200 || response.status >= 300) {
      throw new YuzuError('internal', `HTTP ${response.status}`);
    }
  }
}

type ProviderWire = Omit<SearchProvider, 'name'> & { name?: string };

interface RadioCatalogWireItem extends Partial<RadioCatalogItem> {
  provider?: string;
  spec?: string;
  detail?: string;
}

type RadioCatalogWire = RadioCatalogWireItem[];

interface RadioCatalogEnvelope {
  sources?: RadioCatalogWire;
  items?: RadioCatalogWire;
  entries?: RadioCatalogWire;
}
