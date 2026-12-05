import { defineStore } from '@orahako/sdk';
import { DEFAULT_SERVER_URL, normalizeHttpBase } from './config';

export interface YuzuPluginSettingsState {
  serverUrl: string;
  nickname: string;
  sessionToken: string;
  lastRoomId: string;
  autoListen: boolean;
  showMiniPlayer: boolean;
  volume: number;
  muted: boolean;
}

export const yuzuStore = defineStore({
  init: (): YuzuPluginSettingsState => ({
    serverUrl: DEFAULT_SERVER_URL,
    nickname: 'Orahako',
    sessionToken: '',
    lastRoomId: '',
    autoListen: true,
    showMiniPlayer: true,
    volume: 0.85,
    muted: false,
  }),
  persist: {
    key: 'settings',
    mode: 'secure',
  },
  actions: {
    setServerUrl(state, serverUrl: string) {
      return {
        ...state,
        serverUrl: normalizeHttpBase(serverUrl),
      };
    },
    setNickname(state, nickname: string) {
      return {
        ...state,
        nickname: nickname.trim() || 'Orahako',
      };
    },
    setSessionToken(state, sessionToken: string) {
      return {
        ...state,
        sessionToken,
      };
    },
    setLastRoomId(state, lastRoomId: string) {
      return {
        ...state,
        lastRoomId,
      };
    },
    setAutoListen(state, autoListen: boolean) {
      return {
        ...state,
        autoListen,
      };
    },
    setShowMiniPlayer(state, showMiniPlayer: boolean) {
      return {
        ...state,
        showMiniPlayer,
      };
    },
    setVolume(state, volume: number) {
      return {
        ...state,
        volume: Math.max(0, Math.min(1, volume)),
      };
    },
    setMuted(state, muted: boolean) {
      return {
        ...state,
        muted,
      };
    },
    resetSession(state) {
      return {
        ...state,
        sessionToken: '',
      };
    },
  },
});

export type YuzuStoreHandle = ReturnType<typeof yuzuStore.create>;
