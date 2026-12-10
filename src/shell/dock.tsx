import type { DerivedComponentProps, ObservableSource } from '@orahako/sdk';
import { useIsMobile } from '@orahako/ui-primitives';
import { useLayoutEffect } from 'react';
import { resolveCurrentCoverUrl } from '../config';
import type { YuzuControllerActions, YuzuControllerState } from '../controller';
import type { YuzuDictionary } from '../i18n';
import type { yuzuStore } from '../store';
import { JukeboxPlayerBar, OffPagePlayerBar, type RightPanel } from './player-bar';

type DockInject = {
  hooks: {
    state: ObservableSource<YuzuControllerState>;
    panel: ObservableSource<RightPanel>;
  };
  controller: YuzuControllerActions;
  setPanel: (next: RightPanel) => void;
  onDockMount: () => () => void;
  onOpenPage: () => void;
  onOpenFullscreen: () => void;
};

type YuzuPlayerDockProps = DerivedComponentProps<
  Record<string, never>,
  YuzuDictionary,
  undefined,
  typeof yuzuStore,
  DockInject
>;

export function YuzuPlayerDock({
  t, useStore, useState: useControllerState, usePanel, controller: ctrl,
  setPanel, onDockMount, onOpenPage, onOpenFullscreen,
}: YuzuPlayerDockProps) {
  const { showMiniPlayer, volume, muted } = useStore();
  const state = useControllerState();
  const panel = usePanel();
  const mobile = useIsMobile();

  // A replacement shell may render only the older slots even when the default
  // shell has declared shell.dock. Follow the outlet that actually mounted us.
  useLayoutEffect(onDockMount, [onDockMount]);

  if (state.fullscreenPlayerOpen) return null;

  if (state.isOnJukeboxPage) {
    return (
      <JukeboxPlayerBar
        t={t} state={state} ctrl={ctrl} volume={volume} muted={muted}
        mobile={mobile} panel={panel} setPanel={setPanel}
      />
    );
  }

  const current = state.playback?.current;
  if (mobile || !showMiniPlayer || !state.currentRoomId || !current) return null;

  return (
    <OffPagePlayerBar
      t={t} state={state} ctrl={ctrl} volume={volume} muted={muted}
      current={current} coverSrc={resolveCurrentCoverUrl(state.serverUrl, current)}
      onOpenPage={onOpenPage} onOpenFullscreen={onOpenFullscreen}
    />
  );
}
