import assert from 'node:assert/strict';
import { describe, it, type TestContext } from 'node:test';
import {
  createObservableSource,
  type HttpRequest,
  type MediaPlaybackActionEvent,
  type MediaPlaybackSession,
  type MediaPlaybackSnapshot,
  type MediaPlaybackTrackSpec,
  type PluginHttpService,
  type PluginMediaPlaybackService,
  type PluginStorageService,
} from '@orahako/sdk';
import { YuzuController } from '../src/controller.ts';
import { YuzuHttpApi } from '../src/api/http.ts';
import type { TransportLike } from '../src/protocol/client.ts';
import type { AuthOk, Envelope, Playback } from '../src/protocol/types.ts';
import { yuzuStore } from '../src/store.ts';

type WireRequest = Envelope<{ session_token?: string; room_id?: string; client_time?: number }>;

function deferred<T>(): { promise: Promise<T>; resolve: (value: T) => void } {
  let resolve!: (value: T) => void;
  const promise = new Promise<T>((yes) => { resolve = yes; });
  return { promise, resolve };
}

class TestAudio extends EventTarget {
  src = '';
  currentTime = 0;
  readyState = 4;
  networkState = 1;
  seeking = false;
  ended = false;
  paused = true;
  volume = 1;
  muted = false;
  preload = '';
  playbackRate = 1;
  plays = 0;
  play(): Promise<void> { this.paused = false; this.plays += 1; return Promise.resolve(); }
  pause(): void { this.paused = true; }
  load(): void {}
  removeAttribute(name: string): void { if (name === 'src') this.src = ''; }
}

class TestMetadata {
  readonly title: string;
  readonly artist: string;
  readonly album: string;
  readonly artwork: MediaImage[];
  constructor(data: MediaMetadataInit) {
    this.title = data.title ?? '';
    this.artist = data.artist ?? '';
    this.album = data.album ?? '';
    this.artwork = data.artwork ?? [];
  }
}

function installGlobal(context: TestContext, name: string, value: unknown): void {
  const original = Object.getOwnPropertyDescriptor(globalThis, name);
  Object.defineProperty(globalThis, name, { configurable: true, writable: true, value });
  context.after(() => {
    if (original) Object.defineProperty(globalThis, name, original);
    else Reflect.deleteProperty(globalThis, name);
  });
}

function trackPlayback(roomId: string): Playback {
  return {
    current: { entry_id: roomId, track_ref: `p:${roomId}`, title: roomId, artist: 'Artist', duration_ms: 180_000, requested_by: 'listener', added_at: 1000, stream_url: '/stream', cover_url: '/cover.jpg' },
    position_ms: 10000, updated_at: Date.now(), playing: true, rate: 1,
  };
}

function fixture(context: TestContext, store = yuzuStore.create(), mediaPlayback?: PluginMediaPlaybackService) {
  const audio = new TestAudio();
  const handlers = new Map<MediaSessionAction, MediaSessionActionHandler | null>();
  const media = {
    metadata: null as TestMetadata | null,
    playbackState: 'none',
    position: undefined as MediaPositionState | undefined,
    setActionHandler(action: MediaSessionAction, handler: MediaSessionActionHandler | null) { handlers.set(action, handler); },
    setPositionState(position?: MediaPositionState) { this.position = position; },
  };
  installGlobal(context, 'Audio', class { constructor() { return audio; } });
  installGlobal(context, 'navigator', { mediaSession: media });
  installGlobal(context, 'MediaMetadata', TestMetadata);
  const requests: WireRequest[] = [];
  const sockets: TransportLike[] = [];
  const revocations: Array<{ url: string; token: string; transport: string }> = [];
  let receive: ((request: WireRequest, socket: TransportLike) => boolean) | undefined;
  let roomCapabilities = { controller: true };
  let httpStatus = 200;
  const reply = (socket: TransportLike, request: Envelope, data: unknown = {}): void => {
    socket.onmessage?.({ data: JSON.stringify({ type: `${request.type}.ok`, ref: request.ref, data }) });
  };
  const broadcast = (type: string, data: unknown, socket = sockets.at(-1)!): void => {
    socket.onmessage?.({ data: JSON.stringify({ type, data }) });
  };
  const snapshots = (roomId: string, socket = sockets.at(-1)!): void => {
    const playback = trackPlayback(roomId);
    broadcast('playback.changed', playback, socket);
    broadcast('queue.snapshot', { revision: 1, part: 0, items: [playback.current], done: true }, socket);
    broadcast('listeners.changed', { listeners: [{ id: roomId, name: roomId }] }, socket);
    broadcast('radio.changed', { radio: null }, socket);
  };
  installGlobal(context, 'WebSocket', class implements TransportLike {
    onmessage: TransportLike['onmessage'] = null;
    onopen: TransportLike['onopen'] = null;
    onclose: TransportLike['onclose'] = null;
    onerror: TransportLike['onerror'] = null;
    constructor() { sockets.push(this); queueMicrotask(() => this.onopen?.()); }
    close(): void { this.onclose?.(); }
    send(payload: string): void {
      // These requests are serialized by the controller running in this test.
      const request = JSON.parse(payload) as WireRequest;
      requests.push(request);
      queueMicrotask(() => {
        if (receive?.(request, this)) return;
        if (request.type === 'auth') {
          const token = request.data.session_token ?? 'session-token';
          reply(this, request, { session_token: token, identity: { id: 'user', name: 'User', kind: token === 'oidc-token' ? 'oidc' : 'guest', roles: ['listener'] } });
        } else if (request.type === 'room.join') {
          reply(this, request);
          snapshots(request.data.room_id!, this);
        } else if (request.type === 'ping') {
          reply(this, request, { client_time: request.data.client_time, server_time: Date.now() });
        } else {
          reply(this, request);
        }
      });
    }
  });
  let lyricsPayload: { type?: string; lrc?: string; tlrc?: string; meta?: Record<string, unknown> } = {};
  let customHttpHandler: ((request: HttpRequest) => Promise<{ status: number; data: unknown }> | null) | undefined;
  const http = { send: async (request: HttpRequest) => {
    if (request.method === 'DELETE' && request.url.endsWith('/api/v1/auth/session')) {
      revocations.push({ url: request.url, token: request.headers?.['authorization'] ?? '', transport: request.transport ?? '' });
    }
    const custom = customHttpHandler ? await customHttpHandler(request) : null;
    if (custom) {
      return { status: custom.status, headers: {}, url: request.url, text: async () => JSON.stringify(custom.data), arrayBuffer: async () => new ArrayBuffer(0) };
    }
    const data = httpStatus === 401 ? { code: 'unauthorized', message: 'expired' }
      : request.url.includes('/capabilities') ? roomCapabilities
      : request.url.includes('/lyrics') ? lyricsPayload : [];
    return { status: httpStatus, headers: {}, url: request.url, text: async () => JSON.stringify(data), arrayBuffer: async () => new ArrayBuffer(0) };
  } } as PluginHttpService;
  const api = new YuzuHttpApi(http, () => store.source.getSnapshot().serverUrl);
  const controller = new YuzuController(store, api, (key) => key, mediaPlayback);
  context.after(() => { controller.dispose(); store.dispose(); });
  return {
    audio, handlers, media, requests, sockets, store, api, controller, revocations, reply, broadcast, snapshots,
    intercept(handler: NonNullable<typeof receive>) { receive = handler; },
    setCapabilities(controller: boolean) { roomCapabilities = { controller }; },
    setHttpStatus(status: number) { httpStatus = status; },
    setLyricsPayload(next: { type?: string; lrc?: string; tlrc?: string; meta?: Record<string, unknown> }) { lyricsPayload = next; },
    setHttpHandler(handler: typeof customHttpHandler) { customHttpHandler = handler; },
  };
}

async function turn(): Promise<void> { await new Promise<void>((resolve) => setImmediate(resolve)); }

describe('controller lifecycle', () => {
  it('defaults to not auto-listening when entering a room without stored settings', async (context) => {
    const test = fixture(context);
    assert.equal(test.store.source.getSnapshot().autoListen, false);
    assert.equal(test.controller.state.getSnapshot().personalPaused, true);
    await test.controller.connectAndJoin({ roomId: 'room' });
    assert.equal(test.controller.state.getSnapshot().personalPaused, true);
    assert.equal(test.audio.paused, true);
    assert.equal(test.audio.plays, 0);
    assert.equal(test.media.playbackState, 'paused');
  });

  it('waits for authentication before exposing the identity on a reconnected socket', async (context) => {
    context.mock.timers.enable({ apis: ['setTimeout'] });
    const test = fixture(context);
    await test.controller.connectAndJoin();
    const identity = test.controller.state.getSnapshot().identity;
    assert.ok(identity);

    const auth = deferred<{ request: WireRequest; socket: TransportLike }>();
    test.intercept((request, socket) => {
      if (request.type !== 'auth') return false;
      auth.resolve({ request, socket });
      return true;
    });
    test.sockets[0]!.onclose?.();
    context.mock.timers.tick(1000);
    const { request, socket } = await auth.promise;
    const pending = test.controller.state.getSnapshot();
    assert.equal(pending.connStatus, 'online');
    assert.equal(pending.identity, null);

    test.reply(socket, request, { identity, session_token: 'renewed-token' });
    await turn();
    assert.deepEqual(test.controller.state.getSnapshot().identity, identity);
    assert.equal(test.store.source.getSnapshot().sessionToken, 'renewed-token');
  });

  it('applies hydrated autoListen=false before creating the playback renderer', async (context) => {
    const stored = deferred<string | null>();
    const area = { getItem: () => stored.promise, setItem: async () => {}, removeItem: async () => {} };
    const storage: PluginStorageService = { local: area, secure: area };
    const store = yuzuStore.create(storage);
    const test = fixture(context, store);
    const bootstrap = test.controller.bootstrap();
    stored.resolve(JSON.stringify({ version: 2, state: { autoListen: false, volume: 0.25, muted: true, sessionToken: 'saved-token', lastRoomId: 'room' } }));
    await bootstrap;
    assert.equal(test.controller.state.getSnapshot().personalPaused, true);
    assert.equal(test.audio.paused, true);
    assert.equal(test.audio.plays, 0);
    assert.equal(test.audio.volume, 0.25);
    assert.equal(test.audio.muted, true);
  });

  it('cancels hydration waiters on disconnect without opening a socket', async (context) => {
    const stored = deferred<string | null>();
    const area = { getItem: () => stored.promise, setItem: async () => {}, removeItem: async () => {} };
    const test = fixture(context, yuzuStore.create({ local: area, secure: area }));
    const connecting = test.controller.connectAndJoin({ roomId: 'room' });
    test.controller.disconnect();
    await connecting;
    stored.resolve(null);
    await turn();
    assert.equal(test.sockets.length, 0);
  });

  it('uses resolved artwork and idempotent local media controls with the paused audio position', async (context) => {
    context.mock.timers.enable({ apis: ['setInterval'] });
    const test = fixture(context);
    test.store.actions.setAutoListen(true);
    await test.controller.connectAndJoin({ serverUrl: 'https://music.example.org', roomId: 'room' });
    assert.equal(test.media.metadata?.artwork[0].src, 'https://music.example.org/cover.jpg');
    test.handlers.get('pause')?.({ action: 'pause' });
    test.audio.currentTime = 17.25;
    test.handlers.get('pause')?.({ action: 'pause' });
    assert.equal(test.controller.state.getSnapshot().personalPaused, true);
    assert.equal(test.controller.getDisplayPositionMs(), 17250);
    assert.equal(test.media.playbackState, 'paused');
    context.mock.timers.tick(500);
    assert.equal(test.media.position?.position, 17.25);
    test.handlers.get('play')?.({ action: 'play' });
    const plays = test.audio.plays;
    test.handlers.get('play')?.({ action: 'play' });
    assert.equal(test.audio.plays, plays);
    assert.equal(test.controller.state.getSnapshot().personalPaused, false);
    assert.equal(test.requests.some((request) => request.type === 'playback.pause' || request.type === 'playback.resume'), false);
    test.controller.dispose();
    assert.equal(test.media.metadata, null);
    assert.equal(test.handlers.get('play'), null);
    assert.equal(test.handlers.get('pause'), null);
    assert.equal(test.handlers.get('nexttrack'), null);
  });

  it('exposes nexttrack only with controller permission', async (context) => {
    const test = fixture(context);
    test.setCapabilities(false);
    await test.controller.connectAndJoin({ roomId: 'room' });
    assert.equal(test.handlers.get('nexttrack'), null);
    test.setCapabilities(true);
    await test.controller.joinRoom('room');
    test.handlers.get('nexttrack')?.({ action: 'nexttrack' });
    await turn();
    assert.equal(test.requests.filter((request) => request.type === 'playback.skip').length, 1);
  });

  it('leaves the old room before installing a new pending snapshot and ignores old broadcasts', async (context) => {
    const test = fixture(context);
    test.store.actions.setAutoListen(true);
    await test.controller.connectAndJoin({ roomId: 'old' });
    test.controller.togglePersonalPause();
    const oldMessage = test.sockets.at(-1)!.onmessage!;
    const nextJoin = deferred<{ request: Envelope; socket: TransportLike }>();
    const leaving = deferred<{ request: Envelope; socket: TransportLike }>();
    test.intercept((request, socket) => {
      if (request.type === 'room.leave') {
        leaving.resolve({ request, socket });
        return true;
      }
      if (request.type === 'room.join' && request.data.room_id === 'new') {
        nextJoin.resolve({ request, socket });
        return true;
      }
      return false;
    });
    const joining = test.controller.joinRoom('new');
    const held = await leaving.promise;
    test.snapshots('stale-old');
    assert.equal(test.controller.state.getSnapshot().playback, null);
    assert.deepEqual(test.controller.state.getSnapshot().queue, []);
    assert.equal(test.requests.some((request) => request.type === 'room.join' && request.data.room_id === 'new'), false);
    test.reply(held.socket, held.request);
    const next = await nextJoin.promise;
    oldMessage({ data: JSON.stringify({ type: 'playback.changed', data: trackPlayback('late-old') }) });
    oldMessage({ data: JSON.stringify({ type: 'queue.snapshot', data: { revision: 99, part: 0, items: [trackPlayback('late-old').current], done: true } }) });
    test.reply(next.socket, next.request);
    test.snapshots('new', next.socket);
    await joining;
    assert.equal(test.controller.state.getSnapshot().currentRoomId, 'new');
    assert.deepEqual(test.controller.state.getSnapshot().queue.map((entry) => entry.title), ['new']);
    assert.equal(test.controller.state.getSnapshot().personalPaused, true);
    assert.equal(test.audio.paused, true);
    assert.equal(test.sockets.length, 2);
  });

  it('cancels a superseded join even when all snapshots arrive before its response', async (context) => {
    const test = fixture(context);
    await test.controller.connectAndJoin({ roomId: 'old' });
    const received = deferred<void>();
    let held: { request: Envelope; socket: TransportLike } | undefined;
    test.intercept((request, socket) => {
      if (request.type !== 'room.join' || request.data.room_id !== 'pending') return false;
      held = { request, socket };
      test.snapshots('pending', socket);
      received.resolve();
      return true;
    });
    const pending = test.controller.joinRoom('pending');
    const rejected = assert.rejects(pending, /controllerJoinSuperseded/);
    await received.promise;
    const replacement = test.controller.joinRoom('replacement');
    await rejected;
    await replacement;
    test.reply(held!.socket, held!.request);
    assert.equal(test.controller.state.getSnapshot().currentRoomId, 'replacement');
    assert.deepEqual(test.controller.state.getSnapshot().queue.map((entry) => entry.title), ['replacement']);
  });

  it('requests a replacement snapshot after an unreferenced initial queue failure', async (context) => {
    const test = fixture(context);
    test.intercept((request, socket) => {
      if (request.type === 'room.join') {
        test.reply(socket, request);
        test.broadcast('playback.changed', trackPlayback('room'), socket);
        test.broadcast('listeners.changed', { listeners: [] }, socket);
        test.broadcast('radio.changed', { radio: null }, socket);
        test.broadcast('error', { code: 'queue_snapshot_failed', message: 'database busy' }, socket);
        return true;
      }
      if (request.type === 'queue.sync') {
        test.broadcast('queue.snapshot', { revision: 1, part: 0, items: [], done: true }, socket);
        test.reply(socket, request);
        return true;
      }
      return false;
    });
    await test.controller.connectAndJoin({ roomId: 'room' });
    assert.equal(test.controller.state.getSnapshot().queueReady, true);
    assert.equal(test.controller.state.getSnapshot().currentRoomId, 'room');
    assert.equal(test.requests.filter((request) => request.type === 'queue.sync').length, 1);
  });

  it('recovers unreferenced queue errors without overlapping queue.sync requests', async (context) => {
    const test = fixture(context);
    await test.controller.connectAndJoin({ roomId: 'room' });
    const syncing = deferred<{ request: Envelope; socket: TransportLike }>();
    test.intercept((request, socket) => {
      if (request.type !== 'queue.sync') return false;
      syncing.resolve({ request, socket });
      return true;
    });
    const gap = { base_revision: 99, revision: 100, part: 0, ops: [], done: true };
    test.broadcast('queue.patch', gap);
    const held = await syncing.promise;
    test.broadcast('error', { code: 'queue_snapshot_failed', message: 'database busy' });
    test.broadcast('queue.patch', gap);
    assert.equal(test.requests.filter((request) => request.type === 'queue.sync').length, 1);
    assert.match(test.controller.state.getSnapshot().errorMessage, /database busy/);
    test.broadcast('queue.snapshot', { revision: 100, part: 0, items: [trackPlayback('recovered').current], done: true });
    test.reply(held.socket, held.request);
    await turn();
    assert.equal(test.controller.state.getSnapshot().queueReady, true);
    assert.deepEqual(test.controller.state.getSnapshot().queue.map((entry) => entry.title), ['recovered']);
    test.broadcast('queue.patch', { ...gap, base_revision: 200, revision: 201 });
    await turn();
    assert.equal(test.requests.filter((request) => request.type === 'queue.sync').length, 2);
  });

  it('expires credentials on REST 401 and never silently reconnects as guest', async (context) => {
    const test = fixture(context);
    await test.controller.connectAndJoin({ roomId: 'room' });
    test.store.actions.setAdminPassword('saved-admin-password');
    test.setHttpStatus(401);
    await test.controller.refreshRooms();
    assert.equal(test.store.source.getSnapshot().sessionToken, '');
    assert.equal(test.store.source.getSnapshot().adminPassword, '');
    assert.equal(test.controller.state.getSnapshot().identity, null);
    assert.equal(test.controller.state.getSnapshot().errorMessage, 'controllerSessionExpired');
    assert.equal(test.requests.filter((request) => request.type === 'auth' && !request.data.session_token).length, 1);
  });

  it('rejects an expired WebSocket token without guest fallback', async (context) => {
    const test = fixture(context);
    test.store.actions.setSessionToken('expired-token');
    test.store.actions.setAdminPassword('saved-admin-password');
    test.intercept((request, socket) => {
      if (request.type !== 'auth' || !request.data.session_token) return false;
      socket.onmessage?.({ data: JSON.stringify({ type: 'error', ref: request.ref, data: { code: 'unauthorized', message: 'expired' } }) });
      return true;
    });
    await assert.rejects(test.controller.connectAndJoin({ roomId: 'room' }), /expired/);
    assert.equal(test.store.source.getSnapshot().sessionToken, '');
    assert.equal(test.store.source.getSnapshot().adminPassword, '');
    assert.equal(test.requests.some((request) => request.type === 'auth' && !request.data.session_token), false);
  });

  it('revokes the current token on admin logout and clears local credentials immediately', async (context) => {
    const test = fixture(context);
    await test.controller.connectAndJoin({ roomId: 'room' });
    test.store.actions.setAdminPassword('password');
    const logout = test.controller.logoutAdmin();
    assert.equal(test.store.source.getSnapshot().sessionToken, '');
    assert.equal(test.store.source.getSnapshot().adminPassword, '');
    await logout;
    assert.equal(test.revocations[0].token, 'Bearer session-token');
    assert.equal(test.revocations[0].transport, 'direct');
    assert.match(test.revocations[0].url, /\/api\/v1\/auth\/session$/);
    assert.equal(test.requests.filter((request) => request.type === 'auth' && !request.data.session_token).length, 1);
  });

  it('allows ordinary OIDC members to finish login without admin roles', async (context) => {
    const test = fixture(context);
    const auth: AuthOk = { session_token: 'oidc-token', identity: { id: 'member', name: 'Member', kind: 'oidc', roles: ['listener'] } };
    context.mock.method(test.api, 'oidcAuth', async () => auth);
    const identity = await test.controller.loginWithOidcTokens('id-token');
    assert.equal(identity.kind, 'oidc');
    assert.deepEqual(identity.roles, ['listener']);
    assert.equal(test.store.source.getSnapshot().sessionToken, 'oidc-token');
  });

  it('revokes late OIDC sessions after cancellation instead of storing them', async (context) => {
    const test = fixture(context);
    const response = deferred<AuthOk>();
    const abort = new AbortController();
    context.mock.method(test.api, 'oidcAuth', () => response.promise);
    const login = test.controller.loginWithOidcTokens('id-token', undefined, abort.signal);
    abort.abort();
    response.resolve({ session_token: 'late-token', identity: { id: 'member', name: 'Member', kind: 'oidc', roles: ['listener'] } });
    await assert.rejects(login, (error: unknown) => error instanceof DOMException && error.name === 'AbortError');
    assert.equal(test.store.source.getSnapshot().sessionToken, '');
    assert.equal(test.revocations[0].token, 'Bearer late-token');
    assert.equal(test.revocations[0].transport, 'direct');
  });
  it('rejects active and queued room joins on dispose without opening another transport', async (context) => {
    const test = fixture(context);
    await test.controller.connectAndJoin({ roomId: 'old' });
    const received = deferred<void>();
    test.intercept((request) => {
      if (request.type !== 'room.join' || request.data.room_id !== 'pending') return false;
      received.resolve();
      return true;
    });
    const active = test.controller.joinRoom('pending');
    const activeRejected = assert.rejects(active, /controllerJoinClosed|controllerJoinSuperseded/);
    await received.promise;
    const queued = test.controller.joinRoom('replacement');
    const queuedRejected = assert.rejects(queued, /controllerJoinSuperseded/);
    test.controller.dispose();
    await activeRejected;
    await queuedRejected;
    assert.equal(test.sockets.length, 2);
    assert.equal(test.controller.state.getSnapshot().currentRoomId, '');
    assert.equal(test.media.metadata, null);
  });

  it('keeps fullscreen open when jumping from off-page and resets it when leaving jukebox page', (context) => {
    const test = fixture(context);
    test.controller.setFullscreenPlayerOpen(true);
    test.controller.setOnJukeboxPage(true);
    assert.equal(test.controller.state.getSnapshot().fullscreenPlayerOpen, true);
    test.controller.setOnJukeboxPage(false);
    assert.equal(test.controller.state.getSnapshot().fullscreenPlayerOpen, false);
  });

  it('routes playback and system media controls to native mediaPlayback session when available', async (context) => {
    const state = createObservableSource<MediaPlaybackSnapshot>({
      status: 'idle', positionMs: 0, durationMs: 0, playbackRate: 1, volume: 1, muted: false, loop: false, updatedAtMs: 0,
    });
    const calls: Array<{ method: string; arg?: unknown }> = [];
    const actionListeners = new Set<(event: MediaPlaybackActionEvent) => void>();
    const interruptedListeners = new Set<() => void>();
    let active = false;
    const session: MediaPlaybackSession = {
      id: 'yuzu-jukebox',
      state,
      isActive: () => active,
      async setTrack(spec: MediaPlaybackTrackSpec) {
        active = true;
        calls.push({ method: 'setTrack', arg: spec });
        const next: MediaPlaybackSnapshot = {
          status: spec.playing === false ? 'paused' : 'playing',
          positionMs: spec.positionMs ?? 0,
          durationMs: spec.durationMs ?? 0,
          playbackRate: spec.playbackRate ?? 1,
          volume: spec.volume ?? 1,
          muted: spec.muted ?? false,
          loop: spec.loop ?? false,
          updatedAtMs: Date.now(),
          trackId: spec.trackId,
        };
        state.set(next);
        return next;
      },
      async setMetadata(patch) { calls.push({ method: 'setMetadata', arg: patch }); return state.getSnapshot(); },
      async play(positionMs) {
        calls.push({ method: 'play', arg: positionMs });
        const next = { ...state.getSnapshot(), status: 'playing' as const, updatedAtMs: Date.now(), ...(positionMs !== undefined ? { positionMs } : {}) };
        state.set(next);
        return next;
      },
      async pause() {
        calls.push({ method: 'pause' });
        const next = { ...state.getSnapshot(), status: 'paused' as const, positionMs: 14_500, updatedAtMs: Date.now() };
        state.set(next);
        return next;
      },
      async seekTo(positionMs) { calls.push({ method: 'seekTo', arg: positionMs }); return state.getSnapshot(); },
      async setVolume(opts) { calls.push({ method: 'setVolume', arg: opts }); return state.getSnapshot(); },
      async setPlaybackRate(rate) { calls.push({ method: 'setPlaybackRate', arg: rate }); return state.getSnapshot(); },
      async setLoop(loop) { calls.push({ method: 'setLoop', arg: loop }); return state.getSnapshot(); },
      async getState() { return state.getSnapshot(); },
      async stop() {
        active = false;
        calls.push({ method: 'stop' });
        const next: MediaPlaybackSnapshot = { status: 'idle', positionMs: 0, durationMs: 0, playbackRate: 1, volume: 1, muted: false, loop: false, updatedAtMs: 0 };
        state.set(next);
        return next;
      },
      onAction(listener) {
        actionListeners.add(listener);
        return () => { actionListeners.delete(listener); };
      },
      onInterrupted(listener) {
        interruptedListeners.add(listener);
        return () => { interruptedListeners.delete(listener); };
      },
      async dispose() {
        calls.push({ method: 'dispose' });
        await session.stop();
      },
    };
    const nativeMedia: PluginMediaPlaybackService = {
      state,
      isAvailable: () => true,
      createSession: (opts) => {
        calls.push({ method: 'createSession', arg: opts });
        return session;
      },
    };

    const test = fixture(context, yuzuStore.create(), nativeMedia);
    test.setLyricsPayload({ lrc: '[00:10.00]Hello world', tlrc: '[00:10.00]你好世界' });
    await test.controller.connectAndJoin({ serverUrl: 'https://music.example.org', roomId: 'room' });
    await turn();

    // Default autoListen=false: silent, no native stream/notification started yet, and HTMLAudio unused.
    assert.equal(calls[0]?.method, 'createSession');
    assert.equal(test.controller.state.getSnapshot().personalPaused, true);
    assert.equal(calls.filter((c) => c.method !== 'createSession').length, 0);
    assert.equal(test.audio.plays, 0);

    // Resuming starts native playback with resolved URLs, controller actions, and cached lyricInfo extra.
    test.controller.togglePersonalPause();
    await turn();
    assert.equal(test.controller.state.getSnapshot().personalPaused, false);
    const setTrackCall = calls.find((c) => c.method === 'setTrack')?.arg as MediaPlaybackTrackSpec | undefined;
    assert.equal(setTrackCall?.url, 'https://music.example.org/stream');
    assert.equal(setTrackCall?.artworkUrl, 'https://music.example.org/cover.jpg');
    assert.equal(setTrackCall?.playing, true);
    assert.equal(setTrackCall?.canNext, true);
    assert.equal(setTrackCall?.canSeek, false);
    const initialLyricInfo = JSON.parse(setTrackCall?.extras?.lyricInfo ?? '{}') as Record<string, unknown>;
    assert.equal(initialLyricInfo.songName, 'room');
    assert.equal(initialLyricInfo.artist, 'Artist');
    assert.equal(initialLyricInfo.songId, 'p:room');
    assert.equal(initialLyricInfo.lyricType, 0);
    assert.equal(initialLyricInfo.noLyric, false);
    assert.equal(initialLyricInfo.lyric, '[00:10.000]Hello world');
    assert.equal(initialLyricInfo.translationLyric, '[00:10.000]你好世界');
    assert.equal(test.audio.plays, 0);

    // Track change while playing syncs newly fetched lyrics via setMetadata extras.
    test.setLyricsPayload({ lrc: '[00:05.50]Next track line' });
    test.broadcast('playback.changed', {
      current: { entry_id: 'entry-2', track_ref: 'p:next', title: 'Next Track', artist: 'Singer B', duration_ms: 120_000, requested_by: 'listener', added_at: 2000, stream_url: '/next', cover_url: '/next.jpg' },
      position_ms: 1000,
      updated_at: Date.now(),
      playing: true,
      rate: 1,
    });
    await turn();
    await turn();
    const metadataCall = calls.filter((c) => c.method === 'setMetadata').at(-1)?.arg as { extras?: Record<string, string | null> } | undefined;
    const updatedLyricInfo = JSON.parse(metadataCall?.extras?.lyricInfo ?? '{}') as Record<string, unknown>;
    assert.equal(updatedLyricInfo.songName, 'Next Track');
    assert.equal(updatedLyricInfo.lyric, '[00:05.500]Next track line');
    assert.equal(updatedLyricInfo.translationLyric, undefined);

    // Same-track room seek immediately calls seekTo on the native session even without polling.
    const seeksBefore = calls.filter((c) => c.method === 'seekTo').length;
    test.broadcast('playback.changed', {
      current: { entry_id: 'entry-2', track_ref: 'p:next', title: 'Next Track', artist: 'Singer B', duration_ms: 120_000, requested_by: 'listener', added_at: 2000, stream_url: '/next', cover_url: '/next.jpg' },
      position_ms: 45_000,
      updated_at: Date.now(),
      playing: true,
      rate: 1,
    });
    await turn();
    const seeksAfter = calls.filter((c) => c.method === 'seekTo');
    assert.equal(seeksAfter.length, seeksBefore + 1);
    assert.ok(Math.abs((seeksAfter.at(-1)?.arg as number) - 45_000) < 500);

    // Native lockscreen/notification actions update controller and room controls.
    // System media seek is intentionally ignored to prevent accidental global room seeks.
    for (const fn of actionListeners) fn({ action: 'pause' });
    await turn();
    assert.equal(test.controller.state.getSnapshot().personalPaused, true);
    assert.equal(test.controller.getDisplayPositionMs(), 14_500);

    for (const fn of actionListeners) fn({ action: 'next' });
    for (const fn of actionListeners) fn({ action: 'seek', positionMs: 32_000 });
    await turn();
    assert.equal(test.requests.filter((r) => r.type === 'playback.skip').length, 1);
    assert.equal(test.requests.filter((r) => r.type === 'playback.seek').length, 0);

    // Interruption by another plugin transitions local playback to paused without reclaiming audio.
    test.controller.togglePersonalPause();
    await turn();
    assert.equal(test.controller.state.getSnapshot().personalPaused, false);

    test.controller.setPlaybackOffsetMs(200);
    assert.equal(test.store.source.getSnapshot().playbackOffsetMs, 200);
    const calibrationSeek = calls.filter((call) => call.method === 'seekTo').at(-1);
    assert.equal(calibrationSeek?.method, 'seekTo');
    assert.equal(typeof calibrationSeek.arg, 'number');

    // A missed next-track broadcast is recovered from REST when native playback ends.
    const recovered = trackPlayback('recovered');
    context.mock.method(test.api, 'getRoomPlayback', async () => recovered);
    state.set({ ...state.getSnapshot(), status: 'ended' });
    await turn();
    assert.equal(test.controller.state.getSnapshot().playback?.current?.title, 'recovered');
    assert.equal((calls.filter((call) => call.method === 'setTrack').at(-1)?.arg as MediaPlaybackTrackSpec).trackId, 'p:recovered');

    // If a WS playback.changed arrives while REST recovery is in flight, no retry timer is scheduled.
    let resolveInFlight: ((value: Playback) => void) | undefined;
    let recoveryCalls = 0;
    context.mock.method(test.api, 'getRoomPlayback', () => {
      recoveryCalls += 1;
      return new Promise<Playback>((resolve) => { resolveInFlight = resolve; });
    });
    const wsNext = trackPlayback('ws-arrived-first');
    state.set({ ...state.getSnapshot(), status: 'playing' });
    state.set({ ...state.getSnapshot(), status: 'ended' });
    assert.equal(recoveryCalls, 1);
    test.broadcast('playback.changed', wsNext);
    resolveInFlight?.(wsNext);
    await turn();
    await new Promise((resolve) => setTimeout(resolve, 700));
    assert.equal(recoveryCalls, 1);

    for (const fn of interruptedListeners) fn();
    assert.equal(test.controller.state.getSnapshot().personalPaused, true);

    test.controller.dispose();
    assert.equal(calls.some((c) => c.method === 'dispose'), true);
    assert.equal(actionListeners.size, 0);
    assert.equal(interruptedListeners.size, 0);
  });

  it('tracks lyrics metadata, refreshes on WS lyrics.changed, and applies local mutations immediately', async (context) => {
    const test = fixture(context);
    let lyricsGetCalls = 0;
    let nextGetResponse: Record<string, unknown> = {
      type: 'lrc',
      lrc: '[00:01.00]Auto line',
      meta: {
        source: 'auto',
        editable: true,
        offset_ms: 0,
        matched_track_ref: 'ncm:100',
        matched_provider: 'ncm',
        matched_title: 'Auto Song',
        suggested_query: 'Auto Song',
        updated_at: 1000,
      },
    };
    const pendingSecondGet = deferred<{ status: number; data: unknown }>();
    let holdNextGet = false;

    test.setHttpHandler((request) => {
      const parsed = new URL(request.url);
      if (parsed.pathname === '/api/v1/lyrics' && request.method === 'GET') {
        lyricsGetCalls += 1;
        if (holdNextGet) {
          holdNextGet = false;
          return pendingSecondGet.promise;
        }
        return Promise.resolve({ status: 200, data: nextGetResponse });
      }
      if (parsed.pathname === '/api/v1/lyrics' && request.method === 'PUT') {
        const body = JSON.parse(String(request.body)) as { mode: string; offset_ms?: number; matched_track_ref?: string };
        if (body.mode === 'offset') {
          return Promise.resolve({
            status: 200,
            data: {
              type: 'lrc',
              lrc: '[00:01.50]Shifted line',
              meta: { source: 'manual', editable: true, offset_ms: body.offset_ms ?? 0, matched_track_ref: 'ncm:200', updated_at: 2000 },
            },
          });
        }
        if (body.mode === 'none') {
          return Promise.resolve({
            status: 200,
            data: { type: 'none', lrc: '', meta: { source: 'none', editable: true, offset_ms: 0, updated_at: 3000 } },
          });
        }
        return Promise.resolve({
          status: 200,
          data: {
            type: 'lrc',
            lrc: '[00:02.00]Manual line',
            meta: { source: 'manual', editable: true, offset_ms: 0, matched_track_ref: body.matched_track_ref, updated_at: 1500 },
          },
        });
      }
      if (parsed.pathname === '/api/v1/lyrics' && request.method === 'DELETE') {
        return Promise.resolve({
          status: 200,
          data: { type: 'none', lrc: '', meta: { source: 'unmatched', editable: true, offset_ms: 0, updated_at: 4000 } },
        });
      }
      return null;
    });

    await test.controller.connectAndJoin({ roomId: 'room' });
    await turn();

    // Initial auto-matched lyrics populated with meta and raw text.
    const initial = test.controller.state.getSnapshot();
    assert.equal(initial.lyricsTrackRef, 'p:room');
    assert.equal(initial.lyricsLoading, false);
    assert.equal(initial.lyricsMeta?.source, 'auto');
    assert.equal(initial.lyricsMeta?.editable, true);
    assert.equal(initial.lyrics[0]?.text, 'Auto line');
    assert.equal(initial.lyricsRaw?.lrc, '[00:01.00]Auto line');
    assert.equal(lyricsGetCalls, 1);

    // Non-matching track_ref or stale updated_at lyrics.changed does not refetch.
    test.broadcast('lyrics.changed', { track_ref: 'p:other', updated_at: 5000 });
    test.broadcast('lyrics.changed', { track_ref: 'p:room', updated_at: 1000 });
    await turn();
    assert.equal(lyricsGetCalls, 1);

    // Newer lyrics.changed refetches without clearing current lyrics while in flight.
    holdNextGet = true;
    test.broadcast('lyrics.changed', { track_ref: 'p:room', updated_at: 1200 });
    assert.equal(lyricsGetCalls, 2);
    assert.equal(test.controller.state.getSnapshot().lyrics[0]?.text, 'Auto line');

    // A local bindLyrics completes while the earlier GET is still in flight; the stale GET must be ignored.
    await test.controller.bindLyrics('p:room', 'ncm:200', 0);
    assert.equal(test.controller.state.getSnapshot().lyrics[0]?.text, 'Manual line');
    assert.equal(test.controller.state.getSnapshot().lyricsMeta?.source, 'manual');

    pendingSecondGet.resolve({
      status: 200,
      data: { type: 'lrc', lrc: '[00:00.50]Stale response', meta: { source: 'auto', editable: true, offset_ms: 0, updated_at: 1200 } },
    });
    await turn();
    assert.equal(test.controller.state.getSnapshot().lyrics[0]?.text, 'Manual line');

    // Adjusting offset immediately updates current lines and metadata; matching WS echo is skipped.
    await test.controller.setLyricsOffset('p:room', 500);
    assert.equal(test.controller.state.getSnapshot().lyrics[0]?.timeMs, 1500);
    assert.equal(test.controller.state.getSnapshot().lyricsMeta?.offset_ms, 500);
    test.broadcast('lyrics.changed', { track_ref: 'p:room', updated_at: 2000 });
    await turn();
    assert.equal(lyricsGetCalls, 2);

    // Marking no lyrics clears parsed lines and raw text while preserving meta.source='none'.
    await test.controller.markNoLyrics('p:room');
    assert.deepEqual(test.controller.state.getSnapshot().lyrics, []);
    assert.equal(test.controller.state.getSnapshot().lyricsRaw, null);
    assert.equal(test.controller.state.getSnapshot().lyricsMeta?.source, 'none');

    // Rematch returning unmatched updates meta to unmatched.
    await test.controller.resetLyrics('p:room', true);
    assert.equal(test.controller.state.getSnapshot().lyricsMeta?.source, 'unmatched');

    // Another user updating lyrics triggers silent refetch and replaces lyrics.
    nextGetResponse = {
      type: 'lrc',
      lrc: '[00:03.00]Peer updated',
      meta: { source: 'custom', editable: true, offset_ms: 0, updated_at: 5000 },
    };
    test.broadcast('lyrics.changed', { track_ref: 'p:room', updated_at: 5000 });
    await turn();
    assert.equal(lyricsGetCalls, 3);
    assert.equal(test.controller.state.getSnapshot().lyrics[0]?.text, 'Peer updated');
    assert.equal(test.controller.state.getSnapshot().lyricsMeta?.source, 'custom');
  });
});
