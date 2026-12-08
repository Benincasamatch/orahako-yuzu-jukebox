import assert from 'node:assert/strict';
import { test } from 'node:test';
import { sliderRatios } from '../src/slider-ratios.ts';

test('a single thumb starts the range at the track edge, like Radix offsetStart', () => {
  assert.deepEqual(sliderRatios([35], 0, 100), { '--slider-ratio-from': 0, '--slider-ratio-to': 0.35 });
  assert.deepEqual(sliderRatios([0], 0, 100), { '--slider-ratio-from': 0, '--slider-ratio-to': 0 });
  assert.deepEqual(sliderRatios([100], 0, 100), { '--slider-ratio-from': 0, '--slider-ratio-to': 1 });
});

test('a two-thumb range publishes both ends', () => {
  assert.deepEqual(sliderRatios([20, 80], 0, 100), { '--slider-ratio-from': 0.2, '--slider-ratio-to': 0.8 });
});

test('the ratios are relative to min/max, not the raw values', () => {
  assert.deepEqual(sliderRatios([1500], 1000, 3000), { '--slider-ratio-from': 0, '--slider-ratio-to': 0.25 });
  assert.deepEqual(sliderRatios([2500, 3000], 1000, 3000), { '--slider-ratio-from': 0.75, '--slider-ratio-to': 1 });
});

test('an empty span and out-of-range values clamp instead of dividing by zero', () => {
  assert.deepEqual(sliderRatios([5], 7, 7), { '--slider-ratio-from': 0, '--slider-ratio-to': 0 });
  assert.deepEqual(sliderRatios([-40], 0, 100), { '--slider-ratio-from': 0, '--slider-ratio-to': 0 });
  assert.deepEqual(sliderRatios([400], 0, 100), { '--slider-ratio-from': 0, '--slider-ratio-to': 1 });
});
