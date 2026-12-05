import type { DerivedComponentProps, ObservableSource } from '@orahako/sdk';
import { Badge, Card, CardContent } from '@orahako/ui-primitives';
import { Disc3, Headphones } from 'lucide-react';
import { resolveHttpUrl } from './config';
import type { YuzuControllerState } from './controller';
import type { YuzuDictionary } from './i18n';

export interface YuzuWidgetInject {
  hooks: {
    state: ObservableSource<YuzuControllerState>;
  };
  onOpenPage: () => void;
}

export type YuzuWidgetProps = DerivedComponentProps<
  Record<string, never>,
  YuzuDictionary,
  undefined,
  undefined,
  YuzuWidgetInject
>;

export function YuzuOverviewWidget({
  t,
  useState: useControllerState,
  onOpenPage,
}: YuzuWidgetProps) {
  const state = useControllerState();
  const current = state.playback?.current ?? null;
  const coverSrc = current?.cover_url
    ? resolveHttpUrl(state.serverUrl, current.cover_url)
    : '';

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
      className="cursor-pointer border-border bg-card transition-colors hover:bg-muted/40"
    >
      <CardContent className="flex items-center gap-3 p-3.5">
        <div className="relative h-12 w-12 shrink-0 overflow-hidden rounded-lg bg-muted">
          {coverSrc ? (
            <img src={coverSrc} alt={current?.title ?? ''} className="h-full w-full object-cover" />
          ) : (
            <div className="flex h-full w-full items-center justify-center text-muted-foreground">
              {state.currentRoomId ? <Disc3 className="h-5 w-5" /> : <Headphones className="h-5 w-5" />}
            </div>
          )}
        </div>

        <div className="min-w-0 flex-1">
          <div className="flex items-center gap-2">
            <span className="truncate text-sm font-semibold text-foreground">
              {current ? current.title : t('widgetTitle')}
            </span>
            {state.currentRoomId ? (
              <Badge variant={state.playback?.playing ? 'default' : 'secondary'} className="shrink-0">
                {state.playback?.playing ? t('playing') : t('paused')}
              </Badge>
            ) : (
              <Badge variant="outline" className="shrink-0">
                {t('statusIdle')}
              </Badge>
            )}
          </div>

          <p className="mt-0.5 truncate text-xs text-muted-foreground">
            {current
              ? `${current.artist} · ${state.currentRoomName}`
              : state.currentRoomId
                ? `${state.currentRoomName} · ${t('widgetEmptyTrack')}`
                : t('widgetDisconnected')}
          </p>
        </div>
      </CardContent>
    </Card>
  );
}
