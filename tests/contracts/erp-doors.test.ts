import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { describe, expect, it } from 'vitest';
import { PII_KEY, contract, keysOf } from '../helpers/contracts';

const DOORS: { dir: string; schema: string; example: string }[] = [
  { dir: 'erp-command.v1', schema: 'snapshot', example: 'snapshot.example.json' },
  { dir: 'erp-mediabuyer.v1', schema: 'items-economics', example: 'items-economics.example.json' },
  { dir: 'erp-workspace.v1', schema: 'stock', example: 'stock.example.json' },
  { dir: 'erp-workspace.v1', schema: 'assembly-orders', example: 'assembly-orders.example.json' },
  { dir: 'workspace-erp.v1', schema: 'approval-approved', example: 'approval-approved.example.json' },
];

describe('the S18 contracts: every example passes its schema, money is text, no customer field, all PROPOSED', () => {
  for (const d of DOORS) {
    it(`${d.dir}/${d.schema}`, () => {
      const c = contract(d.dir);
      expect(c.check(d.schema, c.json(d.example))).toBeNull();
    });
  }
  it('a JSON number where money should be is refused, and so is a key the contract does not name', () => {
    const c = contract('erp-command.v1');
    const ex = c.json('snapshot.example.json');
    ex.data.capital.total = 1250;
    expect(c.check('snapshot', ex)).not.toBeNull();
    const ex2 = c.json('snapshot.example.json');
    ex2.data.wallets[0].owner_phone = '0';
    expect(c.check('snapshot', ex2)).not.toBeNull();
  });
  it('no property of any schema or example is about a customer, and every README says PROPOSED', () => {
    for (const dir of ['erp-command.v1', 'erp-mediabuyer.v1', 'erp-workspace.v1', 'workspace-erp.v1']) {
      const c = contract(dir);
      const all = c.files.map((f) => c.json(f));
      expect(keysOf(all).filter((k) => PII_KEY.test(k)), dir).toEqual([]);
      expect(readFileSync(join(c.dir, 'README.md'), 'utf8'), dir).toMatch(/PROPOSED/);
    }
  });
});
