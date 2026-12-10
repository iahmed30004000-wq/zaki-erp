/**
 * The nightly pass of the expense shares (02 §5.6): the current month is derived again from its expenses, the links as they are now and the
 * month's orders and sales, so a late delivered order or a changed link is in by the morning. Runs in the same process as the link runner, once
 * per day (the owner's zone), and is safe to run twice.
 */
import type { PrismaClient } from '@prisma/client';
import { rebuildCurrentMonth } from '../core/expenses/expenses';
import { todayOf } from '../core/rates/rates';

let lastDay = '';

/** Runs the pass if today's has not run yet in this process. Returns true when it ran. */
export async function rebuildOncePerDay(client: PrismaClient, now = new Date()): Promise<boolean> {
  const today = await todayOf(client, now);
  if (today === lastDay) return false;
  await rebuildCurrentMonth(client, now);
  lastDay = today;
  return true;
}

export const _resetForTests = () => {
  lastDay = '';
};
