import { Button } from '@orahako/ui-primitives';
import { Disc3, GripVertical, ListMusic, Radio, Trash2 } from 'lucide-react';
import {
  useCallback,
  useEffect,
  useRef,
  useState,
  type CSSProperties,
  type PointerEventHandler,
  type RefObject,
} from 'react';
import { formatDurationMs, resolveHttpUrl } from '../config';
import type { QueueEntry } from '../protocol/types';
import type { ViewProps } from '../views/props';
import { moveTargetIndex, reorderSlot, REORDER_EDGE_PX, REORDER_EDGE_STEP, REORDER_SETTLE_MS } from './queue-reorder';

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

interface QueueListProps extends Pick<ViewProps, 't' | 'state' | 'ctrl'> {
  onChooseRoom: () => void;
  scrollRef?: RefObject<HTMLDivElement | null>;
}

function errorText(error: unknown): string {
  return error instanceof Error ? error.message : String(error);
}

/**
 * Queue panel shared by the desktop right column and the mobile drawer: radio strip,
 * the immutable "now playing" row, draggable pending entries, and a clear action.
 */
export function QueueList({ t, state, ctrl, onChooseRoom, scrollRef }: QueueListProps) {
  const fallbackScroll = useRef<HTMLDivElement | null>(null);
  const scroller = scrollRef ?? fallbackScroll;
  const [error, setError] = useState('');
  const canControl = Boolean(state.capabilities.controller);
  const identityId = state.identity?.id ?? '';
  const current = state.playback?.current ?? null;
  const queue = state.queue;

  const run = useCallback((operation: Promise<void>) => {
    setError('');
    void operation.catch((reason: unknown) => setError(errorText(reason)));
  }, []);

  if (!state.currentRoomId) {
    return (
      <div className="flex h-full min-h-40 flex-col items-center justify-center gap-2 px-6 text-center">
        <ListMusic className="h-6 w-6 text-muted-foreground" />
        <p className="text-[13px] text-muted-foreground">{t('noRoomSelected')}</p>
        <Button size="sm" onClick={onChooseRoom}>{t('shellChooseRoom')}</Button>
      </div>
    );
  }

  return (
    <div className="flex min-h-0 flex-1 flex-col" data-yuzu-queue="">
      {state.radio && (
        <div className="flex flex-none items-center gap-2 border-b border-border px-3 py-2">
          <Radio className="h-3.5 w-3.5 shrink-0 text-primary" />
          <div className="min-w-0 flex-1">
            <p className="truncate text-[12px] font-medium text-foreground">{t('shellRadioActive')}</p>
            <p className="truncate text-[11px] text-muted-foreground">{state.radio.description || state.radio.source}</p>
          </div>
          {state.capabilities.radio && (
            <Button size="sm" variant="ghost" onClick={() => run(ctrl.stopRadio())}>{t('shellStopRadio')}</Button>
          )}
        </div>
      )}

      {error && <p className="flex-none border-b border-border px-3 py-1.5 text-[11px] text-destructive">{error}</p>}

      {canControl && queue.length > 0 && (
        <div className="flex flex-none justify-end px-3 py-1">
          <Button size="sm" variant="ghost" onClick={() => run(ctrl.clearQueue())}>{t('queueClear')}</Button>
        </div>
      )}

      <div ref={scroller} data-vaul-no-drag="" className="yuzu-thin-scroll min-h-0 flex-1 overflow-y-auto overscroll-contain touch-pan-y">
        {current && (() => {
          const coverSrc = current.cover_url ? resolveHttpUrl(state.serverUrl, current.cover_url) : '';
          return (
            <div className="flex items-center gap-2.5 border-b border-border/60 px-3 py-2.5" data-yuzu-now-row="">
              <span className="w-5 shrink-0 text-center text-[11px] text-primary" aria-hidden>▶</span>
              <span className="h-9 w-9 shrink-0 overflow-hidden rounded-md bg-muted">
                {coverSrc
                  ? <img src={coverSrc} alt="" className="h-full w-full object-cover" loading="lazy" />
                  : <span className="flex h-full w-full items-center justify-center text-muted-foreground"><Disc3 className="h-4 w-4" /></span>}
              </span>
              <div className="min-w-0 flex-1">
                <p className="truncate text-[13px] font-semibold text-primary">{current.title}</p>
                <p className="truncate text-[11px] text-muted-foreground">{current.artist} · {formatDurationMs(current.duration_ms ?? 0)}</p>
              </div>
            </div>
          );
        })()}

        {queue.length === 0 ? (
          <div className="flex min-h-32 flex-col items-center justify-center gap-2 px-6 text-center">
            <ListMusic className="h-5 w-5 text-muted-foreground" />
            <p className="text-[13px] text-muted-foreground">{t('queueEmpty')}</p>
          </div>
        ) : (
          <QueueRows
            t={t}
            queue={queue}
            serverUrl={state.serverUrl}
            identityId={identityId}
            canControl={canControl}
            scrollRef={scroller}
            onMove={(entryId, toIndex) => run(ctrl.moveQueueEntry(entryId, toIndex))}
            onRemove={(entryId) => run(ctrl.removeQueueEntry(entryId))}
          />
        )}
      </div>
    </div>
  );
}

function QueueRows({ t, queue, serverUrl, identityId, canControl, scrollRef, onMove, onRemove }: {
  t: ViewProps['t'];
  queue: QueueEntry[];
  serverUrl: string;
  identityId: string;
  canControl: boolean;
  scrollRef: RefObject<HTMLDivElement | null>;
  onMove: (entryId: string, toIndex: number) => void;
  onRemove: (entryId: string) => void;
}) {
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
    if (capture && capture.element.hasPointerCapture(capture.pointerId)) capture.element.releasePointerCapture(capture.pointerId);
  }, []);

  const clearDrag = useCallback(() => {
    if (settleTimerRef.current !== null) {
      window.clearTimeout(settleTimerRef.current);
      settleTimerRef.current = null;
    }
    releaseCapture();
    setDrag(null);
  }, [releaseCapture, setDrag]);

  const updateDrag = useCallback((clientY: number) => {
    const current = dragRef.current;
    if (!current || current.phase !== 'dragging') return;
    const scrollTop = scrollRef.current?.scrollTop ?? current.startScrollTop;
    const dy = clientY - current.startY + scrollTop - current.startScrollTop;
    const dragged = current.rows[current.index];
    if (!dragged) return;
    const slot = reorderSlot(current.index, dragged.top + dragged.height / 2 + dy, current.rows);
    if (dy === current.dy && slot === current.slot) return;
    setDrag({ ...current, dy, slot });
  }, [scrollRef, setDrag]);

  const finishDrag = useCallback((pointerId: number, commit: boolean) => {
    const current = dragRef.current;
    if (!current || current.pointerId !== pointerId || current.phase !== 'dragging') return;
    releaseCapture();

    const queueStillMatches = current.entryIdsKey === entryIdsKeyRef.current;
    const moved = queueStillMatches && current.slot !== current.index && current.slot !== current.index + 1;
    if (commit && moved) onMove(current.entryId, moveTargetIndex(current.index, current.slot));

    let settled = 0;
    if (commit && queueStillMatches && current.slot !== current.index && current.slot !== current.index + 1) {
      const dragged = current.rows[current.index];
      if (current.slot < current.index) settled = (current.rows[current.slot]?.top ?? 0) - (dragged?.top ?? 0);
      else {
        const previous = current.rows[current.slot - 1];
        if (previous && dragged) settled = previous.top + previous.height - dragged.height - dragged.top;
      }
    }

    setDrag({ ...current, dy: settled, phase: 'settling' });
    settleTimerRef.current = window.setTimeout(clearDrag, REORDER_SETTLE_MS);
  }, [clearDrag, onMove, releaseCapture, setDrag]);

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
      const element = scrollRef.current;
      if (!current || current.phase !== 'dragging' || !element) return;
      const y = pointerYRef.current;
      const rect = element.getBoundingClientRect();
      let speed = 0;
      if (y < rect.top + REORDER_EDGE_PX) {
        speed = -REORDER_EDGE_STEP * Math.min(1, (rect.top + REORDER_EDGE_PX - y) / REORDER_EDGE_PX);
      } else if (y > rect.bottom - REORDER_EDGE_PX) {
        speed = REORDER_EDGE_STEP * Math.min(1, (y - (rect.bottom - REORDER_EDGE_PX)) / REORDER_EDGE_PX);
      }
      if (speed !== 0) {
        const before = element.scrollTop;
        element.scrollTop += speed;
        if (element.scrollTop !== before) updateDrag(y);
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
      setDrag({
        pointerId: event.pointerId,
        index,
        entryId,
        entryIdsKey,
        startY: event.clientY,
        startScrollTop: scrollRef.current?.scrollTop ?? 0,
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
    <div role="list">
      {queue.map((entry, index) => {
        const dragging = drag?.index === index;
        let translateY = 0;
        if (drag) {
          if (dragging) translateY = drag.dy;
          else if (drag.slot < drag.index && index >= drag.slot && index < drag.index) translateY = drag.rows[drag.index]?.height ?? 0;
          else if (drag.slot > drag.index + 1 && index > drag.index && index < drag.slot) translateY = -(drag.rows[drag.index]?.height ?? 0);
        }
        const rowStyle: CSSProperties | undefined = drag ? {
          transform: `translate3d(0, ${translateY}px, 0)${dragging && drag.phase === 'dragging' ? ' scale(1.01)' : ''}`,
          transition: dragging && drag.phase === 'dragging' ? 'none' : `transform ${REORDER_SETTLE_MS}ms ease`,
          boxShadow: dragging ? '0 5px 16px color-mix(in srgb, var(--foreground) 10%, transparent)' : undefined,
        } : undefined;
        const mine = entry.requested_by === identityId;
        const coverSrc = entry.cover_url ? resolveHttpUrl(serverUrl, entry.cover_url) : '';
        return (
          <div
            key={entry.entry_id}
            ref={(node) => { rowRefs.current[index] = node; }}
            role="listitem"
            style={rowStyle}
            className={dragging ? 'relative z-10 bg-card' : undefined}
          >
            <div className={`group grid grid-cols-[1.25rem_2.25rem_minmax(0,1fr)_auto] items-center gap-2.5 border-b border-border/60 px-3 py-2 last:border-b-0 hover:bg-muted/40 ${mine ? 'shadow-[inset_2px_0_0_var(--primary)]' : ''}`}>
              <span className="font-mono text-[11px] tabular-nums text-muted-foreground">{String(index + 1).padStart(2, '0')}</span>
              <span className="h-9 w-9 shrink-0 overflow-hidden rounded-md bg-muted">
                {coverSrc
                  ? <img src={coverSrc} alt="" className="h-full w-full object-cover" loading="lazy" />
                  : <span className="flex h-full w-full items-center justify-center text-muted-foreground"><Disc3 className="h-4 w-4" /></span>}
              </span>
              <div className="min-w-0">
                <p className="truncate text-[13px] font-medium text-foreground">{entry.title}</p>
                <p className="mt-0.5 truncate text-[11px] text-muted-foreground">
                  {entry.artist} · {formatDurationMs(entry.duration_ms)}
                  {entry.requester_name || entry.requested_by
                    ? <span className={mine ? 'text-primary' : undefined}> · {entry.requester_name || entry.requested_by}</span>
                    : null}
                </p>
              </div>
              <div className="flex items-center gap-0.5">
                {canControl && (
                  <span
                    {...dragHandleProps(index, entry.entry_id)}
                    title={t('shellDragHint')}
                    aria-label={t('shellDragHint')}
                    className="relative grid h-7 w-7 cursor-grab touch-none select-none place-items-center rounded-md text-muted-foreground after:absolute after:-inset-1 after:content-[''] hover:bg-muted hover:text-foreground active:cursor-grabbing"
                  >
                    <GripVertical className="h-3.5 w-3.5" />
                  </span>
                )}
                {(canControl || mine) && (
                  <Button size="icon-sm" variant="ghost" aria-label={t('queueRemove')} title={t('queueRemove')} onClick={() => onRemove(entry.entry_id)}>
                    <Trash2 className="h-3.5 w-3.5" />
                  </Button>
                )}
              </div>
            </div>
          </div>
        );
      })}
    </div>
  );
}
