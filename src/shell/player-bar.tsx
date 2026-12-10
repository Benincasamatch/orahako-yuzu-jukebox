import { Button } from '@orahako/ui-primitives';
import {
  ExternalLink,
  Headphones,
  Heart,
  ListMusic,
  Maximize2,
  Pause,
  Play,
  SkipForward,
  Sparkles,
  Users,
  Volume2,
  VolumeX,
} from 'lucide-react';
import { useCallback, useEffect, useState } from 'react';
import { toast } from 'sonner';
import { CoverImage } from '../components/cover-image';
import { SimilarTracksModal, type SimilarTarget } from '../components/similar-modal';
import { formatDurationMs, resolveCurrentCoverUrl } from '../config';
import type { CurrentTrack } from '../protocol/types';
import { YuzuQueueDrawer } from '../queue-drawer';
import { Slider } from '../slider';
import type { ViewProps } from '../views/props';
import { VolumeControl } from '../volume-control';

export type RightPanel = 'now-playing' | 'queue' | 'rooms';

interface PlayerBarProps extends Pick<ViewProps, 't' | 'state' | 'ctrl'> {
  volume: number;
  muted: boolean;
  floating: boolean;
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

export function useDisplayPosition(
  state: ViewProps['state'],
  ctrl: ViewProps['ctrl'],
  entryId: string | undefined,
  enabled = true,
) {
  const [positionMs, setPositionMs] = useState(() => ctrl.getDisplayPositionMs());
  const [draft, setDraft] = useState<number | null>(null);
  useEffect(() => {
    if (!enabled) return;
    setPositionMs(ctrl.getDisplayPositionMs());
    if (!state.playback?.playing || state.personalPaused) return;
    const timer = setInterval(() => setPositionMs(ctrl.getDisplayPositionMs()), 500);
    return () => clearInterval(timer);
  }, [ctrl, state.playback, state.personalPaused, enabled]);
  useEffect(() => { setDraft(null); }, [entryId]);
  return { positionMs, draft, setDraft };
}

function PlayerBar({ t, state, ctrl, volume, muted, floating, panel, onToggleQueue, onToggleRooms, onOpenFullscreen, onChooseRoom }: PlayerBarProps) {
  const current = state.playback?.current ?? null;
  const coverSrc = resolveCurrentCoverUrl(state.serverUrl, current);
  const control = Boolean(state.capabilities.controller);
  const { canLike, liked, busy: likeBusy, like } = useTrackLikes(t, state, ctrl);
  const [similarTarget, setSimilarTarget] = useState<SimilarTarget | null>(null);
  const trackProviderId = current?.track_ref.split(':')[0] ?? '';
  const trackProvider = state.providers.find((item) => item.id === trackProviderId);
  const canSimilar = Boolean(current && trackProvider?.capabilities?.similar && current.track_ref.startsWith(`${trackProviderId}:`));
  const { positionMs, draft, setDraft } = useDisplayPosition(state, ctrl, current?.entry_id);
  const durationMs = current?.duration_ms ?? 0;
  const displayed = Math.max(0, Math.min(draft ?? positionMs, durationMs));
  const perform = (operation: Promise<void>) => { void operation.catch((error) => toast.error(error instanceof Error ? error.message : String(error))); };

  const queueCount = state.queue.length;
  const badge = queueCount > 99 ? '99+' : String(queueCount);

  return (
    <div className="yuzu-player-bar" data-yuzu-shell-bar="" data-floating={floating ? '' : undefined}>
      <div className="flex h-full w-full min-w-0 items-center gap-3 px-4">
        {!state.currentRoomId ? (
          <div className="flex min-w-0 flex-1 items-center gap-2.5">
            <span className="grid h-8 w-8 shrink-0 place-items-center rounded-lg bg-primary/10 text-primary">
              <Headphones className="h-4 w-4" />
            </span>
            <p className="min-w-0 flex-1 truncate text-[13px] text-muted-foreground">{t('noRoomSelected')}</p>
            <Button size="sm" onClick={onChooseRoom}>{t('shellChooseRoom')}</Button>
          </div>
        ) : (
          <>
            <div className="flex min-w-0 flex-1 items-center gap-2">
              <button type="button" onClick={onOpenFullscreen} className="group flex min-w-0 cursor-pointer items-center gap-2.5 text-left" aria-label={t('shellFullscreen')} title={t('shellFullscreen')}>
                <span className="h-11 w-11 shrink-0 overflow-hidden rounded-lg bg-muted">
                  <CoverImage
                    src={coverSrc}
                    alt={current?.title ?? ''}
                    loading="eager"
                    className="h-full w-full object-cover transition-transform duration-200 group-hover:scale-105"
                    iconClassName="h-5 w-5"
                  />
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
              {canSimilar && current && (
                <Button
                  variant="ghost"
                  size="icon-sm"
                  aria-label={t('libSimilar')}
                  title={t('libSimilar')}
                  onClick={() => setSimilarTarget({
                    provider: trackProviderId,
                    trackId: current.track_ref.slice(trackProviderId.length + 1),
                    title: current.title,
                  })}
                >
                  <Sparkles className="h-4 w-4" />
                </Button>
              )}
            </div>

            <div className="flex w-[min(32rem,42%)] shrink-0 flex-col items-center gap-0.5">
              {current ? (
                <>
                  <div className="grid grid-cols-[2rem_auto_2rem] items-center justify-items-center gap-1.5">
                    <span aria-hidden />
                    {state.autoplayBlocked ? (
                      <Button variant="default" size="icon-sm" className="rounded-full" aria-label={t('tapToUnblockAudio')} title={t('tapToUnblockAudio')} onClick={() => ctrl.resumeAfterGesture()}>
                        <Volume2 />
                      </Button>
                    ) : (
                      <Button variant="secondary" size="icon-sm" className="rounded-full" aria-label={state.personalPaused ? t('personalResume') : t('personalPause')} title={state.personalPaused ? t('personalResume') : t('personalPause')} onClick={() => ctrl.togglePersonalPause()} disabled={state.connStatus !== 'online'}>
                        {state.personalPaused ? <Play className="translate-x-px" /> : <Pause />}
                      </Button>
                    )}
                    {control ? (
                      <Button variant="ghost" size="icon-sm" className="rounded-full" aria-label={t('roomSkip')} title={t('roomSkip')} onClick={() => perform(ctrl.skipRoom())}>
                        <SkipForward />
                      </Button>
                    ) : <span aria-hidden />}
                  </div>
                  <div className="flex w-full items-center gap-2">
                    <span className="w-9 shrink-0 text-right text-[10px] tabular-nums text-muted-foreground">{formatDurationMs(displayed)}</span>
                    <Slider
                      className="yuzu-progress-slider flex-1"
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
                data-yuzu-queue-toggle=""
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
      <SimilarTracksModal
        t={t}
        state={state}
        ctrl={ctrl}
        target={similarTarget}
        onClose={() => setSimilarTarget(null)}
        onEnqueue={(trackRef) => perform(ctrl.addTrack(trackRef))}
      />
    </div>
  );
}

interface CompactPlayerBarProps extends Pick<ViewProps, 't' | 'state' | 'ctrl'> {
  floating: boolean;
  panel?: RightPanel;
  onToggleQueue?: () => void;
  onOpenPage?: () => void;
  onOpenFullscreen: () => void;
  onChooseRoom?: () => void;
  positionMs?: number;
}

function CompactPlayerBar({
  t,
  state,
  ctrl,
  floating,
  panel,
  onToggleQueue,
  onOpenPage,
  onOpenFullscreen,
  onChooseRoom,
  positionMs,
}: CompactPlayerBarProps) {
  const current = state.playback?.current ?? null;
  const coverSrc = resolveCurrentCoverUrl(state.serverUrl, current);
  const { positionMs: localPositionMs } = useDisplayPosition(state, ctrl, current?.entry_id);
  const activePos = positionMs ?? localPositionMs;
  const durationMs = current?.duration_ms ?? 0;
  const progressPct = durationMs > 0 ? Math.max(0, Math.min(100, (activePos / durationMs) * 100)) : 0;
  const queueCount = state.queue.length;

  return (
    <div className="yuzu-compact-bar" data-yuzu-shell-compact="" data-floating={floating ? '' : undefined}>
      {/* Slim real-time progress bar along top edge */}
      {current && durationMs > 0 && (
        <div aria-hidden className="pointer-events-none absolute inset-x-0 top-0 h-[2px] bg-muted/70">
          <div
            className="h-full bg-primary transition-[width] duration-500 ease-linear"
            style={{ width: `${progressPct}%` }}
          />
        </div>
      )}

      {!state.currentRoomId ? (
        <div className="flex min-w-0 flex-1 items-center gap-2.5 px-1">
          <span className="grid h-8 w-8 shrink-0 place-items-center rounded-lg bg-primary/10 text-primary">
            <Headphones className="h-4 w-4" />
          </span>
          <p className="min-w-0 flex-1 truncate text-[13px] text-muted-foreground">{t('noRoomSelected')}</p>
          {onChooseRoom && <Button size="sm" onClick={onChooseRoom}>{t('shellChooseRoom')}</Button>}
        </div>
      ) : (
        <>
          <button
            type="button"
            onClick={onOpenFullscreen}
            className="group flex min-w-0 flex-1 cursor-pointer items-center gap-2.5 text-left"
            aria-label={t('fullscreenPlayer')}
            title={t('fullscreenPlayer')}
          >
            <span className="h-10 w-10 shrink-0 overflow-hidden rounded-lg bg-muted shadow-xs">
              <CoverImage
                src={coverSrc}
                alt={current?.title ?? ''}
                loading="eager"
                className="h-full w-full object-cover transition-transform duration-200 group-hover:scale-105"
                iconClassName="h-5 w-5"
              />
            </span>
            <span className="min-w-0 flex-1">
              <span className="block truncate text-[13px] font-semibold leading-snug text-foreground">
                {current?.title ?? t('idle')}
              </span>
              <span className="block truncate text-[11px] leading-snug text-muted-foreground">
                {current
                  ? onOpenPage
                    ? `${current.artist} · ${state.currentRoomName}`
                    : current.artist
                  : statusText(t, state)}
              </span>
            </span>
          </button>

          <div className="flex shrink-0 items-center gap-1">
            {state.autoplayBlocked ? (
              <Button
                variant="default"
                size="icon-sm"
                className="rounded-full"
                aria-label={t('tapToUnblockAudio')}
                onClick={() => ctrl.resumeAfterGesture()}
              >
                <Volume2 className="h-4 w-4" />
              </Button>
            ) : (
              <Button
                variant="secondary"
                size="icon-sm"
                className="rounded-full bg-primary/12 text-primary hover:bg-primary/20 dark:bg-primary/18"
                aria-label={state.personalPaused ? t('personalResume') : t('personalPause')}
                onClick={() => ctrl.togglePersonalPause()}
                disabled={!current}
              >
                {state.personalPaused ? <Play className="h-4 w-4 translate-x-px" /> : <Pause className="h-4 w-4" />}
              </Button>
            )}

            {onToggleQueue && (
              <Button
                variant={panel === 'queue' ? 'secondary' : 'ghost'}
                size="icon-sm"
                className="relative rounded-full"
                data-yuzu-queue-toggle=""
                onClick={onToggleQueue}
                aria-label={t('shellQueue')}
                aria-expanded={panel === 'queue'}
              >
                <ListMusic className="h-4 w-4" />
                {queueCount > 0 && (
                  <span className="absolute right-0 top-0 flex h-3.5 min-w-3.5 items-center justify-center rounded-full bg-primary px-1 text-[9px] font-medium leading-none text-primary-foreground">
                    {queueCount > 99 ? '99+' : queueCount}
                  </span>
                )}
              </Button>
            )}

            {onOpenPage && (
              <Button
                variant="ghost"
                size="icon-sm"
                className="rounded-full"
                onClick={onOpenPage}
                aria-label={t('openFullPage')}
              >
                <ExternalLink className="h-4 w-4" />
              </Button>
            )}
          </div>
        </>
      )}
    </div>
  );
}

export function JukeboxPlayerBar({
  t, state, ctrl, volume, muted, mobile, floating = false, panel, setPanel,
}: Pick<ViewProps, 't' | 'state' | 'ctrl'> & {
  volume: number;
  muted: boolean;
  mobile: boolean;
  floating?: boolean;
  panel: RightPanel;
  setPanel: (next: RightPanel) => void;
}) {
  const closeQueue = useCallback(() => setPanel('now-playing'), [setPanel]);
  const onToggleQueue = () => setPanel(panel === 'queue' ? 'now-playing' : 'queue');
  const onChooseRoom = () => setPanel('rooms');
  const onOpenFullscreen = () => ctrl.setFullscreenPlayerOpen(true);

  if (mobile) {
    return (
      <CompactPlayerBar
        t={t} state={state} ctrl={ctrl} floating={floating} panel={panel}
        onToggleQueue={onToggleQueue} onChooseRoom={onChooseRoom} onOpenFullscreen={onOpenFullscreen}
      />
    );
  }

  return (
    <>
      <PlayerBar
        t={t} state={state} ctrl={ctrl} volume={volume} muted={muted} floating={floating} panel={panel}
        onToggleQueue={onToggleQueue} onChooseRoom={onChooseRoom} onOpenFullscreen={onOpenFullscreen}
        onToggleRooms={() => setPanel(panel === 'rooms' ? 'now-playing' : 'rooms')}
      />
      {panel === 'queue' && (
        <YuzuQueueDrawer t={t} state={state} ctrl={ctrl} floating={floating} onClose={closeQueue} onChooseRoom={onChooseRoom} />
      )}
    </>
  );
}
/** Desktop bar when browsing outside the Jukebox page. */
export function OffPagePlayerBar({
  t,
  state,
  ctrl,
  onOpenPage,
  onOpenFullscreen,
  current,
  coverSrc,
  volume,
  muted,
  floating = false,
}: PlayerBarSharedProps & { volume: number; muted: boolean; floating?: boolean }) {
  const { positionMs, draft: seekDraft, setDraft: setSeekDraft } = useDisplayPosition(state, ctrl, current.entry_id);
  const [queueOpen, setQueueOpen] = useState(false);
  const closeQueue = useCallback(() => setQueueOpen(false), []);
  const durationMs = current.duration_ms ?? 0;
  const control = Boolean(state.capabilities.controller);

  const displayedPosition = Math.max(0, Math.min(seekDraft ?? positionMs, durationMs));
  const perform = (operation: Promise<void>) => {
    void operation.catch(() => {});
  };

  return (
    <>
      <div className="yuzu-player-bar" data-floating={floating ? '' : undefined}>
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
                <CoverImage
                  src={coverSrc}
                  alt={current.title}
                  loading="eager"
                  className="h-full w-full object-cover transition-transform duration-200 group-hover:scale-105"
                  iconClassName="h-5 w-5"
                />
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
            <div className="grid grid-cols-[2rem_auto_2rem] items-center justify-items-center gap-1.5">
              {control ? (
                <Button
                  size="icon-sm"
                  variant="ghost"
                  className="rounded-full"
                  onClick={() => perform(state.playback?.playing ? ctrl.pauseRoom() : ctrl.resumeRoom())}
                  aria-label={state.playback?.playing ? t('roomPause') : t('roomResume')}
                  title={state.playback?.playing ? t('roomPause') : t('roomResume')}
                >
                  {state.playback?.playing ? <Pause /> : <Play />}
                </Button>
              ) : <span aria-hidden />}
              {state.autoplayBlocked ? (
                <Button
                  size="icon-sm"
                  variant="default"
                  className="rounded-full"
                  onClick={() => ctrl.resumeAfterGesture()}
                  aria-label={t('tapToUnblockAudio')}
                  title={t('tapToUnblockAudio')}
                >
                  <Volume2 />
                </Button>
              ) : (
                <Button
                  size="icon-sm"
                  variant="secondary"
                  className="rounded-full"
                  onClick={() => ctrl.togglePersonalPause()}
                  aria-label={state.personalPaused ? t('personalResume') : t('personalPause')}
                  title={state.personalPaused ? t('personalResume') : t('personalPause')}
                >
                  {state.personalPaused ? <Play className="translate-x-px" /> : <Pause />}
                </Button>
              )}
              {control ? (
                <Button
                  size="icon-sm"
                  variant="ghost"
                  className="rounded-full"
                  onClick={() => perform(ctrl.skipRoom())}
                  aria-label={t('roomSkip')}
                  title={t('roomSkip')}
                >
                  <SkipForward />
                </Button>
              ) : <span aria-hidden />}
            </div>
            <div className="flex w-full items-center gap-2">
              <span className="w-10 shrink-0 text-right text-[11px] tabular-nums text-muted-foreground">
                {formatDurationMs(displayedPosition)}
              </span>
              <Slider
                className="yuzu-progress-slider flex-1"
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
      {queueOpen && (
        <YuzuQueueDrawer t={t} state={state} ctrl={ctrl} floating={floating} onClose={closeQueue} onChooseRoom={onOpenPage} />
      )}
    </>
  );
}
