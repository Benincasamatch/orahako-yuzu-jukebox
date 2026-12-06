const SECRET_FIELD = /^(?:.*password|.*token|.*secret|.*credential|(?:api|client|private)?key)$/i;
const SECRET_DRAFT_KEY = /(?:^|[.:_-])(?:password|guestPassword|adminPassword|token|secret|credential|apiKey|clientKey|privateKey|key)(?:$|[.:_-])/i;

function stripSecrets(value: unknown): unknown {
  if (Array.isArray(value)) return value.map(stripSecrets);
  if (value === null || typeof value !== 'object') return value;
  return Object.fromEntries(Object.entries(value).filter(([key]) => !SECRET_FIELD.test(key.replace(/[_-]/g, '')))
    .map(([key, child]) => [key, stripSecrets(child)]));
}

export function sanitizeFormDraft(key: string, value: string): string | undefined {
  if (SECRET_DRAFT_KEY.test(key)) return undefined;
  try {
    const parsed: unknown = JSON.parse(value);
    if (parsed !== null && typeof parsed === 'object') return JSON.stringify(stripSecrets(parsed));
  } catch {
    // Plain text connection and naming drafts are not JSON documents.
  }
  return value;
}

export function sanitizeFormDrafts(drafts: Record<string, string>): Record<string, string> {
  const safe: Record<string, string> = {};
  for (const [key, value] of Object.entries(drafts)) {
    if (typeof value !== 'string') continue;
    const sanitized = sanitizeFormDraft(key, value);
    if (sanitized !== undefined) safe[key] = sanitized;
  }
  return safe;
}
