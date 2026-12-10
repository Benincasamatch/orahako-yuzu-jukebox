import type { DerivedComponentProps, ObservableSource } from '@orahako/sdk';
import { Button, useIsMobile } from '@orahako/ui-primitives';
import { ChevronLeft, ChevronRight, Disc3, ExternalLink, Pause, Play, Volume2 } from 'lucide-react';
import { useEffect, useLayoutEffect, useRef, useState } from 'react';
import { CoverImage } from './components/cover-image';
import { resolveCurrentCoverUrl } from './config';
import type { YuzuControllerActions, YuzuControllerState } from './controller';
import type { YuzuDictionary } from './i18n';
import type { CurrentTrack } from './protocol/types';
import { OffPagePlayerBar } from './shell/player-bar';
import type { yuzuStore } from './store';

export interface YuzuOverlayInject {
  hooks: {
    state: ObservableSource<YuzuControllerState>;
    dockMounted: ObservableSource<boolean>;
    hostFullscreen: ObservableSource<boolean>;
  };
  controller: YuzuControllerActions;
  onOpenPage: () => void;
  onOpenFullscreen: () => void;
}

export type YuzuOverlayProps = DerivedComponentProps<
  Record<string, never>,
  YuzuDictionary,
  undefined,
  typeof yuzuStore,
  YuzuOverlayInject
>;

const DRAG_THRESHOLD_PX = 6;
const SWIPE_THRESHOLD_PX = 28;
const DEFAULT_OFFSET_ABOVE_NAV_PX = 16;
const MIN_OFFSET_ABOVE_NAV_PX = 10;
const EDGE_MARGIN_PX = 10;
const ORB_SIZE_PX = 48;

type DockSide = 'left' | 'right';

export function YuzuMiniPlayerOverlay({
  t,
  useStore,
  useState: useControllerState,
  useDockMounted,
  useHostFullscreen,
  controller: ctrl,
  onOpenPage,
  onOpenFullscreen,
}: YuzuOverlayProps) {
  const settings = useStore();
  const state = useControllerState();
  const dockMounted = useDockMounted();
  const hostFullscreen = useHostFullscreen();
  const isMobile = useIsMobile();

  const current = state.playback?.current ?? null;
  if (
    !settings.showMiniPlayer ||
    !state.currentRoomId ||
    !current ||
    state.isOnJukeboxPage ||
    state.fullscreenPlayerOpen ||
    hostFullscreen ||
    (!isMobile && dockMounted)
  ) {
    return null;
  }

  const coverSrc = resolveCurrentCoverUrl(state.serverUrl, current);

  if (isMobile) {
    return (
      <MobileFloatingOrbPlayer
        t={t}
        state={state}
        ctrl={ctrl}
        current={current}
        coverSrc={coverSrc}
        onOpenPage={onOpenPage}
        onOpenFullscreen={onOpenFullscreen}
      />
    );
  }

  return (
    <OffPagePlayerBar
      t={t}
      state={state}
      ctrl={ctrl}
      onOpenPage={onOpenPage}
      onOpenFullscreen={onOpenFullscreen}
      current={current}
      coverSrc={coverSrc}
      volume={settings.volume}
      muted={settings.muted}
      floating
    />
  );
}

function clampOffsetAboveNav(next: number): number {
  const maxOffset = typeof window !== 'undefined' ? Math.max(120, window.innerHeight - 220) : 520;
  return Math.max(MIN_OFFSET_ABOVE_NAV_PX, Math.min(maxOffset, next));
}

/**
 * Mobile off-page AssistiveTouch-style floating music orb:
 * - Freely draggable in 2D (`translate3d` directly on DOM at 60/120fps); on release,
 *   magnetically snaps smoothly to the nearest screen edge (left or right).
 * - Single morphing pill container so BOTH expand and collapse play symmetric transitions.
 * - Tap orb to expand; tap outside or swipe toward the docked edge to collapse.
 */
function MobileFloatingOrbPlayer({
  t,
  state,
  ctrl,
  current,
  coverSrc,
  onOpenPage,
  onOpenFullscreen,
}: {
  t: YuzuOverlayProps['t'];
  state: YuzuControllerState;
  ctrl: YuzuControllerActions;
  current: CurrentTrack;
  coverSrc: string;
  onOpenPage: () => void;
  onOpenFullscreen: () => void;
}) {
  const [expanded, setExpanded] = useState(false);
  const [dragging, setDragging] = useState(false);
  const [side, setSide] = useState<DockSide>('right');
  const [bottomPx, setBottomPx] = useState(DEFAULT_OFFSET_ABOVE_NAV_PX);
  const containerRef = useRef<HTMLDivElement | null>(null);
  const bottomRef = useRef(bottomPx);
  bottomRef.current = bottomPx;
  const sideRef = useRef(side);
  sideRef.current = side;
  const expandedRef = useRef(expanded);
  expandedRef.current = expanded;
  const cleanupDragRef = useRef<(() => void) | null>(null);
  const snapTimerRef = useRef<number | null>(null);
  const pendingSnapClearRef = useRef(false);
  const expandedAtRef = useRef(0);
  const suppressClickUntilRef = useRef(0);
  const isPlaying = Boolean(state.playback?.playing && !state.personalPaused);

  useLayoutEffect(() => {
    if (!pendingSnapClearRef.current) return;
    pendingSnapClearRef.current = false;
    if (containerRef.current) {
      containerRef.current.style.transition = '';
      containerRef.current.style.transform = '';
    }
  }, [side, bottomPx]);

  const openExpanded = () => {
    expandedAtRef.current = Date.now();
    setExpanded(true);
  };

  useEffect(() => () => {
    cleanupDragRef.current?.();
    if (snapTimerRef.current !== null) window.clearTimeout(snapTimerRef.current);
  }, []);

  useEffect(() => {
    if (!expanded) return;
    const onOutsidePointerDown = (event: PointerEvent) => {
      if (event.target instanceof Node && !containerRef.current?.contains(event.target)) {
        setExpanded(false);
      }
    };
    document.addEventListener('pointerdown', onOutsidePointerDown, true);
    return () => document.removeEventListener('pointerdown', onOutsidePointerDown, true);
  }, [expanded]);

  const onPointerDown = (event: React.PointerEvent<HTMLDivElement>) => {
    if (!event.isPrimary) return;
    if (expandedRef.current && event.target instanceof Element && event.target.closest('[data-orb-action]')) {
      return;
    }

    cleanupDragRef.current?.();
    if (snapTimerRef.current !== null) {
      window.clearTimeout(snapTimerRef.current);
      snapTimerRef.current = null;
    }

    const pointerId = event.pointerId;
    const startX = event.clientX;
    const startY = event.clientY;
    const startBottom = bottomRef.current;
    const startSide = sideRef.current;
    const wasExpanded = expandedRef.current;
    const vw = typeof window !== 'undefined' ? window.innerWidth : 390;
    const startLeft = startSide === 'left' ? EDGE_MARGIN_PX : vw - EDGE_MARGIN_PX - ORB_SIZE_PX;

    let moved = false;
    let currentDx = 0;
    let currentBottom = startBottom;

    const cleanup = () => {
      window.removeEventListener('pointermove', handleMove);
      window.removeEventListener('pointerup', handleEnd);
      window.removeEventListener('pointercancel', handleCancel);
      cleanupDragRef.current = null;
      setDragging(false);
    };

    const finishDrag = (commit: boolean, endDx: number) => {
      const node = containerRef.current;
      cleanup();

      if (!moved) {
        if (commit && !wasExpanded) openExpanded();
        return;
      }
      suppressClickUntilRef.current = Date.now() + 300;

      if (wasExpanded) {
        if (node) {
          node.style.transition = 'transform 220ms cubic-bezier(0.22, 1, 0.36, 1)';
          node.style.transform = '';
          snapTimerRef.current = window.setTimeout(() => {
            if (containerRef.current) containerRef.current.style.transition = '';
            snapTimerRef.current = null;
          }, 230);
        }
        const swipedToCollapse = startSide === 'right'
          ? endDx > SWIPE_THRESHOLD_PX
          : endDx < -SWIPE_THRESHOLD_PX;
        if (commit && swipedToCollapse) setExpanded(false);
        return;
      }

      // Snap collapsed orb magnetically to nearest horizontal edge (left or right).
      const orbCenterX = startLeft + currentDx + ORB_SIZE_PX / 2;
      const nextSide: DockSide = orbCenterX < vw / 2 ? 'left' : 'right';
      const targetLeft = nextSide === 'left' ? EDGE_MARGIN_PX : vw - EDGE_MARGIN_PX - ORB_SIZE_PX;
      const snapDx = targetLeft - startLeft;
      const snapDy = startBottom - currentBottom;

      if (node) {
        node.style.transition = 'transform 260ms cubic-bezier(0.22, 1, 0.36, 1)';
        node.style.transform = `translate3d(${snapDx}px, ${snapDy}px, 0)`;
        snapTimerRef.current = window.setTimeout(() => {
          snapTimerRef.current = null;
          if (nextSide === sideRef.current && currentBottom === bottomRef.current) {
            if (containerRef.current) {
              containerRef.current.style.transition = '';
              containerRef.current.style.transform = '';
            }
          } else {
            pendingSnapClearRef.current = true;
            setSide(nextSide);
            setBottomPx(currentBottom);
          }
        }, 260);
      } else {
        setSide(nextSide);
        setBottomPx(currentBottom);
      }
    };

    const handleMove = (moveEvent: PointerEvent) => {
      if (moveEvent.pointerId !== pointerId) return;
      const dx = moveEvent.clientX - startX;
      const dy = moveEvent.clientY - startY;

      if (!moved) {
        if (Math.hypot(dx, dy) < DRAG_THRESHOLD_PX) return;
        moved = true;
        setDragging(true);
      }

      const node = containerRef.current;
      if (!node) return;
      node.style.transition = 'none';

      if (wasExpanded) {
        // Gentle horizontal follow when swiping toward the docked edge to collapse.
        const resistedDx = startSide === 'right' ? Math.max(0, dx * 0.55) : Math.min(0, dx * 0.55);
        node.style.transform = `translate3d(${resistedDx}px, 0, 0)`;
      } else {
        const minDx = EDGE_MARGIN_PX - startLeft;
        const maxDx = vw - EDGE_MARGIN_PX - ORB_SIZE_PX - startLeft;
        currentDx = Math.max(minDx, Math.min(maxDx, dx));
        currentBottom = clampOffsetAboveNav(startBottom - dy);
        const visualDy = startBottom - currentBottom;
        node.style.transform = `translate3d(${currentDx}px, ${visualDy}px, 0)`;
      }
    };

    const handleEnd = (endEvent: PointerEvent) => {
      if (endEvent.pointerId !== pointerId) return;
      finishDrag(true, endEvent.clientX - startX);
    };

    const handleCancel = (cancelEvent: PointerEvent) => {
      if (cancelEvent.pointerId !== pointerId) return;
      finishDrag(false, 0);
    };

    cleanupDragRef.current = cleanup;
    window.addEventListener('pointermove', handleMove, { passive: true });
    window.addEventListener('pointerup', handleEnd);
    window.addEventListener('pointercancel', handleCancel);
  };

  return (
    <div
      ref={containerRef}
      style={{
        bottom: `calc(var(--shell-bottom-inset, var(--mobile-bottom-nav-height, calc(4rem + var(--safe-area-inset-bottom, env(safe-area-inset-bottom, 0px))))) + ${bottomPx}px)`,
        left: side === 'left' ? `${EDGE_MARGIN_PX}px` : undefined,
        right: side === 'right' ? `${EDGE_MARGIN_PX}px` : undefined,
        willChange: dragging ? 'transform' : undefined,
      }}
      onPointerDown={onPointerDown}
      className="yuzu-orb-enter fixed z-40 touch-none select-none md:hidden"
    >
      {/* Single morphing pill: numeric border-radius (24px <-> 20px) for silky iOS-like morph */}
      <div
        role={!expanded ? 'button' : undefined}
        tabIndex={!expanded ? 0 : undefined}
        aria-label={!expanded ? t('fullscreenPlayer') : undefined}
        onClickCapture={(event) => {
          const now = Date.now();
          if ((expanded && now - expandedAtRef.current < 320) || now < suppressClickUntilRef.current) {
            event.preventDefault();
            event.stopPropagation();
          }
        }}
        onKeyDown={!expanded ? (event) => {
          if (event.key === 'Enter' || event.key === ' ') {
            event.preventDefault();
            openExpanded();
          }
        } : undefined}
        className={`flex items-center overflow-hidden border border-border/80 bg-card/96 shadow-lg transition-[width,height,padding,border-radius,transform,box-shadow] duration-250 ease-out ${
          expanded
            ? 'h-14 w-[min(20rem,calc(100vw-1.25rem))] gap-2 rounded-[20px] p-2 shadow-xl'
            : `h-12 w-12 cursor-grab justify-center rounded-[24px] p-1 ${dragging ? 'scale-110 cursor-grabbing shadow-xl' : 'active:scale-95'}`
        }`}
      >
        {/* Artwork disc / button: numeric radius 20px <-> 12px avoids 9999px snap */}
        <button
          type="button"
          tabIndex={expanded ? 0 : -1}
          onClick={(event) => {
            if (!expanded || Date.now() - expandedAtRef.current < 320) {
              event.preventDefault();
              return;
            }
            setExpanded(false);
            onOpenFullscreen();
          }}
          aria-label={t('fullscreenPlayer')}
          className={`shrink-0 overflow-hidden bg-muted transition-[border-radius,box-shadow] duration-250 ease-out ${
            expanded
              ? 'h-10 w-10 cursor-pointer rounded-[12px] shadow-xs'
              : `pointer-events-none h-10 w-10 rounded-[20px] ring-2 ${isPlaying ? 'ring-primary/80' : 'ring-border/60'}`
          }`}
        >
          <CoverImage
            src={coverSrc}
            alt={current.title}
            loading="eager"
            className={`h-full w-full object-cover ${!expanded && isPlaying ? 'yuzu-disc-spin' : ''}`}
            fallback={(
              <span className="flex h-full w-full items-center justify-center text-muted-foreground">
                <Disc3 className={`h-5 w-5 ${!expanded && isPlaying ? 'yuzu-disc-spin' : ''}`} />
              </span>
            )}
          />
        </button>

        {/* Expanded controls: smoothly revealed & collapsed with the pill */}
        <div
          aria-hidden={!expanded}
          className={`flex min-w-0 items-center gap-1.5 transition-opacity duration-200 ${
            expanded ? 'flex-1 opacity-100 delay-75' : 'pointer-events-none w-0 opacity-0'
          }`}
        >
          <button
            type="button"
            tabIndex={expanded ? 0 : -1}
            onClick={(event) => {
              if (!expanded || Date.now() - expandedAtRef.current < 320) {
                event.preventDefault();
                return;
              }
              setExpanded(false);
              onOpenFullscreen();
            }}
            className="min-w-0 flex-1 cursor-pointer text-left"
          >
            <span className="block truncate text-xs font-semibold text-foreground">{current.title}</span>
            <span className="block truncate text-[11px] text-muted-foreground">
              {current.artist} · {state.currentRoomName}
            </span>
          </button>

          {state.autoplayBlocked ? (
            <Button data-orb-action="" size="icon-sm" tabIndex={expanded ? 0 : -1} className="shrink-0 rounded-full" onClick={() => ctrl.resumeAfterGesture()} aria-label={t('tapToUnblockAudio')}>
              <Volume2 className="h-4 w-4" />
            </Button>
          ) : (
            <Button
              data-orb-action=""
              size="icon-sm"
              variant="secondary"
              tabIndex={expanded ? 0 : -1}
              className="shrink-0 rounded-full bg-primary/12 text-primary hover:bg-primary/20 dark:bg-primary/18"
              onClick={() => ctrl.togglePersonalPause()}
              aria-label={state.personalPaused ? t('personalResume') : t('personalPause')}
            >
              {state.personalPaused ? <Play className="h-4 w-4 translate-x-px" /> : <Pause className="h-4 w-4" />}
            </Button>
          )}

          <Button
            data-orb-action=""
            size="icon-sm"
            variant="ghost"
            tabIndex={expanded ? 0 : -1}
            className="shrink-0 rounded-full"
            onClick={() => {
              setExpanded(false);
              onOpenPage();
            }}
            aria-label={t('openFullPage')}
          >
            <ExternalLink className="h-4 w-4" />
          </Button>

          <Button
            data-orb-action=""
            size="icon-sm"
            variant="ghost"
            tabIndex={expanded ? 0 : -1}
            className="shrink-0 rounded-full text-muted-foreground"
            onClick={() => setExpanded(false)}
            aria-label={t('shellClose')}
          >
            {side === 'left' ? <ChevronLeft className="h-4 w-4" /> : <ChevronRight className="h-4 w-4" />}
          </Button>
        </div>
      </div>
    </div>
  );
}
