import type { DerivedComponentProps, ObservableSource } from '@orahako/sdk';
import { Button } from '@orahako/ui-primitives';
import { ChevronDown, Settings } from 'lucide-react';
import type { YuzuControllerState } from './controller';
import type { YuzuDictionary } from './i18n';

export interface YuzuHeaderActionsInject {
  hooks: {
    state: ObservableSource<YuzuControllerState>;
  };
  onOpenRooms: () => void;
  onOpenSettings: () => void;
}

export type YuzuHeaderActionsProps = DerivedComponentProps<
  Record<string, never>,
  YuzuDictionary,
  undefined,
  undefined,
  YuzuHeaderActionsInject
>;

/**
 * Page-level header actions registered into `shell.header.actions`:
 * compact room switcher + native settings shortcut.
 */
export function YuzuHeaderActions({
  t,
  useState: useControllerState,
  onOpenRooms,
  onOpenSettings,
}: YuzuHeaderActionsProps) {
  const state = useControllerState();
  const online = state.connStatus === 'online';

  return (
    <div className="flex min-w-0 items-center gap-1">
      <button
        type="button"
        onClick={online ? onOpenRooms : onOpenSettings}
        aria-label={t('shellChooseRoom')}
        title={state.currentRoomId ? state.currentRoomName : t('shellChooseRoom')}
        className="flex h-8 max-w-[9.5rem] cursor-pointer items-center gap-1.5 rounded-full bg-muted/65 px-2.5 text-xs font-medium text-foreground transition-colors hover:bg-muted"
      >
        <span
          className={`h-1.5 w-1.5 shrink-0 rounded-full ${online ? 'bg-emerald-500' : 'bg-muted-foreground/60'}`}
          aria-hidden
        />
        <span className="min-w-0 truncate">
          {state.currentRoomId ? state.currentRoomName : online ? t('shellChooseRoom') : t('statusOffline')}
        </span>
        <ChevronDown className="h-3.5 w-3.5 shrink-0 text-muted-foreground" />
      </button>

      <Button
        variant="ghost"
        size="icon-sm"
        className="rounded-full"
        aria-label={t('shellSettings')}
        title={t('shellSettings')}
        onClick={onOpenSettings}
      >
        <Settings className="h-4 w-4" />
      </Button>
    </div>
  );
}
