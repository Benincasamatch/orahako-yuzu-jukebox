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
  ResponsiveSelect,
  Slider,
  Spinner,
  Switch,
  Tabs,
  TabsContent,
  TabsList,
  TabsTrigger,
} from '@orahako/ui-primitives';
import {
  BookOpen,
  Disc3,
  Headphones,
  Heart,
  ChevronDown,
  ChevronUp,
  ListMusic,
  Maximize2,
  Pause,
  Play,
  Plus,
  Radio,
  LockKeyhole,
  Search,
  Settings2,
  SkipForward,
  Trash2,
  Users,
  Volume2,
  VolumeX,
} from 'lucide-react';
import { useEffect, useRef, useState } from 'react';
import { toast } from 'sonner';
import { YuzuLibraryTab } from './library';
import { LyricsPanel } from './lyrics-panel';
import { YuzuFullscreenPlayer } from './fullscreen-player';
import { activeLineIndex } from '../player/lyrics';
import { DEFAULT_SERVER_URLS, formatDurationMs, normalizeHttpBase, resolveHttpUrl, roomCredentialKey } from '../config';
import type { YuzuControllerActions, YuzuControllerState } from '../controller';
import type { YuzuDictionary } from '../i18n';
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
    hydrated: ObservableSource<boolean>;
  };
  controller: YuzuControllerActions;
  onOpenAdmin: () => void;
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
  useHydrated,
  controller: ctrl,
  onOpenAdmin,
}: YuzuPageProps) {
  const settings = useStore();
  const state = useControllerState();
  const hydrated = useHydrated();
  const formDrafts = settings.formDrafts ?? {};
  const draftServerUrl = formDrafts['connection.serverUrl'] ?? settings.serverUrl;
  const draftNickname = formDrafts['connection.nickname'] ?? settings.nickname;
  const selectedRoomId = state.currentRoomId || settings.lastRoomId;
  const passwordDraftKey = `connection.password.${roomCredentialKey(draftServerUrl, selectedRoomId)}`;
  const draftPassword = formDrafts[passwordDraftKey] ?? ctrl.getRoomPassword(selectedRoomId, draftServerUrl);
  const setDraftServerUrl = (value: string) => storeActions.setFormDraft('connection.serverUrl', value);
  const setDraftNickname = (value: string) => storeActions.setFormDraft('connection.nickname', value);
  const setDraftPassword = (value: string) => storeActions.setFormDraft(passwordDraftKey, value);

  useEffect(() => {
    const session = typeof navigator === 'undefined' ? null : navigator.mediaSession;
    if (!session) return;
    const track = state.playback?.current;
    if (track) {
      session.metadata = new MediaMetadata({
        title: track.title,
        artist: track.artist,
        album: track.album ?? '',
        artwork: track.cover_url ? [{ src: track.cover_url }] : [],
      });
      if (typeof track.duration_ms === 'number' && track.duration_ms > 0) {
        try {
          session.setPositionState({
            duration: track.duration_ms / 1000,
            playbackRate: state.playback?.rate || 1,
            position: Math.min(track.duration_ms, Math.max(0, state.playback?.position_ms ?? 0)) / 1000,
          });
        } catch {
          // Some WebView builds reject invalid position state.
        }
      }
    } else {
      session.metadata = null;
    }
    session.playbackState = state.playback?.playing ? 'playing' : 'paused';
  }, [state.playback?.current, state.playback?.playing, state.playback?.position_ms, state.playback?.rate]);

  useEffect(() => {
    const session = typeof navigator === 'undefined' ? null : navigator.mediaSession;
    if (!session) return;
    const handlers: Array<[MediaSessionAction, MediaSessionActionHandler]> = [
      ['play', () => void ctrl.resumeRoom().catch(() => undefined)],
      ['pause', () => void ctrl.pauseRoom().catch(() => undefined)],
      ['nexttrack', () => void ctrl.skipRoom().catch(() => undefined)],
    ];
    for (const [action, handler] of handlers) {
      try {
        session.setActionHandler(action, handler);
      } catch {
        // Unsupported action on this WebView.
      }
    }
    return () => {
      for (const [action] of handlers) {
        try {
          session.setActionHandler(action, null);
        } catch {
          // Ignore unsupported actions.
        }
      }
    };
  }, [ctrl]);

  const [activeTab, setActiveTab] = useState<'queue' | 'search' | 'lyrics' | 'room' | 'library'>('queue');
  const [positionMs, setPositionMs] = useState(0);
  const searchQuery = formDrafts[`search.${state.serverUrl}.query`] ?? '';
  const selectedProvider = formDrafts[`search.${state.serverUrl}.provider`] ?? '';
  const setSearchQuery = (value: string) => storeActions.setFormDraft(`search.${state.serverUrl}.query`, value);
  const setSelectedProvider = (value: string) => storeActions.setFormDraft(`search.${state.serverUrl}.provider`, value);
  const [searchResults, setSearchResults] = useState<SearchTrackItem[]>([]);
  const [searching, setSearching] = useState(false);
  const searchRequest = useRef(0);
  const [lastSearch, setLastSearch] = useState<{ query: string; provider: string; nextOffset: number; hasMore: boolean } | null>(null);
  useEffect(() => {
    searchRequest.current += 1;
    setSearchResults([]);
    setLastSearch(null);
    setSearching(false);
    return () => { searchRequest.current += 1; };
  }, [state.serverUrl]);

  const [passwordRoom, setPasswordRoom] = useState<RoomSummary | null>(null);
  const roomPasswordKey = `connection.password.${roomCredentialKey(state.serverUrl, passwordRoom?.id ?? '')}`;
  const roomPasswordDraft = formDrafts[roomPasswordKey] ?? (passwordRoom ? ctrl.getRoomPassword(passwordRoom.id) : '');
  const setRoomPasswordDraft = (value: string) => storeActions.setFormDraft(roomPasswordKey, value);
  const [passwordSubmitting, setPasswordSubmitting] = useState(false);
  const [liked, setLiked] = useState(false);
  const [fullscreenOpen, setFullscreenOpen] = useState(false);


  const currentTrackRef = state.playback?.current?.track_ref || '';
  const currentProviderId = currentTrackRef.split(':')[0] || '';
  const currentProvider = state.providers.find((provider) => provider.id === currentProviderId);
  const canLike =
    Boolean(currentProvider?.owned) &&
    (currentProvider?.capabilities?.account_write?.includes('like') ?? false);

  useEffect(() => {
    let cancelled = false;
    setLiked(false);
    if (!canLike || !currentTrackRef) return;
    void ctrl
      .likeCheck(currentTrackRef)
      .then((value) => {
        if (!cancelled) setLiked(value);
      })
      .catch(() => {});
    return () => {
      cancelled = true;
    };
  }, [ctrl, canLike, currentTrackRef]);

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
  const activeLyricIdx = activeLineIndex(state.lyrics, positionMs);

  const coverSrc = currentTrack?.cover_url
    ? resolveHttpUrl(state.serverUrl, currentTrack.cover_url)
    : '';

  const handleSearch = async (more = false) => {
    const q = more && lastSearch ? lastSearch.query : searchQuery.trim();
    const provider = more && lastSearch ? lastSearch.provider : selectedProvider;
    const offset = more && lastSearch ? lastSearch.nextOffset : 0;
    if (!q) return;
    const request = ++searchRequest.current;
    setSearching(true);
    try {
      const items = await ctrl.searchTracks(q, provider || undefined, { offset, limit: 50 });
      if (request !== searchRequest.current) return;
      setSearchResults((previous) => {
        if (!more) return items;
        const seen = new Set(previous.map((track) => track.track_ref));
        return [...previous, ...items.filter((track) => !seen.has(track.track_ref))];
      });
      setLastSearch({ query: q, provider, nextOffset: offset + 50, hasMore: items.length >= 50 });
    } catch (error) {
      if (request === searchRequest.current) toast.error(error instanceof Error ? error.message : String(error));
    } finally {
      if (request === searchRequest.current) setSearching(false);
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
        roomId: normalizeHttpBase(draftServerUrl) === state.serverUrl ? selectedRoomId || undefined : undefined,
        password: draftPassword || undefined,
      });
      ctrl.setSettingsModalOpen(false);
      await ctrl.refreshRooms();
    } catch (error) {
      toast.error(error instanceof Error ? error.message : String(error));
    }
  };

  const handleJoinRoom = async (roomId: string, password?: string) => {
    try {
      await ctrl.joinRoom(roomId, password || undefined);
    } catch (error) {
      toast.error(error instanceof Error ? error.message : String(error));
    }
  };


  const handlePasswordJoin = async () => {
    if (!passwordRoom) return;
    setPasswordSubmitting(true);
    try {
      await ctrl.joinRoom(passwordRoom.id, roomPasswordDraft || undefined);
      setPasswordRoom(null);
    } catch (error) {
      toast.error(error instanceof Error ? error.message : String(error));
    } finally {
      setPasswordSubmitting(false);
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
      className="mx-auto flex w-full max-w-4xl flex-col gap-3 px-4 pt-3 font-sans antialiased"
      style={{
        paddingBottom: 'calc(var(--mobile-bottom-nav-height, 0px) + var(--safe-area-inset-bottom, 0px) + 5rem)',
      }}
    >
      {/* Connection & Room Header Strip */}
      <Card className="border-border bg-card">
        <CardContent className="flex flex-wrap items-center justify-between gap-3 p-3">
          <div className="flex min-w-0 items-center gap-2.5">
            <div className="flex h-9 w-9 shrink-0 items-center justify-center rounded-xl bg-primary/10 text-primary">
              <Headphones className="h-5 w-5" />
            </div>
            <div className="min-w-0">
              <div className="flex min-w-0 items-center gap-2">
                <span className="truncate text-[15px] font-semibold text-foreground">
                  {state.currentRoomId ? state.currentRoomName : t('noRoomSelected')}
                </span>
                <Badge variant={statusBadgeVariant} className="shrink-0">
                  {statusText}
                </Badge>
              </div>
              <p className="truncate text-[13px] text-muted-foreground">
                {state.serverUrl.replace(/^https?:\/\//, '')}
                {state.identity ? ` · ${state.identity.name}` : ''}
              </p>
            </div>
          </div>

          <div className="flex shrink-0 flex-wrap items-center gap-2">
            <Button
              variant="outline"
              size="sm"
              aria-label={t('adminTitle')}
              title={t('adminTitle')}
              onClick={onOpenAdmin}
            >
              <Settings2 className="h-4 w-4" />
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
        <CardContent className="flex flex-col gap-3 p-3">
          <div className="flex items-center gap-4">
            <div className="relative h-16 w-16 shrink-0 overflow-hidden rounded-xl bg-muted">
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
              <div className="flex min-w-0 flex-wrap items-center gap-2">
                <h2 className={`min-w-0 flex-1 text-[17px] font-semibold leading-snug text-foreground ${currentTrack ? 'truncate' : 'whitespace-normal break-words'}`}>
                  {currentTrack ? currentTrack.title : t('widgetEmptyTrack')}
                </h2>
                {currentTrack && (
                  <Badge variant={state.playback?.playing ? 'default' : 'secondary'} className="shrink-0">
                    {state.playback?.playing ? t('playing') : t('paused')}
                  </Badge>
                )}
                {currentTrack && (
                  <Button
                    variant="ghost"
                    size="sm"
                    className="ml-auto h-7 w-7 shrink-0 p-0"
                    aria-label={t('fullscreenPlayer')}
                    onClick={() => setFullscreenOpen(true)}
                  >
                    <Maximize2 className="h-4 w-4" />
                  </Button>
                )}
              </div>
              <p className={`mt-0.5 text-[15px] text-muted-foreground ${currentTrack ? 'truncate' : 'whitespace-normal break-words'}`}>
                {currentTrack ? currentTrack.artist : state.currentRoomId ? t('queueEmpty') : t('guestLoginHint')}
              </p>
              {currentTrack && (
                <p className="mt-1 truncate text-[13px] text-muted-foreground">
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
            <div className="flex justify-between text-[13px] tabular-nums text-muted-foreground">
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

              {currentTrack && canLike && (
                <Button
                  variant="ghost"
                  size="sm"
                  aria-label={liked ? t('liked') : t('like')}
                  onClick={() =>
                    void ctrl
                      .likeTrack(currentTrackRef)
                      .then(() => {
                        setLiked(true);
                        toast.success(t('liked'));
                      })
                      .catch((err) => toast.error(err instanceof Error ? err.message : String(err)))
                  }
                >
                  <Heart className={`h-4 w-4 ${liked ? 'fill-current text-primary' : ''}`} />
                </Button>
              )}
              <Button
                variant="ghost"
                size="sm"
                onClick={() => ctrl.setMuted(!settings.muted)}
                aria-label={t('volume')}
                aria-pressed={settings.muted}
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
        <div>
          <TabsList className="yuzu-main-tabs grid h-auto w-full grid-cols-5 gap-0.5">
          <TabsTrigger value="queue" className="flex items-center justify-center gap-1 px-0.5 text-[13px]">
            <span className="relative inline-flex shrink-0">
              <ListMusic className="h-3.5 w-3.5" />
              {state.queue.length > 0 && (
                <span className="absolute -right-0.5 -top-1.5 flex h-3 min-w-[12px] items-center justify-center rounded-full bg-primary px-0.5 text-[9px] font-medium leading-none text-primary-foreground">
                  {state.queue.length > 99 ? '99+' : state.queue.length}
                </span>
              )}
            </span>
            <span className="min-w-0 max-w-full whitespace-normal break-words text-center leading-tight">{t('tabQueue')}</span>
          </TabsTrigger>
          <TabsTrigger value="search" className="flex items-center justify-center gap-1 px-0.5 text-[13px]">
            <Search className="h-3.5 w-3.5 shrink-0" />
            <span className="min-w-0 max-w-full whitespace-normal break-words text-center leading-tight">{t('tabSearch')}</span>
          </TabsTrigger>
          <TabsTrigger value="lyrics" className="flex items-center justify-center gap-1 px-0.5 text-[13px]">
            <Disc3 className="h-3.5 w-3.5 shrink-0" />
            <span className="min-w-0 max-w-full whitespace-normal break-words text-center leading-tight">{t('tabLyrics')}</span>
          </TabsTrigger>
          <TabsTrigger value="room" className="flex items-center justify-center gap-1 px-0.5 text-[13px]">
            <Users className="h-3.5 w-3.5 shrink-0" />
            <span className="min-w-0 max-w-full whitespace-normal break-words text-center leading-tight">{t('tabRoom')}</span>
          </TabsTrigger>
          <TabsTrigger value="library" className="flex items-center justify-center gap-1 px-0.5 text-[13px]">
            <BookOpen className="h-3.5 w-3.5 shrink-0" />
            <span className="min-w-0 max-w-full whitespace-normal break-words text-center leading-tight">{t('tabLibrary')}</span>
          </TabsTrigger>
          </TabsList>
        </div>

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
                        className="flex items-center justify-between gap-3 border-b border-border/50 px-1 py-3 last:border-0"
                      >
                        <div className="min-w-0 flex-1">
                          <p className="truncate text-[15px] font-medium text-foreground">
                            {idx + 1}. {entry.title}
                          </p>
                          <p className="truncate text-[13px] text-muted-foreground">
                            {entry.artist} · {formatDurationMs(entry.duration_ms)} ·{' '}
                            {entry.requester_name || entry.requested_by}
                          </p>
                        </div>
                        {isController && <div className="flex shrink-0 gap-1">
                          <Button variant="ghost" size="icon-sm" aria-label={t('queueMoveUp')} disabled={idx === 0} onClick={() => void ctrl.moveQueueEntry(entry.entry_id, idx - 1).catch((error) => toast.error(String(error)))}><ChevronUp /></Button>
                          <Button variant="ghost" size="icon-sm" aria-label={t('queueMoveDown')} disabled={idx === state.queue.length - 1} onClick={() => void ctrl.moveQueueEntry(entry.entry_id, idx + 1).catch((error) => toast.error(String(error)))}><ChevronDown /></Button>
                        </div>}
                        {canRemove && (
                          <Button
                            variant="ghost"
                            size="sm"
                            aria-label={t('queueRemove')}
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
                  disabled={!hydrated}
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
                    disabled={!hydrated}
                  >
                    {t('allProviders')}
                  </Button>
                  {state.providers.map((provider: SearchProvider) => (
                    <Button
                      key={provider.id}
                      size="sm"
                      variant={selectedProvider === provider.id ? 'default' : 'outline'}
                      onClick={() => setSelectedProvider(provider.id)}
                      disabled={!hydrated}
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
                      className="flex items-center justify-between gap-3 border-b border-border/50 px-1 py-3 last:border-0"
                    >
                      <div className="min-w-0 flex-1">
                        <p className="truncate text-[15px] font-medium text-foreground">{track.title}</p>
                        <p className="truncate text-[13px] text-muted-foreground">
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
              {searchResults.length > 0 && lastSearch?.hasMore && <Button variant="outline" disabled={searching} onClick={() => void handleSearch(true)}>{t('libLoadMore')}</Button>}
            </CardContent>
          </Card>
        </TabsContent>

        {/* Lyrics Tab */}
        <TabsContent value="lyrics" className="mt-3">
          <Card className="border-border bg-card">
            <CardContent className="p-4">
              <div className="h-80 min-h-0">
                <LyricsPanel
                  lines={state.lyrics}
                  activeIndex={activeLyricIdx}
                  emptyText={t('lyricsEmpty')}
                  followText={t('followLyrics')}
                  onSeek={isController && currentTrack ? (position) => void ctrl.seekRoom(position).catch((error) => toast.error(String(error))) : undefined}
                />
              </div>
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
                  <p className="text-[13px] text-muted-foreground">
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
                        className="flex items-center justify-between gap-2 border-b border-border/50 px-1 py-2 last:border-0"
                      >
                        <div className="min-w-0">
                          <p className="truncate text-xs font-medium text-foreground">{item.name}</p>
                          {item.description && (
                            <p className="truncate text-[13px] text-muted-foreground">{item.description}</p>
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
        <TabsContent value="library" className="mt-3">
          <YuzuLibraryTab
            t={t as unknown as (key: string, params?: Record<string, unknown>) => string}
            state={state}
            ctrl={ctrl}
            formDrafts={formDrafts}
            onFormDraftChange={storeActions.setFormDraft}
            hydrated={hydrated}
          />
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
            <fieldset disabled={!hydrated} className="contents">
            <div className="flex flex-col gap-1.5">
              <label className="text-[13px] font-medium text-foreground">{t('serverUrl')}</label>
              <ResponsiveSelect
                value={DEFAULT_SERVER_URLS.some((url) => url === normalizeHttpBase(draftServerUrl)) ? normalizeHttpBase(draftServerUrl) : 'custom'}
                onValueChange={(value) => setDraftServerUrl(value === 'custom' ? '' : value)}
                items={[...DEFAULT_SERVER_URLS.map((url) => ({ value: url, label: new URL(url).hostname })), { value: 'custom', label: t('customServer') }]}
                ariaLabel={t('serverUrl')}
              />
              <Input
                type="url"
                name="jukebox-server"
                autoComplete="url"
                value={draftServerUrl}
                onChange={(e) => setDraftServerUrl(e.target.value)}
                placeholder="https://jukebox.yuna.welain.com"
              />
            </div>

            <div className="flex flex-col gap-1.5">
              <label className="text-[13px] font-medium text-foreground">{t('nickname')}</label>
              <Input
                name="jukebox-nickname"
                autoComplete="nickname"
                value={draftNickname}
                onChange={(e) => setDraftNickname(e.target.value)}
                placeholder="Orahako"
              />
            </div>

            <div className="flex flex-col gap-1.5">
              <label className="text-[13px] font-medium text-foreground">{t('roomPassword')}</label>
              <Input
                type="password"
                name="jukebox-room-password"
                autoComplete="current-password"
                value={draftPassword}
                onChange={(e) => setDraftPassword(e.target.value)}
              />
            </div>

            <div className="flex items-center justify-between">
            {state.identity && (
              <Button
                variant="outline"
                onClick={() => {
                  ctrl.logout();
                  ctrl.setSettingsModalOpen(false);
                }}
              >
                {t('logout')}
              </Button>
            )}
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
                        if (room.guest_access?.mode === 'static_password' || room.has_password === true) {
                          setPasswordRoom(room);
                          ctrl.setSettingsModalOpen(false);
                          return;
                        }
                        void handleJoinRoom(room.id);
                        ctrl.setSettingsModalOpen(false);
                      }}
                    >
                      <span className="flex min-w-0 items-center gap-1.5">
                        {(room.guest_access?.mode === 'static_password' || room.has_password) && <LockKeyhole className="h-3.5 w-3.5 shrink-0" />}
                        <span className="truncate">{room.name}</span>
                      </span>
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
            </fieldset>
          </ResponsiveModalBody>
          <ResponsiveModalFooter>
            {state.connStatus === 'online' && (
              <Button variant="outline" onClick={() => ctrl.disconnect()}>
                {t('disconnect')}
              </Button>
            )}
            <Button disabled={!hydrated} onClick={() => void handleSaveAndConnect()}>
              {t('saveAndConnect')}
            </Button>
          </ResponsiveModalFooter>
        </ResponsiveModalContent>
      </ResponsiveModal>

      <ResponsiveModal
        open={passwordRoom !== null}
        onOpenChange={(open) => {
          if (!open) setPasswordRoom(null);
        }}
      >
        <ResponsiveModalContent>
          <ResponsiveModalHeader>
            <ResponsiveModalTitle>{t('roomPasswordTitle')}</ResponsiveModalTitle>
            <ResponsiveModalDescription>
              {passwordRoom?.name} · {t('roomPasswordHint')}
            </ResponsiveModalDescription>
          </ResponsiveModalHeader>
          <ResponsiveModalBody>
            <Input
              type="password"
              name="jukebox-room-password"
              autoComplete="current-password"
              disabled={!hydrated}
              autoFocus
              value={roomPasswordDraft}
              onChange={(e) => setRoomPasswordDraft(e.target.value)}
              onKeyDown={(e) => {
                if (e.key === 'Enter' && roomPasswordDraft && !passwordSubmitting) {
                  void handlePasswordJoin();
                }
              }}
            />
          </ResponsiveModalBody>
          <ResponsiveModalFooter>
            <Button variant="outline" onClick={() => setPasswordRoom(null)}>
              {t('cancel')}
            </Button>
            <Button
              disabled={!hydrated || !roomPasswordDraft || passwordSubmitting}
              onClick={() => void handlePasswordJoin()}
            >
              {t('joinRoom')}
            </Button>
          </ResponsiveModalFooter>
        </ResponsiveModalContent>
      </ResponsiveModal>

      <YuzuFullscreenPlayer
        open={fullscreenOpen}
        onOpenChange={setFullscreenOpen}
        state={state}
        controller={ctrl}
        coverSrc={coverSrc}
        positionMs={positionMs}
        volume={settings.volume}
        muted={settings.muted}
        t={t as (key: string) => string}
      />
    </div>
  );
}
