import type { Contributor } from '../protocol/types';

/** Multi-artist separators (including surrounding whitespace); hyphens, dots, and & stay intact. */
const SEPARATOR = /(\s*[/／、，,；;]\s*)/;

function contributorArtists(contributors?: readonly Contributor[]): Contributor[] {
  const seen = new Set<string>();
  const artists: Contributor[] = [];
  for (const contributor of contributors ?? []) {
    if (contributor.role !== 'artist' && contributor.role !== 'uploader') continue;
    const name = contributor.name.trim();
    if (!name || seen.has(name)) continue;
    seen.add(name);
    artists.push(contributor);
  }
  return artists;
}

/** Extracts individual artist names: structured contributors first, separator split as fallback. */
export function splitArtistNames(artist: string, contributors?: readonly Contributor[]): string[] {
  const named = contributorArtists(contributors).map((contributor) => contributor.name.trim());
  if (named.length > 0) return named;
  const names: string[] = [];
  for (const token of artist.split(SEPARATOR)) {
    const name = token.trim();
    if (!name || SEPARATOR.test(token) || names.includes(name)) continue;
    names.push(name);
  }
  return names;
}

export interface ArtistToken {
  readonly text: string;
  readonly name?: string;
  readonly entityId?: string;
}

/**
 * Splits an artist string into display tokens while preserving original separators and order.
 * Structured `contributors` take priority so names containing `/` (e.g. AC/DC) stay intact.
 */
export function tokenizeArtists(artist: string, contributors?: readonly Contributor[]): ArtistToken[] {
  const named = contributorArtists(contributors);
  if (named.length > 0) {
    const tokens: ArtistToken[] = [];
    let rest = artist;
    let matched = 0;
    for (const contributor of named) {
      const name = contributor.name.trim();
      const at = rest.indexOf(name);
      if (at < 0) continue;
      if (at > 0) tokens.push({ text: rest.slice(0, at) });
      tokens.push({
        text: rest.slice(at, at + name.length),
        name,
        entityId: contributor.entity_id || undefined,
      });
      rest = rest.slice(at + name.length);
      matched += 1;
    }
    if (matched > 0) {
      if (rest) tokens.push({ text: rest });
      return tokens;
    }
  }
  return artist.split(SEPARATOR).map((text, index) => {
    const name = index % 2 === 0 ? text.trim() : '';
    return { text, name: name || undefined };
  });
}
