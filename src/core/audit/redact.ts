/**
 * An audit row must never carry a secret. Any property whose name looks like a credential is replaced,
 * at any depth, before the row is written. (`secrets-never-leave.test.ts`)
 */
const SENSITIVE = /secret|password|passwd|token|sealed|hash|totp|api.?key|authorization|cookie/i;

export const REDACTED = '[مخفي]';

export function redact(value: unknown, depth = 0): unknown {
  if (value === null || value === undefined) return value;
  if (depth > 8) return REDACTED;
  if (Array.isArray(value)) return value.map((v) => redact(v, depth + 1));
  if (typeof value === 'object') {
    const out: Record<string, unknown> = {};
    for (const [k, v] of Object.entries(value as Record<string, unknown>)) {
      out[k] = SENSITIVE.test(k) ? REDACTED : redact(v, depth + 1);
    }
    return out;
  }
  return value;
}
