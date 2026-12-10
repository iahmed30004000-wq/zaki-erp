/**
 * The night's two jobs (02 §7): `capital-snapshot` keeps the capital of the day, then `ledger-integrity` proves the books close. Once a day, after
 * `capital.snapshotAt` of the owner's zone, in the same process as the link runner. Safe to run twice: the day's snapshot is written once.
 */
import type { PrismaClient } from '@prisma/client';
import { runIntegrity, takeSnapshot } from '../core/capital/snapshot';
import { dayIn } from '../core/rates/rates';
import { getSetting } from '../core/settings/settings';

let lastDay = '';

const clock = (zone: string, now: Date) => new Intl.DateTimeFormat('en-GB', { timeZone: zone, hour: '2-digit', minute: '2-digit', hour12: false }).format(now);

export async function capitalOncePerDay(db: PrismaClient, now = new Date()): Promise<boolean> {
  const zone = await getSetting(db, 'timezone');
  const today = dayIn(zone, now);
  if (today === lastDay || clock(zone, now) < (await getSetting(db, 'capital.snapshotAt'))) return false;
  await takeSnapshot(db, today);
  await runIntegrity(db, today);
  lastDay = today;
  return true;
}

export const _resetForTests = () => {
  lastDay = '';
};
