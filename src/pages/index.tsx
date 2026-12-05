import type { DerivedComponentProps, ObservableSource } from '@orahako/sdk';
import {
  Badge,
  Button,
  Card,
  CardContent,
  Empty,
  EmptyDescription,
  EmptyHeader,
  EmptyMedia,
  EmptyTitle,
  Input,
  ResponsiveModal,
  ResponsiveModalBody,
  ResponsiveModalContent,
  ResponsiveModalDescription,
  ResponsiveModalFooter,
  ResponsiveModalHeader,
  ResponsiveModalTitle,
  ScrollArea,
  Slider,
  Spinner,
  Switch,
  Tabs,
  TabsContent,
  TabsList,
  TabsTrigger,
} from '@orahako/ui-primitives';
import {
  Disc3,
  Headphones,
  ListMusic,
  Pause,
  Play,
  Plus,
  Radio,
  RefreshCw,
  Search,
  Settings2,
  SkipForward,
  Trash2,
  Users,
  Volume2,
  VolumeX,
} from 'lucide-react';
import { useEffect, useState } from 'react';
import { toast } from 'sonner';
import { formatDurationMs, resolveHttpUrl } from '../config';
import type { YuzuControllerActions, YuzuControllerState } from '../controller';
import type { YuzuDictionary } from '../i18n';
import type { LyricLine } from '../player/lyrics';
import type {
  Listener,
  QueueEntry,
  RadioCatalogItem,
  RoomSummary,
  SearchProvider,
  SearchTrackItem,
} from '../protocol/types';
import type { yuzuStore } from '../store';

export interface YuzuPageInject {
  hooks: {
    state: ObservableSource<YuzuControllerState>;
  };
  controller: YuzuControllerActions;
}

export type YuzuPageProps = DerivedComponentProps<
  Record<string, never>,
  YuzuDictionary,
  undefined,
  typeof yuzuStore,
  YuzuPageInject
>;

export function YuzuJukeboxPage({
  t,
  useStore,
  actions: storeActions,
  useState: useControllerState,
  controller: ctrl,
}: YuzuPageProps) {
  const settings = useStore();
  const state = useControllerState();

  const [activeTab, setActiveTab] = useState<'queue' | 'search' | 'lyrics' | 'room'>('queue');
  const [positionMs, setPositionMs] = useState(0);
  const [searchQuery, setSearchQuery] = useState('');
  const [selectedProvider, setSelectedProvider] = useState('');
  const [searchResults, setSearchResults] = useState<SearchTrackItem[]>([]);
  const [searching, setSearching] = useState(false);

  const [draftServerUrl, setDraftServerUrl] = useState(settings.serverUrl);
  const [draftNickname, setDraftNickname] = useState(settings.nickname);
  const [draftPassword, setDraftPassword] = useState('');

  useEffect(() => {
    setDraftServerUrl(settings.serverUrl);
    setDraftNickname(settings.nickname);
  }, [settings.serverUrl, settings.nickname]);

  useEffect(() => {
    ctrl.setOnJukeboxPage(true);
    return () => {
      ctrl.setOnJukeboxPage(false);
    };
  }, [ctrl]);

  useEffect(() => {
    setPositionMs(ctrl.getDisplayPositionMs());
    if (!state.playback?.playing) {
      return;
    }
    const timer = setInterval(() => {
      setPositionMs(ctrl.getDisplayPositionMs());
    }, 500);
    return () => clearInterval(timer);
  }, [state.playback, ctrl]);

  const currentTrack = state.playback?.current ?? null;
  const durationMs = currentTrack?.duration_ms ?? 0;
  const isController = Boolean(state.capabilities.controller);
  const isRadioCapable = Boolean(state.capabilities.radio);
  const activeLyricIdx = ctrl.getActiveLyricIndex();

  const coverSrc = currentTrack?.cover_url
    ? resolveHttpUrl(state.serverUrl, currentTrack.cover_url)
    : '';

  const handleSearch = async () => {
    const q = searchQuery.trim();
    if (!q) return;
    setSearching(true);
    try {
      const items = await ctrl.searchTracks(q, selectedProvider || undefined);
      setSearchResults(items);
    } catch (error) {
      toast.error(error instanceof Error ? error.message : String(error));
    } finally {
      setSearching(false);
    }
  };

  const handleAddTrack = async (track: SearchTrackItem) => {
    try {
      await ctrl.addTrack(track.track_ref);
      toast.success(`${t('addedToQueue')}: ${track.title}`);
    } catch (error) {
      toast.error(error instanceof Error ? error.message : String(error));
    }
  };

  const handleSaveAndConnect = async () => {
    try {
      await ctrl.connectAndJoin({
        serverUrl: draftServerUrl,
        nickname: draftNickname,
        roomId: state.currentRoomId || settings.lastRoomId || undefined,
        password: draftPassword || undefined,
      });
      ctrl.setSettingsModalOpen(false);
      await ctrl.refreshRooms();
    } catch (error) {
      toast.error(error instanceof Error ? error.message : String(error));
    }
  };

  const handleJoinRoom = async (roomId: string) => {
    try {
      await ctrl.joinRoom(roomId, draftPassword || undefined);
    } catch (error) {
      toast.error(error instanceof Error ? error.message : String(error));
    }
  };

  const statusBadgeVariant =
    state.connStatus === 'online'
      ? 'default'
      : state.connStatus === 'reconnecting' || state.connStatus === 'connecting'
        ? 'secondary'
        : 'outline';

  const statusText =
    state.connStatus === 'online'
      ? t('statusOnline')
      : state.connStatus === 'connecting'
        ? t('statusConnecting')
        : state.connStatus === 'reconnecting'
          ? t('statusReconnecting')
          : state.connStatus === 'offline'
            ? t('statusOffline')
            : t('statusIdle');

  return (
    <div
      className="mx-auto flex w-full max-w-4xl flex-col gap-4 px-4 pt-3"
      style={{
        paddingBottom: 'calc(var(--mobile-bottom-nav-height, 0px) + var(--safe-area-inset-bottom, 0px) + 5rem)',
      }}
    >
      {/* Connection & Room Header Strip */}
      <Card className="border-border bg-card">
        <CardContent className="flex flex-wrap items-center justify-between gap-3 p-4">
          <div className="flex min-w-0 items-center gap-2.5">
            <div className="flex h-9 w-9 shrink-0 items-center justify-center rounded-xl bg-primary/10 text-primary">
              <Headphones className="h-5 w-5" />
            </div>
            <div className="min-w-0">
              <div className="flex items-center gap-2">
                <span className="truncate text-sm font-semibold text-foreground">
                  {state.currentRoomId ? state.currentRoomName : t('noRoomSelected')}
                </span>
                <Badge variant={statusBadgeVariant} className="shrink-0">
                  {statusText}
                </Badge>
              </div>
              <p className="truncate text-xs text-muted-foreground">
                {state.serverUrl}
                {state.identity ? ` · ${state.identity.name}` : ''}
              </p>
            </div>
          </div>

          <div className="flex items-center gap-2">
            <Button
              variant="outline"
              size="sm"
              onClick={() => void ctrl.refreshRooms()}
              disabled={state.roomsLoading}
            >
              {state.roomsLoading ? <Spinner className="h-4 w-4" /> : <RefreshCw className="h-4 w-4" />}
            </Button>
            <Button
              variant="outline"
              size="sm"
              onClick={() => ctrl.setSettingsModalOpen(true)}
            >
              <Settings2 className="mr-1.5 h-4 w-4" />
              {t('switchRoom')}
            </Button>
          </div>
        </CardContent>
      </Card>

      {/* Autoplay Blocked Prompt */}
      {state.autoplayBlocked && (
        <Button
          variant="default"
          className="w-full justify-center"
          onClick={() => ctrl.resumeAfterGesture()}
        >
          <Volume2 className="mr-2 h-4 w-4" />
          {t('tapToUnblockAudio')}
        </Button>
      )}

      {/* Now Playing Card */}
      <Card className="border-border bg-card">
        <CardContent className="flex flex-col gap-4 p-4">
          <div className="flex items-center gap-4">
            <div className="relative h-20 w-20 shrink-0 overflow-hidden rounded-xl bg-muted">
              {coverSrc ? (
                <img
                  src={coverSrc}
                  alt={currentTrack?.title ?? ''}
                  className="h-full w-full object-cover"
                />
              ) : (
                <div className="flex h-full w-full items-center justify-center text-muted-foreground">
                  <Disc3 className="h-8 w-8" />
                </div>
              )}
            </div>

            <div className="min-w-0 flex-1">
              <div className="flex items-center gap-2">
                <h2 className="truncate text-base font-semibold text-foreground">
                  {currentTrack ? currentTrack.title : t('widgetEmptyTrack')}
                </h2>
                {currentTrack && (
                  <Badge variant={state.playback?.playing ? 'default' : 'secondary'}>
                    {state.playback?.playing ? t('playing') : t('paused')}
                  </Badge>
                )}
              </div>
              <p className="mt-0.5 truncate text-sm text-muted-foreground">
                {currentTrack ? currentTrack.artist : state.currentRoomId ? t('queueEmpty') : t('guestLoginHint')}
              </p>
              {currentTrack && (
                <p className="mt-1 truncate text-xs text-muted-foreground">
                  {t('requestedBy')}: {currentTrack.requester_name || currentTrack.requested_by}
                </p>
              )}
            </div>
          </div>

          {/* Progress Bar */}
          <div className="flex flex-col gap-1.5">
            <Slider
              value={[durationMs > 0 ? Math.min(positionMs, durationMs) : 0]}
              max={Math.max(durationMs, 1)}
              step={1000}
              disabled={!isController || !currentTrack || durationMs <= 0}
              onValueCommit={(values) => {
                if (values[0] !== undefined && isController) {
                  void ctrl.seekRoom(values[0]).catch((err) => {
                    toast.error(err instanceof Error ? err.message : String(err));
                  });
                }
              }}
            />
            <div className="flex justify-between text-xs tabular-nums text-muted-foreground">
              <span>{formatDurationMs(positionMs)}</span>
              <span>{formatDurationMs(durationMs)}</span>
            </div>
          </div>

          {/* Local Audio & Room Controls */}
          <div className="flex flex-wrap items-center justify-between gap-2 pt-1">
            <div className="flex items-center gap-2">
              <Button
                variant={state.personalPaused ? 'outline' : 'secondary'}
                size="sm"
                onClick={() => ctrl.togglePersonalPause()}
                disabled={!state.currentRoomId}
              >
                {state.personalPaused ? (
                  <>
                    <Play className="mr-1.5 h-3.5 w-3.5" />
                    {t('personalResume')}
                  </>
                ) : (
                  <>
                    <Pause className="mr-1.5 h-3.5 w-3.5" />
                    {t('personalPause')}
                  </>
                )}
              </Button>

              <Button
                variant="ghost"
                size="sm"
                onClick={() => ctrl.setMuted(!settings.muted)}
              >
                {settings.muted ? <VolumeX className="h-4 w-4" /> : <Volume2 className="h-4 w-4" />}
              </Button>

              <div className="w-24">
                <Slider
                  value={[Math.round(settings.volume * 100)]}
                  max={100}
                  step={1}
                  onValueChange={(values) => {
                    if (values[0] !== undefined) {
                      ctrl.setVolume(values[0] / 100);
                    }
                  }}
                />
              </div>
            </div>

            {isController && currentTrack && (
              <div className="flex items-center gap-2">
                <Button
                  variant="outline"
                  size="sm"
                  onClick={() =>
                    void (state.playback?.playing ? ctrl.pauseRoom() : ctrl.resumeRoom()).catch((err) =>
                      toast.error(err instanceof Error ? err.message : String(err)),
                    )
                  }
                >
                  {state.playback?.playing ? (
                    <>
                      <Pause className="mr-1.5 h-3.5 w-3.5" />
                      {t('roomPause')}
                    </>
                  ) : (
                    <>
                      <Play className="mr-1.5 h-3.5 w-3.5" />
                      {t('roomResume')}
                    </>
                  )}
                </Button>
                <Button
                  variant="outline"
                  size="sm"
                  onClick={() =>
                    void ctrl.skipRoom().catch((err) =>
                      toast.error(err instanceof Error ? err.message : String(err)),
                    )
                  }
                >
                  <SkipForward className="mr-1.5 h-3.5 w-3.5" />
                  {t('roomSkip')}
                </Button>
              </div>
            )}
          </div>
        </CardContent>
      </Card>

      {/* Main Content Tabs */}
      <Tabs
        value={activeTab}
        onValueChange={(value) => setActiveTab(value as typeof activeTab)}
        className="w-full"
      >
        <TabsList className="grid w-full grid-cols-4">
          <TabsTrigger value="queue">
            <ListMusic className="mr-1.5 h-4 w-4" />
            {t('tabQueue')} ({state.queue.length})
          </TabsTrigger>
          <TabsTrigger value="search">
            <Search className="mr-1.5 h-4 w-4" />
            {t('tabSearch')}
          </TabsTrigger>
          <TabsTrigger value="lyrics">{t('tabLyrics')}</TabsTrigger>
          <TabsTrigger value="room">
            <Users className="mr-1.5 h-4 w-4" />
            {t('tabRoom')}
          </TabsTrigger>
        </TabsList>

        {/* Queue Tab */}
        <TabsContent value="queue" className="mt-3">
          <Card className="border-border bg-card">
            <CardContent className="p-4">
              {state.queue.length === 0 ? (
                <Empty>
                  <EmptyHeader>
                    <EmptyMedia variant="icon">
                      <ListMusic className="h-6 w-6" />
                    </EmptyMedia>
                    <EmptyTitle>{t('queueEmpty')}</EmptyTitle>
                  </EmptyHeader>
                </Empty>
              ) : (
                <div className="flex flex-col gap-2">
                  {isController && (
                    <div className="flex justify-end pb-1">
                      <Button
                        variant="ghost"
                        size="sm"
                        onClick={() =>
                          void ctrl.clearQueue().catch((err) =>
                            toast.error(err instanceof Error ? err.message : String(err)),
                          )
                        }
                      >
                        <Trash2 className="mr-1.5 h-3.5 w-3.5" />
                        {t('queueClear')}
                      </Button>
                    </div>
                  )}
                  {state.queue.map((entry: QueueEntry, idx: number) => {
                    const canRemove =
                      isController || (state.identity && entry.requested_by === state.identity.id);
                    return (
                      <div
                        key={entry.entry_id}
                        className="flex items-center justify-between gap-3 rounded-lg border border-border bg-background/60 px-3 py-2"
                      >
                        <div className="min-w-0 flex-1">
                          <p className="truncate text-sm font-medium text-foreground">
                            {idx + 1}. {entry.title}
                          </p>
                          <p className="truncate text-xs text-muted-foreground">
                            {entry.artist} · {formatDurationMs(entry.duration_ms)} ·{' '}
                            {entry.requester_name || entry.requested_by}
                          </p>
                        </div>
                        {canRemove && (
                          <Button
                            variant="ghost"
                            size="sm"
                            onClick={() =>
                              void ctrl.removeQueueEntry(entry.entry_id).catch((err) =>
                                toast.error(err instanceof Error ? err.message : String(err)),
                              )
                            }
                          >
                            <Trash2 className="h-4 w-4 text-muted-foreground" />
                          </Button>
                        )}
                      </div>
                    );
                  })}
                </div>
              )}
            </CardContent>
          </Card>
        </TabsContent>

        {/* Search / Request Tab */}
        <TabsContent value="search" className="mt-3">
          <Card className="border-border bg-card">
            <CardContent className="flex flex-col gap-3 p-4">
              <div className="flex flex-wrap gap-2">
                <Input
                  value={searchQuery}
                  onChange={(e) => setSearchQuery(e.target.value)}
                  placeholder={t('searchPlaceholder')}
                  className="min-w-0 flex-1"
                  onKeyDown={(e) => {
                    if (e.key === 'Enter') {
                      void handleSearch();
                    }
                  }}
                />
                <Button onClick={() => void handleSearch()} disabled={searching || !state.currentRoomId}>
                  {searching ? <Spinner className="mr-1.5 h-4 w-4" /> : <Search className="mr-1.5 h-4 w-4" />}
                  {t('searchAction')}
                </Button>
              </div>

              {state.providers.length > 0 && (
                <div className="flex flex-wrap gap-1.5">
                  <Button
                    size="sm"
                    variant={selectedProvider === '' ? 'default' : 'outline'}
                    onClick={() => setSelectedProvider('')}
                  >
                    All
                  </Button>
                  {state.providers.map((provider: SearchProvider) => (
                    <Button
                      key={provider.id}
                      size="sm"
                      variant={selectedProvider === provider.id ? 'default' : 'outline'}
                      onClick={() => setSelectedProvider(provider.id)}
                    >
                      {provider.name}
                    </Button>
                  ))}
                </div>
              )}

              {searchResults.length === 0 ? (
                <p className="py-6 text-center text-sm text-muted-foreground">
                  {t('searchEmpty')}
                </p>
              ) : (
                <div className="flex flex-col gap-2">
                  {searchResults.map((track) => (
                    <div
                      key={track.track_ref}
                      className="flex items-center justify-between gap-3 rounded-lg border border-border bg-background/60 px-3 py-2"
                    >
                      <div className="min-w-0 flex-1">
                        <p className="truncate text-sm font-medium text-foreground">{track.title}</p>
                        <p className="truncate text-xs text-muted-foreground">
                          {track.artist} · {formatDurationMs(track.duration_ms)}
                        </p>
                      </div>
                      <Button size="sm" onClick={() => void handleAddTrack(track)}>
                        <Plus className="mr-1 h-4 w-4" />
                        {t('addToQueue')}
                      </Button>
                    </div>
                  ))}
                </div>
              )}
            </CardContent>
          </Card>
        </TabsContent>

        {/* Lyrics Tab */}
        <TabsContent value="lyrics" className="mt-3">
          <Card className="border-border bg-card">
            <CardContent className="p-4">
              {state.lyrics.length === 0 ? (
                <p className="py-8 text-center text-sm text-muted-foreground">{t('lyricsEmpty')}</p>
              ) : (
                <ScrollArea className="h-72 pr-3">
                  <div className="flex flex-col gap-2.5 text-center">
                    {state.lyrics.map((line: LyricLine, index: number) => {
                      const isActive = index === activeLyricIdx;
                      return (
                        <div
                          key={`${line.timeMs}-${index}`}
                          className={
                            isActive
                              ? 'yuzu-lyric-active text-base font-semibold text-primary'
                              : 'yuzu-lyric-active text-sm text-muted-foreground'
                          }
                        >
                          <p>{line.text || '♪'}</p>
                          {line.translation && (
                            <p className="mt-0.5 text-xs opacity-80">{line.translation}</p>
                          )}
                        </div>
                      );
                    })}
                  </div>
                </ScrollArea>
              )}
            </CardContent>
          </Card>
        </TabsContent>

        {/* Room Listeners & Radio Tab */}
        <TabsContent value="room" className="mt-3">
          <div className="grid gap-3 md:grid-cols-2">
            <Card className="border-border bg-card">
              <CardContent className="flex flex-col gap-3 p-4">
                <div className="flex items-center justify-between">
                  <h3 className="text-sm font-semibold text-foreground">{t('listenersTitle')}</h3>
                  <Badge variant="secondary">
                    {t('listenersCount', { count: String(state.listeners.length) })}
                  </Badge>
                </div>
                <div className="flex flex-wrap gap-1.5">
                  {state.listeners.map((listener: Listener) => (
                    <Badge key={listener.id} variant="outline">
                      {listener.name}
                    </Badge>
                  ))}
                </div>
              </CardContent>
            </Card>

            <Card className="border-border bg-card">
              <CardContent className="flex flex-col gap-3 p-4">
                <div className="flex items-center justify-between">
                  <h3 className="text-sm font-semibold text-foreground">{t('radioTitle')}</h3>
                  <Badge variant={state.radio ? 'default' : 'outline'}>
                    {state.radio ? t('radioActive') : t('radioInactive')}
                  </Badge>
                </div>

                {state.radio && (
                  <p className="text-xs text-muted-foreground">
                    {state.radio.description || state.radio.source}
                  </p>
                )}

                {isRadioCapable && state.radio && (
                  <Button
                    variant="outline"
                    size="sm"
                    onClick={() =>
                      void ctrl.stopRadio().catch((err) =>
                        toast.error(err instanceof Error ? err.message : String(err)),
                      )
                    }
                  >
                    {t('radioStop')}
                  </Button>
                )}

                {isRadioCapable && state.radioCatalog.length > 0 && (
                  <div className="flex flex-col gap-1.5">
                    {state.radioCatalog.map((item: RadioCatalogItem) => (
                      <div
                        key={item.source}
                        className="flex items-center justify-between gap-2 rounded-lg border border-border px-3 py-1.5"
                      >
                        <div className="min-w-0">
                          <p className="truncate text-xs font-medium text-foreground">{item.name}</p>
                          {item.description && (
                            <p className="truncate text-xs text-muted-foreground">{item.description}</p>
                          )}
                        </div>
                        <Button
                          size="sm"
                          variant="secondary"
                          onClick={() =>
                            void ctrl.startRadio(item.source).catch((err) =>
                              toast.error(err instanceof Error ? err.message : String(err)),
                            )
                          }
                        >
                          <Radio className="mr-1 h-3.5 w-3.5" />
                          {t('radioStart')}
                        </Button>
                      </div>
                    ))}
                  </div>
                )}
              </CardContent>
            </Card>
          </div>
        </TabsContent>
      </Tabs>

      {/* Connection & Room Switch Modal */}
      <ResponsiveModal
        open={state.settingsModalOpen}
        onOpenChange={(open) => ctrl.setSettingsModalOpen(open)}
      >
        <ResponsiveModalContent>
          <ResponsiveModalHeader>
            <ResponsiveModalTitle>{t('settingsTitle')}</ResponsiveModalTitle>
            <ResponsiveModalDescription>{t('guestLoginHint')}</ResponsiveModalDescription>
          </ResponsiveModalHeader>
          <ResponsiveModalBody className="flex flex-col gap-4">
            <div className="flex flex-col gap-1.5">
              <label className="text-xs font-medium text-foreground">{t('serverUrl')}</label>
              <Input
                value={draftServerUrl}
                onChange={(e) => setDraftServerUrl(e.target.value)}
                placeholder="https://jukebox.yuna.welain.com"
              />
            </div>

            <div className="flex flex-col gap-1.5">
              <label className="text-xs font-medium text-foreground">{t('nickname')}</label>
              <Input
                value={draftNickname}
                onChange={(e) => setDraftNickname(e.target.value)}
                placeholder="Orahako"
              />
            </div>

            <div className="flex flex-col gap-1.5">
              <label className="text-xs font-medium text-foreground">{t('roomPassword')}</label>
              <Input
                type="password"
                value={draftPassword}
                onChange={(e) => setDraftPassword(e.target.value)}
              />
            </div>

            <div className="flex items-center justify-between">
              <span className="text-sm text-foreground">{t('autoListen')}</span>
              <Switch
                checked={settings.autoListen}
                onCheckedChange={(checked) => ctrl.setAutoListen(checked)}
              />
            </div>

            <div className="flex items-center justify-between">
              <span className="text-sm text-foreground">{t('showMiniPlayer')}</span>
              <Switch
                checked={settings.showMiniPlayer}
                onCheckedChange={(checked) => storeActions.setShowMiniPlayer(checked)}
              />
            </div>

            {state.rooms.length > 0 && (
              <div className="flex flex-col gap-2">
                <span className="text-xs font-medium text-muted-foreground">{t('roomLabel')}</span>
                <div className="flex flex-col gap-1.5">
                  {state.rooms.map((room: RoomSummary) => (
                    <Button
                      key={room.id}
                      variant={room.id === state.currentRoomId ? 'default' : 'outline'}
                      className="justify-between"
                      onClick={() => {
                        void handleJoinRoom(room.id);
                        ctrl.setSettingsModalOpen(false);
                      }}
                    >
                      <span className="truncate">{room.name}</span>
                      {room.listener_count !== undefined && (
                        <span className="ml-2 text-xs opacity-75">
                          {t('listenersCount', { count: String(room.listener_count) })}
                        </span>
                      )}
                    </Button>
                  ))}
                </div>
              </div>
            )}
          </ResponsiveModalBody>
          <ResponsiveModalFooter>
            {state.connStatus === 'online' && (
              <Button variant="outline" onClick={() => ctrl.disconnect()}>
                {t('disconnect')}
              </Button>
            )}
            <Button onClick={() => void handleSaveAndConnect()}>
              {t('saveAndConnect')}
            </Button>
          </ResponsiveModalFooter>
        </ResponsiveModalContent>
      </ResponsiveModal>
    </div>
  );
}
