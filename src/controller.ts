import {
  createObservableSource,
  type MediaPlaybackSession,
  type MutableObservableSource,
  type ObservableSource,
  type PluginMediaPlaybackService,
} from '@orahako/sdk';
import { YuzuAdminApi } from './api/admin.ts';
import { YuzuLibraryApi } from './api/library.ts';
import { YuzuHttpApi } from './api/http.ts';
import {
  pollOidcDeviceToken,
  startOidcDeviceAuthorization,
  type DeviceFlowPollOptions,
} from './auth/oidcDevice.ts';
import { DEFAULT_SERVER_URL, deriveWsBase, normalizeHttpBase, resolveHttpUrl, roomCredentialKey } from './config.ts';
import { activeLineIndex, parseLrc, type LyricLine } from './player/lyrics.ts';
import { NativeAudioRenderer } from './player/native-renderer.ts';
import { AudioRenderer } from './player/renderer.ts';
import { shouldBePositionMs } from './player/drift.ts';
import { YuzuClient, type ConnStatus } from './protocol/client.ts';
import { QueueReplica } from './protocol/queue_protocol.ts';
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
  LyricsChanged,
  LyricsMappingsResponse,
  LyricsMeta,
  LyricsResponse,
  LyricsSearchResponse,
  PlayerCredentialResult,
  PlayerInfo,
  PlaylistDetail,
  PlaylistInfo,
  ProviderInfo,
  RoomOutput,
  RoomPlayerInfo,
  SearchCategory,
  SearchEntity,
  CredentialResult,
  QrLoginStartResult,
  QrLoginPollResult,
  PlayerCommandOp,
  PlayerCommandResult,
  ExternalBindingCode,
} from './protocol/types';
import { YuzuError } from './protocol/types.ts';
import type { YuzuStoreHandle } from './store';

export type ControllerMessageKey =
  | 'controllerAdminCredentialsRequired'
  | 'controllerAdminPasswordInvalid'
  | 'controllerNotInRoom'
  | 'controllerAudioFailed'
  | 'controllerSessionExpired'
  | 'controllerConnectionChanged'
  | 'controllerJoinSuperseded'
  | 'controllerJoinClosed'
  | 'controllerInvalidTrackRef'
  | 'controllerProtocolError';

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
  lyricsMeta: LyricsMeta | null;
  lyricsLoading: boolean;
  lyricsRaw: { lrc: string; tlrc: string } | null;
  personalPaused: boolean;
  autoplayBlocked: boolean;
  isOnJukeboxPage: boolean;
  errorMessage: string;
  fullscreenPlayerOpen: boolean;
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
  lyricsMeta: null,
  lyricsLoading: false,
  lyricsRaw: null,
  personalPaused: true,
  autoplayBlocked: false,
  isOnJukeboxPage: false,
  errorMessage: '',
  fullscreenPlayerOpen: false,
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
  logout(): Promise<void>;
  refreshRooms(): Promise<void>;
  getRoomPassword(roomId: string, serverUrl?: string): string;
  clearRoomPassword(roomId: string, serverUrl?: string): void;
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
  syncPlaylist(id: string): Promise<{ synced: number }>;
  detachPlaylist(id: string): Promise<{ detached: string }>;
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
  listProviders(): Promise<ProviderInfo[]>;
  evictCache(trackRef: string): Promise<void>;
  setCredential(providerId: string, payload: string): Promise<CredentialResult>;
  qrLoginStart(providerId: string): Promise<QrLoginStartResult>;
  qrLoginPoll(providerId: string, key: string): Promise<QrLoginPollResult>;
  playerCommand(id: string, op: PlayerCommandOp, value: number | boolean): Promise<PlayerCommandResult>;
  issueExternalBindingCode(): Promise<ExternalBindingCode>;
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
  setPlaybackOffsetMs(offsetMs: number): void;
  setAutoListen(enabled: boolean): void;
  setShowMiniPlayer(enabled: boolean): void;
  setFullscreenPlayerOpen(open: boolean): void;
  clearError(): void;
  getDisplayPositionMs(): number;
  getActiveLyricIndex(): number;
  getTrackLyrics(trackRef: string): Promise<LyricsResponse>;
  searchLyrics(params?: { q?: string; trackRef?: string; provider?: string; limit?: number }): Promise<LyricsSearchResponse>;
  bindLyrics(trackRef: string, matchedTrackRef: string, offsetMs?: number): Promise<LyricsResponse>;
  setCustomLyrics(trackRef: string, lrc: string, tlrc?: string, offsetMs?: number): Promise<LyricsResponse>;
  markNoLyrics(trackRef: string): Promise<LyricsResponse>;
  setLyricsOffset(trackRef: string, offsetMs: number): Promise<LyricsResponse>;
  resetLyrics(trackRef: string, rematch?: boolean): Promise<LyricsResponse | null>;
  listLyricsMappings(params?: { q?: string; mode?: string; limit?: number; offset?: number }): Promise<LyricsMappingsResponse>;
}

export class YuzuController {
  readonly state: MutableObservableSource<YuzuControllerState>;
  private readonly store: YuzuStoreHandle;
  private readonly api: YuzuHttpApi;
  private readonly adminApi: YuzuAdminApi;
  private readonly libraryApi: YuzuLibraryApi;
  private queueReplica = new QueueReplica();
  private pendingJoin: { roomId: string; snapshot: RoomJoinSnapshot } | null = null;
  private joinSequence = 0;
  private joinTail: Promise<void> = Promise.resolve();
  private roomJoinTasks = 0;
  private roomTransportUsed = false;
  private client: YuzuClient | null = null;
  private clientUnsubscribers: Array<() => void> = [];
  private audio: HTMLAudioElement | null = null;
  private renderer: AudioRenderer | null = null;
  private nativeRenderer: NativeAudioRenderer | null = null;
  private readonly mediaPlayback?: PluginMediaPlaybackService;
  private mediaSession: MediaPlaybackSession | null = null;
  private mediaPlaybackActionUnsub: (() => void) | null = null;
  private mediaPlaybackInterruptedUnsub: (() => void) | null = null;
  private syncTimer: ReturnType<typeof setInterval> | null = null;
  private joinedRoomId = '';
  private disposed = false;
  private readonly translate: (key: ControllerMessageKey) => string;
  private authSequence = 0;
  private lyricsSequence = 0;
  private queueSyncTask: Promise<unknown> | null = null;
  private playbackRecoveryTask: Promise<void> | null = null;
  private playbackRecoveryTimer: ReturnType<typeof setTimeout> | null = null;
  private readonly hydrationWaiters = new Set<() => void>();
  private mediaTrack: Playback['current'] = null;
  private mediaHasTrack = false;
  private mediaCanSkip = false;

  constructor(
    store: YuzuStoreHandle,
    api: YuzuHttpApi,
    translate: (key: ControllerMessageKey) => string,
    mediaPlayback?: PluginMediaPlaybackService,
  ) {
    this.store = store;
    this.api = api;
    this.translate = translate;
    this.mediaPlayback = mediaPlayback;
    this.adminApi = new YuzuAdminApi(
      this.api.http,
      () => this.store.source.getSnapshot().serverUrl,
      () => this.store.source.getSnapshot().sessionToken,
    );
    this.libraryApi = new YuzuLibraryApi(
      this.api.http,
      () => this.store.source.getSnapshot().serverUrl,
      () => this.store.source.getSnapshot().sessionToken,
    );
    const initialSettings = store.source.getSnapshot();
    this.state = createObservableSource<YuzuControllerState>({
      ...INITIAL_STATE,
      serverUrl: initialSettings.serverUrl,
      personalPaused: !initialSettings.autoListen,
    });
    const onUnauthorized = (token: string): void => this.expireSession(token);
    this.api.setUnauthorizedHandler(onUnauthorized);
    this.adminApi.setUnauthorizedHandler(onUnauthorized);
    this.libraryApi.setUnauthorizedHandler(onUnauthorized);

    if (this.mediaPlayback?.isAvailable()) {
      this.mediaSession = this.mediaPlayback.createSession({ id: 'yuzu-jukebox' });
      this.mediaPlaybackActionUnsub = this.mediaSession.onAction((event) => {
        if (this.disposed) return;
        const current = this.state.getSnapshot();
        switch (event.action) {
          case 'play':
            if (current.personalPaused || current.autoplayBlocked) {
              this.setPersonalPaused(false);
            }
            break;
          case 'pause':
          case 'stop':
            if (!current.personalPaused) {
              this.setPersonalPaused(true);
            }
            break;
          case 'next':
            if (current.capabilities.controller) {
              void this.skipRoom().catch((error: unknown) => this.patchState({ errorMessage: this.formatError(error) }));
            }
            break;
          // System media seek is intentionally ignored in shared rooms to prevent accidental global seeks.
          case 'seek':
            break;
        }
      });
      this.mediaPlaybackInterruptedUnsub = this.mediaSession.onInterrupted(() => {
        if (this.disposed) return;
        this.nativeRenderer?.handleInterrupted();
        if (!this.state.getSnapshot().personalPaused) {
          this.patchState({ personalPaused: true });
        }
      });
    } else if (typeof Audio !== 'undefined') {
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
    const sequence = this.authSequence;
    await this.waitForHydration();
    if (this.disposed || sequence !== this.authSequence) return;
    const settings = this.store.source.getSnapshot();
    this.applyListeningSettings();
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
    if (this.store.hydrated.getSnapshot() || this.disposed) return;
    await new Promise<void>((resolve) => {
      const finish = (): void => {
        unsubscribe();
        this.hydrationWaiters.delete(finish);
        resolve();
      };
      const unsubscribe = this.store.hydrated.subscribe(() => {
        if (this.store.hydrated.getSnapshot()) finish();
      });
      this.hydrationWaiters.add(finish);
      if (this.store.hydrated.getSnapshot() || this.disposed) finish();
    });
  }

  async refreshRooms(): Promise<void> {
    if (this.disposed) return;
    const { sessionToken, serverUrl } = this.store.source.getSnapshot();
    const sequence = this.authSequence;
    const token = sessionToken || undefined;
    if (!token && this.state.getSnapshot().connStatus !== 'online') {
      this.patchState({ roomsLoading: false });
      return;
    }
    this.patchState({ roomsLoading: true });
    try {
      const rooms = await this.api.listRooms(token);
      if (!this.disposed && sequence === this.authSequence && serverUrl === this.store.source.getSnapshot().serverUrl) {
        this.patchState({ rooms, roomsLoading: false, errorMessage: '' });
      }
    } catch (error) {
      if (!this.disposed && sequence === this.authSequence && serverUrl === this.store.source.getSnapshot().serverUrl) {
        this.patchState({ roomsLoading: false, errorMessage: this.formatError(error) });
      }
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
    const sequence = this.authSequence;
    await this.waitForHydration();
    if (this.disposed || sequence !== this.authSequence) return;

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
    this.store.actions.rememberCustomServer(settings.serverUrl);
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
    if (client !== this.client || this.disposed) return;

    const targetRoomId = options?.roomId ?? settings.lastRoomId;
    if (targetRoomId) {
      if (this.state.getSnapshot().rooms.length === 0) {
        await this.refreshRooms();
      }
      if (client !== this.client || this.disposed) return;
      await this.joinRoom(targetRoomId, options?.password);
    } else if (this.state.getSnapshot().rooms.length === 0) {
      await this.refreshRooms();
    }
  }

  async logout(): Promise<void> {
    const { sessionToken, serverUrl } = this.store.source.getSnapshot();
    this.store.actions.setAdminPassword('');
    this.store.actions.resetSession();
    this.store.actions.setLastRoomId('');
    this.disconnect();
    this.patchState({ rooms: [], providers: [], radioCatalog: [], errorMessage: '' });
    if (sessionToken) await this.api.revokeSession(sessionToken, serverUrl);
  }

  disconnect(): void {
    this.authSequence += 1;
    for (const finish of this.hydrationWaiters) finish();
    if (this.syncTimer !== null) {
      clearInterval(this.syncTimer);
      this.syncTimer = null;
    }
    this.joinedRoomId = '';
    this.lyricsSequence += 1;
    this.cancelPlaybackRecovery();
    this.teardownClient();
    this.queueReplica.reset();
    this.renderer?.dispose();
    this.renderer = null;
    this.nativeRenderer?.dispose();
    this.nativeRenderer = null;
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
      lyricsMeta: null,
      lyricsLoading: false,
      lyricsRaw: null,
      autoplayBlocked: false,
    });
  }

  getRoomPassword(roomId: string, serverUrl = this.store.source.getSnapshot().serverUrl): string {
    const roomPasswords = this.store.source.getSnapshot().roomPasswords ?? {};
    return roomPasswords[roomCredentialKey(serverUrl, roomId)] ?? '';
  }

  clearRoomPassword(roomId: string, serverUrl = this.store.source.getSnapshot().serverUrl): void {
    this.store.actions.clearRoomPassword(serverUrl, roomId);
  }

  async joinRoom(roomId: string, password?: string): Promise<void> {
    if (this.disposed) return;
    const client = this.client;
    if (!client || (client.status !== 'online' && this.roomJoinTasks === 0)) {
      await this.connectAndJoin({ roomId, password });
      return;
    }
    const serverUrl = this.store.source.getSnapshot().serverUrl;
    const roomPassword = password === undefined ? this.getRoomPassword(roomId, serverUrl) : password;
    const sequence = ++this.joinSequence;
    this.pendingJoin?.snapshot.abort(new YuzuError('internal', this.translate('controllerJoinSuperseded')));
    this.roomJoinTasks += 1;
    const task = this.performRoomJoin(roomId, password, roomPassword, serverUrl, this.authSequence, sequence, this.joinTail)
      .finally(() => { this.roomJoinTasks -= 1; });
    this.joinTail = task.catch(() => {});
    return task;
  }

  private async performRoomJoin(
    roomId: string,
    password: string | undefined,
    roomPassword: string,
    serverUrl: string,
    authSequence: number,
    sequence: number,
    previous: Promise<void>,
  ): Promise<void> {
    await previous;
    if (!this.client || this.disposed || authSequence !== this.authSequence || sequence !== this.joinSequence) {
      throw new YuzuError('internal', this.translate('controllerJoinSuperseded'));
    }
    let client = this.client;
    const oldRoomId = this.joinedRoomId;
    this.joinedRoomId = '';
    this.cancelPlaybackRecovery();
    this.clearRoomState();
    if (oldRoomId) await client.request('room.leave', { room_id: oldRoomId });
    if (client !== this.client || this.disposed || sequence !== this.joinSequence) {
      throw new YuzuError('internal', this.translate('controllerJoinSuperseded'));
    }
    if (this.roomTransportUsed) {
      // Room broadcasts have no room/epoch tag, and leave ACK precedes actor cleanup.
      // A fresh transport is the only boundary that excludes late old-room frames.
      const paused = this.state.getSnapshot().personalPaused;
      this.teardownClient(false);
      this.renderer?.dispose();
      this.renderer = null;
      this.nativeRenderer?.dispose();
      this.nativeRenderer = null;
      client = this.ensureClient(serverUrl);
      this.setPersonalPaused(paused);
      await client.connect();
      if (client !== this.client || this.disposed || authSequence !== this.authSequence) {
        throw new YuzuError('internal', this.translate('controllerJoinSuperseded'));
      }
      const authOk = await this.authenticate(client);
      if (client !== this.client || this.disposed || authSequence !== this.authSequence || sequence !== this.joinSequence) {
        throw new YuzuError('internal', this.translate('controllerJoinSuperseded'));
      }
      this.store.actions.setSessionToken(authOk.session_token);
      this.patchState({ identity: authOk.identity });
    }
    this.roomTransportUsed = true;
    const pending = { roomId, snapshot: new RoomJoinSnapshot() };
    this.pendingJoin = pending;
    try {
      await Promise.race([
        Promise.all([
          client.request('room.join', {
            room_id: roomId,
            ...(roomPassword ? { password: roomPassword } : {}),
          }),
          pending.snapshot.ready,
        ]),
        pending.snapshot.cancelled,
      ]);
      if (client !== this.client || this.disposed || sequence !== this.joinSequence) {
        throw new YuzuError('internal', this.translate('controllerJoinSuperseded'));
      }
      this.queueReplica = pending.snapshot.queueReplica;
      this.joinedRoomId = roomId;
      this.pendingJoin = null;
      if (password !== undefined) this.store.actions.setRoomPassword(serverUrl, roomId, password);
      this.store.actions.setLastRoomId(roomId);
      const matched = this.state.getSnapshot().rooms.find((room) => room.id === roomId);
      const snapshot = pending.snapshot.state;
      this.patchState({ ...snapshot, currentRoomId: roomId, currentRoomName: matched?.name || roomId, capabilities: {}, errorMessage: '' });
      if (snapshot.playback) this.handlePlaybackChanged(snapshot.playback);
      const token = this.store.source.getSnapshot().sessionToken || undefined;
      try {
        const capabilities = await this.api.getRoomCapabilities(roomId, token);
        if (client === this.client && sequence === this.joinSequence) {
          this.patchState({ capabilities });
          this.nativeRenderer?.syncCapabilities();
        }
      } catch {
        if (client === this.client && sequence === this.joinSequence) {
          this.patchState({ capabilities: {} });
          this.nativeRenderer?.syncCapabilities();
        }
      }
    } catch (error) {
      pending.snapshot.abort(error instanceof Error ? error : new Error(String(error)));
      if (this.pendingJoin === pending) this.pendingJoin = null;
      if (client === this.client && client.status === 'online') {
        await client.request('room.leave', { room_id: roomId }).catch(() => {});
      }
      throw error;
    } finally {
      if (this.pendingJoin === pending) this.pendingJoin = null;
    }
  }

  async leaveRoom(): Promise<void> {
    const sequence = ++this.joinSequence;
    this.pendingJoin?.snapshot.abort(new YuzuError('internal', this.translate('controllerJoinClosed')));
    await this.joinTail;
    if (sequence !== this.joinSequence || this.disposed) return;
    const client = this.client;
    const roomId = this.joinedRoomId;
    this.joinedRoomId = '';
    this.store.actions.setLastRoomId('');
    this.clearRoomState();
    if (client && roomId) await client.request('room.leave', { room_id: roomId });
  }

  private clearRoomState(): void {
    this.lyricsSequence += 1;
    this.cancelPlaybackRecovery();
    this.queueSyncTask = null;
    this.queueReplica.reset();
    this.renderer?.render({ current: null, position_ms: 0, updated_at: Date.now(), playing: false, rate: 1 });
    this.nativeRenderer?.render({ current: null, position_ms: 0, updated_at: Date.now(), playing: false, rate: 1 });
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
      lyricsMeta: null,
      lyricsLoading: false,
      lyricsRaw: null,
    });
  }

  async getOidcConfig(): Promise<OidcConfig | null> {
    return this.api.getOidcConfig();
  }

  async startOidcDeviceFlow(cfg: OidcConfig): Promise<OidcDeviceAuthorization> {
    return startOidcDeviceAuthorization(cfg, this.api.http);
  }

  async completeOidcDeviceFlow(
    auth: OidcDeviceAuthorization,
    opts?: DeviceFlowPollOptions,
  ): Promise<Identity> {
    const sequence = this.authSequence;
    const serverUrl = this.store.source.getSnapshot().serverUrl;
    const tokens = await pollOidcDeviceToken(auth, this.api.http, opts);
    opts?.signal?.throwIfAborted();
    if (this.disposed || sequence !== this.authSequence || serverUrl !== this.store.source.getSnapshot().serverUrl) {
      throw new YuzuError('internal', this.translate('controllerConnectionChanged'));
    }
    return this.loginWithOidcTokens(tokens.idToken, tokens.accessToken, opts?.signal);
  }

  async loginWithOidcTokens(idToken: string, accessToken?: string, signal?: AbortSignal): Promise<Identity> {
    const roomId = this.joinedRoomId || this.store.source.getSnapshot().lastRoomId;
    const serverUrl = this.store.source.getSnapshot().serverUrl;
    const sequence = ++this.authSequence;
    signal?.throwIfAborted();
    const authOk = await this.api.oidcAuth(idToken, accessToken);
    if (signal?.aborted || this.disposed || sequence !== this.authSequence || serverUrl !== this.store.source.getSnapshot().serverUrl) {
      await this.api.revokeSession(authOk.session_token, serverUrl);
      signal?.throwIfAborted();
      throw new YuzuError('internal', this.translate('controllerConnectionChanged'));
    }
    this.store.actions.setAdminPassword('');
    this.store.actions.setSessionToken(authOk.session_token);
    this.disconnect();
    const appliedSequence = this.authSequence;
    const onAbort = (): void => {
      if (this.store.source.getSnapshot().sessionToken !== authOk.session_token) return;
      this.store.actions.resetSession();
      this.disconnect();
    };
    signal?.addEventListener('abort', onAbort, { once: true });
    try {
      await this.connectAndJoin({ roomId: roomId || undefined });
      signal?.throwIfAborted();
      if (this.disposed || appliedSequence !== this.authSequence) {
        throw new YuzuError('internal', this.translate('controllerConnectionChanged'));
      }
      return this.state.getSnapshot().identity ?? authOk.identity;
    } finally {
      signal?.removeEventListener('abort', onAbort);
      if (signal?.aborted) await this.api.revokeSession(authOk.session_token, serverUrl);
    }
  }

  async loginAdmin(name: string, password: string): Promise<Identity> {
    const nickname = name.trim();
    if (!nickname || !password) {
      throw new YuzuError('bad_request', this.translate('controllerAdminCredentialsRequired'));
    }
    const roomId = this.joinedRoomId || this.store.source.getSnapshot().lastRoomId;
    const serverUrl = this.store.source.getSnapshot().serverUrl;
    this.disconnect();
    const client = this.ensureClient(serverUrl);

    try {
      await client.connect();
      if (client !== this.client || this.disposed) {
        throw new YuzuError('internal', this.translate('controllerConnectionChanged'));
      }
      const authOk = await client.authGuest(nickname, password);
      if (client !== this.client || this.disposed) {
        await this.api.revokeSession(authOk.session_token, serverUrl);
        throw new YuzuError('internal', this.translate('controllerConnectionChanged'));
      }
      if (!authOk.identity.roles.includes('room_admin')) {
        await this.api.revokeSession(authOk.session_token, serverUrl);
        throw new YuzuError('forbidden', this.translate('controllerAdminPasswordInvalid'));
      }
      this.store.actions.setNickname(nickname);
      this.store.actions.setAdminPassword(password);
      this.store.actions.setSessionToken(authOk.session_token);
      this.patchState({ identity: authOk.identity, errorMessage: '' });
      await this.loadCatalogs(authOk.session_token);
      if (client !== this.client || this.disposed) {
        throw new YuzuError('internal', this.translate('controllerConnectionChanged'));
      }
      await this.refreshRooms();
      if (client !== this.client || this.disposed) {
        throw new YuzuError('internal', this.translate('controllerConnectionChanged'));
      }
      if (roomId) await this.joinRoom(roomId);
      return authOk.identity;
    } catch (error) {
      if (client === this.client) this.disconnect();
      throw error;
    }
  }

  async logoutAdmin(): Promise<void> {
    await this.logout();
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

  async syncPlaylist(id: string): Promise<{ synced: number }> {
    return this.libraryApi.syncPlaylist(id);
  }

  async detachPlaylist(id: string): Promise<{ detached: string }> {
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
    if (!provider || rest.length === 0) throw new YuzuError('bad_request', this.translate('controllerInvalidTrackRef'));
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

  async listProviders(): Promise<ProviderInfo[]> {
    return this.libraryApi.providers();
  }

  async pruneCache(unusedDays: number): Promise<{ evicted: number; freed_bytes: number }> {
    return this.libraryApi.pruneCache(unusedDays);
  }

  async evictCache(trackRef: string): Promise<void> {
    await this.libraryApi.evictCache(trackRef);
  }

  async setCredential(providerId: string, payload: string): Promise<CredentialResult> {
    return this.libraryApi.setCredential(providerId, payload);
  }

  async qrLoginStart(providerId: string): Promise<QrLoginStartResult> {
    return this.libraryApi.qrLoginStart(providerId);
  }

  async qrLoginPoll(providerId: string, key: string): Promise<QrLoginPollResult> {
    return this.libraryApi.qrLoginPoll(providerId, key);
  }

  async playerCommand(id: string, op: PlayerCommandOp, value: number | boolean): Promise<PlayerCommandResult> {
    return this.libraryApi.playerCommand(id, op, value);
  }

  async issueExternalBindingCode(): Promise<ExternalBindingCode> {
    return this.libraryApi.issueExternalBindingCode();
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
    this.setPersonalPaused(!this.state.getSnapshot().personalPaused);
  }

  private setPersonalPaused(paused: boolean): void {
    if (paused) {
      this.renderer?.pausePersonal();
      this.nativeRenderer?.pausePersonal();
    } else if (this.state.getSnapshot().personalPaused) {
      this.renderer?.resumePersonal();
      this.nativeRenderer?.resumePersonal();
    } else {
      this.renderer?.resumeAfterGesture();
    }
    this.patchState({ personalPaused: paused, ...(paused ? {} : { autoplayBlocked: false }) });
  }

  private applyListeningSettings(): void {
    const settings = this.store.source.getSnapshot();
    if (this.audio) {
      this.audio.volume = settings.volume;
      this.audio.muted = settings.muted;
    }
    this.renderer?.setPlaybackOffsetMs(settings.playbackOffsetMs);
    this.setPersonalPaused(!settings.autoListen);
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
    this.nativeRenderer?.setVolume(clamped);
    if (this.audio) {
      this.audio.volume = clamped;
    }
  }

  setMuted(muted: boolean): void {
    this.store.actions.setMuted(muted);
    this.renderer?.setMuted(muted);
    this.nativeRenderer?.setMuted(muted);
    if (this.audio) {
      this.audio.muted = muted;
    }
  }

  setPlaybackOffsetMs(offsetMs: number): void {
    this.store.actions.setPlaybackOffsetMs(offsetMs);
    const offset = this.store.source.getSnapshot().playbackOffsetMs;
    this.renderer?.setPlaybackOffsetMs(offset);
    const playback = this.state.getSnapshot().playback;
    if (playback) {
      this.renderer?.render(playback, true);
      this.nativeRenderer?.render(playback, true);
    }
  }

  setAutoListen(enabled: boolean): void {
    this.store.actions.setAutoListen(enabled);
    this.setPersonalPaused(!enabled);
  }

  setShowMiniPlayer(enabled: boolean): void {
    this.store.actions.setShowMiniPlayer(enabled);
  }

  setOnJukeboxPage(active: boolean): void {
    const current = this.state.getSnapshot();
    if (current.isOnJukeboxPage === active) return;
    this.patchState(
      active
        ? { isOnJukeboxPage: true }
        : { isOnJukeboxPage: false, fullscreenPlayerOpen: false },
    );
  }

  setFullscreenPlayerOpen(open: boolean): void {
    this.patchState({ fullscreenPlayerOpen: open });
  }

  clearError(): void {
    this.patchState({ errorMessage: '' });
  }

  getDisplayPositionMs(): number {
    const state = this.state.getSnapshot();
    const playback = state.playback;
    if (!playback || !playback.current) return 0;
    const serverNow = this.client ? this.client.clock.serverNow() : Date.now();
    const raw = state.personalPaused
      ? (this.nativeRenderer
        ? this.nativeRenderer.getPositionMs()
        : this.audio
          ? this.audio.currentTime * 1000
          : shouldBePositionMs(playback, serverNow))
      : shouldBePositionMs(playback, serverNow);
    return Math.max(0, Math.min(playback.current.duration_ms || raw, raw));
  }

  getActiveLyricIndex(): number {
    const lyrics = this.state.getSnapshot().lyrics;
    if (lyrics.length === 0) return -1;
    return activeLineIndex(lyrics, this.getDisplayPositionMs());
  }

  async getTrackLyrics(trackRef: string): Promise<LyricsResponse> {
    const token = this.store.source.getSnapshot().sessionToken || undefined;
    return this.api.getLyrics(trackRef, token);
  }

  async searchLyrics(params: {
    q?: string;
    trackRef?: string;
    provider?: string;
    limit?: number;
  } = {}): Promise<LyricsSearchResponse> {
    return this.libraryApi.searchLyrics(params);
  }

  async bindLyrics(trackRef: string, matchedTrackRef: string, offsetMs = 0): Promise<LyricsResponse> {
    const res = await this.libraryApi.updateLyrics({
      track_ref: trackRef,
      mode: 'manual',
      matched_track_ref: matchedTrackRef,
      offset_ms: offsetMs,
    });
    this.syncUpdatedCurrentLyrics(trackRef, res);
    return res;
  }

  async setCustomLyrics(trackRef: string, lrc: string, tlrc = '', offsetMs = 0): Promise<LyricsResponse> {
    const res = await this.libraryApi.updateLyrics({
      track_ref: trackRef,
      mode: 'custom',
      lrc,
      ...(tlrc ? { tlrc } : {}),
      offset_ms: offsetMs,
    });
    this.syncUpdatedCurrentLyrics(trackRef, res);
    return res;
  }

  async markNoLyrics(trackRef: string): Promise<LyricsResponse> {
    const res = await this.libraryApi.updateLyrics({
      track_ref: trackRef,
      mode: 'none',
    });
    this.syncUpdatedCurrentLyrics(trackRef, res);
    return res;
  }

  async setLyricsOffset(trackRef: string, offsetMs: number): Promise<LyricsResponse> {
    const res = await this.libraryApi.updateLyrics({
      track_ref: trackRef,
      mode: 'offset',
      offset_ms: offsetMs,
    });
    this.syncUpdatedCurrentLyrics(trackRef, res);
    return res;
  }

  async resetLyrics(trackRef: string, rematch = false): Promise<LyricsResponse | null> {
    const res = await this.libraryApi.deleteLyrics(trackRef, rematch);
    if (this.state.getSnapshot().lyricsTrackRef === trackRef) {
      if (rematch && res) {
        this.syncUpdatedCurrentLyrics(trackRef, res);
      } else if (!rematch) {
        this.lyricsSequence += 1;
        this.patchState({ lyrics: [], lyricsMeta: null, lyricsRaw: null, lyricsLoading: false });
        this.nativeRenderer?.setLyrics(trackRef, []);
      }
    }
    return res;
  }

  async listLyricsMappings(params: {
    q?: string;
    mode?: string;
    limit?: number;
    offset?: number;
  } = {}): Promise<LyricsMappingsResponse> {
    return this.libraryApi.listLyricsMappings(params);
  }

  dispose(): void {
    if (this.disposed) return;
    this.disconnect();
    this.disposed = true;
    this.mediaPlaybackActionUnsub?.();
    this.mediaPlaybackActionUnsub = null;
    this.mediaPlaybackInterruptedUnsub?.();
    this.mediaPlaybackInterruptedUnsub = null;
    void this.mediaSession?.dispose().catch(() => {});
    this.mediaSession = null;
    for (const finish of this.hydrationWaiters) finish();
    this.clearMediaSession();
    this.audio = null;
  }

  private ensureClient(serverUrl: string): YuzuClient {
    if (this.client) return this.client;

    const wsUrl = `${deriveWsBase(serverUrl)}/ws/v1`;
    const client = new YuzuClient({ url: wsUrl });
    this.client = client;

    if (this.mediaSession) {
      this.nativeRenderer = new NativeAudioRenderer(
        this.mediaSession,
        client.clock,
        serverUrl,
        () => {
          const currentState = this.state.getSnapshot();
          const currentSettings = this.store.source.getSnapshot();
          return {
            roomName: currentState.currentRoomName || currentState.currentRoomId || 'Yuzu Jukebox',
            canControl: Boolean(currentState.capabilities.controller),
            volume: currentSettings.volume,
            muted: currentSettings.muted,
            playbackOffsetMs: currentSettings.playbackOffsetMs,
          };
        },
        undefined,
        () => {
          this.patchState({ errorMessage: this.translate('controllerAudioFailed') });
        },
        () => {
          this.recoverPlaybackAfterEnd();
        },
      );
    } else if (this.audio) {
      this.renderer = new AudioRenderer(
        this.audio,
        client.clock,
        serverUrl,
        undefined,
        () => {
          this.patchState({ autoplayBlocked: true });
        },
        () => {
          this.patchState({ errorMessage: this.translate('controllerAudioFailed') });
        },
      );
    }
    this.applyListeningSettings();

    if (this.syncTimer === null) {
      this.syncTimer = setInterval(() => {
        this.renderer?.tick();
        this.nativeRenderer?.tick();
        this.syncMediaSession();
      }, 500);
    }

    this.clientUnsubscribers = [
      client.onStatusChange((connStatus) => {
        // A socket reports online before auth completes, including after reconnects.
        this.patchState({ connStatus, identity: null });
        if (connStatus === 'reconnecting' || connStatus === 'offline') {
          this.pendingJoin?.snapshot.abort(new YuzuError('internal', this.translate('controllerJoinClosed')));
          this.queueSyncTask = null;
        }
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
      client.onBroadcast('lyrics.changed', (data: LyricsChanged) => {
        if (client !== this.client || this.disposed || this.pendingJoin || !this.joinedRoomId) return;
        const current = this.state.getSnapshot();
        if (!data?.track_ref || data.track_ref !== current.lyricsTrackRef) return;
        if (
          typeof data.updated_at === 'number' &&
          data.updated_at > 0 &&
          typeof current.lyricsMeta?.updated_at === 'number' &&
          data.updated_at <= current.lyricsMeta.updated_at
        ) {
          return;
        }
        this.fetchCurrentLyrics(data.track_ref, { preserveCurrent: true });
      }),
      client.onBroadcast('error', (data: { code?: string; message?: string }) => {
        if (client !== this.client || this.disposed) return;
        const error = new YuzuError(data?.code ?? 'internal', data?.message ?? this.translate('controllerProtocolError'));
        this.patchState({ errorMessage: this.formatError(error) });
        if (error.code === 'unauthorized') {
          this.expireSession(this.store.source.getSnapshot().sessionToken);
        } else if (error.code === 'queue_snapshot_failed') {
          const replica = this.pendingJoin?.snapshot.queueReplica ?? this.queueReplica;
          replica.markResyncRequired();
          if (!this.pendingJoin) this.patchState({ queueReady: false });
          this.requestQueueSync(client, this.pendingJoin?.roomId ?? this.joinedRoomId, replica);
        }
      }),
      client.onSessionReset(async () => {
        try {
          const roomId = this.joinedRoomId || this.state.getSnapshot().currentRoomId;
          this.joinedRoomId = '';
          this.roomTransportUsed = false;
          const authOk = await this.authenticate(client);
          if (client !== this.client || this.disposed) return;
          this.store.actions.setSessionToken(authOk.session_token);
          this.patchState({ identity: authOk.identity });
          if (roomId) await this.joinRoom(roomId);
        } catch (error) {
          if (client === this.client && !this.disposed) this.patchState({ errorMessage: this.formatError(error) });
          throw error;
        }
      }),
    ];

    return client;
  }

  private teardownClient(cancelJoins = true): void {
    if (cancelJoins) this.joinSequence += 1;
    this.roomTransportUsed = false;
    this.pendingJoin?.snapshot.abort(new YuzuError('internal', this.translate('controllerJoinClosed')));
    this.pendingJoin = null;
    this.queueSyncTask = null;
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
      } catch (error) {
        if (client === this.client && error instanceof YuzuError && error.code === 'unauthorized') {
          this.expireSession(settings.sessionToken);
        }
        throw error;
      }
    }
    return client.authGuest(settings.nickname, (adminPassword ?? settings.adminPassword) || undefined);
  }

  private expireSession(token: string): void {
    if (!token || this.disposed || token !== this.store.source.getSnapshot().sessionToken) return;
    this.store.actions.resetSession();
    this.store.actions.setAdminPassword('');
    this.disconnect();
    this.patchState({ rooms: [], providers: [], radioCatalog: [], errorMessage: this.translate('controllerSessionExpired') });
  }

  private async loadCatalogs(token: string): Promise<void> {
    const client = this.client;
    const serverUrl = this.store.source.getSnapshot().serverUrl;
    const [providers, radioCatalog] = await Promise.all([
      this.api.listProviders(token).catch(() => []),
      this.api.getRadioCatalog(token).catch(() => []),
    ]);
    if (client === this.client && !this.disposed && serverUrl === this.store.source.getSnapshot().serverUrl && token === this.store.source.getSnapshot().sessionToken) {
      this.patchState({ providers, radioCatalog });
    }
  }

  private handleRoomSnapshot(client: YuzuClient, snapshot: RoomSnapshot): void {
    if (client !== this.client || this.disposed || (!this.pendingJoin && !this.joinedRoomId)) return;
    const pending = this.pendingJoin;
    const replica = pending?.snapshot.queueReplica ?? this.queueReplica;
    try {
      if (pending) {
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
      if (!pending) this.patchState({ queueReady: false });
      this.requestQueueSync(client, roomId, replica);
    }
  }

  private requestQueueSync(client: YuzuClient, roomId: string, replica: QueueReplica): void {
    if (!roomId || this.queueSyncTask || client !== this.client || this.disposed) return;
    const task = client.request('queue.sync', { room_id: roomId });
    this.queueSyncTask = task;
    void task.catch((error: unknown) => {
      if (client !== this.client || this.queueSyncTask !== task) return;
      replica.markResyncRequired();
      this.patchState({ errorMessage: this.formatError(error), queueReady: false });
      this.pendingJoin?.snapshot.abort(error instanceof Error ? error : new Error(String(error)));
    }).finally(() => {
      if (this.queueSyncTask === task) this.queueSyncTask = null;
    });
  }

  private cancelPlaybackRecovery(): void {
    if (this.playbackRecoveryTimer !== null) {
      clearTimeout(this.playbackRecoveryTimer);
      this.playbackRecoveryTimer = null;
    }
    this.playbackRecoveryTask = null;
  }

  private recoverPlaybackAfterEnd(attempt = 0): void {
    const client = this.client;
    const roomId = this.joinedRoomId;
    if (!client || !roomId || this.disposed || this.playbackRecoveryTask) return;

    const retryDelaysMs = [600, 1_500, 3_000, 5_000];
    const scheduleRetry = (): void => {
      const delay = retryDelaysMs[attempt];
      if (delay !== undefined && this.playbackRecoveryTimer === null) {
        this.playbackRecoveryTimer = setTimeout(() => {
          this.playbackRecoveryTimer = null;
          this.recoverPlaybackAfterEnd(attempt + 1);
        }, delay);
      }
    };
    const token = this.store.source.getSnapshot().sessionToken || undefined;
    const task = this.api.getRoomPlayback(roomId, token)
      .then((playback) => {
        if (this.playbackRecoveryTask !== task || client !== this.client || roomId !== this.joinedRoomId || this.disposed) return;
        const current = this.state.getSnapshot().playback;
        if (current && playback.updated_at < current.updated_at) return;
        const unchanged = Boolean(
          current &&
          current.current?.entry_id === playback.current?.entry_id &&
          current.updated_at === playback.updated_at &&
          current.position_ms === playback.position_ms &&
          current.playing === playback.playing &&
          current.rate === playback.rate,
        );
        if (unchanged) {
          scheduleRetry();
          return;
        }
        this.handlePlaybackChanged(playback);
      })
      .catch(() => {
        if (this.playbackRecoveryTask === task && client === this.client && roomId === this.joinedRoomId && !this.disposed) {
          scheduleRetry();
        }
      })
      .finally(() => {
        if (this.playbackRecoveryTask === task) this.playbackRecoveryTask = null;
      });
    this.playbackRecoveryTask = task;
  }

  private handlePlaybackChanged(playback: Playback): void {
    this.cancelPlaybackRecovery();
    this.patchState({ playback });
    this.renderer?.render(playback);
    this.nativeRenderer?.render(playback);
    this.syncMediaSession();

    const trackRef = playback.current?.track_ref ?? '';
    if (!trackRef) {
      if (this.state.getSnapshot().lyricsTrackRef !== '') {
        this.lyricsSequence += 1;
        this.patchState({ lyrics: [], lyricsTrackRef: '', lyricsMeta: null, lyricsRaw: null, lyricsLoading: false });
      }
      return;
    }
    if (trackRef !== this.state.getSnapshot().lyricsTrackRef) {
      this.fetchCurrentLyrics(trackRef, { preserveCurrent: false });
    }
  }

  private syncUpdatedCurrentLyrics(trackRef: string, res: LyricsResponse): void {
    if (this.disposed || this.state.getSnapshot().lyricsTrackRef !== trackRef) return;
    this.lyricsSequence += 1;
    this.applyCurrentLyricsResponse(trackRef, res);
  }

  private applyCurrentLyricsResponse(trackRef: string, res: LyricsResponse): void {
    if (this.disposed || this.state.getSnapshot().lyricsTrackRef !== trackRef) return;
    const hasLrc = res.type !== 'none' && typeof res.lrc === 'string' && res.lrc.trim().length > 0;
    const lines = hasLrc ? parseLrc(res.lrc!, res.tlrc) : [];
    const lyricsRaw = hasLrc ? { lrc: res.lrc!, tlrc: res.tlrc ?? '' } : null;
    this.patchState({
      lyrics: lines,
      lyricsMeta: res.meta ?? null,
      lyricsRaw,
      lyricsLoading: false,
    });
    this.nativeRenderer?.setLyrics(trackRef, lines);
  }

  private fetchCurrentLyrics(trackRef: string, options: { preserveCurrent?: boolean } = {}): void {
    const seq = ++this.lyricsSequence;
    const preserve = Boolean(options.preserveCurrent);
    if (!preserve) {
      this.patchState({
        lyrics: [],
        lyricsTrackRef: trackRef,
        lyricsMeta: null,
        lyricsRaw: null,
        lyricsLoading: true,
      });
    }
    const token = this.store.source.getSnapshot().sessionToken || undefined;
    const clientAtRequest = this.client;
    void this.api
      .getLyrics(trackRef, token)
      .then((res) => {
        if (
          seq !== this.lyricsSequence ||
          clientAtRequest !== this.client ||
          this.disposed ||
          this.state.getSnapshot().lyricsTrackRef !== trackRef
        ) {
          return;
        }
        this.applyCurrentLyricsResponse(trackRef, res);
      })
      .catch(() => {
        if (
          seq !== this.lyricsSequence ||
          clientAtRequest !== this.client ||
          this.disposed ||
          this.state.getSnapshot().lyricsTrackRef !== trackRef
        ) {
          return;
        }
        if (preserve) {
          this.patchState({ lyricsLoading: false });
        } else {
          this.patchState({ lyrics: [], lyricsMeta: null, lyricsRaw: null, lyricsLoading: false });
          this.nativeRenderer?.setLyrics(trackRef, []);
        }
      });
  }

  private requireRoomClient(): YuzuClient {
    if (!this.client || this.client.status !== 'online' || !this.joinedRoomId) {
      throw new YuzuError('internal', this.translate('controllerNotInRoom'));
    }
    return this.client;
  }

  private patchState(partial: Partial<YuzuControllerState>): void {
    this.state.set((prev) => ({ ...prev, ...partial }));
    this.syncMediaSession();
  }

  private syncMediaSession(): void {
    if (this.disposed || this.mediaPlayback?.isAvailable() || typeof navigator === 'undefined' || !navigator.mediaSession) return;
    const session = navigator.mediaSession;
    const state = this.state.getSnapshot();
    const playback = state.playback;
    const track = playback?.current ?? null;
    if (track !== this.mediaTrack) {
      this.mediaTrack = track;
      session.metadata = track && typeof MediaMetadata !== 'undefined' ? new MediaMetadata({
        title: track.title,
        artist: track.artist,
        album: track.album,
        artwork: track.cover_url ? [{ src: resolveHttpUrl(state.serverUrl, track.cover_url) }] : [],
      }) : null;
    }
    session.playbackState = track ? playback?.playing && !state.personalPaused && !state.autoplayBlocked ? 'playing' : 'paused' : 'none';
    if (typeof session.setPositionState === 'function') {
      if (track && track.duration_ms > 0 && playback && playback.rate > 0) {
        session.setPositionState({ duration: track.duration_ms / 1000, playbackRate: playback.rate, position: this.getDisplayPositionMs() / 1000 });
      } else {
        session.setPositionState();
      }
    }
    const hasTrack = track !== null;
    const canSkip = hasTrack && Boolean(state.capabilities.controller);
    if (hasTrack !== this.mediaHasTrack || canSkip !== this.mediaCanSkip) {
      this.mediaHasTrack = hasTrack;
      this.mediaCanSkip = canSkip;
      this.setMediaHandler('play', hasTrack ? () => {
        const current = this.state.getSnapshot();
        if (current.personalPaused || current.autoplayBlocked) this.setPersonalPaused(false);
      } : null);
      this.setMediaHandler('pause', hasTrack ? () => {
        if (!this.state.getSnapshot().personalPaused) this.setPersonalPaused(true);
      } : null);
      this.setMediaHandler('nexttrack', canSkip ? () => {
        if (!this.state.getSnapshot().capabilities.controller) return;
        void this.skipRoom().catch((error: unknown) => this.patchState({ errorMessage: this.formatError(error) }));
      } : null);
    }
  }

  private setMediaHandler(action: MediaSessionAction, handler: MediaSessionActionHandler | null): void {
    const session = navigator.mediaSession;
    if (typeof session.setActionHandler !== 'function') return;
    try {
      session.setActionHandler(action, handler);
    } catch {
      // Some WebViews expose Media Session without implementing every action.
    }
  }

  private clearMediaSession(): void {
    if (typeof navigator === 'undefined' || !navigator.mediaSession) return;
    this.setMediaHandler('play', null);
    this.setMediaHandler('pause', null);
    this.setMediaHandler('nexttrack', null);
    navigator.mediaSession.metadata = null;
    navigator.mediaSession.playbackState = 'none';
    navigator.mediaSession.setPositionState?.();
    this.mediaTrack = null;
    this.mediaHasTrack = false;
    this.mediaCanSkip = false;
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
