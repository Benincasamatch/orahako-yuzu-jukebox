import assert from 'node:assert/strict';
import { test } from 'node:test';
import {
  activeLineIndex,
  clampLyricsOffsetMs,
  formatLyricsOffsetMs,
  hasValidLrcTimestamp,
  LYRICS_OFFSET_MS,
  MAX_CUSTOM_LRC_BYTES,
  parseLrc,
  utf8ByteLength,
} from '../src/player/lyrics.ts';

test('parseLrc preserves server-shifted timestamps and bilingual translations without re-applying offset', () => {
  const lines = parseLrc(
    '[00:12.50]今天我 寒夜里看雪飘过\n[00:18.00]怀着冷却了的心窝漂远方',
    '[00:12.50]Today I watch snow drift in the cold night',
  );
  assert.deepEqual(lines, [
    {
      timeMs: 12_500,
      text: '今天我 寒夜里看雪飘过',
      translation: 'Today I watch snow drift in the cold night',
    },
    {
      timeMs: 18_000,
      text: '怀着冷却了的心窝漂远方',
    },
  ]);
  assert.equal(activeLineIndex(lines, 12_499), -1);
  assert.equal(activeLineIndex(lines, 12_500), 0);
  assert.equal(activeLineIndex(lines, 18_000), 1);
});

test('hasValidLrcTimestamp detects timed LRC tags and rejects plain text', () => {
  assert.equal(hasValidLrcTimestamp('[00:12.00]Hello'), true);
  assert.equal(hasValidLrcTimestamp('[01:02:345]Hello'), true);
  assert.equal(hasValidLrcTimestamp('[02:15]No fraction'), true);
  assert.equal(hasValidLrcTimestamp('[ti:Title]\n[ar:Artist]\nPlain lyrics without time'), false);
  assert.equal(hasValidLrcTimestamp(''), false);
});

test('clampLyricsOffsetMs bounds offsets to server ±600000ms contract', () => {
  assert.equal(clampLyricsOffsetMs(0), 0);
  assert.equal(clampLyricsOffsetMs(123.6), 124);
  assert.equal(clampLyricsOffsetMs(999_999), LYRICS_OFFSET_MS.max);
  assert.equal(clampLyricsOffsetMs(-999_999), LYRICS_OFFSET_MS.min);
  assert.equal(clampLyricsOffsetMs(Number.NaN), 0);
});

test('formatLyricsOffsetMs formats milliseconds and clean second multiples concisely', () => {
  assert.equal(formatLyricsOffsetMs(0), '0ms');
  assert.equal(formatLyricsOffsetMs(500), '+500ms');
  assert.equal(formatLyricsOffsetMs(-250), '-250ms');
  assert.equal(formatLyricsOffsetMs(1_000), '+1s');
  assert.equal(formatLyricsOffsetMs(-1_500), '-1.5s');
  assert.equal(formatLyricsOffsetMs(1_250), '+1250ms');
});

test('utf8ByteLength counts multibyte characters accurately against 256 KiB limit', () => {
  assert.equal(utf8ByteLength('abc'), 3);
  assert.equal(utf8ByteLength('歌词'), 6);
  assert.equal(MAX_CUSTOM_LRC_BYTES, 256 * 1024);
});
