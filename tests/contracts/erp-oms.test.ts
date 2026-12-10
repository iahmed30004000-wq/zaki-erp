import { readdirSync, readFileSync } from 'node:fs';
import { join } from 'node:path';
import Ajv from 'ajv';
import { describe, expect, it } from 'vitest';

const DIR = join(process.cwd(), 'contracts/erp-oms.v1');
const json = (rel: string) => JSON.parse(readFileSync(join(DIR, rel), 'utf8'));
const names = (sub: string) => readdirSync(join(DIR, sub)).filter((n) => n.endsWith('.json'));
const DOORS = ['store-movements.response', 'store-summary.response'];

describe('erp-oms.v1: every example passes its schema, money is text, no customer field', () => {
  const ajv = new Ajv({ strict: false, validateFormats: false, allErrors: true });
  for (const n of names('schemas')) ajv.addSchema(json(`schemas/${n}`));
  for (const id of DOORS) {
    it(`door ${id}`, () => {
      const v = ajv.getSchema(`${id}.json`)!;
      expect(v(json(`examples/${id}.json`)), JSON.stringify(v.errors)).toBe(true);
    });
  }
  it('a JSON number where money should be is refused', () => {
    const v = ajv.getSchema('store-movements.response.json')!;
    const ex = json('examples/store-movements.response.json');
    ex.items[0].amount = 12.75;
    expect(v(ex)).toBe(false);
  });
  it('nothing else sits in the folders, the README says PROPOSED, and no property is about a customer', () => {
    expect(names('schemas').filter((n) => n !== 'common.json').sort()).toEqual(DOORS.map((d) => `${d}.json`).sort());
    expect(names('examples').sort()).toEqual(DOORS.map((d) => `${d}.json`).sort());
    expect(readFileSync(join(DIR, 'README.md'), 'utf8')).toMatch(/PROPOSED/);
    const keys = (x: unknown, out: string[] = []): string[] => {
      if (Array.isArray(x)) x.forEach((i) => keys(i, out));
      else if (x && typeof x === 'object') for (const [k, v] of Object.entries(x)) { out.push(k); keys(v, out); }
      return out;
    };
    const all = [...names('schemas').map((n) => json(`schemas/${n}`)), ...names('examples').map((n) => json(`examples/${n}`))];
    expect(keys(all).filter((k) => /customer|buyer|consignee|recipient|phone|mobile|address|street|city/i.test(k))).toEqual([]);
  });
});
