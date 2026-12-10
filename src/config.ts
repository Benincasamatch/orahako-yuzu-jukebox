export const DEFAULT_SERVER_URL = 'https://jukebox.yuna.welain.com';
export const DEFAULT_SERVER_URLS: readonly string[] = [DEFAULT_SERVER_URL];
export const MAX_CUSTOM_SERVERS = 20;

export function normalizeHttpBase(rawUrl: string): string {
  const trimmed = rawUrl.trim().replace(/\/+$/, '');
  if (!trimmed) {
    return DEFAULT_SERVER_URL;
  }
  if (/^https?:\/\//i.test(trimmed)) {
    return trimmed;
  }
  return `https://${trimmed}`;
}

export function isValidServerUrl(rawUrl: string): boolean {
  const trimmed = rawUrl.trim();
  if (!trimmed) return false;
  try {
    const parsed = new URL(normalizeHttpBase(trimmed));
    return (parsed.protocol === 'http:' || parsed.protocol === 'https:') && parsed.hostname.length > 0;
  } catch {
    return false;
  }
}

export function sanitizeCustomServers(rawList: unknown, alsoInclude?: string): string[] {
  const seen = new Set<string>(DEFAULT_SERVER_URLS);
  const result: string[] = [];
  const candidates: unknown[] = [
    ...(Array.isArray(rawList) ? rawList : []),
    ...(alsoInclude !== undefined ? [alsoInclude] : []),
  ];
  for (const item of candidates) {
    if (typeof item !== 'string' || !isValidServerUrl(item)) continue;
    const normalized = normalizeHttpBase(item);
    if (seen.has(normalized)) continue;
    seen.add(normalized);
    result.push(normalized);
    if (result.length >= MAX_CUSTOM_SERVERS) break;
  }
  return result;
}

export function formatServerLabel(serverUrl: string): string {
  try {
    const parsed = new URL(normalizeHttpBase(serverUrl));
    return parsed.host || serverUrl;
  } catch {
    return serverUrl.replace(/^https?:\/\//i, '');
  }
}

export function roomCredentialKey(serverUrl: string, roomId: string): string {
  return JSON.stringify([normalizeHttpBase(serverUrl), roomId]);
}

export function deriveWsBase(httpBase: string): string {
  const normalized = normalizeHttpBase(httpBase);
  if (normalized.startsWith('https://')) {
    return `wss://${normalized.slice('https://'.length)}`;
  }
  if (normalized.startsWith('http://')) {
    return `ws://${normalized.slice('http://'.length)}`;
  }
  return normalized;
}

export function resolveHttpUrl(httpBase: string, pathOrUrl: string): string {
  if (/^(?:[a-z][a-z\d+.-]*:|\/\/)/i.test(pathOrUrl)) {
    return pathOrUrl;
  }
  const base = normalizeHttpBase(httpBase);
  return `${base}/${pathOrUrl.replace(/^\/+/, '')}`;
}

/** Resolve canonical track artwork endpoint (`/api/v1/cover/:track_ref`). */
export function resolveTrackCoverUrl(httpBase: string, trackRef: string): string {
  return resolveHttpUrl(httpBase, `/api/v1/cover/${encodeURIComponent(trackRef)}`);
}

/** Resolve track artwork URL, preferring explicit `cover_url` and falling back to `/api/v1/cover/:track_ref`. */
export function resolveCurrentCoverUrl(
  httpBase: string,
  track: { cover_url?: string; track_ref?: string } | null | undefined,
): string {
  if (!track) return '';
  if (track.cover_url) return resolveHttpUrl(httpBase, track.cover_url);
  return track.track_ref ? resolveTrackCoverUrl(httpBase, track.track_ref) : '';
}

export function extractHostname(httpBase: string): string {
  try {
    return new URL(normalizeHttpBase(httpBase)).hostname.toLowerCase();
  } catch {
    return '';
  }
}

export function formatDurationMs(ms: number): string {
  const clamped = Math.max(0, Math.floor(ms));
  const totalSeconds = Math.floor(clamped / 1_000);
  const hours = Math.floor(totalSeconds / 3_600);
  const minutes = Math.floor((totalSeconds % 3_600) / 60);
  const seconds = totalSeconds % 60;
  const mm = String(minutes).padStart(2, '0');
  const ss = String(seconds).padStart(2, '0');
  if (hours > 0) {
    return `${hours}:${mm}:${ss}`;
  }
  return `${mm}:${ss}`;
}
