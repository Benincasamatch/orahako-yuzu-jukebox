import type { Translator } from '@orahako/sdk';
import type { YuzuControllerActions, YuzuControllerState } from '../controller';
import type { YuzuDictionary } from '../i18n';
import type { ShellRoute } from '../shell/route';

/**
 * Everything a main-panel view may touch. Views never read the host services or the
 * global store, so the shell can be mounted with fixtures.
 */
export interface ViewProps {
  t: Translator<YuzuDictionary>;
  state: YuzuControllerState;
  ctrl: YuzuControllerActions;
  route: ShellRoute;
  /** A drill-down: pushes a history entry. */
  navigate: (next: ShellRoute) => void;
  /** Rewrites the current entry: search submission, filter changes. */
  replace: (next: ShellRoute) => void;
  back: () => void;
  onOpenAdmin: () => void;
  onOpenSettings: () => void;
  /** Any control that needs a room sends the user here instead of failing silently. */
  onNeedRoom: () => void;
  setSearchProvider: (provider: string) => void;
  searchProvider: string;
  /** A rail shortcut that should open the library's create/import modal once. */
  libraryIntent?: 'create' | 'import' | null;
  onLibraryIntentHandled?: () => void;
}
