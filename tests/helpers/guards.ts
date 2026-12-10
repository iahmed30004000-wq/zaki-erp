/** Pure checks behind the guard tests, so each guard can be shown to FAIL on a bad fixture (a guard nobody has seen fail is not a guard). */
import { stripComments } from './files';

/** Every route handler asks who is calling first: it is wrapped in `withAuth(`, or it is on the explicit public list. */
export function routeAsksWho(source: string, path: string, publicRoutes: readonly string[]): boolean {
  if (publicRoutes.some((p) => path.includes(p))) return true;
  const code = stripComments(source);
  // a handler written as a plain function has no wrapper at all
  if (/export\s+(?:async\s+)?function\s+(?:GET|POST|PUT|PATCH|DELETE|HEAD|OPTIONS)\b/.test(code)) return false;
  const handlers = (code.match(/export\s+const\s+(?:GET|POST|PUT|PATCH|DELETE|HEAD|OPTIONS)\b/g) ?? []).length;
  const wrapped = (code.match(/\b(?:withAuth|withDoor)\s*(?:<[^>()]*>)?\s*\(/g) ?? []).length;
  return handlers > 0 && wrapped >= handlers;
}

/** Every exported server action starts with a question to the guard, unless it is one of the named public ones. */
export function unguardedActions(source: string, publicActions: readonly string[]): string[] {
  const code = stripComments(source);
  const bad: string[] = [];
  const re = /export\s+async\s+function\s+(\w+)\s*\([^)]*\)[^{]*\{/g;
  let m: RegExpExecArray | null;
  while ((m = re.exec(code))) {
    const name = m[1];
    if (publicActions.includes(name)) continue;
    const body = code.slice(m.index + m[0].length, m.index + m[0].length + 400);
    if (!/\brequire(User|Permission|AnyPermission)\s*\(/.test(body)) bad.push(name);
  }
  return bad;
}

export function pageAsksWho(source: string): boolean {
  return /\brequire(User|Permission|AnyPermission)\s*\(/.test(stripComments(source));
}

const FLOAT_WORDS = [/\bparseFloat\s*\(/, /\bNumber\s*\(/, /\.toFixed\s*\(/];
export function floatsIn(source: string): string[] {
  const code = stripComments(source);
  return FLOAT_WORDS.filter((r) => r.test(code)).map((r) => r.source);
}

/** NODE_ENV and NEXT_RUNTIME are set by the framework itself, not by the owner. */
export const ENV_ALLOWED = ['DATABASE_URL', 'ENCRYPTION_KEY', 'BOOTSTRAP_TOKEN', 'NODE_ENV', 'NEXT_RUNTIME'] as const;

export function envReads(source: string): string[] {
  const code = stripComments(source);
  const names: string[] = [];
  for (const m of code.matchAll(/process\.env\.([A-Z0-9_]+)/g)) names.push(m[1]);
  for (const m of code.matchAll(/process\.env\[\s*['"`]([A-Z0-9_]+)['"`]\s*\]/g)) names.push(m[1]);
  if (/process\.env\[\s*[^'"`\s]/.test(code) || /\.\.\.process\.env|=\s*process\.env\s*[;\n]/.test(code)) names.push('<dynamic>');
  return names;
}

/** A person's name, phone or address has no place in the data. Returns «Model.field» for each offending field of a Prisma schema. */
export function customerFields(schema: string, allow: readonly string[] = []): string[] {
  const bad: string[] = [];
  const modelRe = /model\s+(\w+)\s*\{([\s\S]*?)\n\}/g;
  let m: RegExpExecArray | null;
  while ((m = modelRe.exec(schema))) {
    const [, model, body] = m;
    if (/customer|buyer|consignee|recipient/i.test(model)) bad.push(model);
    for (const line of body.split('\n')) {
      const f = /^\s*(\w+)\s+\S+/.exec(line.replace(/\/\/.*$/, ''));
      if (!f) continue;
      const field = f[1];
      if (field === 'id' || field.startsWith('@')) continue;
      const key = `${model}.${field}`;
      if (allow.includes(key)) continue;
      if (/customer|buyer|consignee|recipient|phone|mobile|whatsapp|address|street|city/i.test(field)) bad.push(key);
    }
  }
  return bad;
}
