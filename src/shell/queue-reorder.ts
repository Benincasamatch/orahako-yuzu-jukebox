/**
 * Queue drag-reorder geometry, ported from the upstream webui's QueueDrawer.
 *
 * Rows are compared by their centre line against a coordinate space shared with the
 * pointer, so a caller converts its pointer to that space once and this stays pure.
 */

export const REORDER_SETTLE_MS = 180;
export const REORDER_EDGE_PX = 48;
export const REORDER_EDGE_STEP = 14;

export interface RowMeasure {
  readonly top: number;
  readonly height: number;
}

/**
 * The insertion slot in the *original* row list for a dragged row whose centre sits at
 * `pointerY`. Rows the centre has passed count as one slot each; crossing the dragged
 * row's own position restores its slot.
 */
export function reorderSlot(index: number, pointerY: number, rows: readonly RowMeasure[]): number {
  if (!rows[index]) return index;
  let afterRemoval = 0;
  for (let rowIndex = 0; rowIndex < rows.length; rowIndex += 1) {
    if (rowIndex === index) continue;
    const row = rows[rowIndex];
    if (row && pointerY > row.top + row.height / 2) afterRemoval += 1;
  }
  return afterRemoval < index ? afterRemoval : afterRemoval + 1;
}

/**
 * The queue.move protocol index: the insertion position *after* the entry is removed, so
 * a slot below the dragged row shifts up by one and a slot above it stays as-is.
 */
export function moveTargetIndex(index: number, slot: number): number {
  return slot < index ? slot : slot - 1;
}
