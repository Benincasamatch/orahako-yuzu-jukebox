import assert from 'node:assert/strict';
import { test } from 'node:test';
import {
  EMPTY_SELECTION,
  batchTrackRefs,
  rangeSelection,
  selectAllRows,
  swallowRapidReclick,
  toggleSelection,
} from '../src/views/use-enqueue.ts';

test('a plain or meta click toggles one row', () => {
  const once = toggleSelection(EMPTY_SELECTION, 'a');
  assert.deepEqual([...once.ids], ['a']);
  const twice = toggleSelection(once, 'a');
  assert.deepEqual([...twice.ids], []);
});

test('shift-click selects the anchor..target span inclusively', () => {
  const rows = ['a', 'b', 'c', 'd'];
  const anchored = toggleSelection(EMPTY_SELECTION, 'b');
  const forward = rangeSelection(anchored, 'd', rows);
  assert.deepEqual([...forward.ids].sort(), ['b', 'c', 'd']);
  const backward = rangeSelection(anchored, 'a', rows);
  assert.deepEqual([...backward.ids].sort(), ['a', 'b']);
});

test('a range keeps rows selected before the anchor', () => {
  const rows = ['a', 'b', 'c'];
  const preSelected = toggleSelection(EMPTY_SELECTION, 'c');
  const ranged = rangeSelection({ ids: new Set([...preSelected.ids, 'a']), anchor: 'b' }, 'c', rows);
  assert.deepEqual([...ranged.ids].sort(), ['a', 'b', 'c']);
});

test('a lost anchor degrades to a toggle', () => {
  const ranged = rangeSelection({ ids: new Set(), anchor: 'gone' }, 'b', ['a', 'b']);
  assert.deepEqual([...ranged.ids], ['b']);
});

test('select all and a page append de-duplicate by track ref', () => {
  const pageOne = ['a', 'b'];
  const pageTwo = ['b', 'c'];
  const all = selectAllRows([...pageOne, ...pageTwo]);
  assert.equal(all.ids.size, 3);
  assert.equal(all.anchor, 'a');
});

test('a rapid re-click on the same track is swallowed inside 400ms only', () => {
  const seen = new Map<string, number>();
  assert.equal(swallowRapidReclick(seen, 'a', 1_000), false);
  assert.equal(swallowRapidReclick(seen, 'a', 1_300), true);
  assert.equal(swallowRapidReclick(seen, 'a', 1_400), false);
  assert.equal(swallowRapidReclick(seen, 'b', 1_410), false);
});

test('selection submissions are cut into 100-ref batches', () => {
  const refs = Array.from({ length: 250 }, (_, index) => `r${index}`);
  const batches = batchTrackRefs(refs);
  assert.deepEqual(batches.map((batch) => batch.length), [100, 100, 50]);
  assert.deepEqual(batches.flat(), refs);
  assert.deepEqual(batchTrackRefs([], 100), []);
});
