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
  ArrowRightLeft,
  Copy,
  ExternalLink,
  LogIn,
  RefreshCw,
  Shield,
  ChevronUp,
  ListMusic,
  Maximize2,
  Pause,
  Play,
  Plus,
  LockKeyhole,
  Search,
  SkipForward,
  Trash2,
  Users,
  Volume2,
  VolumeX,
} from 'lucide-react';
import { useEffect, useRef, useState } from 'react';
import { toast } from 'sonner';
import { YuzuLibraryTab, YuzuRadioPlayButton } from './library';
import { LyricsPanel } from './lyrics-panel';
import { YuzuFullscreenPlayer } from './fullscreen-player';
import { activeLineIndex } from '../player/lyrics';
import { DEFAULT_SERVER_URLS, formatDurationMs, normalizeHttpBase, resolveHttpUrl, roomCredentialKey } from '../config';
import type { YuzuControllerActions, YuzuControllerState } from '../controller';
import { useConnectionDrafts } from '../use-connection-drafts';
import type { YuzuDictionary } from '../i18n';
import type {
  Listener,
  HistoryEntry,
  OidcConfig,
  OidcDeviceAuthorization,
  StatsEntry,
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
  const connectionDrafts = useConnectionDrafts(settings, storeActions, hydrated);
  const draftServerUrl = connectionDrafts.serverUrl;
  const draftNickname = connectionDrafts.nickname;
  const setDraftServerUrl = connectionDrafts.setServerUrl;
  const setDraftNickname = connectionDrafts.setNickname;
  const selectedRoomId = state.currentRoomId || settings.lastRoomId;
  const passwordDraftKey = roomCredentialKey(draftServerUrl, selectedRoomId);
  const [passwordDraft, setPasswordDraft] = useState<{ key: string; value: string } | null>(null);
  const draftPassword = passwordDraft?.key === passwordDraftKey ? passwordDraft.value : ctrl.getRoomPassword(selectedRoomId, draftServerUrl);
  const setDraftPassword = (value: string) => setPasswordDraft({ key: passwordDraftKey, value });


  const [activeTab, setActiveTab] = useState<'queue' | 'search' | 'lyrics' | 'room' | 'library'>('queue');
  const [positionMs, setPositionMs] = useState(0);
  const [seekDraft, setSeekDraft] = useState<number | null>(null);
  const searchQuery = formDrafts[`search.${state.serverUrl}.query`] ?? '';
  const selectedProvider = formDrafts[`search.${state.serverUrl}.provider`] ?? '';
  const setSearchQuery = (value: string) => storeActions.setFormDraft(`search.${state.serverUrl}.query`, value);
  const setSelectedProvider = (value: string) => storeActions.setFormDraft(`search.${state.serverUrl}.provider`, value);
  const [searchResults, setSearchResults] = useState<SearchTrackItem[]>([]);
  const [searching, setSearching] = useState(false);
  const searchRequest = useRef(0);
  const [lastSearch, setLastSearch] = useState<{ query: string; provider: string; pages: Record<string, { offset: number; hasMore: boolean }>; hasMore: boolean } | null>(null);
  useEffect(() => {
    searchRequest.current += 1;
    setSearchResults([]);
    setLastSearch(null);
    setSearching(false);
    setPasswordRoom(null);
    setJoinPasswordDraft(null);
    return () => { searchRequest.current += 1; };
  }, [state.serverUrl]);

  const [passwordRoom, setPasswordRoom] = useState<RoomSummary | null>(null);
  const roomPasswordKey = roomCredentialKey(state.serverUrl, passwordRoom?.id ?? '');
  const [joinPasswordDraft, setJoinPasswordDraft] = useState<{ key: string; value: string } | null>(null);
  const roomPasswordDraft = joinPasswordDraft?.key === roomPasswordKey ? joinPasswordDraft.value : (passwordRoom ? ctrl.getRoomPassword(passwordRoom.id) : '');
  const setRoomPasswordDraft = (value: string) => setJoinPasswordDraft({ key: roomPasswordKey, value });
  const [passwordSubmitting, setPasswordSubmitting] = useState(false);
  const [liked, setLiked] = useState(false);
  const [fullscreenOpen, setFullscreenOpen] = useState(false);
  const [oidcConfig, setOidcConfig] = useState<OidcConfig | null>(null);
  const [oidcDevice, setOidcDevice] = useState<OidcDeviceAuthorization | null>(null);
  const [oidcLoading, setOidcLoading] = useState(false);
  const oidcAbort = useRef<AbortController | null>(null);
  useEffect(() => {
    let active = true;
    setOidcConfig(null);
    setOidcDevice(null);
    setOidcLoading(false);
    setPasswordDraft(null);
    if (state.settingsModalOpen) {
      void ctrl.getOidcConfig().then((config) => { if (active) setOidcConfig(config); }).catch((error) => { if (active) toast.error(error instanceof Error ? error.message : String(error)); });
    }
    return () => {
      active = false;
      oidcAbort.current?.abort();
      oidcAbort.current = null;
    };
  }, [ctrl, state.serverUrl, state.settingsModalOpen]);
  const cancelOidc = () => {
    oidcAbort.current?.abort();
    oidcAbort.current = null;
    setOidcDevice(null);
    setOidcLoading(false);
  };
  const startOidc = async () => {
    if (!oidcConfig || oidcLoading) return;
    const abort = new AbortController();
    oidcAbort.current = abort;
    setOidcLoading(true);
    try {
      const authorization = await ctrl.startOidcDeviceFlow(oidcConfig);
      if (abort.signal.aborted) return;
      setOidcDevice(authorization);
      await ctrl.completeOidcDeviceFlow(authorization, { signal: abort.signal });
      if (abort.signal.aborted) return;
      setOidcDevice(null);
      toast.success(t('memberLoginSuccess'));
      await ctrl.refreshRooms();
    } catch (error) {
      if (!abort.signal.aborted) {
        setOidcDevice(null);
        toast.error(error instanceof Error ? error.message : String(error));
      }
    } finally {
      if (oidcAbort.current === abort) {
        oidcAbort.current = null;
        setOidcLoading(false);
      }
    }
  };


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
  useEffect(() => { setSeekDraft(null); }, [state.currentRoomId, currentTrack?.entry_id]);
  const displayedPosition = Math.max(0, Math.min(seekDraft ?? positionMs, durationMs));
  const isController = Boolean(state.capabilities.controller);
  const isRadioCapable = Boolean(state.capabilities.radio);
  const activeLyricIdx = activeLineIndex(state.lyrics, positionMs);
  const currentRoom = state.rooms.find((room) => room.id === state.currentRoomId);
  const roomProtected = (room: RoomSummary) => room.guest_access?.mode === 'static_password' || room.guest_access?.mode === 'rotating_code';
  const bypassRoomPassword = (room: RoomSummary) => Boolean(state.identity && (state.identity.roles.includes('room_admin') || (room.id === state.currentRoomId && isController) || room.guest_access?.trusted_roles?.some((role) => state.identity?.roles.includes(role))));
  const canReadRoomData = Boolean(state.identity?.roles.includes('listener') && currentRoom && (!roomProtected(currentRoom) || bypassRoomPassword(currentRoom)));

  const coverSrc = currentTrack?.cover_url
    ? resolveHttpUrl(state.serverUrl, currentTrack.cover_url)
    : '';

  const handleSearch = async (more = false) => {
    const q = more && lastSearch ? lastSearch.query : searchQuery.trim();
    const provider = more && lastSearch ? lastSearch.provider : selectedProvider;
    const requestedPages = more && lastSearch
      ? Object.entries(lastSearch.pages).filter(([, page]) => page.hasMore)
      : (provider ? [provider] : state.providers.map((item) => item.id)).map((id) => [id, { offset: 0, hasMore: true }] as const);
    if (!q) return;
    if (requestedPages.length === 0) { toast.error(t('libNoProvider')); return; }
    const request = ++searchRequest.current;
    setSearching(true);
    try {
      const results = await Promise.allSettled(requestedPages.map(async ([id, page]) => ({ id, offset: page.offset, items: await ctrl.searchTracks(q, id, { offset: page.offset, limit: 50 }) })));
      if (request !== searchRequest.current) return;
      const pages = more && lastSearch ? { ...lastSearch.pages } : {} as Record<string, { offset: number; hasMore: boolean }>;
      for (let index = 0; index < results.length; index += 1) {
        const result = results[index];
        if (result.status === 'fulfilled') {
          const { id, offset, items } = result.value;
          pages[id] = { offset: offset + items.length, hasMore: items.length === 50 };
        } else {
          const [id, page] = requestedPages[index];
          pages[id] = page;
          toast.error(result.reason instanceof Error ? result.reason.message : String(result.reason));
        }
      }
      setSearchResults((previous) => {
        const merged = more ? [...previous] : [];
        const seen = new Set(merged.map((track) => track.track_ref));
        for (const result of results) {
          if (result.status !== 'fulfilled') continue;
          for (const track of result.value.items) {
            if (seen.has(track.track_ref)) continue;
            seen.add(track.track_ref);
            merged.push(track);
          }
        }
        return merged;
      });
      setLastSearch({ query: q, provider, pages, hasMore: Object.values(pages).some((page) => page.hasMore) });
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
      connectionDrafts.clear();
      setPasswordDraft(null);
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
      setJoinPasswordDraft(null);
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
              <Shield className="h-4 w-4" />
            </Button>
            <Button
              variant="outline"
              size="sm"
              onClick={() => ctrl.setSettingsModalOpen(true)}
            >
              <ArrowRightLeft className="mr-1.5 h-4 w-4" />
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
              value={[displayedPosition]}
              max={Math.max(durationMs, 1)}
              step={1000}
              disabled={!isController || !currentTrack || durationMs <= 0}
              aria-label={t('playbackPosition')}
              onValueChange={(values) => { if (values[0] !== undefined) setSeekDraft(values[0]); }}
              onPointerCancel={() => setSeekDraft(null)}
              onBlur={() => setSeekDraft(null)}
              onValueCommit={(values) => {
                setSeekDraft(null);
                if (values[0] !== undefined && isController) {
                  void ctrl.seekRoom(values[0]).catch((err) => {
                    toast.error(err instanceof Error ? err.message : String(err));
                  });
                }
              }}
            />
            <div className="flex justify-between text-[13px] tabular-nums text-muted-foreground">
              <span>{formatDurationMs(displayedPosition)}</span>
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
              {lastSearch?.hasMore && <Button variant="outline" disabled={searching} onClick={() => void handleSearch(true)}>{t('libLoadMore')}</Button>}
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

                {state.radio && <div className="flex flex-col gap-2">
                  <p className="break-words text-[13px] text-muted-foreground">{state.radio.description || state.radio.source}</p>
                  <Badge variant="secondary" className="w-fit">{t(state.radio.once ? 'radioModeOnce' : state.radio.shuffle ? 'radioModeShuffle' : 'radioModeSequential')}</Badge>
                  {isRadioCapable && <YuzuRadioPlayButton source={state.radio.source} state={state} ctrl={ctrl} t={t as unknown as (key: string, params?: Record<string, unknown>) => string} />}
                </div>}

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
                        <YuzuRadioPlayButton source={item.source} state={state} ctrl={ctrl} t={t as unknown as (key: string, params?: Record<string, unknown>) => string} />
                      </div>
                    ))}
                  </div>
                )}
              </CardContent>
            </Card>
            {isController && state.currentRoomId && <YuzuRoomOutput key={`output:${state.serverUrl}:${state.currentRoomId}:${state.identity?.id}`} roomId={state.currentRoomId} ctrl={ctrl} t={t as (key: string) => string} />}
            {canReadRoomData && <YuzuRoomActivity key={`activity:${state.serverUrl}:${state.currentRoomId}:${state.identity?.id}`} roomId={state.currentRoomId} ctrl={ctrl} t={t as unknown as (key: string, params?: Record<string, unknown>) => string} />}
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
        onOpenChange={(open) => { if (!open) cancelOidc(); ctrl.setSettingsModalOpen(open); }}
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
            {oidcConfig && (!state.identity || state.identity.kind === 'guest') && <section className="flex flex-col gap-3 rounded-xl bg-muted/40 p-3">
              <Button variant="outline" disabled={oidcLoading || normalizeHttpBase(draftServerUrl) !== state.serverUrl} onClick={() => void startOidc()}>{oidcLoading ? <Spinner className="mr-2 h-4 w-4" /> : <LogIn className="mr-2 h-4 w-4" />}{t('memberOidcLogin')}</Button>
              {normalizeHttpBase(draftServerUrl) !== state.serverUrl && <p className="text-sm text-muted-foreground">{t('memberOidcConnectFirst')}</p>}
              {oidcDevice && <>
                <p className="text-sm text-muted-foreground">{t('memberOidcHint')}</p>
                <div className="flex flex-wrap items-center justify-between gap-2"><span className="text-sm">{t('memberOidcUserCode')}</span><strong className="break-all font-mono tracking-wider">{oidcDevice.user_code}</strong></div>
                <div className="flex flex-wrap gap-2">
                  <Button size="sm" onClick={() => window.open(oidcDevice.verification_uri_complete || oidcDevice.verification_uri, '_blank', 'noopener,noreferrer')}><ExternalLink className="mr-1 h-4 w-4" />{t('memberOidcOpenBrowser')}</Button>
                  <Button variant="outline" size="sm" onClick={() => { const clipboard = navigator.clipboard; if (!clipboard) { toast.error(t('clipboardUnavailable')); return; } void clipboard.writeText(oidcDevice.verification_uri_complete || oidcDevice.verification_uri).then(() => toast.success(t('memberOidcCopied'))).catch((error) => toast.error(error instanceof Error ? error.message : String(error))); }}><Copy className="mr-1 h-4 w-4" />{t('memberOidcCopyLink')}</Button>
                </div>
              </>}
              {oidcLoading && <div className="flex flex-wrap items-center justify-between gap-2"><span className="text-sm text-muted-foreground">{t('memberOidcWaiting')}</span><Button variant="ghost" size="sm" onClick={cancelOidc}>{t('cancel')}</Button></div>}
            </section>}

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
                        if (roomProtected(room) && !bypassRoomPassword(room)) {
                          setPasswordRoom(room);
                          setJoinPasswordDraft(null);
                          ctrl.setSettingsModalOpen(false);
                          return;
                        }
                        void handleJoinRoom(room.id);
                        ctrl.setSettingsModalOpen(false);
                      }}
                    >
                      <span className="flex min-w-0 items-center gap-1.5">
                        {roomProtected(room) && <LockKeyhole className="h-3.5 w-3.5 shrink-0" />}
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
          {state.identity && <div className="px-4 pb-3"><Button variant="outline" disabled={oidcLoading} onClick={() => { cancelOidc(); void ctrl.logout().then(() => ctrl.setSettingsModalOpen(false)).catch((error) => toast.error(error instanceof Error ? error.message : String(error))); }}>{t('logout')}</Button></div>}
          <ResponsiveModalFooter>
            {state.connStatus === 'online' && (
              <Button variant="outline" onClick={() => ctrl.disconnect()}>
                {t('disconnect')}
              </Button>
            )}
            <Button disabled={!hydrated || oidcLoading} onClick={() => void handleSaveAndConnect()}>
              {t('saveAndConnect')}
            </Button>
          </ResponsiveModalFooter>
        </ResponsiveModalContent>
      </ResponsiveModal>

      <ResponsiveModal
        open={passwordRoom !== null}
        onOpenChange={(open) => {
          if (!open) { setPasswordRoom(null); setJoinPasswordDraft(null); }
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
            <Button variant="outline" onClick={() => { setPasswordRoom(null); setJoinPasswordDraft(null); }}>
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

function YuzuRoomOutput({ roomId, ctrl, t }: { roomId: string; ctrl: YuzuControllerActions; t: (key: string) => string }) {
  const [volume, setVolume] = useState<number | null | undefined>(undefined);
  const [error, setError] = useState('');
  const [saving, setSaving] = useState(false);
  const [reload, setReload] = useState(0);
  const active = useRef(true);
  useEffect(() => {
    active.current = true;
    setVolume(undefined);
    setError('');
    let cancelled = false;
    void ctrl.roomOutput(roomId).then((output) => { if (!cancelled) setVolume(output.volume); }).catch((reason) => { if (!cancelled) setError(reason instanceof Error ? reason.message : String(reason)); });
    return () => { cancelled = true; active.current = false; };
  }, [roomId, ctrl, reload]);
  const save = async (value: number) => {
    if (saving) return;
    setSaving(true);
    try {
      await ctrl.setRoomOutput(roomId, value);
      if (active.current) setVolume(value);
    } catch (reason) {
      if (active.current) {
        toast.error(reason instanceof Error ? reason.message : String(reason));
        setReload((value) => value + 1);
      }
    } finally {
      if (active.current) setSaving(false);
    }
  };
  return <Card className="border-border bg-card"><CardContent className="flex flex-col gap-3 p-4">
    <div className="flex items-center justify-between gap-2"><h3 className="text-sm font-semibold">{t('roomOutputTitle')}</h3>{typeof volume === 'number' && <span className="text-sm tabular-nums">{volume}%</span>}</div>
    <p className="text-[13px] text-muted-foreground">{t('roomOutputHint')}</p>
    {error ? <div className="flex flex-col gap-2"><p className="break-words text-sm text-destructive">{error}</p><Button variant="outline" size="sm" onClick={() => setReload((value) => value + 1)}>{t('refreshData')}</Button></div> : volume === undefined ? <Spinner className="h-4 w-4" /> : volume === null ? <Button variant="outline" size="sm" disabled={saving} onClick={() => void save(50)}>{t('roomOutputSet')}</Button> : <Slider aria-label={t('roomOutputTitle')} value={[volume]} max={100} step={1} disabled={saving} onValueChange={(values) => { if (values[0] !== undefined) setVolume(values[0]); }} onValueCommit={(values) => { if (values[0] !== undefined) void save(values[0]); }} />}
  </CardContent></Card>;
}

function YuzuRoomActivity({ roomId, ctrl, t }: { roomId: string; ctrl: YuzuControllerActions; t: (key: string, params?: Record<string, unknown>) => string }) {
  const [tab, setTab] = useState<'history' | 'stats'>('history');
  const [history, setHistory] = useState<HistoryEntry[]>([]);
  const [stats, setStats] = useState<StatsEntry[]>([]);
  const [loading, setLoading] = useState(false);
  const [error, setError] = useState('');
  const [reload, setReload] = useState(0);
  useEffect(() => {
    let cancelled = false;
    setLoading(true);
    setError('');
    const load = async () => {
      try {
        if (tab === 'history') { const rows = await ctrl.roomHistory(roomId); if (!cancelled) setHistory(rows); }
        else { const rows = await ctrl.roomStats(roomId); if (!cancelled) setStats(rows); }
      } catch (reason) {
        if (!cancelled) setError(reason instanceof Error ? reason.message : String(reason));
      } finally {
        if (!cancelled) setLoading(false);
      }
    };
    void load();
    return () => { cancelled = true; };
  }, [ctrl, roomId, tab, reload]);
  const rows = tab === 'history' ? history : stats;
  return <Card className="border-border bg-card md:col-span-2"><CardContent className="flex flex-col gap-3 p-4">
    <div className="flex items-center justify-between gap-2"><h3 className="text-sm font-semibold">{t('roomActivityTitle')}</h3><Button variant="ghost" size="icon-sm" disabled={loading} aria-label={t('refreshData')} onClick={() => setReload((value) => value + 1)}><RefreshCw /></Button></div>
    <Tabs value={tab} onValueChange={(value) => setTab(value as typeof tab)}><TabsList className="grid w-full grid-cols-2"><TabsTrigger value="history">{t('roomActivityHistory')}</TabsTrigger><TabsTrigger value="stats">{t('roomActivityStats')}</TabsTrigger></TabsList></Tabs>
    {loading ? <Spinner className="h-4 w-4" /> : error ? <p className="break-words text-sm text-destructive">{error}</p> : rows.length === 0 ? <p className="text-sm text-muted-foreground">{t('libNoRecentPlays')}</p> : <div className="flex max-h-80 flex-col overflow-y-auto">
      {rows.map((entry, index) => <div key={`${entry.track_ref}:${index}`} className="flex min-w-0 items-center justify-between gap-2 border-b border-border/50 py-2 last:border-0">
        <div className="min-w-0 flex-1"><p className="truncate text-sm font-medium">{entry.title}</p><p className="truncate text-[13px] text-muted-foreground">{entry.artist}{'play_count' in entry ? ` · ${t('libPlayCount', { count: entry.play_count })}` : ` · ${new Date(entry.started_at).toLocaleString()}`}</p></div>
        <Button variant="ghost" size="icon-sm" aria-label={t('addToQueue')} onClick={() => void ctrl.addTrack(entry.track_ref).catch((reason) => toast.error(reason instanceof Error ? reason.message : String(reason)))}><Plus /></Button>
      </div>)}
    </div>}
  </CardContent></Card>;
}
