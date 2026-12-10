import type { DerivedComponentProps, ObservableSource } from '@orahako/sdk';
import { Button, Card, CardContent } from '@orahako/ui-primitives';
import { ChevronRight, Disc3, Headphones, Pause, Play, Radio, Volume2 } from 'lucide-react';
import { CoverImage } from './components/cover-image';
import { resolveCurrentCoverUrl } from './config';
import type { YuzuControllerState } from './controller';
import type { YuzuDictionary } from './i18n';

export interface YuzuWidgetInject {
  hooks: {
    state: ObservableSource<YuzuControllerState>;
  };
  onOpenPage: () => void;
  onTogglePause: () => void;
  onResumeAfterGesture: () => void;
}

export type YuzuWidgetProps = DerivedComponentProps<
  Record<string, never>,
  YuzuDictionary,
  undefined,
  undefined,
  YuzuWidgetInject
>;

/**
 * Overview Now-Playing widget: lightweight Apple Music-inspired card with zero timers
 * or heavy blur shaders, supporting direct one-tap play/pause from the home overview.
 */
export function YuzuOverviewWidget({
  t,
  useState: useControllerState,
  onOpenPage,
  onTogglePause,
  onResumeAfterGesture,
}: YuzuWidgetProps) {
  const state = useControllerState();
  const current = state.playback?.current ?? null;
  const coverSrc = resolveCurrentCoverUrl(state.serverUrl, current);
  const online = state.connStatus === 'online';
  const isPlaying = Boolean(current && state.playback?.playing && !state.personalPaused);
  const currentRoom = state.rooms.find((room) => room.id === state.currentRoomId);
  const listeners = state.listeners.length || currentRoom?.listener_count || 0;

  return (
    <Card
      role="button"
      tabIndex={0}
      onClick={onOpenPage}
      onKeyDown={(e) => {
        if (e.key === 'Enter' || e.key === ' ') {
          e.preventDefault();
          onOpenPage();
        }
      }}
      className="group relative cursor-pointer overflow-hidden border-border/60 bg-card transition-colors hover:bg-muted/35"
    >
      {/* Subtle static ambient tint when playing (pure CSS gradient, zero blur cost) */}
      {isPlaying && (
        <div
          aria-hidden
          className="pointer-events-none absolute inset-0 bg-gradient-to-r from-primary/10 via-primary/[0.03] to-transparent dark:from-primary/14"
        />
      )}

      <CardContent className="relative flex items-center gap-3.5 p-3.5">
        {/* Album artwork / icon container */}
        <div className="relative h-14 w-14 shrink-0 overflow-hidden rounded-xl bg-muted shadow-xs ring-1 ring-border/40">
          <CoverImage
            src={coverSrc}
            alt={current?.title ?? ''}
            loading="eager"
            className="h-full w-full object-cover transition-transform duration-300 group-hover:scale-105"
            fallback={(
              <div className="flex h-full w-full items-center justify-center bg-primary/10 text-primary/85 dark:bg-primary/14">
                {state.currentRoomId ? <Disc3 className="h-6 w-6" /> : <Headphones className="h-6 w-6" />}
              </div>
            )}
          />
          {state.currentRoomId && (
            <span
              aria-hidden
              className={`absolute bottom-1 right-1 h-2 w-2 rounded-full ring-2 ring-card ${
                isPlaying ? 'bg-emerald-500' : online ? 'bg-primary/70' : 'bg-muted-foreground/60'
              }`}
            />
          )}
        </div>

        {/* Room + Track metadata */}
        <div className="min-w-0 flex-1">
          <div className="flex min-w-0 items-center gap-1.5 text-[11px] font-medium text-muted-foreground">
            {state.radio ? (
              <Radio className="h-3 w-3 shrink-0 text-primary" />
            ) : (
              <Headphones className="h-3 w-3 shrink-0 text-primary/80" />
            )}
            <span className="truncate text-primary/90">
              {state.currentRoomId ? state.currentRoomName : t('widgetTitle')}
            </span>
            {state.currentRoomId && listeners > 0 && (
              <span className="shrink-0 tabular-nums opacity-80">
                · {t('listenersCount', { count: String(listeners) })}
              </span>
            )}
          </div>

          <p className="mt-0.5 truncate text-[15px] font-semibold leading-snug text-foreground">
            {current ? current.title : state.currentRoomId ? t('widgetEmptyTrack') : t('widgetDisconnected')}
          </p>

          {current && (
            <p className="mt-0.5 truncate text-xs text-muted-foreground">
              {current.artist}
            </p>
          )}
        </div>

        {/* Direct play/pause control when in a room with a track; chevron otherwise */}
        <div className="flex shrink-0 items-center gap-1">
          {state.currentRoomId && current ? (
            state.autoplayBlocked ? (
              <Button
                size="icon-sm"
                className="h-9 w-9 rounded-full shadow-xs"
                aria-label={t('tapToUnblockAudio')}
                onClick={(event) => {
                  event.stopPropagation();
                  onResumeAfterGesture();
                }}
              >
                <Volume2 className="h-4 w-4" />
              </Button>
            ) : (
              <Button
                size="icon-sm"
                variant="secondary"
                className="h-9 w-9 rounded-full bg-primary/12 text-primary hover:bg-primary/20 dark:bg-primary/18"
                aria-label={state.personalPaused ? t('personalResume') : t('personalPause')}
                onClick={(event) => {
                  event.stopPropagation();
                  onTogglePause();
                }}
              >
                {state.personalPaused ? <Play className="h-4 w-4 translate-x-px" /> : <Pause className="h-4 w-4" />}
              </Button>
            )
          ) : (
            <ChevronRight className="h-4 w-4 text-muted-foreground transition-transform group-hover:translate-x-0.5" />
          )}
        </div>
      </CardContent>
    </Card>
  );
}
