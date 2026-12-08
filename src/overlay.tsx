import type { DerivedComponentProps, ObservableSource } from '@orahako/sdk';
import { Button } from '@orahako/ui-primitives';
import { Disc3, ExternalLink, Pause, Play, Volume2 } from 'lucide-react';
import { resolveHttpUrl } from './config';
import type { YuzuControllerActions, YuzuControllerState } from './controller';
import type { YuzuDictionary } from './i18n';
import type { CurrentTrack } from './protocol/types';
import { OffPagePlayerBar } from './shell/player-bar';
import type { yuzuStore } from './store';

export interface YuzuOverlayInject {
  hooks: {
    state: ObservableSource<YuzuControllerState>;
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

type PlayerBarSharedProps = {
  t: YuzuOverlayProps['t'];
  state: YuzuControllerState;
  ctrl: YuzuControllerActions;
  onOpenPage: () => void;
  onOpenFullscreen: () => void;
  current: CurrentTrack;
  coverSrc: string;
};

export function YuzuMiniPlayerOverlay({
  t,
  useStore,
  useState: useControllerState,
  controller: ctrl,
  onOpenPage,
  onOpenFullscreen,
}: YuzuOverlayProps) {
  const settings = useStore();
  const state = useControllerState();

  const current = state.playback?.current ?? null;
  if (
    !settings.showMiniPlayer ||
    !state.currentRoomId ||
    !current ||
    state.isOnJukeboxPage
  ) {
    return null;
  }

  const coverSrc = current.cover_url
    ? resolveHttpUrl(state.serverUrl, current.cover_url)
    : '';
  const shared: PlayerBarSharedProps = { t, state, ctrl, onOpenPage, onOpenFullscreen, current, coverSrc };

  return (
    <>
      <YuzuMobilePlayerPill {...shared} />
      <OffPagePlayerBar {...shared} volume={settings.volume} muted={settings.muted} />
    </>
  );
}

/** Mobile floating pill that clears the shell's bottom navigation. */
function YuzuMobilePlayerPill({ t, state, ctrl, onOpenPage, onOpenFullscreen, current, coverSrc }: PlayerBarSharedProps) {
  return (
    <div className="yuzu-mini-player-bar pointer-events-none fixed inset-x-0 z-40 flex justify-center px-3 md:hidden">
      <div className="pointer-events-auto flex w-full max-w-md items-center gap-2.5 rounded-2xl border border-border bg-card/95 p-2 shadow-lg backdrop-blur">
        <button
          type="button"
          onClick={onOpenFullscreen}
          className="group flex min-w-0 flex-1 cursor-pointer items-center gap-2.5 text-left"
          aria-label={t('fullscreenPlayer')}
          title={t('fullscreenPlayer')}
        >
          <span className="h-10 w-10 shrink-0 overflow-hidden rounded-lg bg-muted">
            {coverSrc ? (
              <img src={coverSrc} alt={current.title} className="h-full w-full object-cover transition-transform duration-200 group-hover:scale-105" />
            ) : (
              <span className="flex h-full w-full items-center justify-center text-muted-foreground">
                <Disc3 className="h-5 w-5" />
              </span>
            )}
          </span>
          <span className="min-w-0 flex-1">
            <span className="block truncate text-xs font-semibold text-foreground">{current.title}</span>
            <span className="block truncate text-[11px] text-muted-foreground">
              {current.artist} · {state.currentRoomName}
            </span>
          </span>
        </button>

        {state.autoplayBlocked ? (
          <Button size="sm" variant="default" onClick={() => ctrl.resumeAfterGesture()}>
            <Volume2 className="h-3.5 w-3.5" />
          </Button>
        ) : (
          <Button
            size="sm"
            variant="secondary"
            onClick={() => ctrl.togglePersonalPause()}
            aria-label={state.personalPaused ? t('personalResume') : t('personalPause')}
          >
            {state.personalPaused ? (
              <Play className="h-3.5 w-3.5" />
            ) : (
              <Pause className="h-3.5 w-3.5" />
            )}
          </Button>
        )}

        <Button
          size="sm"
          variant="ghost"
          onClick={onOpenPage}
          aria-label={t('openFullPage')}
        >
          <ExternalLink className="h-3.5 w-3.5" />
        </Button>
      </div>
    </div>
  );
}

