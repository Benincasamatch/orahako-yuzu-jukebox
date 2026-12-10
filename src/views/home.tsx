import {
  Button,
  DropdownMenu,
  DropdownMenuContent,
  DropdownMenuItem,
  DropdownMenuTrigger,
  GroupedList,
  GroupedListIcon,
  GroupedListItem,
  Spinner,
} from '@orahako/ui-primitives';
import { BookOpen, ChevronDown, ChevronRight, Clock, Flame, Headphones, Plus, Radio } from 'lucide-react';
import { useEffect, useState } from 'react';
import { toast } from 'sonner';
import { resolveHttpUrl } from '../config';
import type { HistoryEntry, HotTrack, PlaylistInfo } from '../protocol/types';
import type { ViewProps } from './props';
import { useEnqueue } from './use-enqueue';

const VISIBLE_RADIO_COUNT = 3;

function errorText(error: unknown): string {
  return error instanceof Error ? error.message : String(error);
}

export function HomeView({ t, state, ctrl, route, navigate, onNeedRoom, onOpenSettings }: ViewProps) {
  const [history, setHistory] = useState<HistoryEntry[]>([]);
  const [hot, setHot] = useState<HotTrack[]>([]);
  const [playlists, setPlaylists] = useState<PlaylistInfo[]>([]);
  const [loading, setLoading] = useState(false);
  const online = state.connStatus === 'online';
  const canRadio = Boolean(state.capabilities.radio);
  const currentRoom = state.rooms.find((room) => room.id === state.currentRoomId);
  const listeners = state.listeners.length || currentRoom?.listener_count || 0;
  const enqueue = useEnqueue({ ctrl, canAdd: Boolean(state.currentRoomId), onNeedRoom });

  useEffect(() => {
    if (!online) {
      setHistory([]);
      setHot([]);
      setPlaylists([]);
      return;
    }
    let cancelled = false;
    setLoading(true);
    void Promise.allSettled([ctrl.myHistory(10), ctrl.hotTracks(7, 10), ctrl.listPlaylists()])
      .then(([historyRes, hotRes, playlistsRes]) => {
        if (cancelled) return;
        const errors: unknown[] = [];
        if (historyRes.status === 'fulfilled') setHistory(historyRes.value);
        else { setHistory([]); errors.push(historyRes.reason); }
        if (hotRes.status === 'fulfilled') setHot(hotRes.value);
        else { setHot([]); errors.push(hotRes.reason); }
        if (playlistsRes.status === 'fulfilled') setPlaylists(playlistsRes.value.slice(0, 10));
        else { setPlaylists([]); errors.push(playlistsRes.reason); }
        if (errors.length === 3) toast.error(errorText(errors[0]));
      })
      .finally(() => {
        if (!cancelled) setLoading(false);
      });
    return () => {
      cancelled = true;
    };
  }, [ctrl, online, state.serverUrl, state.currentRoomId]);

  const statusText = state.connStatus === 'online'
    ? t('statusOnline')
    : state.connStatus === 'connecting'
      ? t('statusConnecting')
      : state.connStatus === 'reconnecting'
        ? t('statusReconnecting')
        : state.connStatus === 'offline'
          ? t('statusOffline')
          : t('statusIdle');

  return (
    <div className="flex min-w-0 flex-col gap-6">
      {/* Contextual banners only when offline, unjoined, or radio is active */}
      {(!online || !state.currentRoomId || state.radio) && (
        <div className="flex min-w-0 flex-col gap-2">
          {state.radio && (
            <div className="flex items-center justify-between gap-2 rounded-xl bg-primary/10 px-3 py-1.5 text-xs text-primary dark:bg-primary/14">
              <span className="flex min-w-0 items-center gap-2">
                <Radio className="h-3.5 w-3.5 shrink-0" />
                <span className="min-w-0 truncate">
                  <span className="font-medium">{t('shellRadioActive')}</span>
                  {(state.radio.description || state.radio.source) ? ` · ${state.radio.description || state.radio.source}` : ''}
                </span>
              </span>
              {canRadio && (
                <Button
                  size="sm"
                  variant="ghost"
                  className="h-6 shrink-0 rounded-full px-2 text-xs text-primary hover:bg-primary/15 hover:text-primary"
                  onClick={() => void ctrl.stopRadio().catch((error) => toast.error(errorText(error)))}
                >
                  {t('shellStopRadio')}
                </Button>
              )}
            </div>
          )}

          {(!online || !state.currentRoomId) && (
            <div className="flex items-center justify-between gap-3 rounded-2xl bg-muted/50 px-4 py-3">
              <div className="flex min-w-0 items-center gap-2.5">
                <span className="grid h-8 w-8 shrink-0 place-items-center rounded-lg bg-primary/10 text-primary">
                  <Headphones className="h-4 w-4" />
                </span>
                <p className="min-w-0 truncate text-[13px] text-muted-foreground">
                  {!online ? statusText : t('libNeedRoom')}
                </p>
              </div>
              <Button size="sm" className="shrink-0 rounded-full" onClick={!online ? onOpenSettings : onNeedRoom}>
                {!online ? t('shellConnectServer') : t('shellChooseRoom')}
              </Button>
            </div>
          )}
        </div>
      )}

      {online && loading && history.length === 0 && hot.length === 0 && playlists.length === 0 ? (
        <Spinner className="mx-auto my-8 h-5 w-5" />
      ) : online && (
        <>
          {/* Playlists: horizontal snap shelf on mobile, clean frameless grid on desktop */}
          {playlists.length > 0 && (
            <section className="flex min-w-0 flex-col gap-2.5">
              <header className="flex items-center justify-between gap-2">
                <h2 className="text-[15px] font-semibold tracking-tight text-foreground">{t('shellMyPlaylists')}</h2>
                <Button
                  variant="ghost"
                  size="sm"
                  className="h-7 px-2 text-xs text-muted-foreground hover:text-foreground"
                  onClick={() => navigate({ ...route, view: 'library', detail: null })}
                >
                  {t('shellSeeAll')}
                  <ChevronRight className="ml-0.5 h-3.5 w-3.5" />
                </Button>
              </header>
              <div className="-mx-1 flex snap-x snap-mandatory gap-3 overflow-x-auto px-1 pb-1 md:mx-0 md:grid md:grid-cols-[repeat(auto-fill,minmax(9.5rem,11.25rem))] md:gap-4 md:overflow-visible md:px-0">
                {playlists.map((playlist) => (
                  <button
                    key={playlist.id}
                    type="button"
                    onClick={() => navigate({ ...route, view: 'library', detail: { kind: 'playlist', id: playlist.id } })}
                    className="group flex w-32 shrink-0 snap-start flex-col gap-1.5 text-left md:w-auto"
                  >
                    <div className="aspect-square w-full overflow-hidden rounded-xl bg-muted shadow-xs ring-1 ring-border/40">
                      {playlist.cover_url ? (
                        <img
                          src={resolveHttpUrl(state.serverUrl, playlist.cover_url)}
                          alt=""
                          className="h-full w-full object-cover transition-transform duration-300 group-hover:scale-105"
                          loading="lazy"
                        />
                      ) : (
                        <div className="flex h-full w-full items-center justify-center text-muted-foreground/70">
                          <BookOpen className="h-7 w-7" />
                        </div>
                      )}
                    </div>
                    <div className="min-w-0 px-0.5">
                      <p className="truncate text-[13px] font-medium leading-snug text-foreground">{playlist.name}</p>
                      <p className="truncate text-[11px] text-muted-foreground">
                        {t('libTrackCount', { count: playlist.track_count })}
                      </p>
                    </div>
                  </button>
                ))}
              </div>
            </section>
          )}

          {/* Radio catalog */}
          {state.radioCatalog.length > 0 && (() => {
            const visibleRadios = state.radioCatalog.slice(0, VISIBLE_RADIO_COUNT);
            const overflowRadios = state.radioCatalog.slice(VISIBLE_RADIO_COUNT);
            return (
              <section className="flex min-w-0 flex-col gap-2.5">
                <header className="flex items-center justify-between gap-2">
                  <h2 className="text-[15px] font-semibold tracking-tight text-foreground">{t('shellRadio')}</h2>
                  {overflowRadios.length > 0 && (
                    <DropdownMenu>
                      <DropdownMenuTrigger asChild>
                        <Button variant="ghost" size="sm" className="h-7 px-2 text-xs text-muted-foreground hover:text-foreground">
                          {t('shellMoreRadios', { count: overflowRadios.length })}
                          <ChevronDown className="ml-0.5 h-3.5 w-3.5" />
                        </Button>
                      </DropdownMenuTrigger>
                      <DropdownMenuContent align="end" className="max-h-72 w-64 overflow-y-auto">
                        {overflowRadios.map((source) => (
                          <DropdownMenuItem
                            key={source.source}
                            onSelect={() => navigate({ ...route, view: 'home', detail: { kind: 'source', source: source.source } })}
                            className="flex flex-col items-start gap-0.5"
                          >
                            <span className="w-full truncate text-[13px] font-medium">{source.name}</span>
                            {source.description && (
                              <span className="w-full truncate text-[11px] text-muted-foreground">{source.description}</span>
                            )}
                          </DropdownMenuItem>
                        ))}
                      </DropdownMenuContent>
                    </DropdownMenu>
                  )}
                </header>
                <GroupedList inset="icon" className="md:hidden">
                  {visibleRadios.map((source) => (
                    <GroupedListItem
                      key={source.source}
                      icon={<GroupedListIcon><Radio className="h-4 w-4" /></GroupedListIcon>}
                      title={source.name}
                      description={source.description || undefined}
                      chevron
                      onClick={() => navigate({ ...route, view: 'home', detail: { kind: 'source', source: source.source } })}
                    />
                  ))}
                </GroupedList>
                <div className="hidden gap-3 md:grid md:grid-cols-3">
                  {visibleRadios.map((source) => (
                    <button
                      key={source.source}
                      type="button"
                      onClick={() => navigate({ ...route, view: 'home', detail: { kind: 'source', source: source.source } })}
                      className="flex min-w-0 items-center gap-3 rounded-xl bg-card px-3.5 py-3 text-left shadow-xs ring-1 ring-border/50 transition-colors hover:bg-muted/50"
                    >
                      <GroupedListIcon><Radio className="h-4 w-4" /></GroupedListIcon>
                      <span className="min-w-0 flex-1">
                        <span className="block truncate text-[13px] font-medium text-foreground">{source.name}</span>
                        {source.description && (
                          <span className="block truncate text-[11px] text-muted-foreground">{source.description}</span>
                        )}
                      </span>
                      <ChevronRight className="h-4 w-4 shrink-0 text-muted-foreground" />
                    </button>
                  ))}
                </div>
              </section>
            );
          })()}

          {/* Recent & Trending using iOS-style GroupedList */}
          {(history.length > 0 || hot.length > 0) && (
            <div className="grid min-w-0 gap-5 lg:grid-cols-2">
              {hot.length > 0 && (
                <section className="flex min-w-0 flex-col gap-2.5">
                  <header className="flex items-center gap-1.5">
                    <Flame className="h-4 w-4 shrink-0 text-primary" />
                    <h2 className="text-[15px] font-semibold tracking-tight text-foreground">{t('shellHot')}</h2>
                  </header>
                  <GroupedList inset="edge">
                    {hot.map((entry, index) => (
                      <GroupedListItem
                        key={`${entry.track_ref}:${index}`}
                        icon={(
                          <span className={`w-5 text-center font-mono text-xs font-semibold tabular-nums ${index < 3 ? 'text-primary' : 'text-muted-foreground'}`}>
                            {index + 1}
                          </span>
                        )}
                        title={entry.title}
                        description={`${entry.artist ? `${entry.artist} · ` : ''}${t('libPlayCount', { count: entry.play_count })}`}
                        trailing={(
                          <Button
                            size="icon-sm"
                            variant="ghost"
                            className="rounded-full"
                            aria-label={t('shellAddToQueue')}
                            title={t('shellAddToQueue')}
                            onClick={() => enqueue.enqueue(entry.track_ref)}
                          >
                            <Plus className="h-4 w-4" />
                          </Button>
                        )}
                      />
                    ))}
                  </GroupedList>
                </section>
              )}

              {history.length > 0 && (
                <section className="flex min-w-0 flex-col gap-2.5">
                  <header className="flex items-center gap-1.5">
                    <Clock className="h-4 w-4 shrink-0 text-muted-foreground" />
                    <h2 className="text-[15px] font-semibold tracking-tight text-foreground">{t('shellRecent')}</h2>
                  </header>
                  <GroupedList inset="edge">
                    {history.map((entry, index) => (
                      <GroupedListItem
                        key={`${entry.track_ref}:${index}`}
                        title={entry.title}
                        description={entry.artist || undefined}
                        trailing={(
                          <Button
                            size="icon-sm"
                            variant="ghost"
                            className="rounded-full"
                            aria-label={t('shellAddToQueue')}
                            title={t('shellAddToQueue')}
                            onClick={() => enqueue.enqueue(entry.track_ref)}
                          >
                            <Plus className="h-4 w-4" />
                          </Button>
                        )}
                      />
                    ))}
                  </GroupedList>
                </section>
              )}
            </div>
          )}
        </>
      )}
    </div>
  );
}
