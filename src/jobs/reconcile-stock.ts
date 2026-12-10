/**
 * The nightly «مطابقة المخزون» (02 §3.7): once a day, at `reconcile.at` of the owner's zone, in the same process as the link runner. Also on demand from its
 * screen. Safe to run twice: each run is its own row. The reference costs of every tied product are sent again with it, so a figure that drifted is mended.
 */
import type { PrismaClient } from '@prisma/client';
import { pushReferenceCosts } from '../core/links/push/reference-costs';
import { dayIn } from '../core/rates/rates';
import { getSetting } from '../core/settings/settings';
import { reconcileStock } from '../core/stock/reconcile';

let lastDay = '';

const clock = (zone: string, now: Date) => new Intl.DateTimeFormat('en-GB', { timeZone: zone, hour: '2-digit', minute: '2-digit', hour12: false }).format(now);

/** Runs the pass when its time of day has come and today's has not run yet in this process. Returns true when it ran. */
export async function reconcileOncePerDay(db: PrismaClient, now = new Date()): Promise<boolean> {
  const zone = await getSetting(db, 'timezone');
  const today = dayIn(zone, now);
  if (today === lastDay || clock(zone, now) < (await getSetting(db, 'reconcile.at'))) return false;
  lastDay = today;
  const r = await reconcileStock(db, { now });
  if (r.status === 'OFF') return false;
  const linked = (await db.productLink.findMany({ select: { itemId: true }, distinct: ['itemId'] })).map((l) => l.itemId);
  await db.$transaction((tx) => pushReferenceCosts(tx, linked));
  return true;
}

export const _resetForTests = () => {
  lastDay = '';
};
