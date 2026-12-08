import { Badge, Button, Card, CardContent, DropdownMenu, DropdownMenuContent, DropdownMenuItem, DropdownMenuTrigger, Spinner } from '@orahako/ui-primitives';
import { BookOpen, ChevronDown, ChevronRight, Clock, Flame, Headphones, Plus, Radio, Settings, Shield, Users } from 'lucide-react';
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

export function HomeView({ t, state, ctrl, route, navigate, onNeedRoom, onOpenAdmin, onOpenSettings }: ViewProps) {
  const [history, setHistory] = useState<HistoryEntry[]>([]);
  const [hot, setHot] = useState<HotTrack[]>([]);
  const [playlists, setPlaylists] = useState<PlaylistInfo[]>([]);
  const [loading, setLoading] = useState(false);
  const online = state.connStatus === 'online';
  const canAdmin = Boolean(state.identity?.roles.some((role) => role === 'room_admin' || role === 'media_admin'));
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
    void Promise.all([ctrl.myHistory(10), ctrl.hotTracks(7, 10), ctrl.listPlaylists()])
      .then(([nextHistory, nextHot, nextPlaylists]) => {
        if (cancelled) return;
        setHistory(nextHistory);
        setHot(nextHot);
        setPlaylists(nextPlaylists.slice(0, 10));
      })
      .catch((error) => {
        if (!cancelled) toast.error(errorText(error));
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
    <div className="flex min-w-0 flex-col gap-5">
      {/* Room & connection strip */}
      <Card className="border-border bg-card">
        <CardContent className="flex flex-wrap items-center justify-between gap-3 p-4">
          <div className="flex min-w-0 items-center gap-3">
            <div className="grid h-10 w-10 shrink-0 place-items-center rounded-xl bg-primary/10 text-primary">
              {state.radio ? <Radio className="h-5 w-5" /> : <Headphones className="h-5 w-5" />}
            </div>
            <div className="min-w-0">
              <div className="flex min-w-0 items-center gap-2">
                <p className="truncate text-[15px] font-semibold text-foreground">
                  {state.currentRoomId ? state.currentRoomName : t('noRoomSelected')}
                </p>
                <Badge variant={online ? 'default' : 'outline'} className="shrink-0">{statusText}</Badge>
              </div>
              <p className="truncate text-[13px] text-muted-foreground">
                {state.serverUrl.replace(/^https?:\/\//, '')}
                {state.identity ? ` · ${state.identity.name}` : ''}
                {listeners > 0 ? ` · ${t('listenersCount', { count: String(listeners) })}` : ''}
              </p>
            </div>
          </div>
          <div className="flex shrink-0 flex-wrap items-center gap-2">
            <Button variant="outline" size="sm" onClick={onNeedRoom}>
              <Users className="mr-1.5 h-4 w-4" />
              {t('shellChooseRoom')}
            </Button>
            {canAdmin && (
              <Button variant="outline" size="sm" onClick={onOpenAdmin}>
                <Shield className="mr-1.5 h-4 w-4" />
                {t('shellAdmin')}
              </Button>
            )}
            <Button variant="ghost" size="sm" onClick={onOpenSettings} aria-label={t('shellSettings')} title={t('shellSettings')}>
              <Settings className="mr-1.5 h-4 w-4" />
              <span className="hidden sm:inline">{t('shellSettings')}</span>
            </Button>
          </div>
        </CardContent>
        {state.radio && (
          <div className="flex flex-wrap items-center justify-between gap-2 border-t border-border/60 bg-muted/30 px-4 py-2 text-xs">
            <span className="flex min-w-0 items-center gap-2 text-muted-foreground">
              <Radio className="h-3.5 w-3.5 shrink-0 text-primary" />
              <span className="font-medium text-foreground">{t('shellRadioActive')}</span>
              <span className="truncate">{state.radio.description || state.radio.source}</span>
            </span>
            {canRadio && (
              <Button size="sm" variant="ghost" className="h-7 px-2 text-xs" onClick={() => void ctrl.stopRadio().catch((error) => toast.error(errorText(error)))}>
                {t('shellStopRadio')}
              </Button>
            )}
          </div>
        )}
      </Card>

      {(!online || !state.currentRoomId) && (
        <Card className="border-dashed border-border bg-card">
          <CardContent className="flex flex-wrap items-center justify-between gap-3 p-4">
            <p className="min-w-0 text-[13px] text-muted-foreground">
              {!online ? statusText : t('libNeedRoom')}
            </p>
            <Button size="sm" onClick={!online ? onOpenSettings : onNeedRoom}>
              {!online ? t('shellConnectServer') : t('shellChooseRoom')}
            </Button>
          </CardContent>
        </Card>
      )}

      {online && loading && history.length === 0 && hot.length === 0 && playlists.length === 0 ? (
        <Spinner className="mx-auto my-8 h-5 w-5" />
      ) : online && (
        <>
          {/* Playlists grid (carries real cover art) */}
          {playlists.length > 0 && (
            <section className="flex min-w-0 flex-col gap-3">
              <header className="flex items-center justify-between gap-2">
                <h2 className="text-sm font-semibold text-foreground">{t('shellMyPlaylists')}</h2>
                <Button variant="ghost" size="sm" onClick={() => navigate({ ...route, view: 'library', detail: null })}>
                  {t('shellSeeAll')}
                </Button>
              </header>
              <div className="grid grid-cols-2 gap-3 sm:grid-cols-3 md:grid-cols-4 lg:grid-cols-5">
                {playlists.map((playlist) => (
                  <button
                    key={playlist.id}
                    type="button"
                    onClick={() => navigate({ ...route, view: 'library', detail: { kind: 'playlist', id: playlist.id } })}
                    className="group flex min-w-0 flex-col gap-2 rounded-xl border border-border bg-card p-2.5 text-left transition-colors hover:bg-muted/50"
                  >
                    <div className="aspect-square w-full overflow-hidden rounded-lg bg-muted">
                      {playlist.cover_url ? (
                        <img
                          src={resolveHttpUrl(state.serverUrl, playlist.cover_url)}
                          alt=""
                          className="h-full w-full object-cover transition-transform duration-200 group-hover:scale-105"
                          loading="lazy"
                        />
                      ) : (
                        <div className="flex h-full w-full items-center justify-center text-muted-foreground">
                          <BookOpen className="h-6 w-6" />
                        </div>
                      )}
                    </div>
                    <div className="min-w-0">
                      <p className="truncate text-[13px] font-medium text-foreground">{playlist.name}</p>
                      <p className="truncate text-[11px] text-muted-foreground">
                        {t('libTrackCount', { count: playlist.track_count })}
                      </p>
                    </div>
                  </button>
                ))}
              </div>
            </section>
          )}

          {/* Radio catalog (show a few inline and keep the rest in a dropdown) */}
          {state.radioCatalog.length > 0 && (() => {
            const visibleRadios = state.radioCatalog.slice(0, VISIBLE_RADIO_COUNT);
            const overflowRadios = state.radioCatalog.slice(VISIBLE_RADIO_COUNT);
            return (
              <section className="flex min-w-0 flex-col gap-3">
                <header className="flex items-center justify-between gap-2">
                  <h2 className="text-sm font-semibold text-foreground">{t('shellRadio')}</h2>
                  {overflowRadios.length > 0 && (
                    <DropdownMenu>
                      <DropdownMenuTrigger asChild>
                        <Button variant="ghost" size="sm">
                          {t('shellMoreRadios', { count: overflowRadios.length })}
                          <ChevronDown className="ml-1 h-4 w-4" />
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
                            <span className="w-full truncate text-[11px] text-muted-foreground">{source.description || source.source}</span>
                          </DropdownMenuItem>
                        ))}
                      </DropdownMenuContent>
                    </DropdownMenu>
                  )}
                </header>
                <div className="grid grid-cols-1 gap-2.5 sm:grid-cols-2 lg:grid-cols-3">
                  {visibleRadios.map((source) => (
                    <button
                      key={source.source}
                      type="button"
                      onClick={() => navigate({ ...route, view: 'home', detail: { kind: 'source', source: source.source } })}
                      className="flex min-w-0 items-center gap-3 rounded-xl border border-border bg-card px-3.5 py-3 text-left transition-colors hover:bg-muted/50"
                    >
                      <span className="grid h-9 w-9 shrink-0 place-items-center rounded-lg bg-primary/10 text-primary">
                        <Radio className="h-4 w-4" />
                      </span>
                      <span className="min-w-0 flex-1">
                        <span className="block truncate text-[13px] font-medium text-foreground">{source.name}</span>
                        <span className="block truncate text-[11px] text-muted-foreground">{source.description || source.source}</span>
                      </span>
                      <ChevronRight className="h-4 w-4 shrink-0 text-muted-foreground" />
                    </button>
                  ))}
                </div>
              </section>
            );
          })()}

          {/* Recent & Trending side-by-side compact track lists */}
          {(history.length > 0 || hot.length > 0) && (
            <div className="grid min-w-0 gap-4 lg:grid-cols-2">
              {history.length > 0 && (
                <Card className="min-w-0 border-border bg-card">
                  <CardContent className="flex min-w-0 flex-col p-0">
                    <header className="flex items-center gap-2 border-b border-border/60 px-4 py-3">
                      <Clock className="h-4 w-4 shrink-0 text-muted-foreground" />
                      <h2 className="text-sm font-semibold text-foreground">{t('shellRecent')}</h2>
                    </header>
                    <div className="divide-y divide-border/50">
                      {history.map((entry, index) => (
                        <div key={`${entry.track_ref}:${index}`} className="flex min-w-0 items-center gap-3 px-4 py-2.5 hover:bg-muted/40">
                          <div className="min-w-0 flex-1">
                            <p className="truncate text-[13px] font-medium text-foreground">{entry.title}</p>
                            {entry.artist && <p className="truncate text-[11px] text-muted-foreground">{entry.artist}</p>}
                          </div>
                          <Button
                            size="icon-sm"
                            variant="ghost"
                            aria-label={t('shellAddToQueue')}
                            title={t('shellAddToQueue')}
                            onClick={() => enqueue.enqueue(entry.track_ref)}
                          >
                            <Plus className="h-4 w-4" />
                          </Button>
                        </div>
                      ))}
                    </div>
                  </CardContent>
                </Card>
              )}

              {hot.length > 0 && (
                <Card className="min-w-0 border-border bg-card">
                  <CardContent className="flex min-w-0 flex-col p-0">
                    <header className="flex items-center gap-2 border-b border-border/60 px-4 py-3">
                      <Flame className="h-4 w-4 shrink-0 text-muted-foreground" />
                      <h2 className="text-sm font-semibold text-foreground">{t('shellHot')}</h2>
                    </header>
                    <div className="divide-y divide-border/50">
                      {hot.map((entry, index) => (
                        <div key={`${entry.track_ref}:${index}`} className="flex min-w-0 items-center gap-3 px-4 py-2.5 hover:bg-muted/40">
                          <span className="w-5 shrink-0 font-mono text-[11px] tabular-nums text-muted-foreground">
                            {String(index + 1).padStart(2, '0')}
                          </span>
                          <div className="min-w-0 flex-1">
                            <p className="truncate text-[13px] font-medium text-foreground">{entry.title}</p>
                            <p className="truncate text-[11px] text-muted-foreground">
                              {entry.artist ? `${entry.artist} · ` : ''}{t('libPlayCount', { count: entry.play_count })}
                            </p>
                          </div>
                          <Button
                            size="icon-sm"
                            variant="ghost"
                            aria-label={t('shellAddToQueue')}
                            title={t('shellAddToQueue')}
                            onClick={() => enqueue.enqueue(entry.track_ref)}
                          >
                            <Plus className="h-4 w-4" />
                          </Button>
                        </div>
                      ))}
                    </div>
                  </CardContent>
                </Card>
              )}
            </div>
          )}
        </>
      )}
    </div>
  );
}
