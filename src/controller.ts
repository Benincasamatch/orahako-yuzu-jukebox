import { createObservableSource, type MutableObservableSource, type ObservableSource } from '@orahako/sdk';
import { YuzuAdminApi } from './api/admin';
import { YuzuLibraryApi } from './api/library';
import { YuzuHttpApi } from './api/http';
import {
  pollOidcDeviceToken,
  startOidcDeviceAuthorization,
  type DeviceFlowPollOptions,
} from './auth/oidcDevice';
import { DEFAULT_SERVER_URL, deriveWsBase, normalizeHttpBase, roomCredentialKey } from './config';
import { activeLineIndex, parseLrc, type LyricLine } from './player/lyrics';
import { AudioRenderer } from './player/renderer';
import { shouldBePositionMs } from './player/drift';
import { YuzuClient, type ConnStatus } from './protocol/client';
import { QueueReplica } from './protocol/queue_protocol';
import { RoomJoinSnapshot, type RoomSnapshot } from './protocol/room_join.ts';
import type {
  CreateRoomInput,
  HistoryEntry,
  Identity,
  Listener,
  OidcConfig,
  OidcDeviceAuthorization,
  PrincipalInfo,
  RoomAccessCode,
  RoomControllerGrant,
  Playback,
  QueueEntry,
  RadioCatalogItem,
  RadioState,
  RoomCapabilities,
  RoomSummary,
  SearchProvider,
  SearchTrackItem,
  StatsEntry,
  UpdateRoomInput,
  AccountPlaylist,
  ArtistProfile,
  CacheOverview,
  HotTrack,
  IntegrationCredentialResult,
  IntegrationInfo,
  IntegrationScopeBindingInfo,
  IntegrationSubjectLinkInfo,
  LocalMediaInfo,
  PlayerCredentialResult,
  PlayerInfo,
  PlaylistDetail,
  PlaylistInfo,
  ProviderInfo,
  RoomOutput,
  RoomPlayerInfo,
  SearchCategory,
  SearchEntity,
} from './protocol/types';
import { YuzuError } from './protocol/types';
import type { YuzuStoreHandle } from './store';

export interface YuzuControllerState {
  serverUrl: string;
  connStatus: ConnStatus;
  identity: Identity | null;
  rooms: RoomSummary[];
  roomsLoading: boolean;
  currentRoomId: string;
  currentRoomName: string;
  capabilities: RoomCapabilities;
  playback: Playback | null;
  queue: QueueEntry[];
  queueReady: boolean;
  listeners: Listener[];
  radio: RadioState | null;
  providers: SearchProvider[];
  radioCatalog: RadioCatalogItem[];
  lyrics: LyricLine[];
  lyricsTrackRef: string;
  personalPaused: boolean;
  autoplayBlocked: boolean;
  isOnJukeboxPage: boolean;
  errorMessage: string;
  settingsModalOpen: boolean;
}

const INITIAL_STATE: YuzuControllerState = {
  serverUrl: DEFAULT_SERVER_URL,
  connStatus: 'idle',
  identity: null,
  rooms: [],
  roomsLoading: false,
  currentRoomId: '',
  currentRoomName: '',
  capabilities: {},
  playback: null,
  queue: [],
  queueReady: false,
  listeners: [],
  radio: null,
  providers: [],
  radioCatalog: [],
  lyrics: [],
  lyricsTrackRef: '',
  personalPaused: false,
  autoplayBlocked: false,
  isOnJukeboxPage: false,
  errorMessage: '',
  settingsModalOpen: false,
};

export interface YuzuControllerActions {
  connectAndJoin(options?: {
    serverUrl?: string;
    nickname?: string;
    roomId?: string;
    password?: string;
    adminPassword?: string;
  }): Promise<void>;
  disconnect(): void;
  logout(): void;
  refreshRooms(): Promise<void>;
  getRoomPassword(roomId: string, serverUrl?: string): string;
  joinRoom(roomId: string, password?: string): Promise<void>;
  leaveRoom(): Promise<void>;
  searchTracks(query: string, provider?: string, options?: { offset?: number; limit?: number }): Promise<SearchTrackItem[]>;
  getOidcConfig(): Promise<OidcConfig | null>;
  startOidcDeviceFlow(cfg: OidcConfig): Promise<OidcDeviceAuthorization>;
  completeOidcDeviceFlow(auth: OidcDeviceAuthorization, opts?: DeviceFlowPollOptions): Promise<Identity>;
  loginAdmin(name: string, password: string): Promise<Identity>;
  logoutAdmin(): Promise<void>;
  listAdminRooms(): Promise<RoomSummary[]>;
  createRoom(input: CreateRoomInput): Promise<{ id: string; name: string }>;
  updateRoom(id: string, patch: UpdateRoomInput): Promise<void>;
  deleteRoom(id: string): Promise<void>;
  getRoomAccessCode(id: string): Promise<RoomAccessCode>;
  listRoomGrants(id: string): Promise<RoomControllerGrant[]>;
  listPrincipals(query: string): Promise<PrincipalInfo[]>;
  grantRoomController(id: string, principalId: string): Promise<void>;
  revokeRoomController(id: string, principalId: string): Promise<void>;
  roomHistory(id: string): Promise<HistoryEntry[]>;
  roomStats(id: string): Promise<StatsEntry[]>;
  listPlaylists(): Promise<PlaylistInfo[]>;
  getPlaylist(id: string, offset?: number, limit?: number): Promise<PlaylistDetail>;
  createPlaylist(name: string, description?: string): Promise<PlaylistInfo>;
  deletePlaylist(id: string): Promise<void>;
  setPlaylistCover(id: string, file: File): Promise<void>;
  clearPlaylistCover(id: string): Promise<void>;
  importPlaylist(input: { provider?: string; playlist_id?: string; source?: string; name?: string }): Promise<PlaylistInfo>;
  updatePlaylist(id: string, patch: { name?: string; description?: string; pinned?: boolean }): Promise<PlaylistInfo>;
  addPlaylistItems(id: string, refs: string[]): Promise<number>;
  removePlaylistItem(id: string, ord: number): Promise<void>;
  movePlaylistItem(id: string, ord: number, toOrd: number): Promise<void>;
  bindPlaylist(provider: string, playlistId: string, name?: string): Promise<PlaylistInfo>;
  syncPlaylist(id: string): Promise<PlaylistInfo>;
  detachPlaylist(id: string): Promise<PlaylistInfo>;
  listAccountPlaylists(provider: string): Promise<AccountPlaylist[]>;
  addAccountPlaylistTrack(provider: string, playlistId: string, trackId: string): Promise<void>;
  searchCategory(provider: string, q: string, category: SearchCategory, options?: { offset?: number; limit?: number }): Promise<SearchEntity[]>;
  searchEntityTracks(provider: string, category: 'artist' | 'album', id: string, options?: { offset?: number; limit?: number }): Promise<SearchTrackItem[]>;
  searchEntityAlbums(provider: string, artistId: string, options?: { offset?: number; limit?: number }): Promise<SearchEntity[]>;
  artistProfile(name: string, opts?: { trackRef?: string; provider?: string; entityId?: string }): Promise<ArtistProfile>;
  similarTracks(provider: string, trackId: string): Promise<SearchTrackItem[]>;
  radioTracks(source: string, options?: { offset?: number; limit?: number }): Promise<SearchTrackItem[]>;
  hotTracks(days?: number, limit?: number): Promise<HotTrack[]>;
  myHistory(limit?: number): Promise<HistoryEntry[]>;
  likeTrack(trackRef: string): Promise<void>;
  likeCheck(trackRef: string): Promise<boolean>;
  listMedia(): Promise<LocalMediaInfo[]>;
  uploadMedia(file: File, meta?: { title?: string; artist?: string }): Promise<SearchTrackItem>;
  deleteMedia(trackRef: string): Promise<void>;
  cacheOverview(): Promise<CacheOverview>;
  pruneCache(unusedDays: number): Promise<{ evicted: number; freed_bytes: number }>;
  listPlayers(): Promise<PlayerInfo[]>;
  createPlayer(id: string, name: string): Promise<PlayerCredentialResult>;
  updatePlayer(id: string, patch: { name?: string; active?: boolean }): Promise<PlayerInfo>;
  rotatePlayerKey(id: string): Promise<PlayerCredentialResult>;
  deletePlayer(id: string): Promise<void>;
  roomPlayers(roomId: string): Promise<RoomPlayerInfo[]>;
  bindRoomPlayer(roomId: string, playerId: string): Promise<void>;
  unbindRoomPlayer(roomId: string, playerId: string): Promise<void>;
  roomOutput(roomId: string): Promise<RoomOutput>;
  setRoomOutput(roomId: string, volume: number): Promise<void>;
  listIntegrations(): Promise<IntegrationInfo[]>;
  createIntegration(id: string, name: string): Promise<IntegrationCredentialResult>;
  updateIntegration(id: string, patch: { name?: string; active?: boolean }): Promise<IntegrationInfo>;
  rotateIntegrationToken(id: string): Promise<IntegrationCredentialResult>;
  deleteIntegration(id: string): Promise<void>;
  integrationScopes(id: string): Promise<IntegrationScopeBindingInfo[]>;
  integrationSubjects(id: string): Promise<IntegrationSubjectLinkInfo[]>;
  bindIntegrationScope(
    id: string,
    binding: { adapter_id: string; scope_type: string; scope_id: string; room_id: string },
  ): Promise<IntegrationScopeBindingInfo>;
  unbindIntegrationScope(
    id: string,
    binding: { adapter_id: string; scope_type: string; scope_id: string; room_id: string },
  ): Promise<void>;
  linkIntegrationSubject(
    id: string,
    link: { adapter_id: string; scope_type: string; scope_id: string; subject_id: string; principal_id: string },
  ): Promise<IntegrationSubjectLinkInfo>;
  unlinkIntegrationSubject(
    id: string,
    link: { adapter_id: string; scope_type: string; scope_id: string; subject_id: string; principal_id: string },
  ): Promise<void>;
  addTrack(trackRef: string): Promise<void>;
  addTracks(trackRefs: string[]): Promise<void>;
  removeQueueEntry(entryId: string): Promise<void>;
  moveQueueEntry(entryId: string, toIndex: number): Promise<void>;
  clearQueue(): Promise<void>;
  pauseRoom(): Promise<void>;
  resumeRoom(): Promise<void>;
  skipRoom(): Promise<void>;
  seekRoom(positionMs: number): Promise<void>;
  startRadio(source: string, options?: { shuffle?: boolean; once?: boolean }): Promise<void>;
  stopRadio(): Promise<void>;
  togglePersonalPause(): void;
  resumeAfterGesture(): void;
  setVolume(volume: number): void;
  setMuted(muted: boolean): void;
  setAutoListen(enabled: boolean): void;
  setShowMiniPlayer(enabled: boolean): void;
  setOnJukeboxPage(active: boolean): void;
  setSettingsModalOpen(open: boolean): void;
  clearError(): void;
  getDisplayPositionMs(): number;
  getActiveLyricIndex(): number;
}

export class YuzuController {
  readonly state: MutableObservableSource<YuzuControllerState>;
  private readonly store: YuzuStoreHandle;
  private readonly api: YuzuHttpApi;
  private readonly adminApi: YuzuAdminApi;
  private readonly libraryApi: YuzuLibraryApi;
  private queueReplica = new QueueReplica();
  private pendingJoin: { roomId: string; snapshot: RoomJoinSnapshot; buffered: RoomSnapshot[] } | null = null;
  private joinSequence = 0;
  private joinTail: Promise<void> = Promise.resolve();
  private client: YuzuClient | null = null;
  private clientUnsubscribers: Array<() => void> = [];
  private audio: HTMLAudioElement | null = null;
  private renderer: AudioRenderer | null = null;
  private syncTimer: ReturnType<typeof setInterval> | null = null;
  private joinedRoomId = '';
  private disposed = false;

  constructor(store: YuzuStoreHandle, api: YuzuHttpApi) {
    this.store = store;
    this.api = api;
    this.adminApi = new YuzuAdminApi(
      () => this.store.source.getSnapshot().serverUrl,
      () => this.store.source.getSnapshot().sessionToken,
    );
    this.libraryApi = new YuzuLibraryApi(
      () => this.store.source.getSnapshot().serverUrl,
      () => this.store.source.getSnapshot().sessionToken,
    );
    const initialSettings = store.source.getSnapshot();
    this.state = createObservableSource<YuzuControllerState>({
      ...INITIAL_STATE,
      serverUrl: initialSettings.serverUrl,
      personalPaused: !initialSettings.autoListen,
    });

    if (typeof Audio !== 'undefined') {
      this.audio = new Audio();
      this.audio.volume = initialSettings.volume;
      this.audio.muted = initialSettings.muted;
    }

    this.api.setBaseUrlGetter(() => this.store.source.getSnapshot().serverUrl);
  }

  getStateObservable(): ObservableSource<YuzuControllerState> {
    return this.state;
  }

  async bootstrap(): Promise<void> {
    if (this.disposed) return;
    await this.waitForHydration();
    if (this.disposed) return;
    const settings = this.store.source.getSnapshot();
    if (!settings.sessionToken && !settings.lastRoomId) {
      // First launch: the room list requires authentication, so wait for the
      // user to connect from the page or settings instead of hitting a 401.
      return;
    }
    await this.connectAndJoin({
      serverUrl: settings.serverUrl,
      nickname: settings.nickname,
      roomId: settings.lastRoomId || undefined,
    }).catch(() => {
      // Keep idle state if initial auto-reconnect fails.
    });
    const state = this.state.getSnapshot();
    if (state.connStatus === 'online' && state.rooms.length === 0) {
      await this.refreshRooms();
    }
  }

  private async waitForHydration(): Promise<void> {
    if (this.store.hydrated.getSnapshot()) return;
    await new Promise<void>((resolve) => {
      const check = (): void => {
        if (this.store.hydrated.getSnapshot()) {
          unsubscribe();
          resolve();
        }
      };
      const unsubscribe = this.store.hydrated.subscribe(check);
      check();
    });
  }

  async refreshRooms(): Promise<void> {
    if (this.disposed) return;
    const token = this.store.source.getSnapshot().sessionToken || undefined;
    if (!token && this.state.getSnapshot().connStatus !== 'online') {
      this.patchState({ roomsLoading: false });
      return;
    }
    this.patchState({ roomsLoading: true });
    try {
      const rooms = await this.api.listRooms(token);
      this.patchState({ rooms, roomsLoading: false, errorMessage: '' });
    } catch (error) {
      this.patchState({
        roomsLoading: false,
        errorMessage: this.formatError(error),
      });
    }
  }

  async connectAndJoin(options?: {
    serverUrl?: string;
    nickname?: string;
    roomId?: string;
    password?: string;
    adminPassword?: string;
  }): Promise<void> {
    if (this.disposed) return;

    if (options?.serverUrl !== undefined) {
      const normalized = normalizeHttpBase(options.serverUrl);
      if (normalized !== this.store.source.getSnapshot().serverUrl) {
        this.disconnect();
        this.store.actions.setServerUrl(normalized);
        this.patchState({ rooms: [], providers: [], radioCatalog: [] });
      }
    }
    if (options?.nickname !== undefined) {
      const nextNickname = options.nickname.trim();
      if (nextNickname && nextNickname !== this.store.source.getSnapshot().nickname) {
        this.store.actions.setNickname(nextNickname);
        this.store.actions.resetSession();
        this.disconnect();
      }
    }

    const settings = this.store.source.getSnapshot();
    this.patchState({ serverUrl: settings.serverUrl, errorMessage: '' });

    const client = this.ensureClient(settings.serverUrl);
    await client.connect();
    if (client !== this.client || this.disposed) return;

    const authOk = await this.authenticate(client, options?.adminPassword);
    if (client !== this.client || this.disposed) return;
    if (options?.adminPassword !== undefined) {
      this.store.actions.setAdminPassword(options.adminPassword);
    }
    this.store.actions.setSessionToken(authOk.session_token);
    this.patchState({ identity: authOk.identity });

    await this.loadCatalogs(authOk.session_token);

    const targetRoomId = options?.roomId ?? settings.lastRoomId;
    if (targetRoomId) {
      if (this.state.getSnapshot().rooms.length === 0) {
        await this.refreshRooms();
      }
      await this.joinRoom(targetRoomId, options?.password);
    } else if (this.state.getSnapshot().rooms.length === 0) {
      await this.refreshRooms();
    }
  }

  logout(): void {
    this.store.actions.resetSession();
    this.store.actions.setLastRoomId('');
    this.disconnect();
    this.patchState({ rooms: [], errorMessage: '' });
  }

  disconnect(): void {
    this.joinedRoomId = '';
    this.teardownClient();
    this.queueReplica.reset();
    this.renderer?.dispose();
    this.renderer = null;
    this.patchState({
      connStatus: 'offline',
      identity: null,
      currentRoomId: '',
      currentRoomName: '',
      capabilities: {},
      playback: null,
      queue: [],
      queueReady: false,
      listeners: [],
      radio: null,
      lyrics: [],
      lyricsTrackRef: '',
      autoplayBlocked: false,
    });
  }

  getRoomPassword(roomId: string, serverUrl = this.store.source.getSnapshot().serverUrl): string {
    const roomPasswords = this.store.source.getSnapshot().roomPasswords ?? {};
    return roomPasswords[roomCredentialKey(serverUrl, roomId)] ?? '';
  }

  async joinRoom(roomId: string, password?: string): Promise<void> {
    if (this.disposed) return;
    const client = this.client;
    if (!client || client.status !== 'online') {
      await this.connectAndJoin({ roomId, password });
      return;
    }
    const serverUrl = this.store.source.getSnapshot().serverUrl;
    const roomPassword = password === undefined ? this.getRoomPassword(roomId, serverUrl) : password;
    const sequence = ++this.joinSequence;
    const task = this.performRoomJoin(roomId, password, roomPassword, serverUrl, client, sequence, this.joinTail);
    this.joinTail = task.catch(() => {});
    return task;
  }

  private async performRoomJoin(
    roomId: string,
    password: string | undefined,
    roomPassword: string,
    serverUrl: string,
    client: YuzuClient,
    sequence: number,
    previous: Promise<void>,
  ): Promise<void> {
    await previous;
    if (client !== this.client || this.disposed || sequence !== this.joinSequence) {
      throw new YuzuError('internal', 'Room join superseded');
    }
    const pending = { roomId, snapshot: new RoomJoinSnapshot(), buffered: [] as RoomSnapshot[] };
    this.pendingJoin = pending;
    let accepted = false;
    try {
      await Promise.all([
        client.request('room.join', {
          room_id: roomId,
          ...(roomPassword ? { password: roomPassword } : {}),
        }).then(() => { accepted = true; }),
        pending.snapshot.ready,
      ]);
      if (client !== this.client || this.disposed || sequence !== this.joinSequence) {
        throw new YuzuError('internal', 'Room join superseded');
      }

      this.queueReplica = pending.snapshot.queueReplica;
      this.joinedRoomId = roomId;
      this.pendingJoin = null;
      if (password !== undefined) {
        this.store.actions.setRoomPassword(serverUrl, roomId, password);
      }
      this.store.actions.setLastRoomId(roomId);
      const matched = this.state.getSnapshot().rooms.find((room) => room.id === roomId);
      const snapshot = pending.snapshot.state;
      this.patchState({
        ...snapshot,
        currentRoomId: roomId,
        currentRoomName: matched?.name || roomId,
        capabilities: {},
        errorMessage: '',
      });
      if (snapshot.playback) this.handlePlaybackChanged(snapshot.playback);

      const token = this.store.source.getSnapshot().sessionToken || undefined;
      try {
        const capabilities = await this.api.getRoomCapabilities(roomId, token);
        if (client === this.client && sequence === this.joinSequence) this.patchState({ capabilities });
      } catch {
        if (client === this.client && sequence === this.joinSequence) this.patchState({ capabilities: {} });
      }
    } catch (error) {
      if (!accepted && client === this.client && this.joinedRoomId && this.pendingJoin === pending) {
        this.pendingJoin = null;
        for (const snapshot of pending.buffered) this.handleRoomSnapshot(client, snapshot);
      }
      throw error;
    } finally {
      if (this.pendingJoin === pending) this.pendingJoin = null;
    }
  }

  async leaveRoom(): Promise<void> {
    if (!this.client || !this.joinedRoomId) return;
    const roomId = this.joinedRoomId;
    this.joinedRoomId = '';
    try {
      await this.client.request('room.leave', { room_id: roomId });
    } catch {
      // Ignore leave errors when disconnecting.
    }
    this.store.actions.setLastRoomId('');
    this.queueReplica.reset();
    const emptyPlayback: Playback = {
      current: null,
      position_ms: 0,
      updated_at: Date.now(),
      playing: false,
      rate: 1,
    };
    this.renderer?.render(emptyPlayback);
    this.patchState({
      currentRoomId: '',
      currentRoomName: '',
      capabilities: {},
      playback: null,
      queue: [],
      queueReady: false,
      listeners: [],
      radio: null,
      lyrics: [],
      lyricsTrackRef: '',
    });
  }

  async getOidcConfig(): Promise<OidcConfig | null> {
    return this.api.getOidcConfig();
  }

  async startOidcDeviceFlow(cfg: OidcConfig): Promise<OidcDeviceAuthorization> {
    return startOidcDeviceAuthorization(cfg);
  }

  async completeOidcDeviceFlow(
    auth: OidcDeviceAuthorization,
    opts?: DeviceFlowPollOptions,
  ): Promise<Identity> {
    const tokens = await pollOidcDeviceToken(auth, opts);
    return this.loginWithOidcTokens(tokens.idToken, tokens.accessToken);
  }

  async loginWithOidcTokens(idToken: string, accessToken?: string): Promise<Identity> {
    const roomId = this.joinedRoomId || this.store.source.getSnapshot().lastRoomId;
    const serverUrl = this.store.source.getSnapshot().serverUrl;

    const authOk = await this.api.oidcAuth(idToken, accessToken);
    if (this.disposed || serverUrl !== this.store.source.getSnapshot().serverUrl) {
      throw new YuzuError('internal', 'Connection changed during authentication');
    }
    this.store.actions.setAdminPassword('');
    this.store.actions.setSessionToken(authOk.session_token);
    this.disconnect();

    await this.connectAndJoin({
      roomId: roomId || undefined,
    });

    return this.state.getSnapshot().identity ?? authOk.identity;
  }

  async loginAdmin(name: string, password: string): Promise<Identity> {
    const nickname = name.trim();
    if (!nickname || !password) {
      throw new YuzuError('bad_request', '请输入管理员昵称和密码');
    }
    const roomId = this.joinedRoomId || this.store.source.getSnapshot().lastRoomId;
    this.disconnect();
    const client = this.ensureClient(this.store.source.getSnapshot().serverUrl);

    try {
      await client.connect();
      if (client !== this.client || this.disposed) {
        throw new YuzuError('internal', 'Connection changed during authentication');
      }
      const authOk = await client.authGuest(nickname, password);
      if (client !== this.client || this.disposed) {
        throw new YuzuError('internal', 'Connection changed during authentication');
      }
      if (!authOk.identity.roles.includes('room_admin')) {
        throw new YuzuError('forbidden', '管理员密码错误');
      }
      this.store.actions.setNickname(nickname);
      this.store.actions.setAdminPassword(password);
      this.store.actions.setSessionToken(authOk.session_token);
      this.patchState({ identity: authOk.identity, errorMessage: '' });
      await this.loadCatalogs(authOk.session_token);
      await this.refreshRooms();
      if (roomId) await this.joinRoom(roomId);
      return authOk.identity;
    } catch (error) {
      if (client === this.client) this.disconnect();
      throw error;
    }
  }

  async logoutAdmin(): Promise<void> {
    const hasAdminPassword = Boolean(this.store.source.getSnapshot().adminPassword);
    const isOidc = this.state.getSnapshot().identity?.kind === 'oidc';
    if (!hasAdminPassword && !isOidc) return;
    const roomId = this.joinedRoomId || this.store.source.getSnapshot().lastRoomId;
    this.store.actions.setAdminPassword('');
    this.store.actions.resetSession();
    this.disconnect();
    await this.connectAndJoin({
      roomId: roomId || undefined,
    });
  }

  async listAdminRooms(): Promise<RoomSummary[]> {
    return this.adminApi.listRooms();
  }

  async createRoom(input: CreateRoomInput): Promise<{ id: string; name: string }> {
    const result = await this.adminApi.createRoom(input);
    await this.refreshRooms();
    return { id: result.id, name: result.name };
  }

  async updateRoom(id: string, patch: UpdateRoomInput): Promise<void> {
    await this.adminApi.updateRoom(id, patch);
    await this.refreshRooms();
  }

  async deleteRoom(id: string): Promise<void> {
    await this.adminApi.deleteRoom(id);
    if (this.joinedRoomId === id) {
      await this.leaveRoom().catch(() => {});
    }
    await this.refreshRooms();
  }

  async getRoomAccessCode(id: string): Promise<RoomAccessCode> {
    return this.adminApi.getAccessCode(id);
  }

  async listRoomGrants(id: string): Promise<RoomControllerGrant[]> {
    return this.adminApi.listGrants(id);
  }

  async listPrincipals(query: string): Promise<PrincipalInfo[]> {
    return this.adminApi.listPrincipals(query);
  }

  async grantRoomController(id: string, principalId: string): Promise<void> {
    await this.adminApi.grantController(id, principalId);
  }

  async revokeRoomController(id: string, principalId: string): Promise<void> {
    await this.adminApi.revokeController(id, principalId);
  }

  async roomHistory(id: string): Promise<HistoryEntry[]> {
    return this.adminApi.history(id);
  }

  async roomStats(id: string): Promise<StatsEntry[]> {
    return this.adminApi.stats(id);
  }

  async searchTracks(query: string, provider?: string, options: { offset?: number; limit?: number } = {}): Promise<SearchTrackItem[]> {
    const trimmed = query.trim();
    if (!trimmed) return [];
    const token = this.store.source.getSnapshot().sessionToken || undefined;
    return this.api.searchTracks({ q: trimmed, provider, offset: options.offset ?? 0, limit: options.limit ?? 50 }, token);
  }

  async listPlaylists(): Promise<PlaylistInfo[]> {
    return this.libraryApi.playlists();
  }

  async getPlaylist(id: string, offset?: number, limit?: number): Promise<PlaylistDetail> {
    return this.libraryApi.playlist(id, offset, limit);
  }

  async createPlaylist(name: string, description = ''): Promise<PlaylistInfo> {
    return this.libraryApi.createPlaylist(name, description);
  }

  async importPlaylist(input: { provider?: string; playlist_id?: string; source?: string; name?: string }): Promise<PlaylistInfo> {
    return this.libraryApi.importPlaylist(input);
  }

  async deletePlaylist(id: string): Promise<void> {
    await this.libraryApi.deletePlaylist(id);
  }

  async setPlaylistCover(id: string, file: File): Promise<void> {
    await this.libraryApi.setPlaylistCover(id, file);
  }

  async clearPlaylistCover(id: string): Promise<void> {
    await this.libraryApi.clearPlaylistCover(id);
  }

  async updatePlaylist(
    id: string,
    patch: { name?: string; description?: string; pinned?: boolean },
  ): Promise<PlaylistInfo> {
    return this.libraryApi.updatePlaylist(id, patch);
  }

  async addPlaylistItems(id: string, refs: string[]): Promise<number> {
    return this.libraryApi.addPlaylistItems(id, refs);
  }

  async removePlaylistItem(id: string, ord: number): Promise<void> {
    await this.libraryApi.deletePlaylistItem(id, ord);
  }

  async movePlaylistItem(id: string, ord: number, toOrd: number): Promise<void> {
    await this.libraryApi.movePlaylistItem(id, ord, toOrd);
  }

  async bindPlaylist(provider: string, playlistId: string, name?: string): Promise<PlaylistInfo> {
    return this.libraryApi.bindPlaylist(provider, playlistId, name);
  }

  async syncPlaylist(id: string): Promise<PlaylistInfo> {
    return this.libraryApi.syncPlaylist(id);
  }

  async detachPlaylist(id: string): Promise<PlaylistInfo> {
    return this.libraryApi.detachPlaylist(id);
  }

  async listAccountPlaylists(provider: string): Promise<AccountPlaylist[]> {
    return this.libraryApi.accountPlaylists(provider);
  }

  async addAccountPlaylistTrack(provider: string, playlistId: string, trackId: string): Promise<void> {
    await this.libraryApi.playlistAddTrack(provider, playlistId, trackId);
  }

  async searchCategory(provider: string, q: string, category: SearchCategory, options: { offset?: number; limit?: number } = {}): Promise<SearchEntity[]> {
    return this.libraryApi.searchCategory(provider, q, category, options);
  }

  async searchEntityTracks(provider: string, category: 'artist' | 'album', id: string, options: { offset?: number; limit?: number } = {}): Promise<SearchTrackItem[]> {
    return (await this.libraryApi.searchEntityTracks(provider, category, id, 'tracks', options)) as SearchTrackItem[];
  }

  async searchEntityAlbums(provider: string, artistId: string, options: { offset?: number; limit?: number } = {}): Promise<SearchEntity[]> {
    return (await this.libraryApi.searchEntityTracks(provider, 'artist', artistId, 'albums', options)) as SearchEntity[];
  }

  async artistProfile(
    name: string,
    opts: { trackRef?: string; provider?: string; entityId?: string } = {},
  ): Promise<ArtistProfile> {
    return this.libraryApi.artist(name, opts);
  }

  async similarTracks(provider: string, trackId: string): Promise<SearchTrackItem[]> {
    return this.libraryApi.similar(provider, trackId);
  }

  async radioTracks(source: string, options?: { offset?: number; limit?: number }): Promise<SearchTrackItem[]> {
    return this.libraryApi.radioTracks(source, options);
  }

  async hotTracks(days = 7, limit = 30): Promise<HotTrack[]> {
    return this.libraryApi.hotTracks(days, limit);
  }

  async myHistory(limit = 50): Promise<HistoryEntry[]> {
    return this.libraryApi.myHistory(limit);
  }

  async likeTrack(trackRef: string): Promise<void> {
    const [provider, ...rest] = trackRef.split(':');
    if (!provider || rest.length === 0) throw new YuzuError('bad_request', 'invalid track ref');
    await this.libraryApi.like(provider, rest.join(':'));
  }

  async likeCheck(trackRef: string): Promise<boolean> {
    const [provider, ...rest] = trackRef.split(':');
    if (!provider || rest.length === 0) return false;
    return this.libraryApi.likeCheck(provider, rest.join(':'));
  }

  async listMedia(): Promise<LocalMediaInfo[]> {
    return this.libraryApi.media();
  }

  async uploadMedia(file: File, meta: { title?: string; artist?: string } = {}): Promise<SearchTrackItem> {
    return this.libraryApi.uploadMedia(file, meta);
  }

  async deleteMedia(trackRef: string): Promise<void> {
    await this.libraryApi.deleteMedia(trackRef);
  }

  async cacheOverview(): Promise<CacheOverview> {
    return this.libraryApi.cache();
  }

  async pruneCache(unusedDays: number): Promise<{ evicted: number; freed_bytes: number }> {
    return this.libraryApi.pruneCache(unusedDays);
  }

  async listPlayers(): Promise<PlayerInfo[]> {
    return this.libraryApi.players();
  }

  async createPlayer(id: string, name: string): Promise<PlayerCredentialResult> {
    return this.libraryApi.createPlayer(id, name);
  }

  async updatePlayer(id: string, patch: { name?: string; active?: boolean }): Promise<PlayerInfo> {
    return this.libraryApi.updatePlayer(id, patch);
  }

  async rotatePlayerKey(id: string): Promise<PlayerCredentialResult> {
    return this.libraryApi.rotatePlayerKey(id);
  }

  async deletePlayer(id: string): Promise<void> {
    await this.libraryApi.deletePlayer(id);
  }

  async roomPlayers(roomId: string): Promise<RoomPlayerInfo[]> {
    return this.libraryApi.roomPlayers(roomId);
  }

  async bindRoomPlayer(roomId: string, playerId: string): Promise<void> {
    await this.libraryApi.bindRoomPlayer(roomId, playerId);
  }

  async unbindRoomPlayer(roomId: string, playerId: string): Promise<void> {
    await this.libraryApi.unbindRoomPlayer(roomId, playerId);
  }

  async roomOutput(roomId: string): Promise<RoomOutput> {
    return this.libraryApi.roomOutput(roomId);
  }

  async setRoomOutput(roomId: string, volume: number): Promise<void> {
    await this.libraryApi.setRoomOutput(roomId, volume);
  }

  async listIntegrations(): Promise<IntegrationInfo[]> {
    return this.libraryApi.integrations();
  }

  async createIntegration(id: string, name: string): Promise<IntegrationCredentialResult> {
    return this.libraryApi.createIntegration(id, name);
  }

  async updateIntegration(id: string, patch: { name?: string; active?: boolean }): Promise<IntegrationInfo> {
    return this.libraryApi.updateIntegration(id, patch);
  }

  async rotateIntegrationToken(id: string): Promise<IntegrationCredentialResult> {
    return this.libraryApi.rotateIntegrationToken(id);
  }

  async deleteIntegration(id: string): Promise<void> {
    await this.libraryApi.deleteIntegration(id);
  }

  async integrationScopes(id: string): Promise<IntegrationScopeBindingInfo[]> {
    return this.libraryApi.integrationScopes(id);
  }

  async integrationSubjects(id: string): Promise<IntegrationSubjectLinkInfo[]> {
    return this.libraryApi.integrationSubjects(id);
  }

  async bindIntegrationScope(
    id: string,
    binding: { adapter_id: string; scope_type: string; scope_id: string; room_id: string },
  ): Promise<IntegrationScopeBindingInfo> {
    return this.libraryApi.bindIntegrationScope(id, binding);
  }

  async unbindIntegrationScope(
    id: string,
    binding: { adapter_id: string; scope_type: string; scope_id: string; room_id: string },
  ): Promise<void> {
    await this.libraryApi.unbindIntegrationScope(id, binding);
  }

  async linkIntegrationSubject(
    id: string,
    link: { adapter_id: string; scope_type: string; scope_id: string; subject_id: string; principal_id: string },
  ): Promise<IntegrationSubjectLinkInfo> {
    return this.libraryApi.linkIntegrationSubject(id, link);
  }

  async unlinkIntegrationSubject(
    id: string,
    link: { adapter_id: string; scope_type: string; scope_id: string; subject_id: string; principal_id: string },
  ): Promise<void> {
    await this.libraryApi.unlinkIntegrationSubject(id, link);
  }

  async addTrack(trackRef: string): Promise<void> {
    const client = this.requireRoomClient();
    await client.request('queue.add', {
      room_id: this.joinedRoomId,
      track_ref: trackRef,
    });
  }

  async addTracks(trackRefs: string[]): Promise<void> {
    const client = this.requireRoomClient();
    await client.request('queue.add', {
      room_id: this.joinedRoomId,
      track_refs: trackRefs,
    });
  }

  async removeQueueEntry(entryId: string): Promise<void> {
    const client = this.requireRoomClient();
    await client.request('queue.remove', {
      room_id: this.joinedRoomId,
      entry_id: entryId,
    });
  }

  async moveQueueEntry(entryId: string, toIndex: number): Promise<void> {
    const client = this.requireRoomClient();
    await client.request('queue.move', {
      room_id: this.joinedRoomId,
      entry_id: entryId,
      to_index: toIndex,
    });
  }

  async clearQueue(): Promise<void> {
    const client = this.requireRoomClient();
    await client.request('queue.clear', {
      room_id: this.joinedRoomId,
    });
  }

  async pauseRoom(): Promise<void> {
    const client = this.requireRoomClient();
    await client.request('playback.pause', { room_id: this.joinedRoomId });
  }

  async resumeRoom(): Promise<void> {
    const client = this.requireRoomClient();
    await client.request('playback.resume', { room_id: this.joinedRoomId });
  }

  async skipRoom(): Promise<void> {
    const client = this.requireRoomClient();
    await client.request('playback.skip', { room_id: this.joinedRoomId });
  }

  async seekRoom(positionMs: number): Promise<void> {
    const client = this.requireRoomClient();
    await client.request('playback.seek', {
      room_id: this.joinedRoomId,
      position_ms: Math.max(0, Math.floor(positionMs)),
    });
  }

  async startRadio(
    source: string,
    options?: { shuffle?: boolean; once?: boolean },
  ): Promise<void> {
    const client = this.requireRoomClient();
    await client.request('radio.play', {
      room_id: this.joinedRoomId,
      source,
      shuffle: options?.shuffle ?? true,
      once: options?.once ?? false,
    });
  }

  async stopRadio(): Promise<void> {
    const client = this.requireRoomClient();
    await client.request('radio.stop', { room_id: this.joinedRoomId });
  }

  togglePersonalPause(): void {
    if (!this.renderer) return;
    if (this.renderer.isPersonalPaused) {
      this.renderer.resumePersonal();
      this.patchState({ personalPaused: false, autoplayBlocked: false });
    } else {
      this.renderer.pausePersonal();
      this.patchState({ personalPaused: true });
    }
  }

  resumeAfterGesture(): void {
    if (!this.renderer) return;
    this.renderer.resumeAfterGesture();
    this.patchState({ autoplayBlocked: false });
  }

  setVolume(volume: number): void {
    this.store.actions.setVolume(volume);
    const clamped = this.store.source.getSnapshot().volume;
    this.renderer?.setVolume(clamped);
    if (this.audio) {
      this.audio.volume = clamped;
    }
  }

  setMuted(muted: boolean): void {
    this.store.actions.setMuted(muted);
    this.renderer?.setMuted(muted);
    if (this.audio) {
      this.audio.muted = muted;
    }
  }

  setAutoListen(enabled: boolean): void {
    this.store.actions.setAutoListen(enabled);
    if (enabled && this.renderer?.isPersonalPaused) {
      this.renderer.resumePersonal();
      this.patchState({ personalPaused: false });
    } else if (!enabled && this.renderer && !this.renderer.isPersonalPaused) {
      this.renderer.pausePersonal();
      this.patchState({ personalPaused: true });
    }
  }

  setShowMiniPlayer(enabled: boolean): void {
    this.store.actions.setShowMiniPlayer(enabled);
  }

  setOnJukeboxPage(active: boolean): void {
    if (this.state.getSnapshot().isOnJukeboxPage === active) return;
    this.patchState({ isOnJukeboxPage: active });
  }

  setSettingsModalOpen(open: boolean): void {
    this.patchState({ settingsModalOpen: open });
  }

  clearError(): void {
    this.patchState({ errorMessage: '' });
  }

  getDisplayPositionMs(): number {
    const playback = this.state.getSnapshot().playback;
    if (!playback || !playback.current) return 0;
    const serverNow = this.client ? this.client.clock.serverNow() : Date.now();
    const raw = shouldBePositionMs(playback, serverNow);
    return Math.max(0, Math.min(playback.current.duration_ms || raw, raw));
  }

  getActiveLyricIndex(): number {
    const lyrics = this.state.getSnapshot().lyrics;
    if (lyrics.length === 0) return -1;
    return activeLineIndex(lyrics, this.getDisplayPositionMs());
  }

  dispose(): void {
    this.disposed = true;
    if (this.syncTimer !== null) {
      clearInterval(this.syncTimer);
      this.syncTimer = null;
    }
    this.teardownClient();
    this.renderer?.dispose();
    this.renderer = null;
    this.audio = null;
  }

  private ensureClient(serverUrl: string): YuzuClient {
    if (this.client) return this.client;

    const wsUrl = `${deriveWsBase(serverUrl)}/ws/v1`;
    const client = new YuzuClient({ url: wsUrl });
    this.client = client;

    if (this.audio) {
      this.renderer = new AudioRenderer(
        this.audio,
        client.clock,
        serverUrl,
        undefined,
        () => {
          this.patchState({ autoplayBlocked: true });
        },
        (message) => {
          this.patchState({ errorMessage: message });
        },
      );
      const settings = this.store.source.getSnapshot();
      this.renderer.setVolume(settings.volume);
      this.renderer.setMuted(settings.muted);
      if (!settings.autoListen) {
        this.renderer.pausePersonal();
      }
    }

    if (this.syncTimer === null) {
      this.syncTimer = setInterval(() => {
        this.renderer?.tick();
      }, 500);
    }

    this.clientUnsubscribers = [
      client.onStatusChange((connStatus) => {
        this.patchState({ connStatus });
      }),
      client.onBroadcast('playback.changed', (data: Playback) => {
        this.handleRoomSnapshot(client, { type: 'playback.changed', data });
      }),
      client.onBroadcast('queue.snapshot', (data) => {
        this.handleRoomSnapshot(client, { type: 'queue.snapshot', data });
      }),
      client.onBroadcast('queue.patch', (data) => {
        this.handleRoomSnapshot(client, { type: 'queue.patch', data });
      }),
      client.onBroadcast('listeners.changed', (data: { listeners: Listener[] }) => {
        this.handleRoomSnapshot(client, { type: 'listeners.changed', data });
      }),
      client.onBroadcast('radio.changed', (data: { radio: RadioState | null }) => {
        this.handleRoomSnapshot(client, { type: 'radio.changed', data });
      }),
      client.onSessionReset(async () => {
        const authOk = await this.authenticate(client);
        if (client !== this.client || this.disposed) return;
        this.store.actions.setSessionToken(authOk.session_token);
        this.patchState({ identity: authOk.identity });
        if (this.joinedRoomId) {
          await this.joinRoom(this.joinedRoomId);
        }
      }),
    ];

    return client;
  }

  private teardownClient(): void {
    this.joinSequence += 1;
    this.pendingJoin?.snapshot.abort(new YuzuError('internal', 'Connection closed during room join'));
    for (const unsub of this.clientUnsubscribers) {
      unsub();
    }
    this.clientUnsubscribers = [];
    if (this.client) {
      this.client.close();
      this.client = null;
    }
  }

  private async authenticate(client: YuzuClient, adminPassword?: string) {
    const settings = this.store.source.getSnapshot();
    if (settings.sessionToken && adminPassword === undefined) {
      try {
        return await client.authToken(settings.sessionToken);
      } catch {
        if (client === this.client) this.store.actions.resetSession();
      }
    }
    return client.authGuest(settings.nickname, (adminPassword ?? settings.adminPassword) || undefined);
  }

  private async loadCatalogs(token: string): Promise<void> {
    const [providers, radioCatalog] = await Promise.all([
      this.api.listProviders(token).catch(() => []),
      this.api.getRadioCatalog(token).catch(() => []),
    ]);
    this.patchState({ providers, radioCatalog });
  }

  private handleRoomSnapshot(client: YuzuClient, snapshot: RoomSnapshot): void {
    const pending = this.pendingJoin;
    const replica = pending?.snapshot.queueReplica ?? this.queueReplica;
    try {
      if (pending) {
        pending.buffered.push(snapshot);
        pending.snapshot.accept(snapshot);
        return;
      }
      switch (snapshot.type) {
        case 'playback.changed':
          this.handlePlaybackChanged(snapshot.data);
          return;
        case 'queue.snapshot':
          if (!replica.acceptSnapshot(snapshot.data)) return;
          break;
        case 'queue.patch':
          if (!replica.acceptPatch(snapshot.data)) return;
          break;
        case 'listeners.changed':
          this.patchState({ listeners: snapshot.data.listeners ?? [] });
          return;
        case 'radio.changed':
          this.patchState({ radio: snapshot.data.radio ?? null });
          return;
      }
      const queue = replica.state;
      this.patchState({ queue: queue.items, queueReady: queue.ready });
    } catch {
      replica.markResyncRequired();
      const roomId = pending?.roomId ?? this.joinedRoomId;
      if (roomId) void client.request('queue.sync', { room_id: roomId }).catch(() => {});
    }
  }

  private handlePlaybackChanged(playback: Playback): void {
    this.patchState({ playback });
    this.renderer?.render(playback);

    const trackRef = playback.current?.track_ref ?? '';
    if (!trackRef) {
      if (this.state.getSnapshot().lyricsTrackRef !== '') {
        this.patchState({ lyrics: [], lyricsTrackRef: '' });
      }
      return;
    }
    if (trackRef !== this.state.getSnapshot().lyricsTrackRef) {
      this.patchState({ lyrics: [], lyricsTrackRef: trackRef });
      const token = this.store.source.getSnapshot().sessionToken || undefined;
      void this.api
        .getLyrics(trackRef, token)
        .then((res) => {
          if (this.state.getSnapshot().lyricsTrackRef !== trackRef) return;
          const lines = res.lrc ? parseLrc(res.lrc, res.tlrc) : [];
          this.patchState({ lyrics: lines });
        })
        .catch(() => {
          if (this.state.getSnapshot().lyricsTrackRef === trackRef) {
            this.patchState({ lyrics: [] });
          }
        });
    }
  }

  private requireRoomClient(): YuzuClient {
    if (!this.client || this.client.status !== 'online' || !this.joinedRoomId) {
      throw new YuzuError('internal', '尚未连接到房间');
    }
    return this.client;
  }

  private patchState(partial: Partial<YuzuControllerState>): void {
    this.state.set((prev) => ({ ...prev, ...partial }));
  }

  private formatError(error: unknown): string {
    if (error instanceof YuzuError) {
      return `${error.code}: ${error.message}`;
    }
    if (error instanceof Error) {
      return error.message;
    }
    return String(error);
  }
}
