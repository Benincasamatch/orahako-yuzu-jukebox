import type { Translator } from '@orahako/sdk';
import { Button } from '@orahako/ui-primitives';
import { ListMusic, X } from 'lucide-react';
import { useEffect, useRef } from 'react';
import { createPortal } from 'react-dom';
import type { YuzuControllerActions, YuzuControllerState } from './controller';
import type { YuzuDictionary } from './i18n';
import { QueueList } from './shell/queue-list';

type Translate = Translator<YuzuDictionary>;

type QueueDrawerProps = {
  t: Translate;
  state: YuzuControllerState;
  ctrl: YuzuControllerActions;
  floating: boolean;
  onClose: () => void;
  onChooseRoom: () => void;
};

/** Desktop queue drawer shared by the page and the global player. */
export function YuzuQueueDrawer({ t, state, ctrl, floating, onClose, onChooseRoom }: QueueDrawerProps) {
  const panelRef = useRef<HTMLDivElement | null>(null);
  const scrollRef = useRef<HTMLDivElement | null>(null);

  useEffect(() => {
    const onKey = (event: KeyboardEvent) => {
      if (event.key === 'Escape') onClose();
    };
    const onPointer = (event: PointerEvent) => {
      const target = event.target as Node;
      // The toggle's pointerdown lands before its click; closing here would reopen it immediately.
      if (target instanceof Element && target.closest('[data-yuzu-queue-toggle]')) return;
      if (!panelRef.current?.contains(target)) onClose();
    };
    document.addEventListener('keydown', onKey);
    document.addEventListener('pointerdown', onPointer, true);
    return () => {
      document.removeEventListener('keydown', onKey);
      document.removeEventListener('pointerdown', onPointer, true);
    };
  }, [onClose]);

  if (typeof document === 'undefined') return null;

  return createPortal(
    <div ref={panelRef} className="yuzu-queue-drawer" data-floating={floating ? '' : undefined} role="region" aria-label={t('tabQueue')}>
      <header className="flex flex-none items-center gap-2 border-b border-border px-4 py-3">
        <ListMusic className="h-4 w-4 shrink-0 text-muted-foreground" />
        <p className="min-w-0 flex-1 truncate text-sm font-semibold text-foreground">{t('tabQueue')}</p>
        <span className="flex-none text-[11px] tabular-nums text-muted-foreground">
          {t('queueCount', { count: state.queue.length })}
        </span>
        <Button
          size="icon-sm"
          variant="ghost"
          className="flex-none"
          aria-label={t('queueClose')}
          title={t('queueClose')}
          onClick={onClose}
        >
          <X />
        </Button>
      </header>

      <QueueList
        t={t}
        state={state}
        ctrl={ctrl}
        onChooseRoom={onChooseRoom}
        scrollRef={scrollRef}
      />

      {state.listeners.length > 0 && (
        <footer className="flex-none border-t border-border px-4 py-2 text-[11px] text-muted-foreground">
          {t('listenersCount', { count: state.listeners.length })}
        </footer>
      )}
    </div>,
    document.body,
  );
}
