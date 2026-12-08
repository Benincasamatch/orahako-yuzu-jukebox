import { useBackLayer, useIsMobile } from '@orahako/ui-primitives';
import { useCallback, useState } from 'react';

/** Exactly one right-panel surface is live at a time. */
export type RightPanel = 'now-playing' | 'queue' | 'rooms';

export interface ShellUi {
  panel: RightPanel;
  collapsed: boolean;
  fullscreen: boolean;
  mobile: boolean;
  canControl: boolean;
  canRadio: boolean;
  setPanel(next: RightPanel): void;
  togglePanel(next: 'queue' | 'rooms'): void;
  setCollapsed(next: boolean): void;
  setFullscreen(next: boolean): void;
}

/**
 * Session-only shell state: which right panel is showing, whether it is collapsed to a
 * strip, and whether the fullscreen player is open. Nothing here survives a reload, so a
 * direct-room link always lands on a fully expanded panel.
 */
export function useShellUi(input: { canControl: boolean; canRadio: boolean; fullscreen?: boolean; setFullscreen?: (next: boolean) => void }): ShellUi {
  const mobile = useIsMobile();
  const [panel, setPanelState] = useState<RightPanel>('now-playing');
  const [collapsed, setCollapsedState] = useState(false);
  const [fallbackFullscreen, setFallbackFullscreen] = useState(false);
  // The controller owns fullscreen when supplied, allowing the mini player to open it here.
  const fullscreen = input.fullscreen ?? fallbackFullscreen;

  const setPanel = useCallback((next: RightPanel) => {
    setPanelState(next);
    if (next !== 'now-playing') setCollapsedState(false);
  }, []);

  // Mobile drawers close before the fullscreen player, the order users expect.
  useBackLayer(() => setPanel('now-playing'), mobile && panel !== 'now-playing');
  useBackLayer(() => { if (input.setFullscreen) input.setFullscreen(false); else setFallbackFullscreen(false); }, mobile && fullscreen);

  return {
    panel,
    collapsed,
    fullscreen,
    mobile,
    canControl: input.canControl,
    canRadio: input.canRadio,
    setPanel,
    togglePanel: (next) => setPanel(panel === next ? 'now-playing' : next),
    setCollapsed: (next) => setCollapsedState(next && panel === 'now-playing'),
    setFullscreen: (next) => {
      if (input.setFullscreen) input.setFullscreen(next);
      else setFallbackFullscreen(next);
    },
  };
}
