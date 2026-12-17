export interface LyricLine {
  timeMs: number;
  text: string;
  translation?: string;
}

export const LYRICS_OFFSET_MS = { min: -600_000, max: 600_000 } as const;
export const MAX_CUSTOM_LRC_BYTES = 256 * 1024;

const TIMESTAMP_PATTERN = /\[(\d+):(\d{2})(?:[.:](\d{1,3}))?\]/g;
const SINGLE_TIMESTAMP_PATTERN = /\[(\d+):(\d{2})(?:[.:](\d{1,3}))?\]/;
const OFFSET_PATTERN = /^\s*\[offset\s*:\s*([+-]?\d+)\s*\]\s*$/im;

export function clampLyricsOffsetMs(value: number): number {
  if (!Number.isFinite(value)) return 0;
  return Math.min(LYRICS_OFFSET_MS.max, Math.max(LYRICS_OFFSET_MS.min, Math.round(value)));
}

export function hasValidLrcTimestamp(lrc: string): boolean {
  return SINGLE_TIMESTAMP_PATTERN.test(lrc);
}

export function utf8ByteLength(text: string): number {
  return new TextEncoder().encode(text).length;
}

export function formatLyricsOffsetMs(offsetMs: number): string {
  if (!Number.isFinite(offsetMs) || offsetMs === 0) return '0ms';
  const rounded = Math.round(offsetMs);
  const sign = rounded > 0 ? '+' : '-';
  const abs = Math.abs(rounded);
  if (abs >= 1_000 && abs % 100 === 0) {
    const seconds = abs / 1_000;
    return `${sign}${Number.isInteger(seconds) ? seconds.toFixed(0) : seconds.toFixed(1)}s`;
  }
  return `${sign}${abs}ms`;
}

interface ParsedTrackLine {
  timeMs: number;
  text: string;
  order: number;
}

function parseTrack(source: string): ParsedTrackLine[] {
  const offsetMatch = OFFSET_PATTERN.exec(source);
  const offsetMs = offsetMatch ? Number(offsetMatch[1]) : 0;
  const parsed: ParsedTrackLine[] = [];
  let order = 0;

  for (const sourceLine of source.split(/\r?\n/)) {
    const timestamps = Array.from(sourceLine.matchAll(TIMESTAMP_PATTERN));
    if (timestamps.length === 0) {
      continue;
    }

    const text = sourceLine
      .slice(timestamps[timestamps.length - 1].index! + timestamps[timestamps.length - 1][0].length)
      .trim();
    for (const timestamp of timestamps) {
      const minutes = Number(timestamp[1]);
      const seconds = Number(timestamp[2]);
      const fractionMs = Number((timestamp[3] ?? '').padEnd(3, '0'));
      parsed.push({
        timeMs: minutes * 60_000 + seconds * 1_000 + fractionMs - offsetMs,
        text,
        order,
      });
      order += 1;
    }
  }

  parsed.sort((left, right) => left.timeMs - right.timeMs || left.order - right.order);
  return parsed;
}

export function parseLrc(lrc: string, tlrc?: string): LyricLine[] {
  const lines = parseTrack(lrc);
  if (tlrc === undefined) {
    return lines.map(({ timeMs, text }) => ({ timeMs, text }));
  }

  const translations = new Map<number, string>();
  for (const line of parseTrack(tlrc)) {
    if (!translations.has(line.timeMs)) {
      translations.set(line.timeMs, line.text);
    }
  }

  return lines.map(({ timeMs, text }) => {
    const translation = translations.get(timeMs);
    return translation === undefined ? { timeMs, text } : { timeMs, text, translation };
  });
}

export function activeLineIndex(lines: LyricLine[], positionMs: number): number {
  let low = 0;
  let high = lines.length - 1;
  let active = -1;

  while (low <= high) {
    const middle = low + Math.floor((high - low) / 2);
    if (lines[middle].timeMs <= positionMs) {
      active = middle;
      low = middle + 1;
    } else {
      high = middle - 1;
    }
  }

  return active;
}
