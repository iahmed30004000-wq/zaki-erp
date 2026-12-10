/**
 * The daily read of the ad spend (02 §5.8): once a day, at `ads.pullAt` of the owner's zone (07:00 — after the order system's own 06:00 pull), in the same process as the
 * link runner. Safe to run twice: a day read again is the same row. Nothing it reads counts anywhere until the owner approves it.
 */
import type { PrismaClient } from '@prisma/client';
import { pullAdSpend } from '../core/ads/pull';
import { dayIn } from '../core/rates/rates';
import { getSetting } from '../core/settings/settings';

let lastDay = '';

const clock = (zone: string, now: Date) => new Intl.DateTimeFormat('en-GB', { timeZone: zone, hour: '2-digit', minute: '2-digit', hour12: false }).format(now);

export async function pullAdsOncePerDay(db: PrismaClient, now = new Date()): Promise<boolean> {
  const zone = await getSetting(db, 'timezone');
  const today = dayIn(zone, now);
  if (today === lastDay || clock(zone, now) < (await getSetting(db, 'ads.pullAt'))) return false;
  const r = await pullAdSpend(db, { now });
  if (r.status === 'OFF') return false;
  if (r.status === 'OK') lastDay = today;
  return r.status === 'OK';
}

export const _resetForTests = () => {
  lastDay = '';
};
