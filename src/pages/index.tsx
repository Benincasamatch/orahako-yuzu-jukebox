import type { DerivedComponentProps, ObservableSource, RouteLocation } from '@orahako/sdk';
import type { YuzuControllerActions, YuzuControllerState } from '../controller';
import type { YuzuDictionary } from '../i18n';
import { parseShellRoute, type ShellRoute } from '../shell/route';
import { JukeboxShell } from '../shell/view';
import type { yuzuStore } from '../store';

export interface YuzuPageInject {
  hooks: {
    state: ObservableSource<YuzuControllerState>;
    route: ObservableSource<RouteLocation>;
    roomsOpenSignal: ObservableSource<number>;
  };
  controller: YuzuControllerActions;
  onOpenAdmin: () => void;
  onOpenSettings: () => void;
  navigate: (next: ShellRoute) => void;
  replace: (next: ShellRoute) => void;
  back: () => void;
}

export type YuzuPageProps = DerivedComponentProps<
  Record<string, never>,
  YuzuDictionary,
  undefined,
  typeof yuzuStore,
  YuzuPageInject
>;

/** Route adapter; all on-page interaction belongs to JukeboxShell. */
export function YuzuJukeboxPage({
  t,
  useStore,
  actions: storeActions,
  useState: useControllerState,
  useRoute,
  useRoomsOpenSignal,
  controller: ctrl,
  onOpenAdmin,
  onOpenSettings,
  navigate,
  replace,
  back,
}: YuzuPageProps) {
  const settings = useStore();
  const state = useControllerState();
  const route = parseShellRoute(useRoute().params);
  const roomsOpenTick = useRoomsOpenSignal();

  return (
    <JukeboxShell
      t={t}
      state={state}
      ctrl={ctrl}
      route={route}
      navigate={navigate}
      replace={replace}
      back={back}
      onOpenAdmin={onOpenAdmin}
      onOpenSettings={onOpenSettings}
      volume={settings.volume}
      muted={settings.muted}
      setVolume={ctrl.setVolume}
      setMuted={ctrl.setMuted}
      searchProvider={settings.searchProvider}
      setSearchProvider={storeActions.setSearchProvider}
      roomsOpenTick={roomsOpenTick}
    />
  );
}
