import { createObservableSource, type MutableObservableSource, type ObservableSource } from '@orahako/sdk';
import { YuzuHttpApi } from './api/http';
import { DEFAULT_SERVER_URL, deriveWsBase, normalizeHttpBase } from './config';
import { activeLineIndex, parseLrc, type LyricLine } from './player/lyrics';
import { AudioRenderer } from './player/renderer';
import { shouldBePositionMs } from './player/drift';
import { YuzuClient, type ConnStatus } from './protocol/client';
import { QueueReplica } from './protocol/queue_protocol';
import type {
  Identity,
  Listener,
  Playback,
  QueueEntry,
  RadioCatalogItem,
  RadioState,
  RoomCapabilities,
  RoomSummary,
  SearchProvider,
  SearchTrackItem,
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
  }): Promise<void>;
  disconnect(): void;
  refreshRooms(): Promise<void>;
  joinRoom(roomId: string, password?: string): Promise<void>;
  leaveRoom(): Promise<void>;
  searchTracks(query: string, provider?: string): Promise<SearchTrackItem[]>;
  addTrack(trackRef: string): Promise<void>;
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
  private readonly queueReplica = new QueueReplica();
  private client: YuzuClient | null = null;
  private clientUnsubscribers: Array<() => void> = [];
  private audio: HTMLAudioElement | null = null;
  private renderer: AudioRenderer | null = null;
  private syncTimer: ReturnType<typeof setInterval> | null = null;
  private joinedRoomId = '';
  private joinedRoomPassword = '';
  private disposed = false;

  constructor(store: YuzuStoreHandle, api: YuzuHttpApi) {
    this.store = store;
    this.api = api;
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
    await this.refreshRooms();
    const settings = this.store.source.getSnapshot();
    if (settings.sessionToken || settings.lastRoomId) {
      await this.connectAndJoin({
        serverUrl: settings.serverUrl,
        nickname: settings.nickname,
        roomId: settings.lastRoomId || undefined,
      }).catch(() => {
        // Keep idle state if initial auto-reconnect fails.
      });
    }
  }

  async refreshRooms(): Promise<void> {
    if (this.disposed) return;
    const token = this.store.source.getSnapshot().sessionToken || undefined;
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
  }): Promise<void> {
    if (this.disposed) return;

    if (options?.serverUrl !== undefined) {
      const normalized = normalizeHttpBase(options.serverUrl);
      if (normalized !== this.store.source.getSnapshot().serverUrl) {
        this.store.actions.setServerUrl(normalized);
        this.store.actions.resetSession();
        this.teardownClient();
      }
    }
    if (options?.nickname !== undefined) {
      this.store.actions.setNickname(options.nickname);
    }

    const settings = this.store.source.getSnapshot();
    this.patchState({ serverUrl: settings.serverUrl, errorMessage: '' });

    const client = this.ensureClient(settings.serverUrl);
    await client.connect();

    const authOk = await this.authenticate(client);
    this.store.actions.setSessionToken(authOk.session_token);
    this.patchState({ identity: authOk.identity });

    await this.loadCatalogs(authOk.session_token);

    const targetRoomId = options?.roomId ?? settings.lastRoomId;
    if (targetRoomId) {
      await this.joinRoom(targetRoomId, options?.password);
    } else if (this.state.getSnapshot().rooms.length === 0) {
      await this.refreshRooms();
    }
  }

  disconnect(): void {
    this.joinedRoomId = '';
    this.joinedRoomPassword = '';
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

  async joinRoom(roomId: string, password?: string): Promise<void> {
    if (this.disposed) return;
    const client = this.client;
    if (!client || client.status !== 'online') {
      await this.connectAndJoin({ roomId, password });
      return;
    }

    this.queueReplica.beginJoin();
    this.joinedRoomId = roomId;
    this.joinedRoomPassword = password ?? '';
    this.store.actions.setLastRoomId(roomId);

    await client.request('room.join', {
      room_id: roomId,
      ...(password ? { password } : {}),
    });

    const rooms = this.state.getSnapshot().rooms;
    const matched = rooms.find((room) => room.id === roomId);
    this.patchState({
      currentRoomId: roomId,
      currentRoomName: matched?.name || roomId,
      errorMessage: '',
    });

    const token = this.store.source.getSnapshot().sessionToken || undefined;
    try {
      const capabilities = await this.api.getRoomCapabilities(roomId, token);
      this.patchState({ capabilities });
    } catch {
      this.patchState({ capabilities: {} });
    }
  }

  async leaveRoom(): Promise<void> {
    if (!this.client || !this.joinedRoomId) return;
    const roomId = this.joinedRoomId;
    this.joinedRoomId = '';
    this.joinedRoomPassword = '';
    try {
      await this.client.request('room.leave', { room_id: roomId });
    } catch {
      // Ignore leave errors when disconnecting.
    }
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

  async searchTracks(query: string, provider?: string): Promise<SearchTrackItem[]> {
    const trimmed = query.trim();
    if (!trimmed) return [];
    const token = this.store.source.getSnapshot().sessionToken || undefined;
    return this.api.searchTracks({ q: trimmed, provider, limit: 30 }, token);
  }

  async addTrack(trackRef: string): Promise<void> {
    const client = this.requireRoomClient();
    await client.request('queue.add', {
      room_id: this.joinedRoomId,
      track_ref: trackRef,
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
      client.onBroadcast('playback.changed', (playback: Playback) => {
        this.handlePlaybackChanged(playback);
      }),
      client.onBroadcast('queue.snapshot', (part) => {
        try {
          if (this.queueReplica.acceptSnapshot(part)) {
            const q = this.queueReplica.state;
            this.patchState({ queue: q.items, queueReady: q.ready });
          }
        } catch {
          this.queueReplica.markResyncRequired();
          if (this.joinedRoomId) {
            void client.request('queue.sync', { room_id: this.joinedRoomId }).catch(() => {});
          }
        }
      }),
      client.onBroadcast('queue.patch', (part) => {
        try {
          if (this.queueReplica.acceptPatch(part)) {
            const q = this.queueReplica.state;
            this.patchState({ queue: q.items, queueReady: q.ready });
          }
        } catch {
          this.queueReplica.markResyncRequired();
          if (this.joinedRoomId) {
            void client.request('queue.sync', { room_id: this.joinedRoomId }).catch(() => {});
          }
        }
      }),
      client.onBroadcast('listeners.changed', (payload: { listeners: Listener[] }) => {
        this.patchState({ listeners: payload.listeners ?? [] });
      }),
      client.onBroadcast('radio.changed', (payload: { radio: RadioState | null }) => {
        this.patchState({ radio: payload.radio ?? null });
      }),
      client.onSessionReset(async () => {
        const authOk = await this.authenticate(client);
        this.store.actions.setSessionToken(authOk.session_token);
        this.patchState({ identity: authOk.identity });
        if (this.joinedRoomId) {
          await this.joinRoom(this.joinedRoomId, this.joinedRoomPassword || undefined);
        }
      }),
    ];

    return client;
  }

  private teardownClient(): void {
    for (const unsub of this.clientUnsubscribers) {
      unsub();
    }
    this.clientUnsubscribers = [];
    if (this.client) {
      this.client.close();
      this.client = null;
    }
  }

  private async authenticate(client: YuzuClient) {
    const settings = this.store.source.getSnapshot();
    if (settings.sessionToken) {
      try {
        return await client.authToken(settings.sessionToken);
      } catch {
        this.store.actions.resetSession();
      }
    }
    return client.authGuest(settings.nickname);
  }

  private async loadCatalogs(token: string): Promise<void> {
    const [providers, radioCatalog] = await Promise.all([
      this.api.listProviders(token).catch(() => []),
      this.api.getRadioCatalog(token).catch(() => []),
    ]);
    this.patchState({ providers, radioCatalog });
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
