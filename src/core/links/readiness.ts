/**
 * «جاهزية الربط» — how far each country is from being switched on (03 S35 «Entry conditions», 05 §7), read from what this
 * system already holds. READ-ONLY: nothing here switches anything; the switch itself stays in the order system, after the
 * owner's written «يلا». No customer data: stores, products, wallets, warehouses and counts only.
 */
import type { Prisma, PrismaClient } from '@prisma/client';
import { unlinkedCountByStore } from '../items/auto-link';
import { dayIn } from '../rates/rates';
import { OMS } from './contract';
import { linkCards, type LinkHealth } from './state';
import { getSetting } from '../settings/settings';

type Client = PrismaClient | Prisma.TransactionClient;

export interface Check {
  id: 'link' | 'stores' | 'products' | 'wallets' | 'recon' | 'owner';
  ok: boolean;
  title: string;
  line: string;
  href: string | null;
  action: string | null;
}

export interface CountryFacts {
  link: { health: LinkHealth; standIn: boolean } | null;
  stores: { name: string; hasWarehouse: boolean; hasWallet: boolean }[];
  /** null = the order system's product list has not arrived yet. */
  unlinked: number | null;
  wallets: number;
  /** Active warehouses of the country. */
  warehouses: number;
  cleanDays: number;
  neededDays: number;
}

const names = (xs: string[]) => (xs.length <= 3 ? xs.join('، ') : `${xs.slice(0, 3).join('، ')} و${xs.length - 3} غيرهم`);

/** The lines of one country, in the order they are done. Pure: a test pins every sentence. */
export function checksFor(f: CountryFacts): Check[] {
  const linkOk = !!f.link && f.link.health === 'OK' && !f.link.standIn;
  const noWh = f.stores.filter((s) => !s.hasWarehouse).map((s) => s.name);
  const noWallet = f.stores.filter((s) => !s.hasWallet).map((s) => s.name);
  return [
    {
      id: 'link',
      ok: linkOk,
      title: 'الربط مع نظام الطلبات شغّال',
      line: linkOk
        ? 'العدّادات والأحداث عم توصل.'
        : !f.link || f.link.health === 'OFF'
          ? 'الربط مطفي أو مش مربوط: بدون ما يشتغل ما في شي ينقاس.'
          : f.link.standIn
            ? 'عم يحكي مع عيّنة تجريبية، مش نظام الطلبات الحقيقي.'
            : 'الربط مقطوع هلق.',
      href: '/links',
      action: linkOk ? null : 'افتح «الأنظمة»',
    },
    {
      id: 'stores',
      ok: f.stores.length > 0 && noWh.length === 0,
      title: 'كل متجر إلو مخزن',
      line:
        f.stores.length === 0
          ? 'ما وصل ولا متجر لهالبلد من نظام الطلبات لسا.'
          : noWh.length === 0
            ? `${f.stores.length} متجر، كلهن مربوطين بمخزن.`
            : `${noWh.length} من ${f.stores.length} بلا مخزن: ${names(noWh)}.`,
      href: '/general/links',
      action: f.stores.length > 0 && noWh.length > 0 ? 'اربطهن بمخزن' : null,
    },
    {
      id: 'products',
      ok: f.unlinked === 0,
      title: 'كل منتج مربوط بصنف',
      line:
        f.unlinked === null
          ? 'قائمة المنتجات ما وصلت من نظام الطلبات لسا.'
          : f.unlinked === 0
            ? 'ولا منتج بلا ربط.'
            : `${f.unlinked} منتج بلا ربط — بدون ربط ما بينحجز من المخزن.`,
      href: '/stock/unlinked',
      action: f.unlinked ? 'اربطهن' : null,
    },
    {
      id: 'wallets',
      ok: f.wallets > 0 && f.stores.length > 0 && noWallet.length === 0,
      title: 'المحافظ معمولة ومربوطة بالمتاجر',
      line:
        f.wallets === 0
          ? 'ما في ولا محفظة لهالبلد.'
          : f.stores.length === 0
            ? `${f.wallets} محفظة، وما في متاجر لسا.`
            : noWallet.length === 0
              ? `${f.wallets} محفظة، وكل متجر إلو محفظة.`
              : `${noWallet.length} متجر بلا محفظة: ${names(noWallet)}.`,
      href: '/money/wallets',
      action: f.wallets === 0 || noWallet.length > 0 ? 'افتح «المحافظ»' : null,
    },
    {
      id: 'recon',
      ok: f.warehouses > 0 && f.cleanDays >= f.neededDays,
      title: `مطابقة المخزون نضيفة ${f.neededDays} يوم ورا بعض`,
      line:
        f.warehouses === 0
          ? 'ما في مخزن لهالبلد، فما في شي ينطابق.'
          : f.cleanDays >= f.neededDays
            ? `نضيفة ${f.cleanDays} يوم.`
            : `نضيفة ${f.cleanDays} من ${f.neededDays} يوم.`,
      href: '/stock/reconcile',
      action: f.warehouses > 0 && f.cleanDays < f.neededDays ? 'افتح «مطابقة المخزون»' : null,
    },
    {
      id: 'owner',
      ok: false,
      title: 'كلمة المالك «يلا»',
      line: 'آخر خطوة، بإيد المالك: بعد ما يخضرّ كل شي فوق، بيكتب «يلا» وبيتشغّل الربط من نظام الطلبات بيوم بيختاره.',
      href: null,
      action: null,
    },
  ];
}

/** Ready for the owner's word: every line but his own is green. */
export const readyForOwner = (checks: Check[]) => checks.filter((c) => c.id !== 'owner').every((c) => c.ok);

/**
 * Consecutive clean days, newest first, for the warehouses of one country. `day` is the business day (the system's
 * `timezone`, the same day the nightly job keys on); `diffWarehouses` are the warehouses of the run's OPEN differences
 * (a difference closed with a written reason no longer counts, 05 §7.2). A day counts when its last run that reached the
 * counter left no open difference in those warehouses; a failed run proves nothing either way, so it is skipped, and a day
 * with only failed runs, or none, ends the streak. Today counts once it has such a run.
 */
export function cleanStreak(
  runs: { day: string; status: string; diffWarehouses: string[] }[],
  warehouses: ReadonlySet<string>,
  today: string
): number {
  const lastOfDay = new Map<string, { status: string; diffWarehouses: string[] }>();
  for (const r of runs) if (r.status !== 'FAILED') lastOfDay.set(r.day, r); // oldest first: the last one of a day wins
  const dayBefore = (d: string) => new Date(Date.parse(`${d}T00:00:00Z`) - 86_400_000).toISOString().slice(0, 10);
  let day = lastOfDay.has(today) ? today : dayBefore(today);
  let n = 0;
  for (;;) {
    const r = lastOfDay.get(day);
    if (!r || r.diffWarehouses.some((w) => warehouses.has(w))) return n;
    n++;
    day = dayBefore(day);
  }
}

export interface CountryReadiness {
  id: string;
  name: string;
  checks: Check[];
  ready: boolean;
}

export async function readiness(client: Client, now: Date = new Date()): Promise<CountryReadiness[]> {
  const [neededDays, zone] = await Promise.all([getSetting(client, 'links.goLiveCleanDays'), getSetting(client, 'timezone')]);
  const since = new Date(now.getTime() - (neededDays + 2) * 86_400_000);
  const [countries, cards, stores, whLinks, walletLinks, wallets, runs, unlinked] = await Promise.all([
    client.country.findMany({ where: { isActive: true }, orderBy: { name: 'asc' }, include: { warehouses: { where: { isActive: true }, select: { id: true } } } }),
    linkCards(client, now),
    client.storeMirror.findMany({ where: { source: OMS, goneAt: null, isTest: false, isSample: false }, select: { id: true, name: true, countryId: true } }),
    // only an active warehouse of the store's own country counts
    client.storeWarehouseLink.findMany({ where: { warehouse: { isActive: true } }, select: { storeId: true, warehouse: { select: { countryId: true } } } }),
    client.walletStoreLink.findMany({ where: { wallet: { isActive: true } }, select: { storeId: true } }),
    client.wallet.groupBy({ by: ['countryId'], where: { isActive: true }, _count: { _all: true } }),
    client.reconRun.findMany({ where: { at: { gte: since } }, orderBy: { at: 'asc' }, include: { rows: { where: { closedAt: null }, select: { warehouseId: true } } } }),
    unlinkedCountByStore(client),
  ]);
  const oms = cards.find((c) => c.code === OMS);
  const link = oms ? { health: oms.health, standIn: oms.standIn } : null;
  const withWh = new Set(whLinks.map((l) => `${l.storeId}|${l.warehouse.countryId}`));
  const withWallet = new Set(walletLinks.map((l) => l.storeId));
  const walletCount = new Map(wallets.map((w) => [w.countryId, w._count._all]));
  const runDays = runs.map((r) => ({ day: dayIn(zone, r.at), status: r.status, diffWarehouses: r.rows.map((x) => x.warehouseId) }));
  const today = dayIn(zone, now);
  return countries.map((c) => {
    const mine = stores.filter((s) => s.countryId === c.id);
    const checks = checksFor({
      link,
      stores: mine.map((s) => ({ name: s.name, hasWarehouse: withWh.has(`${s.id}|${c.id}`), hasWallet: withWallet.has(s.id) })),
      unlinked: unlinked === null ? null : mine.reduce((n, s) => n + (unlinked.get(s.id) ?? 0), 0),
      wallets: walletCount.get(c.id) ?? 0,
      warehouses: c.warehouses.length,
      cleanDays: cleanStreak(runDays, new Set(c.warehouses.map((w) => w.id)), today),
      neededDays,
    });
    return { id: c.id, name: c.name, checks, ready: readyForOwner(checks) };
  });
}
