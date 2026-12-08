import { pluginPageHref, type RouteParams } from '@orahako/sdk';

/** The three top-level views; each one maps to a scoped mobile tab. */
export type ShellView = 'home' | 'search' | 'library';

/** A drilled-in destination inside a view. Only one kind is live at a time. */
export type ShellDetail =
  | { kind: 'playlist'; id: string }
  | { kind: 'artist'; name: string; provider: string }
  | { kind: 'entity'; category: string; id: string; provider: string }
  | { kind: 'source'; source: string };

/**
 * Query parameters are the only shell state that survives navigation, so the shell
 * observes exactly what the URL says and never mirrors it in a store.
 */
export interface ShellRoute {
  view: ShellView;
  detail: ShellDetail | null;
  query: string;
  provider: string;
  room: string;
  roomKey: string;
}

export const SHELL_PLUGIN_ID = 'community.yuzu-jukebox';
export const SHELL_PAGE_ID = 'index';

const VIEWS: readonly ShellView[] = ['home', 'search', 'library'];

function read(params: Readonly<Record<string, string>>, key: string): string {
  return (params[key] ?? '').trim();
}

export function parseShellRoute(params: Readonly<Record<string, string>>): ShellRoute {
  const requested = read(params, 'view');
  const view: ShellView = VIEWS.includes(requested as ShellView) ? (requested as ShellView) : 'home';
  const provider = read(params, 'p');
  const query = view === 'search' ? read(params, 'q') : '';

  let detail: ShellDetail | null = null;
  if (view === 'library') {
    const id = read(params, 'pl');
    if (id) detail = { kind: 'playlist', id };
  } else if (view === 'search') {
    const artist = read(params, 'artist');
    const category = read(params, 'cat');
    const id = read(params, 'id');
    if (artist) detail = { kind: 'artist', name: artist, provider };
    else if (category && id) detail = { kind: 'entity', category, id, provider };
  } else {
    const source = read(params, 'src');
    if (source) detail = { kind: 'source', source };
  }

  return {
    view,
    detail,
    query,
    provider,
    room: read(params, 'room'),
    roomKey: read(params, 'key'),
  };
}

/**
 * Keys written back to the host route. A detail only survives in the view that owns it,
 * and the direct-room parameters are consumed once by the shell, never echoed.
 */
export function routeParams(route: ShellRoute): RouteParams {
  const params: Record<string, string> = { view: route.view };
  if (route.view === 'search') {
    if (route.query) params.q = route.query;
    if (route.provider) params.p = route.provider;
    if (route.detail?.kind === 'artist') {
      params.artist = route.detail.name;
    } else if (route.detail?.kind === 'entity') {
      params.cat = route.detail.category;
      params.id = route.detail.id;
    }
  } else if (route.view === 'library' && route.detail?.kind === 'playlist') {
    params.pl = route.detail.id;
  } else if (route.view === 'home' && route.detail?.kind === 'source') {
    params.src = route.detail.source;
  }
  return params;
}

export function hrefFor(route: ShellRoute): string {
  return pluginPageHref(SHELL_PLUGIN_ID, SHELL_PAGE_ID, routeParams(route));
}
