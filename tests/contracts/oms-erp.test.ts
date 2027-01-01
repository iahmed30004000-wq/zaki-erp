import { readdirSync, readFileSync } from 'node:fs';
import { join } from 'node:path';
import Ajv, { type ValidateFunction } from 'ajv';
import { describe, expect, it } from 'vitest';

const DIR = join(process.cwd(), 'contracts/oms-erp.v1');
const json = (rel: string) => JSON.parse(readFileSync(join(DIR, rel), 'utf8'));
const names = (sub: string) => readdirSync(join(DIR, sub)).filter((n) => n.endsWith('.json'));

/** Every event type of 02-architecture §10.1, plus the poke. */
export const EVENT_TYPES = [
  'stock.reserved', 'stock.released', 'stock.shipped', 'stock.unshipped', 'stock.delivered', 'stock.return_received',
  'order.facts', 'expense.recorded', 'expense.voided', 'statement.matched', 'statement.approved', 'statement.order_corrected',
  'collection.recorded', 'payout.requested', 'ads.manual_spend', 'product.changed', 'store.changed', 'courier.changed',
];
const POKE = 'erp.events_available';

/** Door answer / body → [schema, example]. */
const DOORS: Record<string, string> = {
  'registry.response': 'registry.response',
  'events.response': 'events.response',
  'counters.response': 'counters.response',
  'books.response': 'books.response',
  'books-store.response': 'books-store.response',
  'books-movements.response': 'books-movements.response',
  'stock-apply.request': 'stock-apply.request',
  'stock-apply.200': 'stock-apply.200',
  'stock-apply.409': 'stock-apply.409',
  'mirror.request': 'mirror.request',
  'warehouse-links.request': 'warehouse-links.request',
  'product-links.request': 'product-links.request',
  'reference-costs.request': 'reference-costs.request',
  'restock.request': 'restock.request',
  'ok.response': 'ok.response',
  'ad-spend.response': 'ad-spend.response',
};

function makeAjv() {
  const ajv = new Ajv({ strict: false, validateFormats: false, allErrors: true });
  for (const n of names('schemas')) ajv.addSchema(json(`schemas/${n}`));
  return ajv;
}
const validatorOf = (ajv: Ajv, id: string): ValidateFunction => {
  const v = ajv.getSchema(`${id}.json`);
  if (!v) throw new Error(`no schema ${id}`);
  return v;
};
const errorsOf = (v: ValidateFunction) => (v.errors ?? []).map((e) => `${e.instancePath} ${e.message}`);

describe('oms-erp.v1: every example passes its schema', () => {
  const ajv = makeAjv();

  for (const [id, ex] of Object.entries(DOORS)) {
    it(`door ${id}`, () => {
      const v = validatorOf(ajv, id);
      expect(v(json(`examples/${ex}.json`)), errorsOf(v).join('; ')).toBe(true);
    });
  }

  for (const type of EVENT_TYPES) {
    it(`event ${type}: the envelope fits the events door and its data fits its schema`, () => {
      const item = json(`examples/event.${type}.json`);
      expect(item.type).toBe(type);
      const door = validatorOf(ajv, 'events.response');
      expect(door({ items: [item], next_after: item.seq, latest_seq: item.seq }), errorsOf(door).join('; ')).toBe(true);
      const v = validatorOf(ajv, `event.${type}`);
      expect(v(item.data), errorsOf(v).join('; ')).toBe(true);
    });
  }

  it(`the poke ${POKE} carries {latest_seq}`, () => {
    const v = validatorOf(ajv, `event.${POKE}`);
    const ex = json(`examples/event.${POKE}.json`);
    expect(ex.event).toBe(POKE);
    expect(v(ex.data), errorsOf(v).join('; ')).toBe(true);
  });
});

describe('oms-erp.v1: the contract is complete', () => {
  it('every event type of the plan has a schema and an example, and nothing else sits in the folders', () => {
    const want = [...EVENT_TYPES, POKE].map((t) => `event.${t}.json`);
    const haveSchemas = names('schemas').filter((n) => n.startsWith('event.'));
    const haveExamples = names('examples').filter((n) => n.startsWith('event.'));
    expect(haveSchemas.sort()).toEqual([...want].sort());
    expect(haveExamples.sort()).toEqual([...want].sort());
  });

  it('every door the plan lists has a schema and an example', () => {
    for (const id of Object.keys(DOORS)) {
      expect(names('schemas')).toContain(`${id}.json`);
      expect(names('examples')).toContain(`${id}.json`);
    }
  });

  it('the plan (02 §10.1) lists exactly these event types', () => {
    const plan = readFileSync(join(process.cwd(), 'docs/plan/02-architecture.md'), 'utf8');
    const section = plan.slice(plan.indexOf('Event types and `data`'), plan.indexOf('### 10.2'));
    const planned = new Set<string>();
    for (const row of section.split('\n').filter((l) => l.startsWith('| `'))) {
      for (const m of row.split('|')[1]!.matchAll(/`([a-z_]+\.[a-z_]+)`/g)) planned.add(m[1]!);
    }
    expect([...planned].sort()).toEqual([...EVENT_TYPES].sort());
  });

  it('the folder says it is PROPOSED', () => {
    expect(readFileSync(join(DIR, 'README.md'), 'utf8')).toMatch(/PROPOSED/);
  });
});

describe('oms-erp.v1: no customer field, money as text', () => {
  const customerish = /customer|buyer|consignee|recipient|phone|mobile|whatsapp|address|street|city/i;
  const keysOf = (x: unknown, out: string[] = []): string[] => {
    if (Array.isArray(x)) x.forEach((i) => keysOf(i, out));
    else if (x && typeof x === 'object') {
      for (const [k, v] of Object.entries(x)) { out.push(k); keysOf(v, out); }
    }
    return out;
  };

  it('no property in any schema or example is about a customer', () => {
    const all = [...names('schemas').map((n) => json(`schemas/${n}`)), ...names('examples').map((n) => json(`examples/${n}`))];
    expect(keysOf(all).filter((k) => customerish.test(k))).toEqual([]);
  });

  it('and the check can tell', () => {
    expect(keysOf({ order: { customer_phone: 'x' } }).filter((k) => customerish.test(k))).toEqual(['customer_phone']);
  });

  it('a money amount as a JSON number is refused; a decimal string is accepted', () => {
    const v = validatorOf(makeAjv(), 'event.order.facts');
    const ok = json('examples/event.order.facts.json').data;
    expect(v(ok)).toBe(true);
    expect(v({ ...ok, total: 25 })).toBe(false);
  });

  it('a missing required field is refused, an unknown extra field is allowed', () => {
    const v = validatorOf(makeAjv(), 'event.stock.reserved');
    const ok = json('examples/event.stock.reserved.json').data;
    const { counter_seq: _gone, ...rest } = ok;
    void _gone;
    expect(v(rest)).toBe(false);
    expect(v({ ...ok, a_new_field: 1 })).toBe(true);
  });
});
