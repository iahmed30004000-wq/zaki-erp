import { readdirSync, readFileSync } from 'node:fs';
import { join } from 'node:path';
import Ajv, { type ValidateFunction } from 'ajv';

/** A validator for a flat contract folder (`contracts/<name>/*.schema.json` with a `common.json` beside them). */
export function contract(name: string) {
  const dir = join(process.cwd(), 'contracts', name);
  const ajv = new Ajv({ strict: false, validateFormats: false, allErrors: true });
  const json = (f: string) => JSON.parse(readFileSync(join(dir, f), 'utf8'));
  const files = readdirSync(dir).filter((f) => f.endsWith('.json'));
  if (files.includes('common.json')) ajv.addSchema(json('common.json'));
  for (const f of files.filter((x) => x.endsWith('.schema.json'))) ajv.addSchema(json(f));
  return {
    dir,
    files,
    json,
    validator: (schema: string): ValidateFunction => ajv.getSchema(`${schema}.schema.json`)!,
    check(schema: string, value: unknown): string | null {
      const v = ajv.getSchema(`${schema}.schema.json`)!;
      return v(value) ? null : JSON.stringify(v.errors);
    },
  };
}

/** Every key of a JSON value, at any depth. */
export function keysOf(x: unknown, out: string[] = []): string[] {
  if (Array.isArray(x)) x.forEach((i) => keysOf(i, out));
  else if (x && typeof x === 'object') for (const [k, v] of Object.entries(x)) { out.push(k); keysOf(v, out); }
  return out;
}

export const PII_KEY = /customer|buyer|consignee|recipient|phone|mobile|address|street|city|email/i;
