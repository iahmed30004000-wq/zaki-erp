/**
 * The one service behind the seven lists: create, edit, stop and bring back. Nothing is deleted. Names are unique per scope, ignoring case
 * and spacing; a row that others depend on cannot be stopped; every change is audited with what it was.
 */
import { Prisma, type PrismaClient } from '@prisma/client';
import { audit } from '../audit/log';
import { type Dec, D, MoneyError, fixed, placesOf } from '../money/decimal';
import { getSetting } from '../settings/settings';
import { inTx } from '../tx';
import { mirrorChanged } from '../links/mirror';
import { needsRateSentence } from '../ledger/unrated';
import { warehouseHolds } from './holds';
import { type ListDef, type ListKey, LISTS, type Opt, normName } from './lists';

type Client = PrismaClient | Prisma.TransactionClient;

/** A refusal with a sentence the screen shows as it is. */
export class RegistryError extends Error {}

type Row = { id: string; name: string; isActive: boolean } & Record<string, unknown>;
interface Delegate {
  findMany(a: { where?: object; orderBy?: object | object[]; include?: object }): Promise<Row[]>;
  findUnique(a: { where: object }): Promise<Row | null>;
  findFirst(a: { where: object }): Promise<Row | null>;
  create(a: { data: object }): Promise<Row>;
  update(a: { where: object; data: object }): Promise<Row>;
  count(a?: { where?: object }): Promise<number>;
}
const delegate = (client: Client, def: ListDef): Delegate => client[def.model] as unknown as Delegate;

export type Raw = Record<string, string | undefined>;

/* ── reading ── */

export interface RowView {
  id: string;
  title: string;
  /** one line under the name */
  subtitle: string;
  /** the one figure or word a card carries */
  figure: string;
  active: boolean;
  values: Record<string, string>;
}

const ORDER: Record<ListKey, object[]> = {
  countries: [{ name: 'asc' }],
  warehouses: [{ name: 'asc' }],
  units: [{ name: 'asc' }],
  categories: [{ name: 'asc' }],
  suppliers: [{ name: 'asc' }],
  'cost-types': [{ sortOrder: 'asc' }, { name: 'asc' }],
  'expense-types': [{ group: 'asc' }, { name: 'asc' }],
  'damage-reasons': [{ sortOrder: 'asc' }, { name: 'asc' }],
};

const labelOf = (opts: Opt[] | undefined, id: unknown) => opts?.find((o) => o.id === id)?.label ?? String(id ?? '');
const str = (v: unknown): string => (v === null || v === undefined ? '' : typeof v === 'object' ? String(v) : String(v));

/** Every row of a list as the screens show it (stopped ones last). Money-like figures stay text. */
export async function rowViews(client: Client, key: ListKey): Promise<RowView[]> {
  const def = LISTS[key];
  const rows = await delegate(client, def).findMany({ orderBy: ORDER[key] });
  const names = await nameMaps(client);
  const views = rows.map((r): RowView => {
    const values: Record<string, string> = {};
    for (const f of def.fields) values[f.id] = f.id === 'needsNote' ? (r[f.id] ? 'yes' : 'no') : str(r[f.id]);
    const base = { id: r.id, title: r.name, active: r.isActive, values };
    switch (key) {
      case 'countries':
        return { ...base, subtitle: `${str(r.currencyCode)} · ${str(r.code)}`, figure: `${names.warehousesIn.get(r.id) ?? 0} مخزن` };
      case 'warehouses':
        return {
          ...base,
          subtitle: [names.country.get(str(r.countryId)), r.place ? str(r.place) : null].filter(Boolean).join(' · '),
          figure: (r.keeperUserId ? names.user.get(str(r.keeperUserId)) : r.keeperName ? str(r.keeperName) : '') || 'بلا أمين',
        };
      case 'units':
        return { ...base, subtitle: r.baseUnitId ? `${D(str(r.factor)).toString()} ${names.unit.get(str(r.baseUnitId))}` : 'وحدة أساس', figure: r.baseUnitId ? 'بتتحول' : 'أساس' };
      case 'categories':
        return { ...base, subtitle: labelOf(def.fields[1].options, r.kind), figure: labelOf(def.fields[1].options, r.kind) };
      case 'suppliers':
        return { ...base, subtitle: [names.country.get(str(r.countryId)), r.contact ? str(r.contact) : null].filter(Boolean).join(' · '), figure: labelOf(def.fields[1].options, r.kind) };
      case 'cost-types':
        return { ...base, subtitle: `ترتيب ${str(r.sortOrder)}`, figure: str(r.sortOrder) };
      case 'expense-types':
        return { ...base, subtitle: str(r.group), figure: labelOf(def.fields[2].options, r.defaultLevel) };
      case 'damage-reasons':
        return { ...base, subtitle: r.needsNote ? 'لازم ملاحظة' : '', figure: labelOf(def.fields[1].options, r.defaultOutcome) };
    }
  });
  return [...views.filter((v) => v.active), ...views.filter((v) => !v.active)];
}

async function nameMaps(client: Client) {
  const [countries, users, units, wh] = await Promise.all([
    client.country.findMany({ select: { id: true, name: true } }),
    client.user.findMany({ select: { id: true, name: true } }),
    client.unit.findMany({ select: { id: true, name: true } }),
    client.warehouse.groupBy({ by: ['countryId'], where: { isActive: true }, _count: true }),
  ]);
  return {
    country: new Map(countries.map((c) => [c.id, c.name])),
    user: new Map(users.map((u) => [u.id, u.name])),
    unit: new Map(units.map((u) => [u.id, u.name])),
    warehousesIn: new Map(wh.map((w) => [w.countryId, w._count])),
  };
}

/** The active rows of a list as choices (a form's drop-down). Stopped rows are offered only on request. */
export async function optionsOf(client: Client, key: ListKey, opts: { includeStopped?: boolean } = {}): Promise<Opt[]> {
  const def = LISTS[key];
  const rows = await delegate(client, def).findMany({ where: opts.includeStopped ? {} : { isActive: true }, orderBy: ORDER[key] });
  return rows.map((r) => ({ id: r.id, label: r.name }));
}

/* ── writing ── */

const INT = /^\d{1,6}$/;
const FIELD_ERR = (label: string) => new RegistryError(`${label}: اكتبها صح`);

async function prepare(client: Client, key: ListKey, raw: Raw, selfId: string | null): Promise<Record<string, unknown>> {
  const def = LISTS[key];
  const data: Record<string, unknown> = {};
  for (const f of def.fields) {
    const v = (raw[f.id] ?? '').trim();
    if (v === '') {
      if (f.required) throw new RegistryError(`${f.label}: مطلوب`);
      data[f.id] = null;
      continue;
    }
    switch (f.kind) {
      case 'text':
        data[f.id] = normName(v);
        break;
      case 'int':
        if (!INT.test(v)) throw FIELD_ERR(f.label);
        data[f.id] = parseInt(v, 10);
        break;
      case 'decimal':
        try {
          data[f.id] = D(v);
        } catch (e) {
          if (e instanceof MoneyError) throw FIELD_ERR(f.label);
          throw e;
        }
        break;
      case 'select':
        if (!f.options?.some((o) => o.id === v)) throw FIELD_ERR(f.label);
        data[f.id] = v;
        break;
      case 'ref':
      case 'user':
        data[f.id] = v;
        break;
    }
  }

  switch (key) {
    case 'countries': {
      data.code = String(data.code).toUpperCase();
      data.currencyCode = String(data.currencyCode).toUpperCase();
      if (!/^[A-Z]{2,3}$/.test(String(data.code))) throw new RegistryError('الرمز حرفين أو ثلاثة إنجليزي، مثل JO');
      if (!/^[A-Z]{3,5}$/.test(String(data.currencyCode))) throw new RegistryError('رمز العملة من 3 لـ5 أحرف إنجليزي');
      if (!data.timezone) data.timezone = await getSetting(client, 'timezone');
      if ((data.minorUnit as number) > 6) throw new RegistryError('عدد الخانات بعد الفاصلة بين 0 و6');
      try {
        new Intl.DateTimeFormat('en-CA', { timeZone: String(data.timezone) });
      } catch {
        throw new RegistryError('المنطقة الزمنية مو معروفة (مثال: Asia/Amman)');
      }
      break;
    }
    case 'warehouses': {
      const country = await client.country.findUnique({ where: { id: String(data.countryId) } });
      if (!country || !country.isActive) throw new RegistryError('البلد غير موجود أو موقوف');
      if (data.keeperUserId) {
        const u = await client.user.findUnique({ where: { id: String(data.keeperUserId) } });
        if (!u || u.status !== 'ACTIVE') throw new RegistryError('الأمين غير موجود أو موقوف');
      }
      break;
    }
    case 'units': {
      if (data.baseUnitId) {
        if (data.baseUnitId === selfId) throw new RegistryError('الوحدة ما بتتحول لنفسها');
        const base = await client.unit.findUnique({ where: { id: String(data.baseUnitId) } });
        if (!base || !base.isActive) throw new RegistryError('الوحدة الأصغر غير موجودة أو موقوفة');
        if (base.baseUnitId) throw new RegistryError('الوحدة الأصغر لازم تكون أساس، بدون تحويل ثاني');
        if (!data.factor) throw new RegistryError('اكتب كم وحدة صغيرة بالواحدة');
        const factor = data.factor as Dec;
        if (!factor.greaterThan(0) || placesOf(factor) > 6) throw new RegistryError('عدد الوحدات الصغيرة لازم أكبر من صفر وأقصاه 6 منازل');
        if (selfId && (await client.unit.count({ where: { baseUnitId: selfId } })) > 0) throw new RegistryError('في وحدات بتتحول لهاي الوحدة، ما بتصير هي كمان تتحول');
      } else {
        data.factor = null;
      }
      break;
    }
    case 'suppliers': {
      if (data.countryId) {
        const c = await client.country.findUnique({ where: { id: String(data.countryId) } });
        if (!c) throw new RegistryError('البلد غير موجود');
      }
      break;
    }
    case 'cost-types': {
      if (data.sortOrder === null) {
        const last = await client.costType.aggregate({ _max: { sortOrder: true } });
        data.sortOrder = (last._max.sortOrder ?? 0) + 1;
      }
      break;
    }
    case 'damage-reasons': {
      data.needsNote = data.needsNote === 'yes';
      if (data.defaultOutcome === 'EXPENSE' && !data.expenseTypeId) throw new RegistryError('اختار نوع المصروف للسبب اللي بيصير مصروف');
      if (data.expenseTypeId) {
        const t = await client.expenseType.findUnique({ where: { id: String(data.expenseTypeId) } });
        if (!t || !t.isActive) throw new RegistryError('نوع المصروف غير موجود أو موقوف');
      }
      if (data.sortOrder === null) {
        const last = await client.damageReason.aggregate({ _max: { sortOrder: true } });
        data.sortOrder = (last._max.sortOrder ?? 0) + 1;
      }
      break;
    }
    default:
      break;
  }
  return data;
}

/** The checks that make a name unique inside its scope. */
function uniqueness(key: ListKey, d: Record<string, unknown>): { where: object; message: string }[] {
  const ci = (v: unknown) => ({ equals: String(v), mode: 'insensitive' as const });
  switch (key) {
    case 'countries':
      return [
        { where: { name: ci(d.name) }, message: 'فيه بلد بهالاسم' },
        { where: { code: ci(d.code) }, message: 'هالرمز مستعمل لبلد ثاني' },
      ];
    case 'warehouses':
      return [{ where: { countryId: d.countryId, name: ci(d.name) }, message: 'فيه مخزن بهالاسم بنفس البلد' }];
    case 'categories':
      return [{ where: { kind: d.kind, name: ci(d.name) }, message: 'فيه تصنيف بهالاسم لنفس النوع' }];
    default:
      return [{ where: { name: ci(d.name) }, message: 'فيه واحد بهالاسم' }];
  }
}

async function assertUnique(client: Client, key: ListKey, data: Record<string, unknown>, selfId: string | null) {
  const def = LISTS[key];
  for (const u of uniqueness(key, data)) {
    const hit = await delegate(client, def).findFirst({ where: { ...u.where, ...(selfId ? { NOT: { id: selfId } } : {}) } });
    if (hit) throw new RegistryError(u.message);
  }
}

const toDb = (data: Record<string, unknown>): Record<string, unknown> =>
  Object.fromEntries(Object.entries(data).map(([k, v]) => [k, Prisma.Decimal.isDecimal(v) ? String(v) : v]));

export function createRow(client: Client, key: ListKey, raw: Raw, userId: string | null): Promise<Opt> {
  return inTx(client, async (tx) => {
    const row = await createRowIn(tx, key, raw, userId);
    await mirrorChanged(tx, key, row.id);
    return row;
  });
}
export function updateRow(client: Client, key: ListKey, id: string, raw: Raw, userId: string | null): Promise<void> {
  return inTx(client, async (tx) => {
    await updateRowIn(tx, key, id, raw, userId);
    await mirrorChanged(tx, key, id);
  });
}
export function setActive(client: Client, key: ListKey, id: string, active: boolean, userId: string | null): Promise<void> {
  return inTx(client, async (tx) => {
    await setActiveIn(tx, key, id, active, userId);
    await mirrorChanged(tx, key, id);
  });
}

async function createRowIn(client: Client, key: ListKey, raw: Raw, userId: string | null): Promise<Opt> {
  const def = LISTS[key];
  const data = await prepare(client, key, raw, null);
  await assertUnique(client, key, data, null);
  const row = await delegate(client, def).create({ data: toDb(data) });
  await audit(client, { userId, action: 'registry.create', entity: def.model, entityId: row.id, after: { list: key, ...toDb(data) } });
  return { id: row.id, label: row.name };
}

async function updateRowIn(client: Client, key: ListKey, id: string, raw: Raw, userId: string | null): Promise<void> {
  const def = LISTS[key];
  const before = await delegate(client, def).findUnique({ where: { id } });
  if (!before) throw new RegistryError('مو موجود');
  const data = await prepare(client, key, raw, id);
  await assertUnique(client, key, data, id);
  if (key === 'warehouses' && data.countryId !== before.countryId) {
    const h = await warehouseHolds(client, id);
    if (h.needsRate && h.units.isZero() && h.value.isZero()) throw new RegistryError(`ما بنقدر نغيّر بلد المخزن: ${needsRateSentence(h.needsRate)}. اكتب سعر الصرف من «أسعار الصرف» وجرّب تاني`);
    if (!h.units.isZero() || !h.value.isZero()) throw new RegistryError('المخزن فيه مخزون، ما بنقدر نغيّر بلده');
  }
  await delegate(client, def).update({ where: { id }, data: toDb(data) });
  await audit(client, { userId, action: 'registry.update', entity: def.model, entityId: id, before: { list: key, name: before.name }, after: { list: key, ...toDb(data) } });
}

/** Stop (never delete) or bring back. A row others depend on cannot be stopped, and the sentence says how many. */
async function setActiveIn(client: Client, key: ListKey, id: string, active: boolean, userId: string | null): Promise<void> {
  const def = LISTS[key];
  const row = await delegate(client, def).findUnique({ where: { id } });
  if (!row) throw new RegistryError('مو موجود');
  if (row.isActive === active) return;

  if (!active) {
    if (key === 'warehouses') {
      const h = await warehouseHolds(client, id);
      if (h.units.greaterThan(0)) throw new RegistryError(`ما بنقدر نوقّف المخزن: فيه ${h.units.toString()} وحدة من المخزون`);
      if (h.needsRate) throw new RegistryError(`ما بنقدر نوقّف المخزن: ${needsRateSentence(h.needsRate)}. اكتب سعر الصرف من «أسعار الصرف» وجرّب تاني`);
      if (!h.value.isZero()) {
        const base = (await getSetting(client, 'baseCurrency')).toUpperCase();
        throw new RegistryError(`ما بنقدر نوقّف المخزن: فيه مخزون بقيمة ${fixed(h.value, 2)} ${base}`);
      }
    }
    if (key === 'countries') {
      const n = await client.warehouse.count({ where: { countryId: id, isActive: true } });
      if (n > 0) throw new RegistryError(`ما بنقدر نوقّف البلد: فيه ${n} مخزن شغّال`);
    }
    if (key === 'units') {
      const n = await client.unit.count({ where: { baseUnitId: id, isActive: true } });
      if (n > 0) throw new RegistryError(`ما بنقدر نوقّف الوحدة: ${n} وحدة بتتحول إلها`);
    }
  } else {
    if (key === 'warehouses') {
      const c = await client.country.findUnique({ where: { id: String(row.countryId) } });
      if (!c?.isActive) throw new RegistryError('بلد المخزن موقوف، رجّعه أول');
    }
    if (key === 'units' && row.baseUnitId) {
      const b = await client.unit.findUnique({ where: { id: String(row.baseUnitId) } });
      if (!b?.isActive) throw new RegistryError('الوحدة الأصغر موقوفة، رجّعها أول');
    }
  }
  await delegate(client, def).update({ where: { id }, data: { isActive: active } });
  await audit(client, { userId, action: active ? 'registry.restore' : 'registry.stop', entity: def.model, entityId: id, before: { list: key, name: row.name, isActive: row.isActive }, after: { isActive: active } });
}
