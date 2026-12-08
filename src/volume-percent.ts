/**
 * Parses what a user typed into the volume box. Anything that is not a number leaves
 * the volume untouched (`null`), while a number is clamped to 0–100 and rounded so the
 * box can never publish a value the slider cannot reach.
 */
export function parseVolumePercent(text: string): number | null {
  const trimmed = text.trim();
  if (trimmed === '') return null;
  const parsed = Number(trimmed);
  if (!Number.isFinite(parsed)) return null;
  return Math.min(100, Math.max(0, Math.round(parsed)));
}
