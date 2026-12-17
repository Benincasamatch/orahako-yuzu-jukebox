import { Badge, Button, Dialog, DialogContent, DialogDescription, DialogTitle, Spinner, useIsMobile } from '@orahako/ui-primitives';
import {
  ChevronDown,
  Clock,
  Disc3,
  Heart,
  ListMusic,
  Pause,
  Play,
  RefreshCw,
  Search,
  SkipForward,
  SlidersHorizontal,
  Volume2,
  VolumeX,
} from 'lucide-react';
import { useEffect, useRef, useState } from 'react';
import { toast } from 'sonner';
import { CoverImage } from '../components/cover-image';
import { LyricsMatchModal, lyricsSourceLabel } from '../components/lyrics-match-modal';
import { formatDurationMs } from '../config';
import { LyricsPanel } from '../pages/lyrics-panel';
import { activeLineIndex, clampLyricsOffsetMs, formatLyricsOffsetMs } from '../player/lyrics';
import { Slider } from '../slider';
import type { ViewProps } from '../views/props';
import { tokenizeArtists } from './artist';
import { useDisplayPosition, useTrackLikes } from './player-bar';

const TAP_MAX_DISTANCE_PX = 8;
const TAP_MAX_DURATION_MS = 350;

interface FullscreenProps extends Pick<ViewProps, 't' | 'state' | 'ctrl'> {
  open: boolean;
  onClose: () => void;
  coverSrc: string;
  muted: boolean;
  onOpenArtist: (name: string, opts?: { provider?: string; entityId?: string }) => void;
  onOpenQueue: () => void;
}

/**
 * Fullscreen player: clean Apple Music-style stage.
 * - Mobile: tap artwork to crossfade into full-height lyrics; tap lyrics (with scroll-vs-tap
 *   anti-misclick guard) to crossfade back to artwork. Bottom dock stays pinned and thumb-reachable.
 * - Desktop: balanced two-column artwork + lyrics layout.
 */
export function Fullscreen({
  open,
  onClose,
  t,
  state,
  ctrl,
  coverSrc,
  muted,
  onOpenArtist,
  onOpenQueue,
}: FullscreenProps) {
  const isMobile = useIsMobile();
  const [showLyrics, setShowLyrics] = useState(false);
  const [matchOpen, setMatchOpen] = useState(false);
  const [offsetBarOpen, setOffsetBarOpen] = useState(false);
  const [offsetBusy, setOffsetBusy] = useState(false);
  const [rematchBusy, setRematchBusy] = useState(false);
  const mobileShowLyrics = isMobile && showLyrics;
  const lyricsTapRef = useRef<{ x: number; y: number; time: number; pointerId: number } | null>(null);
  const track = state.playback?.current ?? null;
  const { positionMs, draft: seekDraft, setDraft: setSeekDraft } = useDisplayPosition(state, ctrl, track?.entry_id, open);
  const control = Boolean(state.capabilities.controller);
  const durationMs = track?.duration_ms ?? 0;
  const displayed = Math.max(0, Math.min(seekDraft ?? positionMs, durationMs));
  const { canLike, liked, busy: likeBusy, like } = useTrackLikes(t, state, ctrl);
  const activeIdx = open ? activeLineIndex(state.lyrics, displayed) : -1;
  const activeLine = activeIdx >= 0 ? state.lyrics[activeIdx] : null;
  const isPlaying = Boolean(track && state.playback?.playing && !state.personalPaused);
  const queueCount = state.queue.length;
  const trackProvider = track?.track_ref.includes(':') ? track.track_ref.split(':')[0] : undefined;
  const artistTokens = track ? tokenizeArtists(track.artist, track.contributors) : [];
  const lyricsMeta = state.lyricsMeta;
  const canEditLyrics = Boolean(track && lyricsMeta?.editable && state.identity?.roles.includes('requester'));
  const hasAdjustableLyrics = Boolean(
    canEditLyrics &&
    state.lyrics.length > 0 &&
    lyricsMeta &&
    (lyricsMeta.source === 'auto' || lyricsMeta.source === 'manual' || lyricsMeta.source === 'custom'),
  );
  const lyricsEmptyText = lyricsMeta?.source === 'none'
    ? t('lyricsNone')
    : lyricsMeta?.source === 'unmatched'
      ? t('lyricsUnmatched')
      : t('lyricsEmpty');

  useEffect(() => {
    if (!open || !track) {
      setMatchOpen(false);
      setOffsetBarOpen(false);
    }
  }, [open, track?.track_ref]);

  const nudgeOffset = async (nextMs: number) => {
    if (!track || offsetBusy) return;
    const clamped = clampLyricsOffsetMs(nextMs);
    setOffsetBusy(true);
    try {
      await ctrl.setLyricsOffset(track.track_ref, clamped);
    } catch (error) {
      toast.error(error instanceof Error ? error.message : String(error));
    } finally {
      setOffsetBusy(false);
    }
  };

  const quickRematch = async () => {
    if (!track || rematchBusy) return;
    setRematchBusy(true);
    try {
      const res = await ctrl.resetLyrics(track.track_ref, true);
      if (res && res.type !== 'none' && res.lrc) {
        toast.success(t('lyricsRematchSuccess'));
      } else {
        toast.info(t('lyricsRematchMiss'));
      }
    } catch (error) {
      toast.error(error instanceof Error ? error.message : String(error));
    } finally {
      setRematchBusy(false);
    }
  };

  const showLyricsStatusBar = Boolean(
    track &&
    lyricsMeta &&
    lyricsMeta.source !== 'native' &&
    (state.lyrics.length > 0 || canEditLyrics),
  );

  const lyricsEmptyAction = canEditLyrics ? (
    <div data-lyrics-interactive="" className="flex flex-wrap items-center justify-center gap-2">
      <Button type="button" size="sm" variant="secondary" onClick={() => setMatchOpen(true)}>
        <Search className="mr-1.5 h-3.5 w-3.5" />
        {t('lyricsMatchAction')}
      </Button>
      <Button type="button" size="sm" variant="outline" disabled={rematchBusy} onClick={() => void quickRematch()}>
        {rematchBusy ? <Spinner className="mr-1.5 h-3.5 w-3.5" /> : <RefreshCw className="mr-1.5 h-3.5 w-3.5" />}
        {t('lyricsRematch')}
      </Button>
    </div>
  ) : null;

  const lyricsFooter = showLyricsStatusBar && lyricsMeta ? (
    <div data-lyrics-interactive="" className="mt-2 flex shrink-0 flex-col gap-2 px-1">
      {offsetBarOpen && hasAdjustableLyrics && (
        <div className="flex flex-wrap items-center justify-center gap-1 rounded-xl border border-border/60 bg-card/85 px-2.5 py-1.5 text-xs shadow-xs backdrop-blur-md">
          <Button
            type="button"
            size="sm"
            variant="ghost"
            className="h-7 px-2 tabular-nums"
            disabled={offsetBusy}
            onClick={() => void nudgeOffset((lyricsMeta.offset_ms ?? 0) - 500)}
          >
            -500ms
          </Button>
          <Button
            type="button"
            size="sm"
            variant="ghost"
            className="h-7 px-2 tabular-nums"
            disabled={offsetBusy}
            onClick={() => void nudgeOffset((lyricsMeta.offset_ms ?? 0) - 100)}
          >
            -100ms
          </Button>
          <Button
            type="button"
            size="sm"
            variant="secondary"
            className="h-7 min-w-14 px-2 font-mono text-[11px] tabular-nums"
            disabled={offsetBusy || (lyricsMeta.offset_ms ?? 0) === 0}
            title={t('lyricsOffsetReset')}
            onClick={() => void nudgeOffset(0)}
          >
            {offsetBusy ? <Spinner className="h-3 w-3" /> : formatLyricsOffsetMs(lyricsMeta.offset_ms ?? 0)}
          </Button>
          <Button
            type="button"
            size="sm"
            variant="ghost"
            className="h-7 px-2 tabular-nums"
            disabled={offsetBusy}
            onClick={() => void nudgeOffset((lyricsMeta.offset_ms ?? 0) + 100)}
          >
            +100ms
          </Button>
          <Button
            type="button"
            size="sm"
            variant="ghost"
            className="h-7 px-2 tabular-nums"
            disabled={offsetBusy}
            onClick={() => void nudgeOffset((lyricsMeta.offset_ms ?? 0) + 500)}
          >
            +500ms
          </Button>
        </div>
      )}

      <div className="flex min-w-0 flex-wrap items-center justify-between gap-2 rounded-full border border-border/50 bg-card/70 px-3 py-1.5 text-xs backdrop-blur-md">
        <div className="flex min-w-0 flex-1 items-center gap-1.5">
          <Badge variant="secondary" className="shrink-0 px-1.5 py-0 text-[10px]">
            {lyricsSourceLabel(t, lyricsMeta.source)}
          </Badge>
          {lyricsMeta.matched_provider && (
            <span className="shrink-0 text-[10px] font-medium uppercase text-muted-foreground">
              {lyricsMeta.matched_provider}
            </span>
          )}
          {lyricsMeta.matched_title && (
            <span className="min-w-0 truncate text-muted-foreground">
              {lyricsMeta.matched_title}
            </span>
          )}
          {(lyricsMeta.offset_ms ?? 0) !== 0 && (
            <span className="inline-flex shrink-0 items-center gap-0.5 font-mono text-[10px] tabular-nums text-primary">
              <Clock className="h-2.5 w-2.5" />
              {formatLyricsOffsetMs(lyricsMeta.offset_ms)}
            </span>
          )}
        </div>
        {canEditLyrics && (
          <div className="flex shrink-0 items-center gap-1">
            {hasAdjustableLyrics && (
              <Button
                type="button"
                size="sm"
                variant={offsetBarOpen ? 'secondary' : 'ghost'}
                className="h-6 rounded-full px-2 text-[11px]"
                aria-expanded={offsetBarOpen}
                onClick={() => setOffsetBarOpen((prev) => !prev)}
              >
                <SlidersHorizontal className="mr-1 h-3 w-3" />
                {t('lyricsOffsetAction')}
              </Button>
            )}
            <Button
              type="button"
              size="sm"
              variant="ghost"
              className="h-6 rounded-full px-2 text-[11px]"
              onClick={() => setMatchOpen(true)}
            >
              <Search className="mr-1 h-3 w-3" />
              {state.lyrics.length > 0 ? t('lyricsManageAction') : t('lyricsMatchAction')}
            </Button>
          </div>
        )}
      </div>
    </div>
  ) : null;

  const perform = (operation: Promise<void>) => {
    void operation.catch((error) => toast.error(error instanceof Error ? error.message : String(error)));
  };

  const handleLyricsPointerDown = (event: React.PointerEvent<HTMLDivElement>) => {
    if (!event.isPrimary) return;
    if (
      event.target instanceof Element &&
      event.target.closest('button, a, input, textarea, select, [data-lyrics-interactive]')
    ) {
      lyricsTapRef.current = null;
      return;
    }
    lyricsTapRef.current = {
      x: event.clientX,
      y: event.clientY,
      time: Date.now(),
      pointerId: event.pointerId,
    };
  };

  const handleLyricsPointerUp = (event: React.PointerEvent<HTMLDivElement>) => {
    const start = lyricsTapRef.current;
    lyricsTapRef.current = null;
    if (!start || start.pointerId !== event.pointerId) return;
    const dx = Math.abs(event.clientX - start.x);
    const dy = Math.abs(event.clientY - start.y);
    const dt = Date.now() - start.time;
    if (dx <= TAP_MAX_DISTANCE_PX && dy <= TAP_MAX_DISTANCE_PX && dt <= TAP_MAX_DURATION_MS) {
      setShowLyrics(false);
    }
  };

  const cancelLyricsTap = () => {
    lyricsTapRef.current = null;
  };

  return (
    <Dialog open={open} onOpenChange={(next) => { if (!next) onClose(); }}>
      <DialogContent showCloseButton={false} className="yuzu-fullscreen-player">
        {/* Soft ambient artwork backdrop */}
        {open && coverSrc && (
          <div aria-hidden className="pointer-events-none absolute inset-0 -z-10 overflow-hidden">
            <CoverImage
              src={coverSrc}
              loading="eager"
              className="h-full w-full scale-110 object-cover opacity-20 blur-xl saturate-125 dark:opacity-25"
              fallback={null}
            />
            <div className="absolute inset-0 bg-gradient-to-b from-background/60 via-background/75 to-background/95" />
          </div>
        )}

        {/* Minimal header: dismiss on left, queue on right */}
        <header className="flex min-w-0 shrink-0 items-center justify-between gap-2">
          <Button
            variant="ghost"
            size="icon"
            className="shrink-0 rounded-full"
            aria-label={t('closePlayer')}
            onClick={onClose}
          >
            <ChevronDown className="h-5 w-5" />
          </Button>

          <DialogTitle className="sr-only">{track?.title ?? t('fullscreenPlayer')}</DialogTitle>

          {/* Subtle mobile page-indicator dots (artwork / lyrics) */}
          <div className="flex items-center gap-1.5 md:hidden" aria-hidden>
            <span className={`h-1.5 rounded-full transition-all duration-300 ${!mobileShowLyrics ? 'w-4 bg-primary' : 'w-1.5 bg-muted-foreground/35'}`} />
            <span className={`h-1.5 rounded-full transition-all duration-300 ${mobileShowLyrics ? 'w-4 bg-primary' : 'w-1.5 bg-muted-foreground/35'}`} />
          </div>

          <Button
            variant="ghost"
            size="icon"
            className="relative shrink-0 rounded-full"
            aria-label={t('shellQueue')}
            onClick={() => {
              onClose();
              onOpenQueue();
            }}
          >
            <ListMusic className="h-5 w-5" />
            {queueCount > 0 && (
              <span className="absolute right-1 top-1 flex h-3.5 min-w-3.5 items-center justify-center rounded-full bg-primary px-1 text-[9px] font-medium leading-none text-primary-foreground">
                {queueCount > 99 ? '99+' : queueCount}
              </span>
            )}
          </Button>
        </header>

        <DialogDescription className="sr-only">{track?.title ?? t('widgetEmptyTrack')}</DialogDescription>

        {/* Main stage */}
        <div className="mt-2 grid min-h-0 min-w-0 flex-1 gap-6 md:mx-auto md:mt-6 md:w-full md:max-w-6xl md:grid-cols-[minmax(0,26rem)_minmax(0,1fr)] md:items-center md:gap-16 md:px-6 xl:max-w-7xl xl:grid-cols-[minmax(0,29rem)_minmax(0,1fr)] xl:gap-20">
          {/* Left / Mobile primary column */}
          <div className="flex min-h-0 min-w-0 flex-1 flex-col justify-between gap-4 md:justify-center md:gap-6">
            {/* Crossfading artwork <-> lyrics stage on mobile; artwork always visible on desktop */}
            <div className="relative flex min-h-0 flex-1 flex-col items-center justify-center md:flex-none">
              {/* Artwork layer */}
              <div
                aria-hidden={mobileShowLyrics}
                className={`flex w-full flex-col items-center justify-center gap-4 transition-all duration-300 ease-out ${
                  mobileShowLyrics ? 'pointer-events-none scale-[0.94] opacity-0' : 'scale-100 opacity-100'
                }`}
              >
                <button
                  type="button"
                  disabled={!isMobile}
                  onClick={() => { if (isMobile) setShowLyrics(true); }}
                  aria-label={t('tabLyrics')}
                  className={`yuzu-fullscreen-cover relative flex shrink-0 items-center justify-center overflow-hidden rounded-2xl bg-muted shadow-2xl ring-1 ring-border/40 transition-transform duration-300 ${
                    isMobile ? 'cursor-pointer' : 'cursor-default'
                  } ${isPlaying ? 'scale-100' : 'scale-[0.94] opacity-90'}`}
                >
                  <CoverImage
                    src={coverSrc}
                    alt={track?.title ?? ''}
                    loading="eager"
                    fallback={<Disc3 className="h-16 w-16 text-muted-foreground/70" />}
                  />
                </button>

                {/* Single-line live lyric preview on mobile artwork mode */}
                <button
                  type="button"
                  onClick={() => setShowLyrics(true)}
                  className="min-h-[2.5rem] w-full max-w-sm px-2 text-center md:hidden"
                >
                  {activeLine ? (
                    <>
                      <p className="truncate text-sm font-medium text-foreground/90">{activeLine.text || '♪'}</p>
                      {activeLine.translation && (
                        <p className="mt-0.5 truncate text-xs text-muted-foreground">{activeLine.translation}</p>
                      )}
                    </>
                  ) : state.lyricsLoading ? (
                    <p className="truncate text-xs text-muted-foreground/70">{t('lyricsMatching')}</p>
                  ) : canEditLyrics && lyricsMeta?.source === 'unmatched' ? (
                    <p className="truncate text-xs text-primary/85">{t('lyricsUnmatchedPreviewHint')}</p>
                  ) : (
                    <p className="truncate text-xs text-muted-foreground/70">{t('tabLyrics')}</p>
                  )}
                </button>
              </div>

              {/* Mobile full-height lyrics layer (no duplicate top track header, anti-misclick tap to return) */}
              <div
                aria-hidden={!mobileShowLyrics}
                onPointerDown={handleLyricsPointerDown}
                onPointerUp={handleLyricsPointerUp}
                onPointerCancel={cancelLyricsTap}
                onPointerLeave={cancelLyricsTap}
                className={`absolute inset-0 transition-all duration-300 ease-out md:hidden ${
                  mobileShowLyrics
                    ? 'pointer-events-auto translate-y-0 scale-100 opacity-100'
                    : 'pointer-events-none translate-y-2 scale-[0.98] opacity-0'
                }`}
              >
                <LyricsPanel
                  lines={state.lyrics}
                  activeIndex={activeIdx}
                  loading={state.lyricsLoading}
                  loadingText={t('lyricsMatching')}
                  emptyText={lyricsEmptyText}
                  followText={t('followLyrics')}
                  emptyAction={lyricsEmptyAction}
                  footer={lyricsFooter}
                />
              </div>
            </div>

            {/* Bottom track metadata + progress + thumb transport dock */}
            <div className="mx-auto flex w-full max-w-md shrink-0 flex-col gap-3.5 pb-1 md:max-w-[27rem]">
              <div className="flex min-w-0 items-start justify-between gap-3">
                <div className="min-w-0 flex-1">
                  <p className="truncate text-lg font-semibold leading-tight text-foreground md:text-xl">
                    {track?.title ?? t('widgetEmptyTrack')}
                  </p>
                  {track && (
                    <div className="mt-1 flex min-w-0 flex-wrap items-center gap-x-2 gap-y-0.5 text-sm text-muted-foreground">
                      <span className="min-w-0 truncate">
                        {artistTokens.map((token, index) => (
                          token.name ? (
                            <button
                              key={`${token.name}-${index}`}
                              type="button"
                              className="hover:text-foreground hover:underline"
                              onClick={() => onOpenArtist(token.name!, { provider: trackProvider, entityId: token.entityId })}
                            >
                              {token.text}
                            </button>
                          ) : (
                            <span key={`sep-${index}`}>{token.text}</span>
                          )
                        ))}
                      </span>
                      {(track.requester_name || track.requested_by) && (
                        <span className="truncate text-xs opacity-80">
                          · {track.requester_name || track.requested_by}
                        </span>
                      )}
                    </div>
                  )}
                </div>
                {canLike && track && (
                  <Button
                    variant="ghost"
                    size="icon"
                    className="shrink-0 rounded-full"
                    aria-label={liked ? t('liked') : t('like')}
                    disabled={likeBusy || liked}
                    onClick={like}
                  >
                    <Heart className={`h-5 w-5 ${liked ? 'fill-current text-primary' : ''}`} />
                  </Button>
                )}
              </div>

              <div className="flex flex-col gap-2">
                <Slider
                  className="yuzu-progress-slider w-full"
                  value={[displayed]}
                  max={Math.max(durationMs, 1)}
                  step={1000}
                  disabled={!control || durationMs <= 0}
                  aria-label={t('playbackPosition')}
                  onValueChange={(values) => { if (values[0] !== undefined) setSeekDraft(values[0]); }}
                  onValueCommit={(values) => {
                    setSeekDraft(null);
                    if (values[0] !== undefined && control) perform(ctrl.seekRoom(values[0]));
                  }}
                  onPointerCancel={() => setSeekDraft(null)}
                  onBlur={() => setSeekDraft(null)}
                />
                <div className="flex justify-between text-[11px] tabular-nums text-muted-foreground">
                  <span>{formatDurationMs(displayed)}</span>
                  <span>{formatDurationMs(durationMs)}</span>
                </div>
              </div>

              <div className="flex items-center justify-around pt-0.5">
                <Button
                  variant="ghost"
                  size="icon"
                  className="h-11 w-11 rounded-full text-muted-foreground hover:text-foreground"
                  aria-label={t('volume')}
                  aria-pressed={muted}
                  onClick={() => ctrl.setMuted(!muted)}
                >
                  {muted ? <VolumeX className="h-5 w-5" /> : <Volume2 className="h-5 w-5" />}
                </Button>

                {state.autoplayBlocked ? (
                  <Button
                    size="icon"
                    className="h-14 w-14 rounded-full shadow-md"
                    aria-label={t('tapToUnblockAudio')}
                    onClick={() => ctrl.resumeAfterGesture()}
                  >
                    <Volume2 className="h-6 w-6" />
                  </Button>
                ) : (
                  <Button
                    size="icon"
                    className="h-14 w-14 rounded-full shadow-md"
                    aria-label={state.personalPaused ? t('personalResume') : t('personalPause')}
                    disabled={!track || state.connStatus !== 'online'}
                    onClick={() => ctrl.togglePersonalPause()}
                  >
                    {state.personalPaused ? <Play className="h-6 w-6 translate-x-0.5" /> : <Pause className="h-6 w-6" />}
                  </Button>
                )}

                <Button
                  variant="ghost"
                  size="icon"
                  className="h-11 w-11 rounded-full text-muted-foreground hover:text-foreground"
                  aria-label={t('roomSkip')}
                  disabled={!track || !control}
                  onClick={() => perform(ctrl.skipRoom())}
                >
                  <SkipForward className="h-5 w-5" />
                </Button>
              </div>
            </div>
          </div>

          {/* Desktop right column: synchronized lyrics */}
          <div className="hidden h-full min-h-0 min-w-0 md:block">
            <LyricsPanel
              lines={state.lyrics}
              activeIndex={activeIdx}
              loading={state.lyricsLoading}
              loadingText={t('lyricsMatching')}
              emptyText={lyricsEmptyText}
              followText={t('followLyrics')}
              emptyAction={lyricsEmptyAction}
              footer={lyricsFooter}
              large
            />
          </div>
        </div>

        <LyricsMatchModal
          open={matchOpen}
          onClose={() => setMatchOpen(false)}
          target={track ? {
            trackRef: track.track_ref,
            title: track.title,
            artist: track.artist,
            durationMs: track.duration_ms,
          } : null}
          t={t}
          serverUrl={state.serverUrl}
          ctrl={ctrl}
          initialMeta={state.lyricsMeta}
          initialRaw={state.lyricsRaw}
        />
      </DialogContent>
    </Dialog>
  );
}
