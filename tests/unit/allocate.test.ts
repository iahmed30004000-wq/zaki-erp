import { describe, expect, it } from 'vitest';
import { type Basis, type ExpenseInput, type Tree, allocate, firstChildren, noBasis, reaching } from '@/core/expenses/allocate';
import { D, sum } from '@/core/money/decimal';

const n = (id: string) => ({ id, name: id });
const tree: Tree = {
  countries: [n('c1'), n('c2'), n('c3')],
  warehouses: [
    { ...n('w1'), countryId: 'c1' },
    { ...n('w2'), countryId: 'c1' },
    { ...n('w3'), countryId: 'c2' },
  ],
  storesOfWarehouse: { w1: [n('sa'), n('sb')], w2: [n('sc')], w3: [n('sd')] },
  storesOfCountry: { c1: [n('sa'), n('sb'), n('sc')], c2: [n('sd')], c3: [n('se')] },
  itemsOfStore: { sa: [n('i1'), n('i2')] },
};
const e = (over: Partial<ExpenseInput> & { amountBase: string }): ExpenseInput => ({ id: 'e1', level: 'GENERAL', method: 'EQUAL', ...over });
const total = (rows: ReturnType<typeof allocate>, level: 'COUNTRY' | 'WAREHOUSE' | 'STORE' | 'ITEM', id: string) => reaching(rows, level, id).toString();
const oneWarehouse: Tree = {
  countries: [n('c1'), n('c2'), n('c3')],
  warehouses: [{ ...n('w1'), countryId: 'c1' }, { ...n('w2'), countryId: 'c1' }],
  storesOfWarehouse: { w1: [n('sa'), n('sb')] },
  storesOfCountry: {},
  itemsOfStore: {},
};

describe('the cascade of an expense', () => {
  it("the owner's example, to the cent: 100 over three countries, then down to the store", () => {
    const rows = allocate(
      [
        e({ id: 'g', amountBase: '100' }),
        e({ id: 'c', level: 'COUNTRY', countryId: 'c1', amountBase: '60' }),
        e({ id: 'w', level: 'WAREHOUSE', warehouseId: 'w1', countryId: 'c1', amountBase: '40' }),
        e({ id: 'sa', level: 'STORE', storeId: 'sa', amountBase: '150' }),
        e({ id: 'sa2', level: 'STORE', storeId: 'sa', amountBase: '200' }),
      ],
      oneWarehouse, noBasis()
    );
    expect(total(rows, 'COUNTRY', 'c1')).toBe('93.34');
    expect(total(rows, 'COUNTRY', 'c2')).toBe('33.33');
    expect(total(rows, 'COUNTRY', 'c3')).toBe('33.33');
    expect(total(rows, 'WAREHOUSE', 'w1')).toBe('86.67');
    expect(total(rows, 'WAREHOUSE', 'w2')).toBe('46.67');
    expect(total(rows, 'STORE', 'sa')).toBe('393.33');
    expect(total(rows, 'STORE', 'sb')).toBe('43.34');
    // the 100 alone: 33.34 · 33.33 · 33.33, and each country's share goes on down without losing a cent
    const only = allocate([e({ amountBase: '100' })], oneWarehouse, noBasis());
    expect(['c1', 'c2', 'c3'].map((c) => total(only, 'COUNTRY', c))).toEqual(['33.34', '33.33', '33.33']);
    expect(['w1', 'w2'].map((w) => total(only, 'WAREHOUSE', w))).toEqual(['16.67', '16.67']);
  });

  it('every level adds up to the level above it', () => {
    const rows = allocate([e({ amountBase: '100.01' })], tree, noBasis());
    const at = (level: 'COUNTRY' | 'WAREHOUSE' | 'STORE', ids: string[]) => sum(ids.map((i) => reaching(rows, level, i))).toString();
    expect(at('COUNTRY', ['c1', 'c2', 'c3'])).toBe('100.01');
    expect(at('WAREHOUSE', ['w1', 'w2'])).toBe(reaching(rows, 'COUNTRY', 'c1').toString());
    expect(at('STORE', ['sa', 'sb'])).toBe(reaching(rows, 'WAREHOUSE', 'w1').toString());
  });

  it('a country without warehouses goes straight to its stores; a warehouse without stores stops', () => {
    const rows = allocate([e({ level: 'COUNTRY', countryId: 'c3', amountBase: '10' })], tree, noBasis());
    expect(total(rows, 'STORE', 'se')).toBe('10');
    expect(rows.filter((r) => r.level === 'WAREHOUSE')).toHaveLength(0);
    const w2 = allocate([e({ level: 'WAREHOUSE', warehouseId: 'w2', countryId: 'c1', amountBase: '10' })], { ...tree, storesOfWarehouse: { w1: [] } }, noBasis());
    expect(w2.map((r) => r.level)).toEqual(['WAREHOUSE']);
  });

  it('a store expense goes down to its products; an expense already per product stops there', () => {
    const rows = allocate([e({ level: 'STORE', storeId: 'sa', amountBase: '10.01' })], tree, noBasis());
    expect(total(rows, 'ITEM', 'i1')).toBe('5');
    expect(total(rows, 'ITEM', 'i2')).toBe('5.01');
    const ad = allocate([e({ level: 'STORE', storeId: 'sa', itemId: 'i2', amountBase: '40' })], tree, noBasis());
    expect(ad.map((r) => `${r.level}:${r.nodeId}:${r.amountBase}`)).toEqual(['STORE:sa:40.000000', 'ITEM:i2:40.000000']);
  });

  it('BY_SALES weighs the children by their sales, and says so; with no sales it falls back to equal and says that', () => {
    const basis: Basis = { ...noBasis(), storeSales: { sa: '300', sb: '100', sc: '0' } };
    const rows = allocate([e({ level: 'WAREHOUSE', warehouseId: 'w1', countryId: 'c1', method: 'BY_SALES', amountBase: '40' })], tree, basis);
    expect(total(rows, 'STORE', 'sa')).toBe('30');
    expect(total(rows, 'STORE', 'sb')).toBe('10');
    const sa = rows.find((r) => r.nodeId === 'sa' && r.level === 'STORE')!;
    expect([sa.method, sa.basisValue, sa.basisTotal, sa.fellBack]).toEqual(['BY_SALES', '300.000000', '400.000000', false]);
    const none = allocate([e({ level: 'WAREHOUSE', warehouseId: 'w1', countryId: 'c1', method: 'BY_SALES', amountBase: '40' })], tree, noBasis());
    expect(total(none, 'STORE', 'sa')).toBe('20');
    expect(none.find((r) => r.nodeId === 'sa' && r.level === 'STORE')).toMatchObject({ method: 'EQUAL', fellBack: true });
  });

  it('BY_ORDERS reads the orders, not the sales', () => {
    const basis: Basis = { ...noBasis(), storeOrders: { sa: '1', sb: '3' }, storeSales: { sa: '999', sb: '1' } };
    const rows = allocate([e({ level: 'WAREHOUSE', warehouseId: 'w1', countryId: 'c1', method: 'BY_ORDERS', amountBase: '40' })], tree, basis);
    expect(total(rows, 'STORE', 'sa')).toBe('10');
    expect(total(rows, 'STORE', 'sb')).toBe('30');
  });

  it('PERCENT splits the children of its own level by the owner’s table, and below that follows the sales', () => {
    const rows = allocate(
      [e({ level: 'COUNTRY', countryId: 'c1', method: 'PERCENT', percents: { w1: '75', w2: '25' }, amountBase: '100' })],
      tree, noBasis()
    );
    expect(total(rows, 'WAREHOUSE', 'w1')).toBe('75');
    expect(total(rows, 'WAREHOUSE', 'w2')).toBe('25');
    expect(total(rows, 'STORE', 'sa')).toBe('37.5');
    expect(sum(rows.filter((r) => r.level === 'WAREHOUSE').map((r) => D(r.amountBase))).toString()).toBe('100');
    expect(rows.find((r) => r.nodeId === 'w1')).toMatchObject({ method: 'PERCENT', basisValue: '75.000000', basisTotal: '100.000000' });
  });

  it('the children a PERCENT table must name are those of the expense’s own level', () => {
    expect(firstChildren(tree, { level: 'GENERAL' }).map((k) => k.node.id)).toEqual(['c1', 'c2', 'c3']);
    expect(firstChildren(tree, { level: 'COUNTRY', countryId: 'c1' }).map((k) => k.node.id)).toEqual(['w1', 'w2']);
    expect(firstChildren(tree, { level: 'COUNTRY', countryId: 'c3' }).map((k) => k.node.id)).toEqual(['se']);
  });

  it('a zero expense makes no rows', () => {
    expect(allocate([e({ amountBase: '0' })], tree, noBasis())).toEqual([]);
  });
});
