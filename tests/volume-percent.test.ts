import assert from 'node:assert/strict';
import { test } from 'node:test';
import { parseVolumePercent } from '../src/volume-percent.ts';

test('a typed number becomes the volume percent', () => {
  assert.equal(parseVolumePercent('42'), 42);
  assert.equal(parseVolumePercent(' 7 '), 7);
  assert.equal(parseVolumePercent('0'), 0);
  assert.equal(parseVolumePercent('100'), 100);
});

test('out-of-range numbers clamp to the slider ends', () => {
  assert.equal(parseVolumePercent('-5'), 0);
  assert.equal(parseVolumePercent('150'), 100);
});

test('decimals round to the slider step', () => {
  assert.equal(parseVolumePercent('33.4'), 33);
  assert.equal(parseVolumePercent('33.5'), 34);
});

test('empty or non-numeric text leaves the volume alone', () => {
  assert.equal(parseVolumePercent(''), null);
  assert.equal(parseVolumePercent('   '), null);
  assert.equal(parseVolumePercent('abc'), null);
  assert.equal(parseVolumePercent('12abc'), null);
  assert.equal(parseVolumePercent('Infinity'), null);
});
