import type { DerivedComponentProps, ObservableSource, RouteLocation } from '@orahako/sdk';
import type { YuzuControllerActions, YuzuControllerState } from '../controller';
import type { YuzuDictionary } from '../i18n';
import type { RightPanel } from '../shell/player-bar';
import { parseShellRoute, type ShellRoute } from '../shell/route';
import { JukeboxShell } from '../shell/view';
import type { yuzuStore } from '../store';

export interface YuzuPageInject {
  hooks: {
    state: ObservableSource<YuzuControllerState>;
    route: ObservableSource<RouteLocation>;
    dockMounted: ObservableSource<boolean>;
    panel: ObservableSource<RightPanel>;
  };
  controller: YuzuControllerActions;
  setPanel: (next: RightPanel) => void;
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

/** Bind the page to the same player and panel state as the dock. */
export function YuzuJukeboxPage({
  t,
  useStore,
  actions: storeActions,
  useState: useControllerState,
  useRoute,
  useDockMounted,
  usePanel,
  controller: ctrl,
  setPanel,
  onOpenAdmin,
  onOpenSettings,
  navigate,
  replace,
  back,
}: YuzuPageProps) {
  const settings = useStore();
  const state = useControllerState();
  const route = parseShellRoute(useRoute().params);
  const dockMounted = useDockMounted();
  const panel = usePanel();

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
      searchProvider={settings.searchProvider}
      setSearchProvider={storeActions.setSearchProvider}
      dockMounted={dockMounted}
      panel={panel}
      setPanel={setPanel}
    />
  );
}
