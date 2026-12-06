export const DEFAULT_SERVER_URL = 'https://jukebox.yuna.welain.com';
export const DEFAULT_SERVER_URLS: readonly string[] = [DEFAULT_SERVER_URL];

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
