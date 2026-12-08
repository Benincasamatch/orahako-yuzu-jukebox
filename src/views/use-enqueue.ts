import { useCallback, useRef, useState } from 'react';
import { toast } from 'sonner';
import type { YuzuControllerActions } from '../controller';

export const ENQUEUE_BATCH_SIZE = 100;
/** A double click fires twice; the second one within this window is the same gesture. */
export const REQUEUE_WINDOW_MS = 400;

export interface Selection {
  readonly ids: ReadonlySet<string>;
  readonly anchor: string | null;
}

export const EMPTY_SELECTION: Selection = { ids: new Set(), anchor: null };

export function toggleSelection(selection: Selection, ref: string): Selection {
  const ids = new Set(selection.ids);
  if (ids.has(ref)) ids.delete(ref);
  else ids.add(ref);
  return { ids, anchor: ref };
}

/** Shift-click selects the anchor..target span; a lost anchor degrades to a toggle. */
export function rangeSelection(selection: Selection, ref: string, rows: readonly string[]): Selection {
  const anchorIndex = selection.anchor === null ? -1 : rows.indexOf(selection.anchor);
  const targetIndex = rows.indexOf(ref);
  if (anchorIndex < 0 || targetIndex < 0) return toggleSelection(selection, ref);
  const from = Math.min(anchorIndex, targetIndex);
  const to = Math.max(anchorIndex, targetIndex);
  const ids = new Set(selection.ids);
  for (let index = from; index <= to; index += 1) {
    const row = rows[index];
    if (row !== undefined) ids.add(row);
  }
  return { ids, anchor: selection.anchor };
}

export function selectAllRows(rows: readonly string[], anchor: string | null = null): Selection {
  return { ids: new Set(rows), anchor: anchor !== null && rows.includes(anchor) ? anchor : rows[0] ?? null };
}

export function batchTrackRefs(refs: readonly string[], size = ENQUEUE_BATCH_SIZE): string[][] {
  const batches: string[][] = [];
  for (let offset = 0; offset < refs.length; offset += size) batches.push(refs.slice(offset, offset + size));
  return batches;
}

/**
 * True when `ref` was already queued inside the double-click window. The map records the
 * accepted gesture, so paging or re-rendering does not swallow a later deliberate click.
 */
export function swallowRapidReclick(seen: Map<string, number>, ref: string, now: number): boolean {
  const last = seen.get(ref);
  if (last !== undefined && now - last < REQUEUE_WINDOW_MS) return true;
  seen.set(ref, now);
  return false;
}

function errorText(error: unknown): string {
  return error instanceof Error ? error.message : String(error);
}

export interface EnqueueController {
  selected: ReadonlySet<string>;
  anchor: string | null;
  onSelect(ref: string, event: { meta: boolean; shift: boolean }): void;
  selectAll(refs: readonly string[]): void;
  clear(): void;
  submit(): Promise<void>;
  pending: boolean;
  /** The visible ordered row refs; shift ranges walk this list. */
  setRows(refs: readonly string[]): void;
  /** Single enqueue for a double click (deduplicated) or a row's `+`. */
  enqueue(ref: string): void;
  /** No room yet: keep the selection and send the user to the room picker. */
  needsRoom: boolean;
}

export function useEnqueue(input: {
  ctrl: YuzuControllerActions;
  canAdd: boolean;
  onNeedRoom: () => void;
}): EnqueueController {
  const { ctrl, canAdd, onNeedRoom } = input;
  const [selection, setSelection] = useState<Selection>(EMPTY_SELECTION);
  const [pending, setPending] = useState(false);
  const rowsRef = useRef<readonly string[]>([]);
  const recentRef = useRef(new Map<string, number>());

  const setRows = useCallback((refs: readonly string[]) => {
    rowsRef.current = refs;
  }, []);

  const onSelect = useCallback((ref: string, event: { meta: boolean; shift: boolean }) => {
    setSelection((current) => (event.shift
      ? rangeSelection(current, ref, rowsRef.current)
      : toggleSelection(current, ref)));
  }, []);

  const selectAll = useCallback((refs: readonly string[]) => {
    setSelection((current) => selectAllRows(refs, current.anchor));
  }, []);

  const clear = useCallback(() => setSelection(EMPTY_SELECTION), []);

  const enqueue = useCallback((ref: string) => {
    if (swallowRapidReclick(recentRef.current, ref, Date.now())) return;
    if (!canAdd) {
      onNeedRoom();
      return;
    }
    void ctrl.addTrack(ref).catch((error) => toast.error(errorText(error)));
  }, [canAdd, ctrl, onNeedRoom]);

  const submit = useCallback(async () => {
    if (pending) return;
    const refs = [...selection.ids];
    if (refs.length === 0) return;
    if (!canAdd) {
      onNeedRoom();
      return;
    }
    setPending(true);
    try {
      for (const batch of batchTrackRefs(refs)) await ctrl.addTracks(batch);
      setSelection(EMPTY_SELECTION);
    } catch (error) {
      toast.error(errorText(error));
    } finally {
      setPending(false);
    }
  }, [canAdd, ctrl, onNeedRoom, pending, selection.ids]);

  return {
    selected: selection.ids,
    anchor: selection.anchor,
    onSelect,
    selectAll,
    clear,
    submit,
    pending,
    setRows,
    enqueue,
    needsRoom: !canAdd,
  };
}
