import assert from 'node:assert/strict';
import { test } from 'node:test';
import { moveTargetIndex, reorderSlot, type RowMeasure } from '../src/shell/queue-reorder.ts';

const ROWS: readonly RowMeasure[] = [
  { top: 0, height: 40 },
  { top: 40, height: 40 },
  { top: 80, height: 40 },
];

test('dragging the first row past the second lands it at index 1', () => {
  assert.equal(moveTargetIndex(0, reorderSlot(0, 70, ROWS)), 1);
});

test('dragging the first row to the end lands it last', () => {
  assert.equal(moveTargetIndex(0, reorderSlot(0, 130, ROWS)), 2);
});

test('a row that never crosses a centre line keeps its index', () => {
  assert.equal(moveTargetIndex(0, reorderSlot(0, 10, ROWS)), 0);
  assert.equal(moveTargetIndex(1, reorderSlot(1, 60, ROWS)), 1);
});

test('dragging the last row up lands it where the pointer crossed', () => {
  assert.equal(moveTargetIndex(2, reorderSlot(2, 30, ROWS)), 1);
  assert.equal(moveTargetIndex(2, reorderSlot(2, 10, ROWS)), 0);
});

test('a missing dragged row or empty measure list reports the original index', () => {
  assert.equal(reorderSlot(0, 500, []), 0);
  assert.equal(reorderSlot(9, 500, ROWS), 9);
  assert.equal(moveTargetIndex(0, 1), 0);
});
