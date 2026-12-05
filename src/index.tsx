import {
  definePlugin,
  PLUGIN_API_VERSION,
  validatePluginManifest,
  type ScopedPluginContext,
} from '@orahako/sdk';
import { Disc3 } from 'lucide-react';
import manifestJson from '../manifest.json';
import { YuzuHttpApi } from './api/http';
import { YuzuController, type YuzuControllerActions } from './controller';
import { yuzuDictionary } from './i18n';
import { YuzuMiniPlayerOverlay } from './overlay';
import { YuzuJukeboxPage } from './pages/index';
import { YuzuSettingsCategory } from './settings';
import { yuzuStore } from './store';
import './style.css';
import { YuzuOverviewWidget } from './widget';

const manifest = validatePluginManifest(manifestJson);

export default definePlugin({
  manifest,
  inject: ['ui', 'slots', 'settings', 'router', 'i18n', 'storage', 'http'] as const,
  optionalInject: ['overview'] as const,
  apply(
    ctx: ScopedPluginContext<
      readonly ['ui', 'slots', 'settings', 'router', 'i18n', 'storage', 'http'],
      readonly ['overview']
    >,
  ) {
    if (manifest.apiVersion !== PLUGIN_API_VERSION) {
      throw new Error(`Unsupported plugin apiVersion: ${manifest.apiVersion}`);
    }

    const store = yuzuStore.create(ctx.storage);
    ctx.effect(() => () => store.dispose());

    const api = new YuzuHttpApi(ctx.http, () => store.source.getSnapshot().serverUrl);
    const controller = new YuzuController(store, api);
    ctx.effect(() => () => controller.dispose());

    const ctrlActions: YuzuControllerActions = {
      connectAndJoin: (opts) => controller.connectAndJoin(opts),
      disconnect: () => controller.disconnect(),
      refreshRooms: () => controller.refreshRooms(),
      joinRoom: (roomId, password) => controller.joinRoom(roomId, password),
      leaveRoom: () => controller.leaveRoom(),
      searchTracks: (q, provider) => controller.searchTracks(q, provider),
      addTrack: (trackRef) => controller.addTrack(trackRef),
      removeQueueEntry: (entryId) => controller.removeQueueEntry(entryId),
      moveQueueEntry: (entryId, toIndex) => controller.moveQueueEntry(entryId, toIndex),
      clearQueue: () => controller.clearQueue(),
      pauseRoom: () => controller.pauseRoom(),
      resumeRoom: () => controller.resumeRoom(),
      skipRoom: () => controller.skipRoom(),
      seekRoom: (positionMs) => controller.seekRoom(positionMs),
      startRadio: (source, opts) => controller.startRadio(source, opts),
      stopRadio: () => controller.stopRadio(),
      togglePersonalPause: () => controller.togglePersonalPause(),
      resumeAfterGesture: () => controller.resumeAfterGesture(),
      setVolume: (v) => controller.setVolume(v),
      setMuted: (m) => controller.setMuted(m),
      setAutoListen: (enabled) => controller.setAutoListen(enabled),
      setShowMiniPlayer: (enabled) => controller.setShowMiniPlayer(enabled),
      setOnJukeboxPage: (active) => controller.setOnJukeboxPage(active),
      setSettingsModalOpen: (open) => controller.setSettingsModalOpen(open),
      clearError: () => controller.clearError(),
      getDisplayPositionMs: () => controller.getDisplayPositionMs(),
      getActiveLyricIndex: () => controller.getActiveLyricIndex(),
    };

    const stateObservable = controller.getStateObservable();
    const openJukeboxPage = () => {
      ctx.router.push({ pluginId: manifest.id, pageId: 'index' });
    };

    ctx.effect(() =>
      ctx.i18n.register({
        zh: yuzuDictionary.zh,
        en: yuzuDictionary.en,
      }),
    );

    ctx.effect(() =>
      ctx.ui.registerPage(
        {
          id: 'index',
          route: 'yuzu-jukebox',
          titleKey: 'pluginName',
          requiresProvider: false,
          mobileHeader: 'compact',
          dictionary: yuzuDictionary,
          store: yuzuStore,
          pullRefresh: {
            onRefresh: () => controller.refreshRooms(),
          },
          inject: () => ({
            hooks: { state: stateObservable },
            controller: ctrlActions,
          }),
        },
        YuzuJukeboxPage,
      ),
    );

    ctx.effect(() =>
      ctx.ui.registerNavigation({
        id: 'yuzu-jukebox-nav',
        group: 'extras',
        page: 'index',
        titleKey: 'navLabel',
        icon: Disc3,
        order: 45,
      }),
    );

    ctx.effect(() =>
      ctx.settings.registerCategory(
        {
          id: 'yuzu-jukebox',
          titleKey: 'pluginName',
          descriptionKey: 'pluginSubtitle',
          icon: Disc3,
          order: 85,
          dictionary: yuzuDictionary,
          store: yuzuStore,
          inject: () => ({
            hooks: { state: stateObservable },
            controller: ctrlActions,
          }),
        },
        YuzuSettingsCategory,
      ),
    );

    ctx.effect(() =>
      ctx.slots.inject('shell.overlay', () =>
        ctx.slots.register(
          {
            slot: 'shell.overlay',
            dictionary: yuzuDictionary,
            store: yuzuStore,
            inject: () => ({
              hooks: { state: stateObservable },
              controller: ctrlActions,
              onOpenPage: openJukeboxPage,
            }),
          },
          YuzuMiniPlayerOverlay,
        ),
      ),
    );

    const overview = ctx.overview;

    if (overview?.registerWidget) {
      ctx.effect(() =>
        overview.registerWidget!(
          {
            id: 'yuzu-jukebox-now-playing',
            title: 'Yuzu Jukebox',
            region: 'content',
            order: 60,
            dictionary: yuzuDictionary,
            inject: () => ({
              hooks: { state: stateObservable },
              onOpenPage: openJukeboxPage,
            }),
          },
          YuzuOverviewWidget,
        ),
      );
    }

    if (overview?.onRefresh) {
      ctx.effect(() => overview.onRefresh!(() => controller.refreshRooms()));
    }

    void controller.bootstrap();
  },
});
