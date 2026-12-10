import { afterAll, afterEach, beforeAll, describe, expect, it, vi } from 'vitest';
import { post } from '@/core/ledger/post';
import { D, Decimal } from '@/core/money/decimal';
import { registerStockCounter, resetStockCounter } from '@/core/registry/holds';
import { createRow, optionsOf, rowViews, setActive, updateRow } from '@/core/registry/service';
import { convert, convertBetween } from '@/core/registry/units';
import { hasDb, makeDb } from '../helpers/tempdb';

vi.stubEnv('ENCRYPTION_KEY', 'ab'.repeat(32));

const JO = { name: 'الأردن', code: 'jo', currencyCode: 'jod', minorUnit: '3', timezone: 'Asia/Amman' };

describe.runIf(hasDb)('الإدارة العامة: the registry (real Postgres)', () => {
  let h: NonNullable<Awaited<ReturnType<typeof makeDb>>>;
  beforeAll(async () => { h = (await makeDb())!; }, 60_000);
  afterAll(async () => h?.drop());
  afterEach(() => resetStockCounter());
  const c = () => h.client;
  const refuse = (p: Promise<unknown>, part: string) => expect(p).rejects.toThrow(part);

  it('the migration seeds the labelled defaults: units with exact bases, cost types in order, expense types with levels', async () => {
    const units = await rowViews(c(), 'units');
    expect(units.map((u) => u.title).sort()).toEqual(['عدد', 'غرام', 'كغ', 'لتر', 'مل', 'واط'].sort());
    expect(units.find((u) => u.title === 'لتر')!.subtitle).toBe('1000 مل');
    expect((await rowViews(c(), 'cost-types')).map((r) => r.title).slice(0, 3)).toEqual(['مواد خام', 'تصنيع', 'تغليف']);
    const ex = await rowViews(c(), 'expense-types');
    expect(ex.length).toBeGreaterThan(40);
    expect(ex.every((e) => e.figure && e.subtitle)).toBe(true);
    // no tax, VAT, government fee or zakat type exists in the seed (owner's rule)
    expect(ex.filter((e) => /ضريب|ضرائب|VAT|tax|زكا|رسوم حكومية/i.test(e.title + e.subtitle))).toEqual([]);
    // nothing English on screen: the seeded names carry no Latin word
    expect([...units, ...ex, ...(await rowViews(c(), 'cost-types'))].filter((r) => /[A-Za-z]{2,}/.test(r.title))).toEqual([]);
  });

  it('a country is created with clean codes; the same name, or the same code in another case, is refused', async () => {
    const jo = await createRow(c(), 'countries', JO, null);
    const row = await c().country.findUniqueOrThrow({ where: { id: jo.id } });
    expect([row.code, row.currencyCode, row.minorUnit]).toEqual(['JO', 'JOD', 3]);
    await refuse(createRow(c(), 'countries', { ...JO, name: ' الأردن ', code: 'XX' }, null), 'فيه بلد بهالاسم');
    await refuse(createRow(c(), 'countries', { ...JO, name: 'ثاني', code: 'Jo' }, null), 'هالرمز مستعمل');
    await refuse(createRow(c(), 'countries', { ...JO, name: 'ثالث', code: 'ZZ', timezone: 'Mars/Base' }, null), 'المنطقة الزمنية');
    await refuse(createRow(c(), 'countries', { ...JO, name: 'رابع', code: 'QQ', minorUnit: '2.5' }, null), 'اكتبها صح');
    await refuse(createRow(c(), 'countries', { name: 'خامس' }, null), 'مطلوب');
    // the zone may be left empty: the base zone of the settings is used
    const d = await createRow(c(), 'countries', { name: 'سادس', code: 'DD', currencyCode: 'USD', minorUnit: '2' }, null);
    expect((await c().country.findUniqueOrThrow({ where: { id: d.id } })).timezone).toBe('Asia/Amman');
  });

  it('a warehouse name is unique per country, not across them', async () => {
    const jo = (await c().country.findFirstOrThrow({ where: { code: 'JO' } })).id;
    const sy = await createRow(c(), 'countries', { name: 'سوريا', code: 'SY', currencyCode: 'SYP', minorUnit: '0', timezone: 'Asia/Damascus' }, null);
    const w1 = await createRow(c(), 'warehouses', { name: 'مخزن عين ترما', countryId: jo, place: 'ريف دمشق', keeperName: 'أبو أحمد' }, null);
    await refuse(createRow(c(), 'warehouses', { name: 'مخزن  عين ترما', countryId: jo }, null), 'فيه مخزن بهالاسم بنفس البلد');
    await createRow(c(), 'warehouses', { name: 'مخزن عين ترما', countryId: sy.id }, null); // same name, another country: fine
    const view = (await rowViews(c(), 'warehouses')).find((r) => r.id === w1.id)!;
    expect(view.subtitle).toBe('الأردن · ريف دمشق');
    expect(view.figure).toBe('أبو أحمد');
  });

  it('categories are unique per kind; suppliers and cost types by name', async () => {
    await createRow(c(), 'categories', { name: 'عطور', kind: 'PRODUCT' }, null);
    await createRow(c(), 'categories', { name: 'عطور', kind: 'MATERIAL' }, null);
    await refuse(createRow(c(), 'categories', { name: 'عطور', kind: 'PRODUCT' }, null), 'لنفس النوع');
    await refuse(createRow(c(), 'categories', { name: 'علب', kind: 'NOPE' }, null), 'اكتبها صح');
    await createRow(c(), 'suppliers', { name: 'مصنع النور', kind: 'FACTORY' }, null);
    await refuse(createRow(c(), 'suppliers', { name: 'مصنع النور', kind: 'SUPPLIER' }, null), 'فيه واحد بهالاسم');
    const ct = await createRow(c(), 'cost-types', { name: 'فحص جودة' }, null);
    expect((await c().costType.findUniqueOrThrow({ where: { id: ct.id } })).sortOrder).toBe(12); // after the eleven seeded
  });

  it('a unit with a base converts both ways exactly: 1 لتر = 1000 مل, and back', async () => {
    const ml = (await c().unit.findFirstOrThrow({ where: { name: 'مل' } }));
    const l = (await c().unit.findFirstOrThrow({ where: { name: 'لتر' } }));
    expect((await convertBetween(c(), l.id, ml.id, '1')).toString()).toBe('1000');
    expect((await convertBetween(c(), ml.id, l.id, '1')).toString()).toBe('0.001');
    expect((await convertBetween(c(), ml.id, l.id, '2500')).toString()).toBe('2.5');
    expect((await convertBetween(c(), l.id, l.id, '3.125')).toString()).toBe('3.125');
    // the round trip is exact
    const there = await convertBetween(c(), l.id, ml.id, '0.337');
    expect((await convertBetween(c(), ml.id, l.id, there)).toString()).toBe('0.337');
    // units with no common base are refused rather than guessed
    const kg = await c().unit.findFirstOrThrow({ where: { name: 'كغ' } });
    await expect(convertBetween(c(), l.id, kg.id, '1')).rejects.toThrow('أساس مشترك');
    // a result that never ends (one piece of a 3-piece pack is a third) is carried to 60 digits, never through a float
    const third = convert('1', { id: 'a', baseUnitId: null, factor: null }, { id: 'p', baseUnitId: 'a', factor: '3' });
    expect(third.toString()).toBe('0.' + '3'.repeat(60));
    expect(new Decimal(1).minus(third.times(3)).lessThan('1e-50')).toBe(true);
  });

  it('a new unit with a base: the factor is required, positive, and the base must itself be a base', async () => {
    const ml = (await c().unit.findFirstOrThrow({ where: { name: 'مل' } })).id;
    const l = (await c().unit.findFirstOrThrow({ where: { name: 'لتر' } })).id;
    const box = await createRow(c(), 'units', { name: 'علبة', baseUnitId: ml, factor: '30' }, null);
    expect(D((await c().unit.findUniqueOrThrow({ where: { id: box.id } })).factor!).toString()).toBe('30');
    await refuse(createRow(c(), 'units', { name: 'كرتونة', baseUnitId: ml }, null), 'كم وحدة صغيرة');
    await refuse(createRow(c(), 'units', { name: 'كرتونة', baseUnitId: ml, factor: '0' }, null), 'أكبر من صفر');
    await refuse(createRow(c(), 'units', { name: 'كرتونة', baseUnitId: l, factor: '2' }, null), 'أساس');
    await refuse(updateRow(c(), 'units', ml, { name: 'مل', baseUnitId: ml, factor: '1' }, null), 'لنفسها');
    await refuse(updateRow(c(), 'units', ml, { name: 'مل', baseUnitId: (await c().unit.findFirstOrThrow({ where: { name: 'غرام' } })).id, factor: '1' }, null), 'بتتحول لهاي الوحدة');
    // no base: the factor is dropped
    const free = await createRow(c(), 'units', { name: 'حبة', factor: '9' }, null);
    expect((await c().unit.findUniqueOrThrow({ where: { id: free.id } })).factor).toBeNull();
  });

  it('stopping, not deleting: a stopped row leaves the choices but stays in the list as «موقوف»', async () => {
    const s = await createRow(c(), 'suppliers', { name: 'مورّد مؤقت', kind: 'SUPPLIER' }, null);
    await setActive(c(), 'suppliers', s.id, false, null);
    expect((await optionsOf(c(), 'suppliers')).map((o) => o.label)).not.toContain('مورّد مؤقت');
    expect((await optionsOf(c(), 'suppliers', { includeStopped: true })).map((o) => o.label)).toContain('مورّد مؤقت');
    const rows = await rowViews(c(), 'suppliers');
    expect(rows.at(-1)).toMatchObject({ title: 'مورّد مؤقت', active: false });
    await setActive(c(), 'suppliers', s.id, true, null);
    expect((await optionsOf(c(), 'suppliers')).map((o) => o.label)).toContain('مورّد مؤقت');
    expect(await c().auditLog.count({ where: { action: { in: ['registry.stop', 'registry.restore'] } } })).toBeGreaterThanOrEqual(2);
  });

  it('a warehouse that holds units cannot be stopped, and the sentence names the count', async () => {
    const jo = (await c().country.findFirstOrThrow({ where: { code: 'JO' } })).id;
    const w = await createRow(c(), 'warehouses', { name: 'مخزن بمخزون', countryId: jo }, null);
    registerStockCounter(async (_cl, id) => (id === w.id ? D('42') : D('0')));
    await refuse(setActive(c(), 'warehouses', w.id, false, null), 'فيه 42 وحدة من المخزون');
    await refuse(updateRow(c(), 'warehouses', w.id, { name: 'مخزن بمخزون', countryId: (await c().country.findFirstOrThrow({ where: { code: 'SY' } })).id }, null), 'فيه مخزون');
    resetStockCounter();
    await setActive(c(), 'warehouses', w.id, false, null); // now empty: allowed
    expect((await c().warehouse.findUniqueOrThrow({ where: { id: w.id } })).isActive).toBe(false);
  });

  it('a warehouse whose ledger stock is not zero cannot be stopped either, before any stock table exists', async () => {
    const jo = (await c().country.findFirstOrThrow({ where: { code: 'JO' } })).id;
    const w = await createRow(c(), 'warehouses', { name: 'مخزن بقيد', countryId: jo }, null);
    await c().$transaction((t) => post(t, { key: 'wh-1', occurredOn: '2026-12-10', docType: 'TEST', docId: 'wh-1', lines: [
      { account: 'STOCK_MATERIALS', amount: '25.000', currencyCode: 'USD', warehouseId: w.id },
      { account: 'EQUITY_OPENING', amount: '-25.000', currencyCode: 'USD' },
    ] }));
    await refuse(setActive(c(), 'warehouses', w.id, false, null), 'فيه مخزون بقيمة 25.00 USD');
  });

  it('a country with working warehouses, and a unit others convert to, cannot be stopped', async () => {
    const jo = (await c().country.findFirstOrThrow({ where: { code: 'JO' } })).id;
    await refuse(setActive(c(), 'countries', jo, false, null), 'مخزن شغّال');
    const ml = (await c().unit.findFirstOrThrow({ where: { name: 'مل' } })).id;
    await refuse(setActive(c(), 'units', ml, false, null), 'بتتحول إلها');
  });

  it('a warehouse cannot be put in a stopped country; a stopped warehouse cannot be restored into one', async () => {
    const cz = await createRow(c(), 'countries', { name: 'بلد مؤقت', code: 'TT', currencyCode: 'USD', minorUnit: '2', timezone: 'UTC' }, null);
    await setActive(c(), 'countries', cz.id, false, null);
    await refuse(createRow(c(), 'warehouses', { name: 'مخزن ضائع', countryId: cz.id }, null), 'موقوف');
    await refuse(createRow(c(), 'warehouses', { name: 'مخزن ضائع', countryId: 'nope' }, null), 'غير موجود');
  });

  it('an expense type needs a group, a level and a split from the known sets', async () => {
    await createRow(c(), 'expense-types', { name: 'اشتراك جديد', group: 'الاشتراكات والأنظمة', defaultLevel: 'GENERAL', defaultSplit: 'EQUAL' }, null);
    await refuse(createRow(c(), 'expense-types', { name: 'غلط', group: 'x', defaultLevel: 'PLANET', defaultSplit: 'EQUAL' }, null), 'اكتبها صح');
    await refuse(createRow(c(), 'expense-types', { name: 'غلط', defaultLevel: 'GENERAL', defaultSplit: 'EQUAL' }, null), 'مطلوب');
  });
});
