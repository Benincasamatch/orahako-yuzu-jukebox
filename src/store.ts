import { defineStore } from '@orahako/sdk';
import {
  DEFAULT_SERVER_URL,
  DEFAULT_SERVER_URLS,
  MAX_CUSTOM_SERVERS,
  isValidServerUrl,
  normalizeHttpBase,
  roomCredentialKey,
  sanitizeCustomServers,
} from './config.ts';
import { sanitizeFormDraft, sanitizeFormDrafts } from './form-drafts.ts';

export interface YuzuPluginSettingsState {
  serverUrl: string;
  customServers: string[];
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
  /** Local output calibration in milliseconds; positive values play ahead. */
  playbackOffsetMs: number;
  /** Last picked search source; empty means "follow the first available provider". */
  searchProvider: string;
  /** Left playlist rail width in px. */
  railWidth: number;
  /** Right panel width in px. */
  panelWidth: number;
}

export const RAIL_WIDTH = { min: 200, max: 420, initial: 288 } as const;
export const PANEL_WIDTH = { min: 280, max: 480, initial: 360 } as const;
export const PLAYBACK_OFFSET_MS = { min: -2000, max: 2000, initial: 0 } as const;

function clampRange(value: unknown, range: { min: number; max: number; initial: number }): number {
  const numeric = typeof value === 'number' ? value : Number(value);
  if (!Number.isFinite(numeric)) return range.initial;
  return Math.min(range.max, Math.max(range.min, Math.round(numeric)));
}

export function clampPlaybackOffsetMs(value: unknown): number {
  return clampRange(value, PLAYBACK_OFFSET_MS);
}

function initialSettings(): YuzuPluginSettingsState {
  return {
    serverUrl: DEFAULT_SERVER_URL,
    customServers: [],
    nickname: 'Orahako',
    sessionToken: '',
    adminPassword: '',
    lastRoomId: '',
    formDrafts: {},
    roomPasswords: {},
    autoListen: false,
    showMiniPlayer: true,
    volume: 0.85,
    muted: false,
    playbackOffsetMs: PLAYBACK_OFFSET_MS.initial,
    searchProvider: '',
    railWidth: RAIL_WIDTH.initial,
    panelWidth: PANEL_WIDTH.initial,
  };
}

export const yuzuStore = defineStore({
  init: initialSettings,
  persist: {
    key: 'settings',
    mode: 'secure',
    version: 3,
    migrate(persisted): YuzuPluginSettingsState {
      const previous = persisted as Partial<YuzuPluginSettingsState>;
      const serverUrl = typeof previous.serverUrl === 'string' && previous.serverUrl.trim()
        ? normalizeHttpBase(previous.serverUrl)
        : DEFAULT_SERVER_URL;
      return {
        ...initialSettings(),
        ...previous,
        serverUrl,
        customServers: sanitizeCustomServers(previous.customServers, serverUrl),
        formDrafts: sanitizeFormDrafts(previous.formDrafts ?? {}),
        searchProvider: typeof previous.searchProvider === 'string' ? previous.searchProvider.trim().slice(0, 64) : '',
        playbackOffsetMs: clampPlaybackOffsetMs(previous.playbackOffsetMs),
        railWidth: clampRange(previous.railWidth, RAIL_WIDTH),
        panelWidth: clampRange(previous.panelWidth, PANEL_WIDTH),
      };
    },
  },
  actions: {
    setServerUrl(state, serverUrl: string) {
      const normalized = normalizeHttpBase(serverUrl);
      const isCustom = !DEFAULT_SERVER_URLS.includes(normalized) && isValidServerUrl(normalized);
      state.set((prev) => {
        const nextCustom = isCustom
          ? [normalized, ...(prev.customServers ?? []).filter((url) => url !== normalized && !DEFAULT_SERVER_URLS.includes(url))].slice(0, MAX_CUSTOM_SERVERS)
          : prev.customServers ?? [];
        const customChanged = nextCustom.length !== (prev.customServers ?? []).length
          || nextCustom.some((url, index) => url !== prev.customServers?.[index]);
        if (prev.serverUrl === normalized && !customChanged) return prev;
        return {
          ...prev,
          customServers: nextCustom,
          ...(prev.serverUrl === normalized
            ? {}
            : {
                serverUrl: normalized,
                sessionToken: '',
                adminPassword: '',
                lastRoomId: '',
              }),
        };
      });
    },
    rememberCustomServer(state, serverUrl: string) {
      if (!isValidServerUrl(serverUrl)) return;
      const normalized = normalizeHttpBase(serverUrl);
      if (DEFAULT_SERVER_URLS.includes(normalized)) return;
      state.set((prev) => {
        const current = prev.customServers ?? [];
        if (current[0] === normalized) return prev;
        const next = [normalized, ...current.filter((url) => url !== normalized && !DEFAULT_SERVER_URLS.includes(url))].slice(0, MAX_CUSTOM_SERVERS);
        return { ...prev, customServers: next };
      });
    },
    removeCustomServer(state, serverUrl: string) {
      const normalized = normalizeHttpBase(serverUrl);
      state.set((prev) => {
        const current = prev.customServers ?? [];
        const next = current.filter((url) => url !== normalized);
        if (next.length === current.length) return prev;
        return { ...prev, customServers: next };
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
    clearRoomPassword(state, serverUrl: string, roomId: string) {
      const key = roomCredentialKey(serverUrl, roomId);
      state.set((prev) => {
        const roomPasswords = prev.roomPasswords ?? {};
        if (!Object.hasOwn(roomPasswords, key)) return prev;
        const next = { ...roomPasswords };
        delete next[key];
        return { ...prev, roomPasswords: next };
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
    setPlaybackOffsetMs(state, offsetMs: number) {
      const next = clampPlaybackOffsetMs(offsetMs);
      state.set((prev) => (prev.playbackOffsetMs === next ? prev : { ...prev, playbackOffsetMs: next }));
    },
    setSearchProvider(state, searchProvider: string) {
      const next = searchProvider.trim().slice(0, 64);
      state.set((prev) => (prev.searchProvider === next ? prev : { ...prev, searchProvider: next }));
    },
    setRailWidth(state, width: number) {
      const next = clampRange(width, RAIL_WIDTH);
      state.set((prev) => (prev.railWidth === next ? prev : { ...prev, railWidth: next }));
    },
    setPanelWidth(state, width: number) {
      const next = clampRange(width, PANEL_WIDTH);
      state.set((prev) => (prev.panelWidth === next ? prev : { ...prev, panelWidth: next }));
    },
    resetSession(state) {
      state.set((prev) => ({ ...prev, sessionToken: '', adminPassword: '' }));
    },
  },
});

export type YuzuStoreHandle = ReturnType<typeof yuzuStore.create>;
