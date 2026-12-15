/**
 * The ERP is the master of countries and warehouses (02 §10.2 `PUT /erp/mirror`): when one changes, the order system is told, with the same ids.
 * The first time, «استيراد أولي» goes the other way: it creates the ERP's countries and warehouses from what the order system already has,
 * keeping its ids, so nothing has to be typed twice.
 */
import type { Prisma, PrismaClient } from '@prisma/client';
import { randomUUID } from 'node:crypto';
import { audit } from '../audit/log';
import { setSetting } from '../settings/settings';
import { OMS } from './contract';
import { enqueue } from './outbox';

type Client = PrismaClient | Prisma.TransactionClient;

const countryOut = (c: { id: string; code: string; name: string; currencyCode: string; minorUnit: number; timezone: string; isActive: boolean }) => ({
  id: c.id, code: c.code, name: c.name, currency: c.currencyCode, minor_unit: c.minorUnit, timezone: c.timezone, is_active: c.isActive,
});
const warehouseOut = (w: { id: string; countryId: string; name: string; isActive: boolean }) => ({
  id: w.id, country_id: w.countryId, name: w.name, is_active: w.isActive,
});

type WalletRow = { id: string; name: string; currencyCode: string; kind: string; countryId: string; isActive: boolean; stores: { storeId: string }[]; country: { currencyCode: string } };
/** The stores the order system really has: not gone from its list, not a stand-in sample. It answers 422 for the whole call when a wallet names a store it does not know. */
async function liveStores(client: Client, ids: string[]): Promise<Set<string>> {
  if (ids.length === 0) return new Set();
  return new Set((await client.storeMirror.findMany({ where: { id: { in: ids }, goneAt: null, isSample: false }, select: { id: true } })).map((s) => s.id));
}
/** Wallets and expense types ride their own ordering key: one the order system refuses must not stop the countries and warehouses behind it. */
const WALLETS_KEY = 'mirror:wallets';

/** The order system refuses a wallet whose currency is not its country's, so a wallet in another currency (a dollar wallet in Jordan) goes with no country: it is still tied to its stores. */
const walletOut = (w: WalletRow, live: Set<string>) => ({ id: w.id, name: w.name, currency: w.currencyCode, kind: w.kind, country_id: w.country.currencyCode === w.currencyCode ? w.countryId : null, store_ids: w.stores.map((x) => x.storeId).filter((id) => live.has(id)).sort(), is_active: w.isActive });
const expenseTypeOut = (t: { id: string; name: string; group: string; isActive: boolean }) => ({ id: t.id, name: t.name, group: t.group, is_active: t.isActive });

const linkIsOn = async (client: Client) => !!(await client.systemLink.findUnique({ where: { code: OMS }, select: { enabled: true } }))?.enabled;

/** Called by the registry service after a country or a warehouse changed, inside the same transaction. */
export async function mirrorChanged(client: Client, list: string, id: string): Promise<void> {
  if (list !== 'countries' && list !== 'warehouses' && list !== 'expense-types') return;
  if (!(await linkIsOn(client))) return;
  const body =
    list === 'countries'
      ? { countries: [countryOut((await client.country.findUniqueOrThrow({ where: { id } })))] }
      : list === 'warehouses'
        ? { warehouses: [warehouseOut(await client.warehouse.findUniqueOrThrow({ where: { id } }))] }
        : { expense_types: [expenseTypeOut(await client.expenseType.findUniqueOrThrow({ where: { id } }))] };
  await enqueue(client, { target: OMS, method: 'PUT', path: 'api/v1/erp/mirror', body, orderingKey: list === 'expense-types' ? WALLETS_KEY : 'mirror', key: randomUUID() });
}

/**
 * The wallets the order system shows for each store (02 §10.2: «only the wallets linked to each store»): called by the wallet service after a wallet was created, renamed,
 * re-linked to stores, stopped or restored, inside the same transaction. The order system takes a wallet's store list as exactly what is sent.
 */
export async function mirrorWallet(client: Client, id: string): Promise<void> {
  if (!(await linkIsOn(client))) return;
  const w = await client.wallet.findUniqueOrThrow({ where: { id }, include: { stores: { select: { storeId: true } }, country: { select: { currencyCode: true } } } });
  await enqueue(client, { target: OMS, method: 'PUT', path: 'api/v1/erp/mirror', body: { wallets: [walletOut(w, await liveStores(client, w.stores.map((x) => x.storeId)))] }, orderingKey: WALLETS_KEY, key: randomUUID() });
}

/** Everything, once: on enabling the link and on the button «ابعت القوائم من جديد». An upsert by id, so repeating it is harmless. */
export async function enqueueFullMirror(client: Client): Promise<number> {
  const [countries, warehouses, wallets, expenseTypes] = await Promise.all([
    client.country.findMany({ orderBy: { createdAt: 'asc' } }),
    client.warehouse.findMany({ orderBy: { createdAt: 'asc' } }),
    client.wallet.findMany({ orderBy: { createdAt: 'asc' }, include: { stores: { select: { storeId: true } }, country: { select: { currencyCode: true } } } }),
    client.expenseType.findMany({ orderBy: { createdAt: 'asc' } }),
  ]);
  if (countries.length + warehouses.length + wallets.length + expenseTypes.length === 0) return 0;
  if (countries.length + warehouses.length > 0) {
    await enqueue(client, { target: OMS, method: 'PUT', path: 'api/v1/erp/mirror', orderingKey: 'mirror', body: { countries: countries.map(countryOut), warehouses: warehouses.map(warehouseOut) } });
  }
  if (wallets.length + expenseTypes.length > 0) {
    const live = await liveStores(client, [...new Set(wallets.flatMap((w) => w.stores.map((x) => x.storeId)))]);
    await enqueue(client, { target: OMS, method: 'PUT', path: 'api/v1/erp/mirror', orderingKey: WALLETS_KEY, body: { wallets: wallets.map((w) => walletOut(w, live)), expense_types: expenseTypes.map(expenseTypeOut) } });
  }
  return countries.length + warehouses.length + wallets.length + expenseTypes.length;
}

export interface ImportResult {
  countries: number;
  warehouses: number;
  conflicts: string[];
}

interface OmsCountry { id: string; code: string; name: string; currency: string; minor_unit: number; timezone: string; is_active: boolean }
interface OmsWarehouse { id: string; country_id: string; name: string; is_active: boolean }

/** Creates what the ERP lacks from the last registry read, with the order system's ids. A name or code that is taken by another row is reported, not forced. */
export async function importRegistry(db: PrismaClient, userId: string | null): Promise<ImportResult> {
  const snap = await db.registrySnapshot.findUnique({ where: { source: OMS } });
  const link = await db.systemLink.findUnique({ where: { code: OMS } });
  if (!snap) return { countries: 0, warehouses: 0, conflicts: ['لسا ما قرينا القوائم من مدير الطلبات'] };
  if (link?.standIn) return { countries: 0, warehouses: 0, conflicts: ['هاي بيانات تجريبية، ما منستوردها'] };
  const data = snap.data as { countries?: OmsCountry[]; warehouses?: OmsWarehouse[] };
  const out: ImportResult = { countries: 0, warehouses: 0, conflicts: [] };
  await db.$transaction(async (tx) => {
    for (const c of data.countries ?? []) {
      if (await tx.country.findUnique({ where: { id: c.id } })) continue;
      const clash = await tx.country.findFirst({ where: { OR: [{ code: c.code }, { name: c.name }] } });
      if (clash) { out.conflicts.push(`البلد «${c.name}» اسمه أو رمزه مأخوذ`); continue; }
      await tx.country.create({ data: { id: c.id, code: c.code, name: c.name, currencyCode: c.currency, minorUnit: c.minor_unit, timezone: c.timezone, isActive: c.is_active } });
      out.countries++;
    }
    for (const w of data.warehouses ?? []) {
      if (await tx.warehouse.findUnique({ where: { id: w.id } })) continue;
      if (!(await tx.country.findUnique({ where: { id: w.country_id } }))) { out.conflicts.push(`المخزن «${w.name}» بلده مش عندنا`); continue; }
      const clash = await tx.warehouse.findFirst({ where: { countryId: w.country_id, name: w.name } });
      if (clash) { out.conflicts.push(`المخزن «${w.name}» اسمه مأخوذ بنفس البلد`); continue; }
      await tx.warehouse.create({ data: { id: w.id, countryId: w.country_id, name: w.name, isActive: w.is_active } });
      out.warehouses++;
    }
    await setSetting(tx, 'links.registryImportedAt', new Date().toISOString(), userId);
    await audit(tx, { userId, action: 'links.import_registry', entity: 'SystemLink', entityId: OMS, after: { countries: out.countries, warehouses: out.warehouses, conflicts: out.conflicts.length } });
  });
  return out;
}
