import type { Translator } from '@orahako/sdk';
import { Button } from '@orahako/ui-primitives';
import { Disc3, GripVertical, ListMusic, Trash2, X } from 'lucide-react';
import {
  useCallback,
  useEffect,
  useRef,
  useState,
  type CSSProperties,
  type PointerEventHandler,
  type RefObject,
} from 'react';
import { formatDurationMs, resolveHttpUrl } from './config';
import type { YuzuControllerActions, YuzuControllerState } from './controller';
import type { YuzuDictionary } from './i18n';
import type { QueueEntry } from './protocol/types';

type Translate = Translator<YuzuDictionary>;

type QueueDrawerProps = {
  t: Translate;
  state: YuzuControllerState;
  ctrl: YuzuControllerActions;
  onClose: () => void;
};

/**
 * Desktop queue drawer opened from the player bar, mirroring the upstream jukebox queue panel:
 * pending queue with drag reordering (room controllers), per-entry removal, clear, listeners.
 */
export function YuzuQueueDrawer({ t, state, ctrl, onClose }: QueueDrawerProps) {
  const panelRef = useRef<HTMLDivElement | null>(null);
  const scrollRef = useRef<HTMLDivElement | null>(null);
  const [error, setError] = useState('');
  const canControl = Boolean(state.capabilities.controller);
  const identityId = state.identity?.id ?? '';
  const queue = state.queue;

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

  const run = (operation: Promise<void>) => {
    setError('');
    void operation.catch((reason: unknown) => {
      setError(reason instanceof Error ? reason.message : String(reason));
    });
  };

  return (
    <div ref={panelRef} className="yuzu-queue-drawer" role="region" aria-label={t('tabQueue')}>
      <header className="flex flex-none items-center gap-2 border-b border-border px-4 py-3">
        <ListMusic className="h-4 w-4 shrink-0 text-muted-foreground" />
        <p className="min-w-0 flex-1 truncate text-sm font-semibold text-foreground">{t('tabQueue')}</p>
        <span className="flex-none text-[11px] tabular-nums text-muted-foreground">
          {t('queueCount', { count: queue.length })}
        </span>
        {canControl && queue.length > 0 && (
          <Button
            size="sm"
            variant="ghost"
            className="h-7 flex-none px-2 text-xs"
            onClick={() => run(ctrl.clearQueue())}
          >
            {t('queueClear')}
          </Button>
        )}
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

      {error && (
        <p className="flex-none border-b border-border px-4 py-2 text-xs text-destructive">{error}</p>
      )}

      <div ref={scrollRef} className="min-h-0 flex-1 overflow-y-auto overscroll-contain">
        {queue.length === 0 ? (
          <div className="flex h-full min-h-40 flex-col items-center justify-center gap-2 px-6 text-center">
            <ListMusic className="h-6 w-6 text-muted-foreground" />
            <p className="text-[13px] text-muted-foreground">{t('queueEmpty')}</p>
          </div>
        ) : (
          <QueueList
            t={t}
            queue={queue}
            serverUrl={state.serverUrl}
            identityId={identityId}
            canControl={canControl}
            scrollRef={scrollRef}
            onMove={(entryId, toIndex) => run(ctrl.moveQueueEntry(entryId, toIndex))}
            onRemove={(entryId) => run(ctrl.removeQueueEntry(entryId))}
          />
        )}
      </div>

      {state.listeners.length > 0 && (
        <footer className="flex-none border-t border-border px-4 py-2 text-[11px] text-muted-foreground">
          {t('listenersCount', { count: state.listeners.length })}
        </footer>
      )}
    </div>
  );
}

// ---------- Queue rows with pointer-drag reordering (upstream jukebox model) ----------

type RowMeasure = { top: number; height: number };

type QueueDrag = {
  pointerId: number;
  index: number;
  entryId: string;
  entryIdsKey: string;
  startY: number;
  startScrollTop: number;
  dy: number;
  slot: number;
  rows: RowMeasure[];
  phase: 'dragging' | 'settling';
};

type DragHandleProps = {
  onPointerDown: PointerEventHandler<HTMLSpanElement>;
  onPointerMove: PointerEventHandler<HTMLSpanElement>;
  onPointerUp: PointerEventHandler<HTMLSpanElement>;
  onPointerCancel: PointerEventHandler<HTMLSpanElement>;
};

const DRAG_TRANSITION_MS = 180;
const AUTO_SCROLL_EDGE_PX = 48;
const AUTO_SCROLL_MAX_PX = 14;

function dragAtClientY(drag: QueueDrag, clientY: number, scrollTop: number): QueueDrag {
  const dy = clientY - drag.startY + scrollTop - drag.startScrollTop;
  const dragged = drag.rows[drag.index];
  if (!dragged) return drag;

  const centerY = dragged.top + dragged.height / 2 + dy;
  let indexAfterRemoval = 0;
  for (let i = 0; i < drag.rows.length; i += 1) {
    if (i === drag.index) continue;
    const row = drag.rows[i];
    if (row && centerY > row.top + row.height / 2) indexAfterRemoval += 1;
  }

  // slot is the insertion gap in the original queue; crossing the dragged row restores its slot.
  const slot = indexAfterRemoval < drag.index ? indexAfterRemoval : indexAfterRemoval + 1;
  if (dy === drag.dy && slot === drag.slot) return drag;
  return { ...drag, dy, slot };
}

function settledDy(drag: QueueDrag): number {
  const dragged = drag.rows[drag.index];
  if (!dragged || drag.slot === drag.index || drag.slot === drag.index + 1) return 0;
  if (drag.slot < drag.index) return (drag.rows[drag.slot]?.top ?? dragged.top) - dragged.top;

  const previous = drag.rows[drag.slot - 1];
  if (!previous) return 0;
  return previous.top + previous.height - dragged.height - dragged.top;
}

function QueueList({
  t,
  queue,
  serverUrl,
  identityId,
  canControl,
  scrollRef,
  onMove,
  onRemove,
}: {
  t: Translate;
  queue: QueueEntry[];
  serverUrl: string;
  identityId: string;
  canControl: boolean;
  scrollRef: RefObject<HTMLDivElement | null>;
  onMove: (entryId: string, toIndex: number) => void;
  onRemove: (entryId: string) => void;
}) {
  const listRef = useRef<HTMLDivElement | null>(null);
  const rowRefs = useRef<Array<HTMLDivElement | null>>([]);
  const dragRef = useRef<QueueDrag | null>(null);
  const captureRef = useRef<{ element: HTMLSpanElement; pointerId: number } | null>(null);
  const pointerYRef = useRef(0);
  const settleTimerRef = useRef<number | null>(null);
  const [drag, setDragState] = useState<QueueDrag | null>(null);
  const entryIdsKey = queue.map((entry) => entry.entry_id).join('\u0000');
  const entryIdsKeyRef = useRef(entryIdsKey);
  entryIdsKeyRef.current = entryIdsKey;

  const setDrag = useCallback((next: QueueDrag | null) => {
    dragRef.current = next;
    setDragState(next);
  }, []);

  const releaseCapture = useCallback(() => {
    const capture = captureRef.current;
    captureRef.current = null;
    if (capture?.element.hasPointerCapture(capture.pointerId)) {
      capture.element.releasePointerCapture(capture.pointerId);
    }
  }, []);

  const clearDrag = useCallback(() => {
    if (settleTimerRef.current !== null) {
      window.clearTimeout(settleTimerRef.current);
      settleTimerRef.current = null;
    }
    releaseCapture();
    setDrag(null);
  }, [releaseCapture, setDrag]);

  const updateDrag = useCallback(
    (clientY: number) => {
      const current = dragRef.current;
      if (!current || current.phase !== 'dragging') return;
      const scrollTop = scrollRef.current?.scrollTop ?? current.startScrollTop;
      setDrag(dragAtClientY(current, clientY, scrollTop));
    },
    [scrollRef, setDrag],
  );

  const finishDrag = useCallback(
    (pointerId: number, commit: boolean) => {
      const current = dragRef.current;
      if (!current || current.pointerId !== pointerId || current.phase !== 'dragging') return;
      releaseCapture();

      const queueStillMatches = current.entryIdsKey === entryIdsKeyRef.current;
      const moved =
        queueStillMatches && current.slot !== current.index && current.slot !== current.index + 1;
      if (commit && moved) {
        // Server to_index is the insertion position after removing the entry (0-based).
        onMove(current.entryId, current.slot < current.index ? current.slot : current.slot - 1);
      }

      const next = {
        ...current,
        dy: commit && queueStillMatches ? settledDy(current) : 0,
        phase: 'settling' as const,
      };
      setDrag(next);
      settleTimerRef.current = window.setTimeout(clearDrag, DRAG_TRANSITION_MS);
    },
    [clearDrag, onMove, releaseCapture, setDrag],
  );

  useEffect(() => {
    const current = dragRef.current;
    if (current && (current.entryIdsKey !== entryIdsKey || !canControl)) clearDrag();
  }, [canControl, clearDrag, entryIdsKey]);

  const draggingPointerId = drag?.phase === 'dragging' ? drag.pointerId : null;
  useEffect(() => {
    if (draggingPointerId === null) return;
    let frame = 0;
    const tick = () => {
      const current = dragRef.current;
      const scroller = scrollRef.current;
      if (!current || current.phase !== 'dragging' || !scroller) return;

      const y = pointerYRef.current;
      const rect = scroller.getBoundingClientRect();
      let speed = 0;
      if (y < rect.top + AUTO_SCROLL_EDGE_PX) {
        const proximity = Math.min(
          1,
          Math.max(0, (rect.top + AUTO_SCROLL_EDGE_PX - y) / AUTO_SCROLL_EDGE_PX),
        );
        speed = -AUTO_SCROLL_MAX_PX * proximity;
      } else if (y > rect.bottom - AUTO_SCROLL_EDGE_PX) {
        const proximity = Math.min(
          1,
          Math.max(0, (y - (rect.bottom - AUTO_SCROLL_EDGE_PX)) / AUTO_SCROLL_EDGE_PX),
        );
        speed = AUTO_SCROLL_MAX_PX * proximity;
      }

      if (speed !== 0) {
        const previousScrollTop = scroller.scrollTop;
        scroller.scrollTop += speed;
        if (scroller.scrollTop !== previousScrollTop) updateDrag(y);
      }
      frame = window.requestAnimationFrame(tick);
    };
    frame = window.requestAnimationFrame(tick);
    return () => window.cancelAnimationFrame(frame);
  }, [draggingPointerId, scrollRef, updateDrag]);

  useEffect(() => clearDrag, [clearDrag]);

  const dragHandleProps = (index: number, entryId: string): DragHandleProps => ({
    onPointerDown: (event) => {
      if (!canControl || !event.isPrimary || event.button !== 0 || dragRef.current) return;
      const rows: RowMeasure[] = [];
      for (let rowIndex = 0; rowIndex < queue.length; rowIndex += 1) {
        const rect = rowRefs.current[rowIndex]?.getBoundingClientRect();
        if (!rect) return;
        rows.push({ top: rect.top, height: rect.height });
      }

      event.preventDefault();
      event.currentTarget.setPointerCapture(event.pointerId);
      captureRef.current = { element: event.currentTarget, pointerId: event.pointerId };
      pointerYRef.current = event.clientY;
      const scrollTop = scrollRef.current?.scrollTop ?? 0;
      setDrag({
        pointerId: event.pointerId,
        index,
        entryId,
        entryIdsKey,
        startY: event.clientY,
        startScrollTop: scrollTop,
        dy: 0,
        slot: index + 1,
        rows,
        phase: 'dragging',
      });
    },
    onPointerMove: (event) => {
      if (dragRef.current?.pointerId !== event.pointerId) return;
      event.preventDefault();
      pointerYRef.current = event.clientY;
      updateDrag(event.clientY);
    },
    onPointerUp: (event) => finishDrag(event.pointerId, true),
    onPointerCancel: (event) => finishDrag(event.pointerId, false),
  });

  return (
    <div ref={listRef}>
      {queue.map((entry, index) => {
        const dragging = drag?.index === index;
        let translateY = 0;
        if (drag) {
          if (dragging) {
            translateY = drag.dy;
          } else if (drag.slot < drag.index && index >= drag.slot && index < drag.index) {
            translateY = drag.rows[drag.index]?.height ?? 0;
          } else if (drag.slot > drag.index + 1 && index > drag.index && index < drag.slot) {
            translateY = -(drag.rows[drag.index]?.height ?? 0);
          }
        }
        const rowStyle: CSSProperties | undefined = drag
          ? {
              transform: `translate3d(0, ${translateY}px, 0)${dragging && drag.phase === 'dragging' ? ' scale(1.01)' : ''}`,
              transition:
                dragging && drag.phase === 'dragging'
                  ? 'none'
                  : `transform ${DRAG_TRANSITION_MS}ms ease`,
              boxShadow: dragging
                ? '0 5px 16px color-mix(in srgb, var(--foreground) 10%, transparent)'
                : undefined,
            }
          : undefined;

        return (
          <div
            key={entry.entry_id}
            ref={(node) => {
              rowRefs.current[index] = node;
            }}
            style={rowStyle}
            className={dragging ? 'relative z-10 bg-card' : undefined}
          >
            <QueueRow
              t={t}
              entry={entry}
              coverSrc={entry.cover_url ? resolveHttpUrl(serverUrl, entry.cover_url) : ''}
              index={index + 1}
              mine={entry.requested_by === identityId}
              canRemove={canControl || entry.requested_by === identityId}
              dragHandleProps={canControl ? dragHandleProps(index, entry.entry_id) : undefined}
              onRemove={onRemove}
            />
          </div>
        );
      })}
    </div>
  );
}

function QueueRow({
  t,
  entry,
  coverSrc,
  index,
  mine,
  canRemove,
  dragHandleProps,
  onRemove,
}: {
  t: Translate;
  entry: QueueEntry;
  coverSrc: string;
  index: number;
  mine: boolean;
  canRemove: boolean;
  dragHandleProps?: DragHandleProps;
  onRemove: (entryId: string) => void;
}) {
  const requesterName = entry.requester_name || entry.requested_by;
  const requester = mine ? t('queueMine', { name: requesterName }) : requesterName;

  return (
    <div
      className={`group grid grid-cols-[1.5rem_2.25rem_minmax(0,1fr)_auto] items-center gap-2.5 border-b border-border/60 px-3 py-2.5 last:border-b-0 hover:bg-muted/40 ${mine ? 'shadow-[inset_2px_0_0_var(--primary)]' : ''}`}
    >
      <span className="font-mono text-[11px] tabular-nums text-muted-foreground">
        {String(index).padStart(2, '0')}
      </span>
      <span className="h-9 w-9 shrink-0 overflow-hidden rounded-md bg-muted">
        {coverSrc ? (
          <img src={coverSrc} alt="" className="h-full w-full object-cover" loading="lazy" />
        ) : (
          <span className="flex h-full w-full items-center justify-center text-muted-foreground">
            <Disc3 className="h-4 w-4" />
          </span>
        )}
      </span>
      <div className="min-w-0">
        <p className="truncate text-[13px] font-medium text-foreground">{entry.title}</p>
        <p className="mt-0.5 truncate text-[11px] text-muted-foreground">
          {entry.artist} · {formatDurationMs(entry.duration_ms)} ·{' '}
          <span className={mine ? 'text-primary' : undefined}>{requester}</span>
        </p>
      </div>
      <div className="flex items-center gap-0.5">
        {dragHandleProps && (
          <span
            {...dragHandleProps}
            title={t('queueDragHint')}
            className="relative grid h-7 w-7 cursor-grab touch-none select-none place-items-center rounded-md text-muted-foreground after:absolute after:-inset-1 after:content-[''] hover:bg-muted hover:text-foreground active:cursor-grabbing"
          >
            <GripVertical className="h-3.5 w-3.5" />
          </span>
        )}
        {canRemove && (
          <Button
            size="icon-sm"
            variant="ghost"
            aria-label={t('queueRemove')}
            title={t('queueRemove')}
            onClick={() => onRemove(entry.entry_id)}
          >
            <Trash2 className="h-3.5 w-3.5" />
          </Button>
        )}
      </div>
    </div>
  );
}
