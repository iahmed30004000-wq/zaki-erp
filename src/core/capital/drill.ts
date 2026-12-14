/** «كل صف بيفتح صفوفه» (04-ui §capital): the wallets, the goods by warehouse and product, or the receivables behind one row of the capital figure. */
import type { Prisma, PrismaClient } from '@prisma/client';
import { type Dec, D, ZERO, fixed } from '../money/decimal';
import { type UnratedNote, noteOf, unratedOf } from '../ledger/unrated';
import { dayToDate, rateFor, todayOf } from '../rates/rates';
import { type CapitalFilter, type RowKey, RECEIVABLE_ACCOUNTS, ROW_DEFS, senders } from './capital';

type Client = PrismaClient | Prisma.TransactionClient;

export interface DrillRow {
  id: string;
  title: string;
  note: string | null;
  amount: string;
  href: string | null;
}

const num = (v: Prisma.Decimal | null | undefined): Dec => (v ? D(v) : ZERO);

export async function drillOf(client: Client, key: RowKey, f: CapitalFilter, take: number, skip = 0): Promise<{ rows: DrillRow[]; more: boolean; needsRate: UnratedNote | null }> {
  const day = f.day ?? (await todayOf(client));
  const upTo = { entry: { occurredOn: { lte: dayToDate(day) } } };
  const def = ROW_DEFS.find((d) => d.key === key)!;
  let rows: (DrillRow & { sort: Dec })[] = [];
  let needsRate: UnratedNote | null = null;
  const left: { currencyCode: string; lines: number }[] = [];

  if (key === 'wallets') {
    if (f.warehouseId) return { rows: [], more: false, needsRate: null };
    const wallets = await client.wallet.findMany({ where: f.countryId ? { countryId: f.countryId } : {}, select: { id: true, name: true, currencyCode: true } });
    const g = await client.journalLine.groupBy({ by: ['walletId', 'currencyCode'], where: { account: 'WALLET', walletId: { in: wallets.map((w) => w.id) }, ...upTo }, _sum: { amount: true, amountBase: true }, _count: { _all: true, amountBase: true } });
    const name = new Map(wallets.map((w) => [w.id, w.name]));
    for (const r of g) {
      const own = num(r._sum.amount);
      const rate = (await rateFor(client, day, r.currencyCode))?.rate;
      const at = rate ? own.times(rate).toDecimalPlaces(6) : num(r._sum.amountBase);
      if (!rate && r._count._all > r._count.amountBase) left.push({ currencyCode: r.currencyCode, lines: r._count._all - r._count.amountBase });
      if (own.isZero() && at.isZero()) continue;
      rows.push({ id: r.walletId!, title: name.get(r.walletId!) ?? '—', note: `${fixed(own, 3)} ${r.currencyCode}`, amount: fixed(at, 3), href: `/money/wallets/${r.walletId}`, sort: at.abs() });
    }
  } else if (key === 'receivables') {
    if (f.warehouseId) return { rows: [], more: false, needsRate: null };
    const stores = new Map((await client.storeMirror.findMany({ select: { id: true, countryId: true } })).map((s) => [s.id, s.countryId]));
    const g = await client.journalLine.groupBy({ by: ['receivableId', 'currencyCode', 'countryId', 'storeId'], where: { account: { in: RECEIVABLE_ACCOUNTS }, receivableId: { not: null }, ...upTo }, _sum: { amount: true, amountBase: true }, _count: { _all: true, amountBase: true } });
    const recs = new Map((await client.receivable.findMany({ where: { id: { in: g.map((x) => x.receivableId!) } }, select: { id: true, number: true, debtorRef: true, status: true } })).map((r) => [r.id, r]));
    for (const r of g) {
      const country = r.countryId ?? (r.storeId ? stores.get(r.storeId) ?? null : null);
      if (f.countryId && country !== f.countryId) continue;
      const own = num(r._sum.amount);
      if (own.isZero()) continue;
      const rate = (await rateFor(client, day, r.currencyCode))?.rate;
      const at = rate ? own.times(rate).toDecimalPlaces(6) : num(r._sum.amountBase);
      if (!rate && r._count._all > r._count.amountBase) left.push({ currencyCode: r.currencyCode, lines: r._count._all - r._count.amountBase });
      const rec = recs.get(r.receivableId!);
      rows.push({ id: r.receivableId!, title: rec?.number ?? '—', note: `${fixed(own, 3)} ${r.currencyCode}`, amount: fixed(at, 3), href: '/money/receivables', sort: at.abs() });
    }
  } else {
    const warehouses = f.countryId && !f.warehouseId ? (await client.warehouse.findMany({ where: { countryId: f.countryId }, select: { id: true } })).map((w) => w.id) : null;
    const allowed = f.warehouseId ? [f.warehouseId] : warehouses;
    const stockWhere = { account: { in: def.accounts }, ...(allowed ? { OR: [{ warehouseId: { in: allowed } }, { warehouseId: null, transferId: { not: null } }] } : {}), ...upTo };
    needsRate = await unratedOf(client, stockWhere);
    const g = await client.journalLine.groupBy({
      by: ['warehouseId', 'itemId', 'transferId'],
      where: stockWhere,
      _sum: { amountBase: true },
    });
    const sender = await senders(client, g.map((x) => x.transferId));
    const numbers = new Map((await client.transfer.findMany({ where: { id: { in: [...sender.keys()] } }, select: { id: true, number: true } })).map((t) => [t.id, t.number]));
    const [wh, items] = await Promise.all([
      client.warehouse.findMany({ select: { id: true, name: true } }),
      client.item.findMany({ where: { id: { in: g.map((x) => x.itemId).filter((x): x is string => !!x) } }, select: { id: true, name: true } }),
    ]);
    const wName = new Map(wh.map((w) => [w.id, w.name]));
    const iName = new Map(items.map((i) => [i.id, i.name]));
    for (const r of g) {
      const v = num(r._sum.amountBase);
      if (v.isZero()) continue;
      const home = r.warehouseId ?? (r.transferId ? sender.get(r.transferId) ?? null : null);
      if (allowed && (!home || !allowed.includes(home))) continue;
      const road = !r.warehouseId && r.transferId ? ` · نقل ${numbers.get(r.transferId) ?? ''}` : '';
      rows.push({ id: `${r.warehouseId ?? r.transferId ?? '-'}:${r.itemId ?? '-'}`, title: r.itemId ? iName.get(r.itemId) ?? '—' : 'بلا صنف', note: `${home ? wName.get(home) ?? '' : ''}${road}`.trim() || null, amount: fixed(v, 3), href: null, sort: v.abs() });
    }
  }
  rows = rows.sort((a, b) => b.sort.comparedTo(a.sort));
  return { rows: rows.slice(skip, skip + take).map((r) => ({ id: r.id, title: r.title, note: r.note, amount: r.amount, href: r.href })), more: rows.length > skip + take, needsRate: needsRate ?? noteOf(left) };
}
