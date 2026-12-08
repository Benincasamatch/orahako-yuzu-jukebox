import { Button } from '@orahako/ui-primitives';
import { Disc3, ExternalLink, Heart, ListMusic, Maximize2, Pause, Play, SkipForward, Users, Volume2, VolumeX } from 'lucide-react';
import { useCallback, useEffect, useState } from 'react';
import { toast } from 'sonner';
import { formatDurationMs, resolveHttpUrl } from '../config';
import type { ViewProps } from '../views/props';
import { Slider } from '../slider';
import { VolumeControl } from '../volume-control';
import type { RightPanel } from './use-shell';
import { YuzuQueueDrawer } from '../queue-drawer';
import type { CurrentTrack } from '../protocol/types';

interface PlayerBarProps extends Pick<ViewProps, 't' | 'state' | 'ctrl'> {
  volume: number;
  muted: boolean;
  panel: RightPanel;
  onToggleQueue: () => void;
  onToggleRooms: () => void;
  onOpenFullscreen: () => void;
  onChooseRoom: () => void;
}

type PlayerBarSharedProps = {
  t: ViewProps['t'];
  state: ViewProps['state'];
  ctrl: ViewProps['ctrl'];
  onOpenPage: () => void;
  onOpenFullscreen: () => void;
  current: CurrentTrack;
  coverSrc: string;
};

function statusText(t: ViewProps['t'], state: ViewProps['state']): string {
  if (state.connStatus === 'online') return t('statusOnline');
  if (state.connStatus === 'connecting') return t('statusConnecting');
  if (state.connStatus === 'reconnecting') return t('statusReconnecting');
  if (state.connStatus === 'offline') return t('statusOffline');
  return t('statusIdle');
}

export function useTrackLikes(t: ViewProps['t'], state: ViewProps['state'], ctrl: ViewProps['ctrl']) {
  const trackRef = state.playback?.current?.track_ref ?? '';
  const providerId = trackRef.split(':')[0] ?? '';
  const provider = state.providers.find((item) => item.id === providerId);
  const canLike = Boolean(provider?.owned && provider.capabilities?.account_write?.includes('like'));
  const [liked, setLiked] = useState(false);
  const [busy, setBusy] = useState(false);

  useEffect(() => {
    let cancelled = false;
    setLiked(false);
    if (!canLike || !trackRef) return;
    void ctrl.likeCheck(trackRef).then((value) => { if (!cancelled) setLiked(value); }).catch(() => {});
    return () => { cancelled = true; };
  }, [ctrl, canLike, trackRef]);

  const like = () => {
    if (!trackRef || busy) return;
    setBusy(true);
    setLiked(true);
    void ctrl.likeTrack(trackRef)
      .then(() => toast.success(t('liked')))
      .catch((error) => {
        setLiked(false);
        toast.error(error instanceof Error ? error.message : String(error));
      })
      .finally(() => setBusy(false));
  };

  return { canLike, liked, busy, like };
}

export function useDisplayPosition(state: ViewProps['state'], ctrl: ViewProps['ctrl'], entryId: string | undefined) {
  const [positionMs, setPositionMs] = useState(() => ctrl.getDisplayPositionMs());
  const [draft, setDraft] = useState<number | null>(null);
  useEffect(() => {
    setPositionMs(ctrl.getDisplayPositionMs());
    if (!state.playback?.playing) return;
    const timer = setInterval(() => setPositionMs(ctrl.getDisplayPositionMs()), 500);
    return () => clearInterval(timer);
  }, [ctrl, state.playback]);
  useEffect(() => { setDraft(null); }, [entryId]);
  return { positionMs, draft, setDraft };
}

let activePlayerBars = 0;

/** Reference-counts `data-yuzu-player-bar` across off-page and on-page bar transitions. */
function usePlayerBarRootAttribute() {
  useEffect(() => {
    const root = document.documentElement;
    activePlayerBars += 1;
    root.setAttribute('data-yuzu-player-bar', '');
    return () => {
      activePlayerBars = Math.max(0, activePlayerBars - 1);
      if (activePlayerBars === 0) root.removeAttribute('data-yuzu-player-bar');
    };
  }, []);
}

/**
 * Desktop player bar: fixed to the viewport bottom and spanning the window. Personal pause
 * lives here; the room pause/resume stays in the room panel so the two cannot be confused.
 */
export function PlayerBar({ t, state, ctrl, volume, muted, panel, onToggleQueue, onToggleRooms, onOpenFullscreen, onChooseRoom }: PlayerBarProps) {
  const current = state.playback?.current ?? null;
  const coverSrc = current?.cover_url ? resolveHttpUrl(state.serverUrl, current.cover_url) : '';
  const control = Boolean(state.capabilities.controller);
  const { canLike, liked, busy: likeBusy, like } = useTrackLikes(t, state, ctrl);
  const { positionMs, draft, setDraft } = useDisplayPosition(state, ctrl, current?.entry_id);
  const durationMs = current?.duration_ms ?? 0;
  const displayed = Math.max(0, Math.min(draft ?? positionMs, durationMs));
  const perform = (operation: Promise<void>) => { void operation.catch((error) => toast.error(error instanceof Error ? error.message : String(error))); };

  usePlayerBarRootAttribute();

  const queueCount = state.queue.length;
  const badge = queueCount > 99 ? '99+' : String(queueCount);

  return (
    <div className="yuzu-player-bar" data-yuzu-shell-bar="">
      <div className="flex h-full w-full min-w-0 items-center gap-3 px-3">
        {!state.currentRoomId ? (
          <div className="flex min-w-0 flex-1 items-center gap-2">
            <span className="h-2 w-2 shrink-0 rounded-full bg-muted-foreground/50" aria-hidden />
            <p className="min-w-0 flex-1 truncate text-[13px] text-muted-foreground">{t('noRoomSelected')}</p>
            <Button size="sm" onClick={onChooseRoom}>{t('shellChooseRoom')}</Button>
          </div>
        ) : (
          <>
            <div className="flex min-w-0 flex-1 items-center gap-2">
              <button type="button" onClick={onOpenFullscreen} className="group flex min-w-0 cursor-pointer items-center gap-2.5 text-left" aria-label={t('shellFullscreen')} title={t('shellFullscreen')}>
                <span className="h-11 w-11 shrink-0 overflow-hidden rounded-lg bg-muted">
                  {coverSrc
                    ? <img src={coverSrc} alt={current?.title ?? ''} className="h-full w-full object-cover transition-transform duration-200 group-hover:scale-105" />
                    : <span className="flex h-full w-full items-center justify-center text-muted-foreground"><Disc3 className="h-5 w-5" /></span>}
                </span>
                <span className="min-w-0">
                  <span className="block truncate text-[13px] font-semibold text-foreground">{current?.title ?? t('idle')}</span>
                  <span className="block truncate text-[11px] text-muted-foreground">
                    <span className={`mr-1 inline-block h-1.5 w-1.5 rounded-full align-middle ${state.connStatus === 'online' ? 'bg-emerald-500' : 'bg-muted-foreground/60'}`} aria-hidden />
                    {current ? current.artist : statusText(t, state)}
                  </span>
                </span>
              </button>
              {canLike && (
                <Button variant="ghost" size="icon-sm" aria-label={liked ? t('liked') : t('like')} title={liked ? t('liked') : t('like')} disabled={likeBusy || liked} onClick={like}>
                  <Heart className={`h-4 w-4 ${liked ? 'fill-current text-primary' : ''}`} />
                </Button>
              )}
            </div>

            <div className="flex w-[min(32rem,42%)] shrink-0 flex-col items-center gap-0.5">
              {current ? (
                <>
                  <div className="flex items-center gap-1.5">
                    <Button variant="secondary" size="icon-sm" aria-label={state.personalPaused ? t('personalResume') : t('personalPause')} title={state.personalPaused ? t('personalResume') : t('personalPause')} onClick={() => ctrl.togglePersonalPause()} disabled={state.connStatus !== 'online'}>
                      {state.personalPaused ? <Play /> : <Pause />}
                    </Button>
                    {control && (
                      <Button variant="ghost" size="icon-sm" aria-label={t('roomSkip')} title={t('roomSkip')} onClick={() => perform(ctrl.skipRoom())}>
                        <SkipForward />
                      </Button>
                    )}
                  </div>
                  <div className="flex w-full items-center gap-2">
                    <span className="w-9 shrink-0 text-right text-[10px] tabular-nums text-muted-foreground">{formatDurationMs(displayed)}</span>
                    <Slider
                      className="flex-1"
                      value={[displayed]}
                      max={Math.max(durationMs, 1)}
                      step={1000}
                      disabled={!control || durationMs <= 0}
                      aria-label={t('playbackPosition')}
                      onValueChange={(values) => { if (values[0] !== undefined) setDraft(values[0]); }}
                      onValueCommit={(values) => {
                        setDraft(null);
                        if (values[0] !== undefined && control) perform(ctrl.seekRoom(values[0]));
                      }}
                      onPointerCancel={() => setDraft(null)}
                      onBlur={() => setDraft(null)}
                    />
                    <span className="w-9 shrink-0 text-[10px] tabular-nums text-muted-foreground">{formatDurationMs(durationMs)}</span>
                  </div>
                </>
              ) : (
                <p className="truncate text-[12px] text-muted-foreground">{t('idle')}</p>
              )}
            </div>

            <div className="flex min-w-0 flex-1 items-center justify-end gap-1">
              <Button variant="ghost" size="icon-sm" onClick={() => ctrl.setMuted(!muted)} aria-label={t('volume')} aria-pressed={muted} title={t('volume')}>
                {muted ? <VolumeX /> : <Volume2 />}
              </Button>
              <VolumeControl value={volume} onChange={(next) => ctrl.setVolume(next)} label={t('volume')} className="hidden lg:flex" sliderClassName="w-20 shrink-0" />
              <Button
                variant={panel === 'queue' ? 'secondary' : 'ghost'}
                size="icon-sm"
                data-queue-toggle=""
                onClick={onToggleQueue}
                aria-label={t('shellQueue')}
                aria-expanded={panel === 'queue'}
                title={t('shellQueue')}
                className="relative"
              >
                <ListMusic />
                {queueCount > 0 && (
                  <span className="absolute -right-1 -top-1 flex h-3.5 min-w-3.5 items-center justify-center rounded-full bg-primary px-1 text-[9px] font-medium leading-none text-primary-foreground">{badge}</span>
                )}
              </Button>
              <Button
                variant={panel === 'rooms' ? 'secondary' : 'ghost'}
                size="icon-sm"
                data-rooms-toggle=""
                onClick={onToggleRooms}
                aria-label={t('shellRooms')}
                aria-expanded={panel === 'rooms'}
                title={t('shellRooms')}
              >
                <Users />
              </Button>
              <Button variant="ghost" size="icon-sm" onClick={onOpenFullscreen} aria-label={t('shellFullscreen')} title={t('shellFullscreen')}>
                <Maximize2 />
              </Button>
            </div>
          </>
        )}
      </div>
    </div>
  );
}

interface CompactPlayerBarProps extends Pick<ViewProps, 't' | 'state' | 'ctrl'> {
  panel: RightPanel;
  onToggleQueue: () => void;
  onToggleRooms: () => void;
  onOpenFullscreen: () => void;
  onChooseRoom: () => void;
}

/** Mobile strip pinned above the host bottom navigation. */
export function CompactPlayerBar({ t, state, ctrl, panel, onToggleQueue, onToggleRooms, onOpenFullscreen, onChooseRoom }: CompactPlayerBarProps) {
  const current = state.playback?.current ?? null;
  const coverSrc = current?.cover_url ? resolveHttpUrl(state.serverUrl, current.cover_url) : '';
  return (
    <div className="yuzu-compact-bar" data-yuzu-shell-compact="">
      {!state.currentRoomId ? (
        <div className="flex min-w-0 flex-1 items-center gap-2">
          <p className="min-w-0 flex-1 truncate text-[12px] text-muted-foreground">{t('noRoomSelected')}</p>
          <Button size="sm" onClick={onChooseRoom}>{t('shellChooseRoom')}</Button>
        </div>
      ) : (
        <>
          <button
            type="button"
            onClick={onOpenFullscreen}
            className="group flex min-w-0 flex-1 cursor-pointer items-center gap-2 text-left"
            aria-label={t('fullscreenPlayer')}
            title={t('fullscreenPlayer')}
          >
            <span className="h-9 w-9 shrink-0 overflow-hidden rounded-md bg-muted">
              {coverSrc
                ? <img src={coverSrc} alt={current?.title ?? ''} className="h-full w-full object-cover transition-transform duration-200 group-hover:scale-105" />
                : <span className="flex h-full w-full items-center justify-center text-muted-foreground"><Disc3 className="h-4 w-4" /></span>}
            </span>
            <span className="min-w-0">
              <span className="block truncate text-[12px] font-semibold text-foreground">{current?.title ?? t('idle')}</span>
              <span className="block truncate text-[11px] text-muted-foreground">{current?.artist ?? statusText(t, state)}</span>
            </span>
          </button>
          <Button variant="secondary" size="icon-sm" aria-label={state.personalPaused ? t('personalResume') : t('personalPause')} onClick={() => ctrl.togglePersonalPause()} disabled={!current}>
            {state.personalPaused ? <Play className="h-4 w-4" /> : <Pause className="h-4 w-4" />}
          </Button>
          <Button variant={panel === 'queue' ? 'secondary' : 'ghost'} size="icon-sm" data-queue-toggle="" onClick={onToggleQueue} aria-label={t('shellQueue')}>
            <ListMusic className="h-4 w-4" />
          </Button>
          <Button variant={panel === 'rooms' ? 'secondary' : 'ghost'} size="icon-sm" data-rooms-toggle="" onClick={onToggleRooms} aria-label={t('shellRooms')}>
            <Users className="h-4 w-4" />
          </Button>
        </>
      )}
    </div>
  );
}
/**
 * Desktop player bar: the full-width bottom strip, modeled on the NetEase web player —
 * track identity on the left, transport and progress centered, output controls on the right.
 */
function YuzuDesktopPlayerBar({
  t,
  state,
  ctrl,
  onOpenPage,
  onOpenFullscreen,
  current,
  coverSrc,
  volume,
  muted,
}: PlayerBarSharedProps & { volume: number; muted: boolean }) {
  const [positionMs, setPositionMs] = useState(() => ctrl.getDisplayPositionMs());
  const [seekDraft, setSeekDraft] = useState<number | null>(null);
  const [queueOpen, setQueueOpen] = useState(false);
  const closeQueue = useCallback(() => setQueueOpen(false), []);
  const durationMs = current.duration_ms ?? 0;
  const control = Boolean(state.capabilities.controller);

  useEffect(() => {
    setPositionMs(ctrl.getDisplayPositionMs());
    if (!state.playback?.playing) return;
    const timer = setInterval(() => {
      setPositionMs(ctrl.getDisplayPositionMs());
    }, 1000);
    return () => clearInterval(timer);
  }, [state.playback, ctrl]);

  useEffect(() => {
    setSeekDraft(null);
  }, [current.entry_id]);

  // Reserve the bar's height in the shell's scroll areas while it is mounted.
  usePlayerBarRootAttribute();

  const displayedPosition = Math.max(0, Math.min(seekDraft ?? positionMs, durationMs));
  const perform = (operation: Promise<void>) => {
    void operation.catch(() => {});
  };

  return (
    <>
      <div className="yuzu-player-bar">
        <div className="flex h-full w-full min-w-0 items-center gap-4 px-4">
          <div className="flex min-w-0 flex-1 items-center gap-3">
            <button
              type="button"
              onClick={onOpenFullscreen}
              className="group flex min-w-0 cursor-pointer items-center gap-3 text-left"
              aria-label={t('fullscreenPlayer')}
              title={t('fullscreenPlayer')}
            >
              <span className="h-11 w-11 shrink-0 overflow-hidden rounded-lg bg-muted">
                {coverSrc ? (
                  <img src={coverSrc} alt={current.title} className="h-full w-full object-cover transition-transform duration-200 group-hover:scale-105" />
                ) : (
                  <span className="flex h-full w-full items-center justify-center text-muted-foreground">
                    <Disc3 className="h-5 w-5" />
                  </span>
                )}
              </span>
              <span className="min-w-0">
                <span className="block truncate text-sm font-semibold text-foreground">{current.title}</span>
                <span className="block truncate text-xs text-muted-foreground">
                  {current.artist} · {state.currentRoomName}
                </span>
              </span>
            </button>
          </div>

          <div className="flex w-[min(34rem,42%)] shrink-0 flex-col items-center gap-1">
            <div className="flex items-center gap-1.5">
              {state.autoplayBlocked ? (
                <Button
                  size="icon"
                  variant="default"
                  onClick={() => ctrl.resumeAfterGesture()}
                  aria-label={t('tapToUnblockAudio')}
                  title={t('tapToUnblockAudio')}
                >
                  <Volume2 />
                </Button>
              ) : (
                <Button
                  size="icon"
                  variant="secondary"
                  onClick={() => ctrl.togglePersonalPause()}
                  aria-label={state.personalPaused ? t('personalResume') : t('personalPause')}
                  title={state.personalPaused ? t('personalResume') : t('personalPause')}
                >
                  {state.personalPaused ? <Play /> : <Pause />}
                </Button>
              )}
              {control && (
                <>
                  <Button
                    size="icon-sm"
                    variant="ghost"
                    onClick={() => perform(state.playback?.playing ? ctrl.pauseRoom() : ctrl.resumeRoom())}
                    aria-label={state.playback?.playing ? t('roomPause') : t('roomResume')}
                    title={state.playback?.playing ? t('roomPause') : t('roomResume')}
                  >
                    {state.playback?.playing ? <Pause /> : <Play />}
                  </Button>
                  <Button
                    size="icon-sm"
                    variant="ghost"
                    onClick={() => perform(ctrl.skipRoom())}
                    aria-label={t('roomSkip')}
                    title={t('roomSkip')}
                  >
                    <SkipForward />
                  </Button>
                </>
              )}
            </div>
            <div className="flex w-full items-center gap-2">
              <span className="w-10 shrink-0 text-right text-[11px] tabular-nums text-muted-foreground">
                {formatDurationMs(displayedPosition)}
              </span>
              <Slider
                className="flex-1"
                value={[displayedPosition]}
                max={Math.max(durationMs, 1)}
                step={1000}
                disabled={!control || durationMs <= 0}
                aria-label={t('playbackPosition')}
                onValueChange={(values) => {
                  if (values[0] !== undefined) setSeekDraft(values[0]);
                }}
                onValueCommit={(values) => {
                  setSeekDraft(null);
                  if (values[0] !== undefined) perform(ctrl.seekRoom(values[0]));
                }}
                onPointerCancel={() => setSeekDraft(null)}
                onBlur={() => setSeekDraft(null)}
              />
              <span className="w-10 shrink-0 text-[11px] tabular-nums text-muted-foreground">
                {formatDurationMs(durationMs)}
              </span>
            </div>
          </div>

          <div className="flex min-w-0 flex-1 items-center justify-end gap-2">
            <Button
              size="icon-sm"
              variant="ghost"
              onClick={() => ctrl.setMuted(!muted)}
              aria-label={t('volume')}
              aria-pressed={muted}
              title={t('volume')}
            >
              {muted ? <VolumeX /> : <Volume2 />}
            </Button>
            <VolumeControl
              value={volume}
              onChange={(next) => ctrl.setVolume(next)}
              label={t('volume')}
              className="hidden lg:flex"
              sliderClassName="w-20 shrink-0"
            />
            <Button
              size="icon-sm"
              variant="ghost"
              onClick={onOpenPage}
              aria-label={t('openFullPage')}
              title={t('openFullPage')}
            >
              <ExternalLink />
            </Button>
            <Button
              size="icon-sm"
              variant={queueOpen ? 'secondary' : 'ghost'}
              data-yuzu-queue-toggle=""
              onClick={() => setQueueOpen((open) => !open)}
              aria-label={t('tabQueue')}
              aria-expanded={queueOpen}
              title={t('tabQueue')}
              className="relative"
            >
              <ListMusic />
              {state.queue.length > 0 && (
                <span className="absolute -right-1 -top-1 flex h-3.5 min-w-3.5 items-center justify-center rounded-full bg-primary px-1 text-[9px] font-medium leading-none text-primary-foreground">
                  {state.queue.length > 99 ? '99+' : state.queue.length}
                </span>
              )}
            </Button>
          </div>
        </div>
      </div>
      {queueOpen && <YuzuQueueDrawer t={t} state={state} ctrl={ctrl} onClose={closeQueue} />}
    </>
  );
}
export { YuzuDesktopPlayerBar as OffPagePlayerBar };
