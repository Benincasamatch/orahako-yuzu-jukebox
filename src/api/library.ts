import type { HttpMethod, PluginHttpService } from '@orahako/sdk';
import { resolveHttpUrl } from '../config.ts';
import type {
  AccountPlaylist,
  ArtistProfile,
  CacheOverview,
  CredentialResult,
  ExternalBindingCode,
  HotTrack,
  IntegrationCredentialResult,
  IntegrationInfo,
  IntegrationScopeBindingInfo,
  IntegrationSubjectLinkInfo,
  LocalMediaInfo,
  LyricsMappingsResponse,
  LyricsResponse,
  LyricsSearchResponse,
  PlayerCredentialResult,
  PlayerCommandOp,
  PlayerCommandResult,
  PlayerInfo,
  PlaylistDetail,
  PlaylistInfo,
  PlaylistItem,
  ProviderInfo,
  QrLoginPollResult,
  QrLoginStartResult,
  RoomOutput,
  RoomPlayerInfo,
  SearchCategory,
  SearchEntity,
  SearchTrackItem,
  StatsEntry,
  HistoryEntry,
  RoomSummary,
  UpdateLyricsInput,
} from '../protocol/types';
import { YuzuError } from '../protocol/types.ts';

interface ErrorBody {
  code?: string;
  message?: string;
  error?: string | { code?: string; message?: string };
}

export class YuzuLibraryApi {
  private readonly http: Pick<PluginHttpService, 'send'>;
  private readonly getBaseUrl: () => string;
  private readonly getToken: () => string;
  private onUnauthorized?: (token: string) => void;

  constructor(
    http: Pick<PluginHttpService, 'send'>,
    getBaseUrl: () => string,
    getToken: () => string,
    options: { onUnauthorized?: (token: string) => void } = {},
  ) {
    this.http = http;
    this.getBaseUrl = getBaseUrl;
    this.getToken = getToken;
    this.onUnauthorized = options.onUnauthorized;
  }

  setUnauthorizedHandler(handler: (token: string) => void): void {
    this.onUnauthorized = handler;
  }

  private async request<T>(
    method: HttpMethod,
    path: string,
    body?: unknown,
    options: { form?: FormData; requireToken?: boolean } = {},
  ): Promise<T> {
    const token = this.getToken();
    if (options.requireToken !== false && !token) {
      throw new YuzuError('unauthorized', 'login first');
    }
    const headers: Record<string, string> = { accept: 'application/json' };
    if (token) headers.authorization = `Bearer ${token}`;
    let payload: string | FormData | undefined;
    if (options.form) {
      payload = options.form;
    } else if (body !== undefined) {
      headers['content-type'] = 'application/json';
      payload = JSON.stringify(body);
    }
    const response = await this.http.send({
      url: resolveHttpUrl(this.getBaseUrl(), path),
      method,
      headers,
      body: payload,
      redirect: 'follow',
      transport: 'direct',
    });
    if (response.status === 401 && token) this.onUnauthorized?.(token);
    const text = await response.text();
    if (response.status < 200 || response.status >= 300) {
      let code = response.status === 401 ? 'unauthorized' : 'internal';
      let message = `HTTP ${response.status}`;
      try {
        const parsed = JSON.parse(text) as ErrorBody;
        if (typeof parsed.code === 'string') code = parsed.code;
        if (typeof parsed.error === 'string') message = parsed.error;
        else if (parsed.error && typeof parsed.error === 'object') {
          if (typeof parsed.error.code === 'string') code = parsed.error.code;
          if (typeof parsed.error.message === 'string') message = parsed.error.message;
        }
        if (typeof parsed.message === 'string') message = parsed.message;
      } catch {
        // Ignore non-JSON error bodies.
      }
      throw new YuzuError(code, message);
    }
    if (text.length === 0) return undefined as T;
    try {
      return JSON.parse(text) as T;
    } catch {
      throw new YuzuError('internal', 'Invalid JSON response from Yuzu server');
    }
  }

  async providers(): Promise<ProviderInfo[]> {
    const raw = await this.request<{ providers?: ProviderInfo[] | null }>('GET', '/api/v1/providers');
    return (raw.providers ?? []).map((item) => ({ ...item, name: item.name || item.id }));
  }

  async setCredential(providerId: string, payload: string): Promise<CredentialResult> {
    return this.request('POST', `/api/v1/providers/${encodeURIComponent(providerId)}/credential`, { payload });
  }

  async qrLoginStart(providerId: string): Promise<QrLoginStartResult> {
    return this.request('POST', `/api/v1/providers/${encodeURIComponent(providerId)}/qrlogin`);
  }

  async qrLoginPoll(providerId: string, key: string): Promise<QrLoginPollResult> {
    return this.request('GET', `/api/v1/providers/${encodeURIComponent(providerId)}/qrlogin/${encodeURIComponent(key)}`);
  }

  async issueExternalBindingCode(): Promise<ExternalBindingCode> {
    return this.request('POST', '/api/v1/auth/external-binding-codes');
  }

  async searchCategory(provider: string, q: string, category: SearchCategory, options: { offset?: number; limit?: number } = {}): Promise<SearchEntity[]> {
    const query = new URLSearchParams({ provider, q, category, offset: String(options.offset ?? 0), limit: String(options.limit ?? 50) });
    const raw = await this.request<{ results?: SearchEntity[] | null }>('GET', `/api/v1/search?${query}`);
    return raw.results ?? [];
  }

  async searchEntityTracks(
    provider: string,
    category: 'artist' | 'album',
    id: string,
    into: 'tracks' | 'albums' = 'tracks',
    options: { offset?: number; limit?: number } = {},
  ): Promise<SearchTrackItem[] | SearchEntity[]> {
    const query = new URLSearchParams({ provider, category, id, into, offset: String(options.offset ?? 0), limit: String(options.limit ?? 50) });
    if (into === 'tracks') {
      const raw = await this.request<{ tracks?: SearchTrackItem[] | null }>(
        'GET',
        `/api/v1/search/entity?${query}`,
      );
      return raw.tracks ?? [];
    }
    const raw = await this.request<{ results?: SearchEntity[] | null }>(
      'GET',
      `/api/v1/search/entity?${query}`,
    );
    return raw.results ?? [];
  }

  async artist(name: string, opts: { trackRef?: string; provider?: string; entityId?: string } = {}): Promise<ArtistProfile> {
    const query = new URLSearchParams();
    if (opts.provider && opts.entityId) {
      query.set('provider', opts.provider);
      query.set('entity_id', opts.entityId);
    } else if (opts.trackRef) {
      query.set('track_ref', opts.trackRef);
    }
    const suffix = query.size ? `?${query}` : '';
    const raw = await this.request<{ artist: ArtistProfile }>(
      'GET',
      `/api/v1/artists/${encodeURIComponent(name)}${suffix}`,
    );
    return raw.artist;
  }

  async similar(provider: string, trackId: string): Promise<SearchTrackItem[]> {
    const query = new URLSearchParams({ track: trackId });
    const raw = await this.request<{ tracks?: SearchTrackItem[] | null }>(
      'GET',
      `/api/v1/providers/${encodeURIComponent(provider)}/similar?${query}`,
    );
    return raw.tracks ?? [];
  }

  async hotTracks(days = 7, limit = 30): Promise<HotTrack[]> {
    const query = new URLSearchParams({ days: String(days), limit: String(limit) });
    const raw = await this.request<{ tracks?: HotTrack[] | null }>('GET', `/api/v1/stats/hot?${query}`);
    return raw.tracks ?? [];
  }

  async myHistory(limit = 50): Promise<HistoryEntry[]> {
    const query = new URLSearchParams({ requester: 'me', offset: '0', limit: String(limit) });
    const raw = await this.request<{ history: HistoryEntry[] | null }>('GET', `/api/v1/history?${query}`);
    if (raw?.history === null) return [];
    if (!Array.isArray(raw?.history)) throw new YuzuError('internal', 'Invalid history response from Yuzu server');
    return raw.history;
  }

  async playlists(): Promise<PlaylistInfo[]> {
    const raw = await this.request<{ playlists?: PlaylistInfo[] | null }>('GET', '/api/v1/playlists');
    return raw.playlists ?? [];
  }

  async playlist(id: string, offset = 0, limit = 200): Promise<PlaylistDetail> {
    const raw = await this.request<{
      playlist: PlaylistInfo;
      items?: PlaylistItem[] | null;
      offset: number;
      limit: number;
    }>('GET', `/api/v1/playlists/${encodeURIComponent(id)}?${new URLSearchParams({ offset: String(offset), limit: String(limit) })}`);
    return { playlist: raw.playlist, items: raw.items ?? [], offset: raw.offset, limit: raw.limit };
  }

  async createPlaylist(name: string, description = ''): Promise<PlaylistInfo> {
    const raw = await this.request<{ playlist: PlaylistInfo }>('POST', '/api/v1/playlists', {
      name,
      description,
    });
    return raw.playlist;
  }

  async setPlaylistCover(id: string, file: File): Promise<void> {
    const form = new FormData();
    form.append('file', file);
    await this.request('PUT', `/api/v1/playlists/${encodeURIComponent(id)}/cover`, undefined, { form });
  }

  async clearPlaylistCover(id: string): Promise<void> {
    await this.request('DELETE', `/api/v1/playlists/${encodeURIComponent(id)}/cover`);
  }

  async deletePlaylist(id: string): Promise<void> {
    await this.request('DELETE', `/api/v1/playlists/${encodeURIComponent(id)}`);
  }

  async updatePlaylist(id: string, patch: Partial<Pick<PlaylistInfo, 'name' | 'description' | 'pinned'>>): Promise<PlaylistInfo> {
    const raw = await this.request<{ playlist: PlaylistInfo }>('PATCH', `/api/v1/playlists/${encodeURIComponent(id)}`, patch);
    return raw.playlist;
  }

  async addPlaylistItems(id: string, refs: string[]): Promise<number> {
    const raw = await this.request<{ added?: number }>('POST', `/api/v1/playlists/${encodeURIComponent(id)}/items`, {
      track_refs: refs,
    });
    return raw.added ?? 0;
  }

  async deletePlaylistItem(id: string, ord: number): Promise<void> {
    await this.request('DELETE', `/api/v1/playlists/${encodeURIComponent(id)}/items/${ord}`);
  }

  async movePlaylistItem(id: string, ord: number, toOrd: number): Promise<void> {
    await this.request('PATCH', `/api/v1/playlists/${encodeURIComponent(id)}/items/${ord}`, { to_ord: toOrd });
  }

  async bindPlaylist(provider: string, playlistId: string, name?: string): Promise<PlaylistInfo> {
    const raw = await this.request<{ playlist: PlaylistInfo }>('POST', '/api/v1/playlists/bind', {
      provider,
      playlist_id: playlistId,
      name,
    });
    return raw.playlist;
  }

  async importPlaylist(input: { provider?: string; playlist_id?: string; source?: string; name?: string }): Promise<PlaylistInfo> {
    const raw = await this.request<{ playlist: PlaylistInfo }>('POST', '/api/v1/playlists/import', input);
    return raw.playlist;
  }

  async radioTracks(source: string, options?: { offset?: number; limit?: number }): Promise<SearchTrackItem[]> {
    if (options) {
      const query = new URLSearchParams({ source, offset: String(options.offset ?? 0), limit: String(Math.min(options.limit ?? 50, 100)) });
      const page = await this.request<{ tracks?: SearchTrackItem[] | null }>('GET', `/api/v1/radio/tracks?${query}`);
      return page.tracks ?? [];
    }
    const tracks: SearchTrackItem[] = [];
    let total: number | null = null;
    do {
      const query = new URLSearchParams({ source, offset: String(tracks.length), limit: '100' });
      const page = await this.request<{ tracks: SearchTrackItem[] | null; total: number | null }>('GET', `/api/v1/radio/tracks?${query}`);
      const items = page.tracks ?? [];
      tracks.push(...items);
      total = page.total ?? null;
      if (items.length === 0 || (total === null && items.length < 100)) break;
    } while (total === null || tracks.length < total);
    return tracks;
  }

  async syncPlaylist(id: string): Promise<{ synced: number }> {
    return this.request('POST', `/api/v1/playlists/${encodeURIComponent(id)}/sync`);
  }

  async detachPlaylist(id: string): Promise<{ detached: string }> {
    return this.request('POST', `/api/v1/playlists/${encodeURIComponent(id)}/detach`);
  }

  async accountPlaylists(provider: string): Promise<AccountPlaylist[]> {
    const raw = await this.request<{ playlists?: AccountPlaylist[] | null }>(
      'GET',
      `/api/v1/providers/${encodeURIComponent(provider)}/account-playlists`,
    );
    return raw.playlists ?? [];
  }

  async playlistAddTrack(provider: string, playlistId: string, trackId: string): Promise<void> {
    await this.request('POST', `/api/v1/providers/${encodeURIComponent(provider)}/playlist-add`, {
      playlist_id: playlistId,
      track: trackId,
    });
  }

  async like(provider: string, trackId: string): Promise<void> {
    await this.request('POST', `/api/v1/providers/${encodeURIComponent(provider)}/like`, { track: trackId });
  }

  async likeCheck(provider: string, trackId: string): Promise<boolean> {
    const query = new URLSearchParams({ track: trackId });
    const raw = await this.request<{ liked?: boolean }>(
      'GET',
      `/api/v1/providers/${encodeURIComponent(provider)}/like-check?${query}`,
    );
    return raw.liked === true;
  }

  async media(): Promise<LocalMediaInfo[]> {
    const raw = await this.request<{ media?: LocalMediaInfo[] | null }>('GET', '/api/v1/media');
    return raw.media ?? [];
  }

  async uploadMedia(file: File, meta: { title?: string; artist?: string } = {}): Promise<SearchTrackItem> {
    const form = new FormData();
    form.append('file', file);
    if (meta.title) form.append('title', meta.title);
    if (meta.artist) form.append('artist', meta.artist);
    const raw = await this.request<{ track: SearchTrackItem }>('POST', '/api/v1/media/upload', undefined, { form });
    return raw.track;
  }

  async deleteMedia(trackRef: string): Promise<void> {
    await this.request('DELETE', `/api/v1/media/${encodeURIComponent(trackRef)}`);
  }

  async cache(): Promise<CacheOverview> {
    const raw = await this.request<{
      entries?: CacheOverview['entries'] | null;
      downloads?: CacheOverview['downloads'] | null;
      history?: CacheOverview['history'] | null;
      total_bytes: number;
      max_bytes: number;
    }>('GET', '/api/v1/media/cache');
    return {
      entries: raw.entries ?? [],
      downloads: raw.downloads ?? [],
      history: raw.history ?? [],
      total_bytes: raw.total_bytes,
      max_bytes: raw.max_bytes,
    };
  }

  async pruneCache(unusedDays: number): Promise<{ evicted: number; freed_bytes: number }> {
    return this.request('POST', '/api/v1/media/cache/prune', { unused_days: unusedDays });
  }

  async evictCache(trackRef: string): Promise<void> {
    await this.request('DELETE', `/api/v1/media/cache/${encodeURIComponent(trackRef)}`);
  }

  async players(): Promise<PlayerInfo[]> {
    const raw = await this.request<{ players?: PlayerInfo[] | null }>('GET', '/api/v1/players');
    return raw.players ?? [];
  }

  async createPlayer(id: string, name: string): Promise<PlayerCredentialResult> {
    return this.request('POST', '/api/v1/players', { id, name });
  }

  async updatePlayer(id: string, patch: { name?: string; active?: boolean }): Promise<PlayerInfo> {
    const raw = await this.request<{ player: PlayerInfo }>('PATCH', `/api/v1/players/${encodeURIComponent(id)}`, patch);
    return raw.player;
  }

  async rotatePlayerKey(id: string): Promise<PlayerCredentialResult> {
    return this.request('POST', `/api/v1/players/${encodeURIComponent(id)}/key`);
  }

  async deletePlayer(id: string): Promise<void> {
    await this.request('DELETE', `/api/v1/players/${encodeURIComponent(id)}`);
  }

  async playerCommand(id: string, op: PlayerCommandOp, value: number | boolean): Promise<PlayerCommandResult> {
    return this.request('POST', `/api/v1/players/${encodeURIComponent(id)}/command`, { op, value });
  }

  async roomPlayers(roomId: string): Promise<RoomPlayerInfo[]> {
    const raw = await this.request<{ players?: RoomPlayerInfo[] | null }>(
      'GET',
      `/api/v1/rooms/${encodeURIComponent(roomId)}/players`,
    );
    return raw.players ?? [];
  }

  async bindRoomPlayer(roomId: string, playerId: string): Promise<RoomPlayerInfo> {
    const raw = await this.request<{ player: RoomPlayerInfo }>(
      'PUT',
      `/api/v1/rooms/${encodeURIComponent(roomId)}/players/${encodeURIComponent(playerId)}`,
    );
    return raw.player;
  }

  async unbindRoomPlayer(roomId: string, playerId: string): Promise<void> {
    await this.request('DELETE', `/api/v1/rooms/${encodeURIComponent(roomId)}/players/${encodeURIComponent(playerId)}`);
  }

  async roomOutput(roomId: string): Promise<RoomOutput> {
    const raw = await this.request<{ output: RoomOutput }>("GET", `/api/v1/rooms/${encodeURIComponent(roomId)}/output`);
    return raw.output;
  }

  async setRoomOutput(roomId: string, volume: number): Promise<RoomOutput> {
    const raw = await this.request<{ output: RoomOutput }>(
      'PATCH',
      `/api/v1/rooms/${encodeURIComponent(roomId)}/output`,
      { volume },
    );
    return raw.output;
  }

  async integrations(): Promise<IntegrationInfo[]> {
    const raw = await this.request<{ integrations?: IntegrationInfo[] | null }>('GET', '/api/v1/integrations');
    return raw.integrations ?? [];
  }

  async createIntegration(id: string, name: string): Promise<IntegrationCredentialResult> {
    return this.request('POST', '/api/v1/integrations', { id, name });
  }

  async updateIntegration(id: string, patch: { name?: string; active?: boolean }): Promise<IntegrationInfo> {
    const raw = await this.request<{ integration: IntegrationInfo }>(
      'PATCH',
      `/api/v1/integrations/${encodeURIComponent(id)}`,
      patch,
    );
    return raw.integration;
  }

  async rotateIntegrationToken(id: string): Promise<IntegrationCredentialResult> {
    return this.request('POST', `/api/v1/integrations/${encodeURIComponent(id)}/token`);
  }

  async deleteIntegration(id: string): Promise<void> {
    await this.request('DELETE', `/api/v1/integrations/${encodeURIComponent(id)}`);
  }

  async integrationScopes(id: string): Promise<IntegrationScopeBindingInfo[]> {
    const raw = await this.request<{ scopes?: IntegrationScopeBindingInfo[] | null }>(
      'GET',
      `/api/v1/integrations/${encodeURIComponent(id)}/scopes`,
    );
    return raw.scopes ?? [];
  }

  async integrationSubjects(id: string): Promise<IntegrationSubjectLinkInfo[]> {
    const raw = await this.request<{ subjects?: IntegrationSubjectLinkInfo[] | null }>(
      'GET',
      `/api/v1/integrations/${encodeURIComponent(id)}/subjects`,
    );
    return raw.subjects ?? [];
  }

  async bindIntegrationScope(
    id: string,
    binding: { adapter_id: string; scope_type: string; scope_id: string; room_id: string },
  ): Promise<IntegrationScopeBindingInfo> {
    const raw = await this.request<{ scope: IntegrationScopeBindingInfo }>(
      'PUT',
      `/api/v1/integrations/${encodeURIComponent(id)}/scopes`,
      binding,
    );
    return raw.scope;
  }

  async unbindIntegrationScope(
    id: string,
    binding: { adapter_id: string; scope_type: string; scope_id: string; room_id: string },
  ): Promise<void> {
    await this.request(
      'DELETE',
      `/api/v1/integrations/${encodeURIComponent(id)}/scopes`,
      binding,
    );
  }

  async linkIntegrationSubject(
    id: string,
    link: {
      adapter_id: string;
      scope_type: string;
      scope_id: string;
      subject_id: string;
      principal_id: string;
    },
  ): Promise<IntegrationSubjectLinkInfo> {
    const raw = await this.request<{ subject: IntegrationSubjectLinkInfo }>(
      'PUT',
      `/api/v1/integrations/${encodeURIComponent(id)}/subjects`,
      link,
    );
    return raw.subject;
  }

  async unlinkIntegrationSubject(
    id: string,
    link: {
      adapter_id: string;
      scope_type: string;
      scope_id: string;
      subject_id: string;
      principal_id: string;
    },
  ): Promise<void> {
    await this.request(
      'DELETE',
      `/api/v1/integrations/${encodeURIComponent(id)}/subjects`,
      link,
    );
  }

  async rooms(): Promise<RoomSummary[]> {
    const raw = await this.request<{ rooms?: RoomSummary[] | null }>('GET', '/api/v1/rooms');
    return raw.rooms ?? [];
  }

  async statsHot(days = 7, limit = 30): Promise<StatsEntry[]> {
    const query = new URLSearchParams({ days: String(days), limit: String(limit), offset: '0' });
    const raw = await this.request<{ tracks?: StatsEntry[] | null }>('GET', `/api/v1/stats/hot?${query}`);
    return raw.tracks ?? [];
  }

  async searchLyrics(params: {
    q?: string;
    trackRef?: string;
    provider?: string;
    limit?: number;
  } = {}): Promise<LyricsSearchResponse> {
    const query = new URLSearchParams();
    if (params.q?.trim()) query.set('q', params.q.trim());
    if (params.trackRef?.trim()) query.set('track_ref', params.trackRef.trim());
    if (params.provider?.trim()) query.set('provider', params.provider.trim());
    if (params.limit !== undefined) query.set('limit', String(params.limit));
    const suffix = query.size ? `?${query}` : '';
    const raw = await this.request<{
      query?: string;
      providers?: string[] | null;
      candidates?: LyricsSearchResponse['candidates'] | null;
    }>('GET', `/api/v1/lyrics/search${suffix}`);
    return {
      query: raw.query ?? '',
      providers: Array.isArray(raw.providers) ? raw.providers : [],
      candidates: Array.isArray(raw.candidates) ? raw.candidates : [],
    };
  }

  async updateLyrics(input: UpdateLyricsInput): Promise<LyricsResponse> {
    return this.request<LyricsResponse>('PUT', '/api/v1/lyrics', input);
  }

  async deleteLyrics(trackRef: string, rematch = false): Promise<LyricsResponse | null> {
    const query = new URLSearchParams({ track_ref: trackRef });
    if (rematch) query.set('rematch', 'true');
    const path = `/api/v1/lyrics?${query}`;
    if (rematch) {
      return this.request<LyricsResponse>('DELETE', path);
    }
    await this.request<{ ok?: boolean; track_ref?: string }>('DELETE', path);
    return null;
  }

  async listLyricsMappings(params: {
    q?: string;
    mode?: string;
    limit?: number;
    offset?: number;
  } = {}): Promise<LyricsMappingsResponse> {
    const query = new URLSearchParams();
    if (params.q?.trim()) query.set('q', params.q.trim());
    if (params.mode?.trim()) query.set('mode', params.mode.trim());
    if (params.limit !== undefined) query.set('limit', String(params.limit));
    if (params.offset !== undefined) query.set('offset', String(params.offset));
    const suffix = query.size ? `?${query}` : '';
    const raw = await this.request<{
      mappings?: LyricsMappingsResponse['mappings'] | null;
      total?: number;
      limit?: number;
      offset?: number;
    }>('GET', `/api/v1/lyrics/mappings${suffix}`);
    return {
      mappings: Array.isArray(raw.mappings) ? raw.mappings : [],
      total: typeof raw.total === 'number' ? raw.total : 0,
      limit: typeof raw.limit === 'number' ? raw.limit : (params.limit ?? 50),
      offset: typeof raw.offset === 'number' ? raw.offset : (params.offset ?? 0),
    };
  }
}
