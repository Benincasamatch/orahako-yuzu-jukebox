import assert from 'node:assert/strict';
import { describe, it } from 'node:test';
import type { PluginKeyValueStorage, PluginStorageService } from '@orahako/sdk';
import { DEFAULT_SERVER_URL, roomCredentialKey } from '../src/config.ts';
import { yuzuStore, type YuzuStoreHandle } from '../src/store.ts';

const OTHER_SERVER = 'https://other.example.test';

function createStorage(initial?: string): {
  service: PluginStorageService;
  secure: Map<string, string>;
  local: Map<string, string>;
  written: Promise<void>;
} {
  const secure = new Map<string, string>();
  const local = new Map<string, string>();
  if (initial !== undefined) secure.set('settings', initial);
  let finishWrite!: () => void;
  const written = new Promise<void>((resolve) => { finishWrite = resolve; });
  const backend = (values: Map<string, string>): PluginKeyValueStorage => ({
    async getItem(key) { return values.get(key) ?? null; },
    async setItem(key, value) { values.set(key, value); finishWrite(); },
    async removeItem(key) { values.delete(key); },
  });
  return { service: { secure: backend(secure), local: backend(local) }, secure, local, written };
}

async function hydrate(store: YuzuStoreHandle): Promise<void> {
  if (store.hydrated.getSnapshot()) return;
  let resolve!: () => void;
  const promise = new Promise<void>((finish) => { resolve = finish; });
  const unsubscribe = store.hydrated.subscribe(() => {
    if (!store.hydrated.getSnapshot()) return;
    unsubscribe();
    resolve();
  });
  await promise;
}

describe('secure plugin persistence', () => {
  it('restores old settings without draft and room credential fields', async () => {
    const storage = createStorage(JSON.stringify({
      version: 1,
      state: {
        serverUrl: DEFAULT_SERVER_URL,
        nickname: 'Existing listener',
        sessionToken: 'existing-token',
        adminPassword: 'existing-admin-password',
        lastRoomId: 'protected-room',
      },
    }));
    const store = yuzuStore.create(storage.service);
    try {
      await hydrate(store);
      const settings = store.source.getSnapshot();
      assert.equal(settings.nickname, 'Existing listener');
      assert.equal(settings.sessionToken, 'existing-token');
      assert.equal(settings.adminPassword, 'existing-admin-password');
      assert.equal(settings.lastRoomId, 'protected-room');
      assert.equal(settings.autoListen, false);
      assert.equal(settings.playbackOffsetMs, 0);
      assert.deepEqual(settings.formDrafts, {});
      assert.deepEqual(settings.roomPasswords, {});
    } finally {
      store.dispose();
    }
  });

  it('restores exact unfinished drafts and credentials without committing draft connection settings', async () => {
    const storage = createStorage();
    const store = yuzuStore.create(storage.service);
    await hydrate(store);
    const passwordKey = `connection.password.${roomCredentialKey(DEFAULT_SERVER_URL, 'private')}`;
    store.actions.setFormDraft('connection.serverUrl', ' https://custom.example/path/ ');
    store.actions.setFormDraft('connection.nickname', '  Unfinished nickname  ');
    store.actions.setFormDraft(passwordKey, ' unfinished password ');
    store.actions.setFormDraft('admin.room.description', 'Line one\nLine two');
    store.actions.setFormDraft('library.playlist.name', '');
    store.actions.setNickname('Saved listener');
    store.actions.setAdminPassword('saved-admin-password');
    store.actions.setRoomPassword(DEFAULT_SERVER_URL, 'private', 'successful-room-password');
    store.dispose();
    await storage.written;

    const restored = yuzuStore.create(storage.service);
    try {
      await hydrate(restored);
      const settings = restored.source.getSnapshot();
      assert.equal(settings.serverUrl, DEFAULT_SERVER_URL);
      assert.equal(settings.nickname, 'Saved listener');
      assert.equal(settings.adminPassword, 'saved-admin-password');
      assert.deepEqual(settings.formDrafts, {
        'connection.serverUrl': ' https://custom.example/path/ ',
        'connection.nickname': '  Unfinished nickname  ',
        'admin.room.description': 'Line one\nLine two',
        'library.playlist.name': '',
      });
      assert.equal(settings.roomPasswords[roomCredentialKey(DEFAULT_SERVER_URL, 'private')], 'successful-room-password');
      assert.equal(storage.local.size, 0);
    } finally {
      restored.dispose();
    }
  });

  it('persists local playback calibration and clamps invalid values', async () => {
    const storage = createStorage();
    const store = yuzuStore.create(storage.service);
    await hydrate(store);
    store.actions.setPlaybackOffsetMs(275);
    store.dispose();
    await storage.written;

    const restored = yuzuStore.create(storage.service);
    try {
      await hydrate(restored);
      assert.equal(restored.source.getSnapshot().playbackOffsetMs, 275);
      restored.actions.setPlaybackOffsetMs(5000);
      assert.equal(restored.source.getSnapshot().playbackOffsetMs, 2000);
      restored.actions.setPlaybackOffsetMs(-5000);
      assert.equal(restored.source.getSnapshot().playbackOffsetMs, -2000);
      restored.actions.setPlaybackOffsetMs(Number.NaN);
      assert.equal(restored.source.getSnapshot().playbackOffsetMs, 0);
    } finally {
      restored.dispose();
    }
  });

  it('isolates matching room ids across servers and clears only the explicitly selected room password', () => {
    const store = yuzuStore.create();
    try {
      const otherServer = OTHER_SERVER;
      store.actions.setRoomPassword(` ${DEFAULT_SERVER_URL}/ `, 'same-id', 'first-secret');
      store.actions.setRoomPassword(otherServer, 'same-id', 'second-secret');
      store.actions.setRoomPassword(DEFAULT_SERVER_URL, 'other-id', 'third-secret');
      store.actions.setRoomPassword(DEFAULT_SERVER_URL, 'same-id', '');
      const passwords = store.source.getSnapshot().roomPasswords;
      assert.equal(passwords[roomCredentialKey(DEFAULT_SERVER_URL, 'same-id')], '');
      assert.equal(passwords[roomCredentialKey(otherServer, 'same-id')], 'second-secret');
      assert.equal(passwords[roomCredentialKey(DEFAULT_SERVER_URL, 'other-id')], 'third-secret');
    } finally {
      store.dispose();
    }
  });

  it('preserves a same-server session but never carries its token or room to a different server', () => {
    const store = yuzuStore.create();
    try {
      store.actions.setSessionToken('first-token');
      store.actions.setAdminPassword('first-admin-password');
      store.actions.setLastRoomId('first-room');
      store.actions.setRoomPassword(DEFAULT_SERVER_URL, 'first-room', 'first-room-password');
      store.actions.setServerUrl(` ${DEFAULT_SERVER_URL}/ `);
      assert.equal(store.source.getSnapshot().sessionToken, 'first-token');
      assert.equal(store.source.getSnapshot().lastRoomId, 'first-room');
      store.actions.setServerUrl(OTHER_SERVER);
      const settings = store.source.getSnapshot();
      assert.equal(settings.sessionToken, '');
      assert.equal(settings.adminPassword, '');
      assert.equal(settings.lastRoomId, '');
      assert.equal(settings.roomPasswords[roomCredentialKey(DEFAULT_SERVER_URL, 'first-room')], 'first-room-password');
    } finally {
      store.dispose();
    }
  });

  it('migrates v2 settings and fills the shell layout defaults', async () => {
    const storage = createStorage(JSON.stringify({
      version: 2,
      state: {
        serverUrl: DEFAULT_SERVER_URL,
        nickname: 'v2 listener',
        sessionToken: 'v2-token',
        lastRoomId: 'v2-room',
        formDrafts: {},
        roomPasswords: {},
        autoListen: false,
        showMiniPlayer: false,
        volume: 0.5,
        muted: true,
      },
    }));
    const store = yuzuStore.create(storage.service);
    try {
      await hydrate(store);
      const settings = store.source.getSnapshot();
      assert.equal(settings.nickname, 'v2 listener');
      assert.equal(settings.sessionToken, 'v2-token');
      assert.equal(settings.lastRoomId, 'v2-room');
      assert.equal(settings.autoListen, false);
      assert.equal(settings.volume, 0.5);
      assert.equal(settings.searchProvider, '');
      assert.equal(settings.railWidth, 288);
      assert.equal(settings.panelWidth, 360);
    } finally {
      store.dispose();
    }
  });

  it('clamps out-of-range and non-numeric persisted widths', async () => {
    const storage = createStorage(JSON.stringify({
      version: 2,
      state: { railWidth: 9999, panelWidth: 'abc' },
    }));
    const store = yuzuStore.create(storage.service);
    try {
      await hydrate(store);
      const settings = store.source.getSnapshot();
      assert.equal(settings.railWidth, 420);
      assert.equal(settings.panelWidth, 360);
    } finally {
      store.dispose();
    }
    const negative = createStorage(JSON.stringify({ version: 2, state: { railWidth: -40, panelWidth: 10_000 } }));
    const widened = yuzuStore.create(negative.service);
    try {
      await hydrate(widened);
      assert.equal(widened.source.getSnapshot().railWidth, 200);
      assert.equal(widened.source.getSnapshot().panelWidth, 480);
    } finally {
      widened.dispose();
    }
  });

  it('round-trips the search provider and clamped panel widths', async () => {
    const storage = createStorage();
    const store = yuzuStore.create(storage.service);
    await hydrate(store);
    store.actions.setSearchProvider('  netease  ');
    store.actions.setRailWidth(1000);
    store.actions.setPanelWidth(301.6);
    store.dispose();
    await storage.written;

    const restored = yuzuStore.create(storage.service);
    try {
      await hydrate(restored);
      const settings = restored.source.getSnapshot();
      assert.equal(settings.searchProvider, 'netease');
      assert.equal(settings.railWidth, 420);
      assert.equal(settings.panelWidth, 302);
      restored.actions.setSearchProvider('x'.repeat(200));
      assert.equal(restored.source.getSnapshot().searchProvider.length, 64);
      restored.actions.setPanelWidth(Number.NaN);
      assert.equal(restored.source.getSnapshot().panelWidth, 360);
    } finally {
      restored.dispose();
    }
  });

  it('removes legacy password drafts and nested credentials while retaining successful room passwords', async () => {
    const storage = createStorage(JSON.stringify({ version: 1, state: {
      formDrafts: {
        'login:password': 'admin-secret',
        'connection.password.room': 'temporary-password',
        'admin.room': JSON.stringify({ name: 'Room', guestPassword: 'guest-secret', policy: { queue_limits: { member: 5 } }, nested: { api_key: 'key-secret', label: 'Keep' } }),
        'connection.nickname': 'Draft name',
      },
      roomPasswords: { room: 'confirmed-password' },
    } }));
    const store = yuzuStore.create(storage.service);
    try {
      await hydrate(store);
      assert.deepEqual(store.source.getSnapshot().formDrafts, {
        'admin.room': JSON.stringify({ name: 'Room', policy: { queue_limits: { member: 5 } }, nested: { label: 'Keep' } }),
        'connection.nickname': 'Draft name',
      });
      assert.equal(store.source.getSnapshot().roomPasswords.room, 'confirmed-password');
      store.actions.setFormDraft('admin.room', JSON.stringify({ name: 'New', password: 'secret' }));
      assert.equal(store.source.getSnapshot().formDrafts['admin.room'], JSON.stringify({ name: 'New' }));
      store.actions.clearFormDraft('admin.room');
      assert.equal(Object.hasOwn(store.source.getSnapshot().formDrafts, 'admin.room'), false);
    } finally {
      store.dispose();
    }
  });

  it('remembers non-default custom server URLs across reloads and allows removing them', async () => {
    const storage = createStorage(JSON.stringify({
      version: 2,
      state: {
        serverUrl: 'https://legacy.example.com:8443/',
        customServers: [DEFAULT_SERVER_URL, 'not a valid url://', 'https://first.example.test/'],
      },
    }));
    const store = yuzuStore.create(storage.service);
    try {
      await hydrate(store);
      assert.equal(store.source.getSnapshot().serverUrl, 'https://legacy.example.com:8443');
      assert.deepEqual(store.source.getSnapshot().customServers, [
        'https://first.example.test',
        'https://legacy.example.com:8443',
      ]);

      store.actions.setServerUrl('https://second.example.test/');
      store.actions.setServerUrl(DEFAULT_SERVER_URL);
      store.actions.rememberCustomServer('https://first.example.test/');
      assert.deepEqual(store.source.getSnapshot().customServers, [
        'https://first.example.test',
        'https://second.example.test',
        'https://legacy.example.com:8443',
      ]);

      store.actions.removeCustomServer('https://second.example.test/');
      assert.deepEqual(store.source.getSnapshot().customServers, [
        'https://first.example.test',
        'https://legacy.example.com:8443',
      ]);
    } finally {
      store.dispose();
    }
    await storage.written;

    const reloaded = yuzuStore.create(storage.service);
    try {
      await hydrate(reloaded);
      assert.deepEqual(reloaded.source.getSnapshot().customServers, [
        'https://first.example.test',
        'https://legacy.example.com:8443',
      ]);
    } finally {
      reloaded.dispose();
    }
  });
});
