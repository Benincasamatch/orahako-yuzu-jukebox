import { defineStore } from '@orahako/sdk';
import { DEFAULT_SERVER_URL, normalizeHttpBase, roomCredentialKey } from './config.ts';
import { sanitizeFormDraft, sanitizeFormDrafts } from './form-drafts.ts';

export interface YuzuPluginSettingsState {
  serverUrl: string;
  nickname: string;
  sessionToken: string;
  adminPassword: string;
  lastRoomId: string;
  formDrafts: Record<string, string>;
  roomPasswords: Record<string, string>;
  autoListen: boolean;
  showMiniPlayer: boolean;
  volume: number;
  muted: boolean;
}

function initialSettings(): YuzuPluginSettingsState {
  return {
    serverUrl: DEFAULT_SERVER_URL,
    nickname: 'Orahako',
    sessionToken: '',
    adminPassword: '',
    lastRoomId: '',
    formDrafts: {},
    roomPasswords: {},
    autoListen: true,
    showMiniPlayer: true,
    volume: 0.85,
    muted: false,
  };
}

export const yuzuStore = defineStore({
  init: initialSettings,
  persist: {
    key: 'settings',
    mode: 'secure',
    version: 2,
    migrate(persisted): YuzuPluginSettingsState {
      const previous = persisted as Partial<YuzuPluginSettingsState>;
      return {
        ...initialSettings(),
        ...previous,
        formDrafts: sanitizeFormDrafts(previous.formDrafts ?? {}),
      };
    },
  },
  actions: {
    setServerUrl(state, serverUrl: string) {
      const normalized = normalizeHttpBase(serverUrl);
      state.set((prev) => prev.serverUrl === normalized ? prev : {
        ...prev,
        serverUrl: normalized,
        sessionToken: '',
        adminPassword: '',
        lastRoomId: '',
      });
    },
    setNickname(state, nickname: string) {
      state.set((prev) => ({ ...prev, nickname: nickname.trim() || 'Orahako' }));
    },
    setSessionToken(state, sessionToken: string) {
      state.set((prev) => ({ ...prev, sessionToken }));
    },
    setAdminPassword(state, adminPassword: string) {
      state.set((prev) => ({ ...prev, adminPassword }));
    },
    setLastRoomId(state, lastRoomId: string) {
      state.set((prev) => ({ ...prev, lastRoomId }));
    },
    setFormDraft(state, key: string, value: string) {
      const safeValue = sanitizeFormDraft(key, value);
      if (safeValue === undefined) return;
      state.set((prev) => {
        const formDrafts = prev.formDrafts ?? {};
        if (Object.hasOwn(formDrafts, key) && formDrafts[key] === safeValue) return prev;
        return { ...prev, formDrafts: { ...formDrafts, [key]: safeValue } };
      });
    },
    clearFormDraft(state, key: string) {
      state.set((prev) => {
        if (!Object.hasOwn(prev.formDrafts ?? {}, key)) return prev;
        const formDrafts = { ...prev.formDrafts };
        delete formDrafts[key];
        return { ...prev, formDrafts };
      });
    },
    setRoomPassword(state, serverUrl: string, roomId: string, password: string) {
      const key = roomCredentialKey(serverUrl, roomId);
      state.set((prev) => {
        const roomPasswords = prev.roomPasswords ?? {};
        if (Object.hasOwn(roomPasswords, key) && roomPasswords[key] === password) return prev;
        return { ...prev, roomPasswords: { ...roomPasswords, [key]: password } };
      });
    },
    setAutoListen(state, autoListen: boolean) {
      state.set((prev) => ({ ...prev, autoListen }));
    },
    setShowMiniPlayer(state, showMiniPlayer: boolean) {
      state.set((prev) => ({ ...prev, showMiniPlayer }));
    },
    setVolume(state, volume: number) {
      state.set((prev) => ({ ...prev, volume: Math.max(0, Math.min(1, volume)) }));
    },
    setMuted(state, muted: boolean) {
      state.set((prev) => ({ ...prev, muted }));
    },
    resetSession(state) {
      state.set((prev) => ({ ...prev, sessionToken: '', adminPassword: '' }));
    },
  },
});

export type YuzuStoreHandle = ReturnType<typeof yuzuStore.create>;
