import {
  createObservableSource,
  definePlugin,
  isRouteActive,
  PLUGIN_API_VERSION,
  validatePluginManifest,
  type ScopedPluginContext,
} from '@orahako/sdk';
import { Disc3, House, LibraryBig, Search as SearchIcon } from 'lucide-react';
import manifestJson from '../manifest.json';
import { YuzuAdminPage } from './admin';
import { YuzuHttpApi } from './api/http';
import { YuzuController, type YuzuControllerActions } from './controller';
import { YuzuHeaderActions } from './header-actions';
import { yuzuDictionary } from './i18n';
import { YuzuMiniPlayerOverlay } from './overlay';
import { YuzuJukeboxPage } from './pages/index';
import { YuzuSettingsCategory } from './settings';
import { YuzuPlayerDock } from './shell/dock';
import type { RightPanel } from './shell/player-bar';
import { yuzuStore } from './store';
import { routeParams, type ShellRoute } from './shell/route';
import './style.css';
import { YuzuOverviewWidget } from './widget';

const manifest = validatePluginManifest(manifestJson);

export default definePlugin({
  manifest,
  inject: ['ui', 'slots', 'settings', 'router', 'i18n', 'storage', 'http'] as const,
  optionalInject: ['overview', 'native', 'appearance', 'haptics', 'mediaPlayback'] as const,
  apply(
    ctx: ScopedPluginContext<
      readonly ['ui', 'slots', 'settings', 'router', 'i18n', 'storage', 'http'],
      readonly ['overview', 'native', 'appearance', 'haptics', 'mediaPlayback']
    >,
  ) {
    if (manifest.apiVersion !== PLUGIN_API_VERSION) {
      throw new Error(`Unsupported plugin apiVersion: ${manifest.apiVersion}`);
    }

    const store = yuzuStore.create(ctx.storage);
    ctx.effect(() => () => store.dispose());

    const api = new YuzuHttpApi(ctx.http, () => store.source.getSnapshot().serverUrl);
    const controller = new YuzuController(store, api, (key) => ctx.i18n.t(key), ctx.mediaPlayback);
    ctx.effect(() => () => controller.dispose());
    let notificationPermissionRequested = false;
    const ensureNativeMediaNotificationPermission = () => {
      if (notificationPermissionRequested || !ctx.mediaPlayback?.isAvailable()) return;
      notificationPermissionRequested = true;
      void ctx.native?.requestNotificationPermission().catch(() => {});
    };

    const withActivity = async <T,>(key: string, work: () => Promise<T>): Promise<T> => {
      const task = ctx.http.activity.beginTask({ label: ctx.i18n.t(key), total: 1 });
      try {
        const result = await work();
        task.report('ok');
        return result;
      } catch (error) {
        task.report('error');
        throw error;
      }
    };
    const withFeedback = async <T,>(work: () => Promise<T>): Promise<T> => {
      try {
        const result = await work();
        ctx.haptics?.perform('confirm');
        return result;
      } catch (error) {
        ctx.haptics?.perform('reject');
        throw error;
      }
    };
    const panel = createObservableSource<RightPanel>('now-playing');
    const setPanel = (next: RightPanel) => panel.set(next);
    const dockMounted = createObservableSource(false);
    const hostFullscreen = createObservableSource(false);
    const onDockMount = () => {
      dockMounted.set(true);
      return () => dockMounted.set(false);
    };

    ctx.effect(() => {
      const syncRoute = () => {
        const route = ctx.router.current.getSnapshot();
        const onJukeboxPage = isRouteActive(route, 'yuzu-jukebox', manifest.id);
        hostFullscreen.set(ctx.ui.getSnapshot().pages.some((page) =>
          page.fullscreen && isRouteActive(route, page.route ?? '', page.pluginId, page.id),
        ));
        if (!onJukeboxPage) setPanel('now-playing');
        controller.setOnJukeboxPage(onJukeboxPage);
      };
      syncRoute();
      const stopRoute = ctx.router.current.subscribe(syncRoute);
      const stopUi = ctx.ui.subscribe(syncRoute);
      return () => {
        stopRoute();
        stopUi();
      };
    });

    const ctrlActions: YuzuControllerActions = {
      connectAndJoin: (opts) => controller.connectAndJoin(opts),
      disconnect: () => controller.disconnect(),
      logout: () => controller.logout(),
      refreshRooms: () => controller.refreshRooms(),
      joinRoom: (roomId, password) => withFeedback(() => controller.joinRoom(roomId, password)),
      getRoomPassword: (roomId, serverUrl) => controller.getRoomPassword(roomId, serverUrl),
      clearRoomPassword: (roomId, serverUrl) => controller.clearRoomPassword(roomId, serverUrl),
      leaveRoom: () => controller.leaveRoom(),
      searchTracks: (q, provider, options) => withActivity('search', () => controller.searchTracks(q, provider, options)),
      getOidcConfig: () => controller.getOidcConfig(),
      startOidcDeviceFlow: (cfg) => controller.startOidcDeviceFlow(cfg),
      completeOidcDeviceFlow: (auth, opts) => controller.completeOidcDeviceFlow(auth, opts),
      loginAdmin: (name, password) => controller.loginAdmin(name, password),
      logoutAdmin: () => controller.logoutAdmin(),
      listAdminRooms: () => controller.listAdminRooms(),
      createRoom: (input) => controller.createRoom(input),
      updateRoom: (id, patch) => controller.updateRoom(id, patch),
      deleteRoom: (id) => controller.deleteRoom(id),
      getRoomAccessCode: (id) => controller.getRoomAccessCode(id),
      listRoomGrants: (id) => controller.listRoomGrants(id),
      listPrincipals: (query) => controller.listPrincipals(query),
      grantRoomController: (id, principalId) => controller.grantRoomController(id, principalId),
      revokeRoomController: (id, principalId) => controller.revokeRoomController(id, principalId),
      roomHistory: (id) => controller.roomHistory(id),
      roomStats: (id) => controller.roomStats(id),
      listPlaylists: () => controller.listPlaylists(),
      getPlaylist: (id, offset, limit) => controller.getPlaylist(id, offset, limit),
      createPlaylist: (name, description) => controller.createPlaylist(name, description),
      setPlaylistCover: (id, file) => controller.setPlaylistCover(id, file),
      clearPlaylistCover: (id) => controller.clearPlaylistCover(id),
      importPlaylist: (input) => controller.importPlaylist(input),
      radioTracks: (source, options) => controller.radioTracks(source, options),
      deletePlaylist: (id) => controller.deletePlaylist(id),
      updatePlaylist: (id, patch) => controller.updatePlaylist(id, patch),
      addPlaylistItems: (id, refs) => controller.addPlaylistItems(id, refs),
      removePlaylistItem: (id, ord) => controller.removePlaylistItem(id, ord),
      movePlaylistItem: (id, ord, toOrd) => controller.movePlaylistItem(id, ord, toOrd),
      bindPlaylist: (provider, playlistId, name) => controller.bindPlaylist(provider, playlistId, name),
      syncPlaylist: (id) => controller.syncPlaylist(id),
      detachPlaylist: (id) => controller.detachPlaylist(id),
      listAccountPlaylists: (provider) => controller.listAccountPlaylists(provider),
      addAccountPlaylistTrack: (provider, playlistId, trackId) =>
        controller.addAccountPlaylistTrack(provider, playlistId, trackId),
      searchCategory: (provider, q, category, options) => withActivity('search', () => controller.searchCategory(provider, q, category, options)),
      searchEntityTracks: (provider, category, id, options) => controller.searchEntityTracks(provider, category, id, options),
      searchEntityAlbums: (provider, artistId, options) => controller.searchEntityAlbums(provider, artistId, options),
      artistProfile: (name, opts) => controller.artistProfile(name, opts),
      similarTracks: (provider, trackId) => controller.similarTracks(provider, trackId),
      hotTracks: (days, limit) => controller.hotTracks(days, limit),
      myHistory: (limit) => controller.myHistory(limit),
      likeTrack: (trackRef) => controller.likeTrack(trackRef),
      likeCheck: (trackRef) => controller.likeCheck(trackRef),
      listMedia: () => controller.listMedia(),
      uploadMedia: (file, meta) => withActivity('adminMediaUpload', () => controller.uploadMedia(file, meta)),
      deleteMedia: (trackRef) => controller.deleteMedia(trackRef),
      cacheOverview: () => controller.cacheOverview(),
      pruneCache: (unusedDays) => controller.pruneCache(unusedDays),
      evictCache: (trackRef) => controller.evictCache(trackRef),
      listProviders: () => controller.listProviders(),
      setCredential: (providerId, payload) => controller.setCredential(providerId, payload),
      qrLoginStart: (providerId) => controller.qrLoginStart(providerId),
      qrLoginPoll: (providerId, key) => controller.qrLoginPoll(providerId, key),
      playerCommand: (id, op, value) => controller.playerCommand(id, op, value),
      issueExternalBindingCode: () => controller.issueExternalBindingCode(),
      listPlayers: () => controller.listPlayers(),
      createPlayer: (id, name) => controller.createPlayer(id, name),
      updatePlayer: (id, patch) => controller.updatePlayer(id, patch),
      rotatePlayerKey: (id) => controller.rotatePlayerKey(id),
      deletePlayer: (id) => controller.deletePlayer(id),
      roomPlayers: (roomId) => controller.roomPlayers(roomId),
      bindRoomPlayer: (roomId, playerId) => controller.bindRoomPlayer(roomId, playerId),
      unbindRoomPlayer: (roomId, playerId) => controller.unbindRoomPlayer(roomId, playerId),
      roomOutput: (roomId) => controller.roomOutput(roomId),
      setRoomOutput: (roomId, volume) => controller.setRoomOutput(roomId, volume),
      listIntegrations: () => controller.listIntegrations(),
      createIntegration: (id, name) => controller.createIntegration(id, name),
      updateIntegration: (id, patch) => controller.updateIntegration(id, patch),
      rotateIntegrationToken: (id) => controller.rotateIntegrationToken(id),
      deleteIntegration: (id) => controller.deleteIntegration(id),
      integrationScopes: (id) => controller.integrationScopes(id),
      integrationSubjects: (id) => controller.integrationSubjects(id),
      bindIntegrationScope: (id, binding) => controller.bindIntegrationScope(id, binding),
      unbindIntegrationScope: (id, binding) => controller.unbindIntegrationScope(id, binding),
      linkIntegrationSubject: (id, link) => controller.linkIntegrationSubject(id, link),
      unlinkIntegrationSubject: (id, link) => controller.unlinkIntegrationSubject(id, link),
      addTrack: (trackRef) => withFeedback(() => controller.addTrack(trackRef)),
      addTracks: (trackRefs) => withFeedback(() => controller.addTracks(trackRefs)),
      removeQueueEntry: (entryId) => controller.removeQueueEntry(entryId),
      moveQueueEntry: (entryId, toIndex) => controller.moveQueueEntry(entryId, toIndex),
      clearQueue: () => controller.clearQueue(),
      pauseRoom: () => controller.pauseRoom(),
      resumeRoom: () => controller.resumeRoom(),
      skipRoom: () => controller.skipRoom(),
      seekRoom: (positionMs) => controller.seekRoom(positionMs),
      startRadio: (source, opts) => controller.startRadio(source, opts),
      stopRadio: () => controller.stopRadio(),
      togglePersonalPause: () => {
        controller.togglePersonalPause();
        const paused = controller.getStateObservable().getSnapshot().personalPaused;
        if (!paused) ensureNativeMediaNotificationPermission();
        ctx.haptics?.perform(paused ? 'toggleOff' : 'toggleOn');
      },
      resumeAfterGesture: () => controller.resumeAfterGesture(),
      setVolume: (v) => controller.setVolume(v),
      setMuted: (m) => controller.setMuted(m),
      setPlaybackOffsetMs: (offset) => controller.setPlaybackOffsetMs(offset),
      setAutoListen: (enabled) => {
        if (enabled) ensureNativeMediaNotificationPermission();
        controller.setAutoListen(enabled);
      },
      setShowMiniPlayer: (enabled) => controller.setShowMiniPlayer(enabled),
      setFullscreenPlayerOpen: (open) => controller.setFullscreenPlayerOpen(open),
      clearError: () => controller.clearError(),
      getDisplayPositionMs: () => controller.getDisplayPositionMs(),
      getActiveLyricIndex: () => controller.getActiveLyricIndex(),
      getTrackLyrics: (trackRef) => controller.getTrackLyrics(trackRef),
      searchLyrics: (params) => controller.searchLyrics(params),
      bindLyrics: (trackRef, matchedTrackRef, offsetMs) => withFeedback(() => controller.bindLyrics(trackRef, matchedTrackRef, offsetMs)),
      setCustomLyrics: (trackRef, lrc, tlrc, offsetMs) => withFeedback(() => controller.setCustomLyrics(trackRef, lrc, tlrc, offsetMs)),
      markNoLyrics: (trackRef) => withFeedback(() => controller.markNoLyrics(trackRef)),
      setLyricsOffset: (trackRef, offsetMs) => withFeedback(() => controller.setLyricsOffset(trackRef, offsetMs)),
      resetLyrics: (trackRef, rematch) => withFeedback(() => controller.resetLyrics(trackRef, rematch)),
      listLyricsMappings: (params) => controller.listLyricsMappings(params),
    };

    const stateObservable = controller.getStateObservable();
    const openRoomsPicker = () => {
      setPanel('rooms');
    };
    const openJukeboxPage = () => {
      ctx.router.push({ pluginId: manifest.id, pageId: 'index' });
    };
    const openFullscreenPlayer = () => {
      controller.setFullscreenPlayerOpen(true);
      openJukeboxPage();
    };
    const openAdminPage = () => {
      ctx.router.push({ pluginId: manifest.id, pageId: 'admin' });
    };
    const openSettingsPage = () => {
      ctx.router.push({
        pluginId: 'orahako.settings',
        pageId: 'category',
        params: { category: 'yuzu-jukebox' },
      });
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
          store,
          pullRefresh: {
            onRefresh: () => controller.refreshRooms(),
          },
          inject: () => ({
            hooks: { state: stateObservable, route: ctx.router.current, dockMounted, panel },
            controller: ctrlActions,
            setPanel,
            onOpenAdmin: openAdminPage,
            onOpenSettings: openSettingsPage,
            navigate: (next: ShellRoute) => ctx.router.push({ pluginId: manifest.id, pageId: 'index', params: routeParams(next) }),
            replace: (next: ShellRoute) => ctx.router.replace({ pluginId: manifest.id, pageId: 'index', params: routeParams(next) }),
            back: () => ctx.router.back(),
          }),
        },
        YuzuJukeboxPage,
      ),
    );

    ctx.effect(() =>
      ctx.ui.registerPage(
        {
          id: 'admin',
          route: 'yuzu-jukebox-admin',
          titleKey: 'adminTitle',
          parent: 'index',
          requiresProvider: false,
          mobileHeader: 'compact',
          dictionary: yuzuDictionary,
          store,
          inject: () => ({
            hooks: { state: stateObservable, hydrated: store.hydrated },
            controller: ctrlActions,
          }),
        },
        YuzuAdminPage,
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

    ctx.effect(() => ctx.ui.registerNavigation({ id: 'yuzu-tab-home', scope: 'plugin', page: 'index', params: { view: 'home' }, titleKey: 'shellHome', icon: House, order: 10 }));
    ctx.effect(() => ctx.ui.registerNavigation({ id: 'yuzu-tab-search', scope: 'plugin', page: 'index', params: { view: 'search' }, titleKey: 'shellSearch', icon: SearchIcon, order: 20 }));
    ctx.effect(() => ctx.ui.registerNavigation({ id: 'yuzu-tab-library', scope: 'plugin', page: 'index', params: { view: 'library' }, titleKey: 'shellLibrary', icon: LibraryBig, order: 30 }));

    ctx.effect(() =>
      ctx.settings.registerCategory(
        {
          id: 'yuzu-jukebox',
          titleKey: 'pluginName',
          descriptionKey: 'pluginSubtitle',
          icon: Disc3,
          order: 85,
          dictionary: yuzuDictionary,
          store,
          inject: () => ({
            hooks: { state: stateObservable, hydrated: store.hydrated },
            controller: ctrlActions,
            isNative: ctx.native?.isNative ?? false,
            onOpenAdmin: openAdminPage,
            requestBatteryOptimizationExemption: () => ctx.native!.requestBatteryOptimizationExemption(),
          }),
        },
        YuzuSettingsCategory,
      ),
    );

    ctx.effect(() =>
      ctx.slots.inject('shell.header.actions', () =>
        ctx.slots.register(
          {
            id: 'yuzu-jukebox-header-actions',
            slot: 'shell.header.actions',
            page: 'index',
            dictionary: yuzuDictionary,
            inject: () => ({
              hooks: { state: stateObservable },
              onOpenRooms: openRoomsPicker,
              onOpenSettings: openSettingsPage,
            }),
          },
          YuzuHeaderActions,
        ),
      ),
    );

    ctx.effect(() =>
      ctx.slots.inject('shell.dock', () =>
        ctx.slots.register(
          {
            id: 'yuzu-jukebox-player-dock',
            slot: 'shell.dock',
            dictionary: yuzuDictionary,
            store,
            inject: () => ({
              hooks: { state: stateObservable, panel },
              controller: ctrlActions,
              setPanel,
              onDockMount,
              onOpenPage: openJukeboxPage,
              onOpenFullscreen: openFullscreenPlayer,
            }),
          },
          YuzuPlayerDock,
        ),
      ),
    );

    ctx.effect(() =>
      ctx.slots.inject('shell.overlay', () =>
        ctx.slots.register(
          {
            slot: 'shell.overlay',
            dictionary: yuzuDictionary,
            store,
            inject: () => ({
              hooks: { state: stateObservable, dockMounted, hostFullscreen },
              controller: ctrlActions,
              onOpenPage: openJukeboxPage,
              onOpenFullscreen: openFullscreenPlayer,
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
            icon: Disc3,
            defaultVisible: true,
            region: 'content',
            order: 60,
            dictionary: yuzuDictionary,
            inject: () => ({
              hooks: { state: stateObservable },
              onOpenPage: openJukeboxPage,
              onTogglePause: () => ctrlActions.togglePersonalPause(),
              onResumeAfterGesture: () => ctrlActions.resumeAfterGesture(),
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
