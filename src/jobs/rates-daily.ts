/**
 * The daily fetch of exchange rates (OPEN-MAP 12): until now the first person to open «أسعار الصرف» started it. The runner now asks on every wake; `refreshRates` keeps its own 24-hour gate
 * (`rates.attemptedAt`), so this is a single cheap read most of the time. No source link written = nothing happens. A failure is saved as the screen's «آخر محاولة» and never stops the runner.
 */
import type { PrismaClient } from '@prisma/client';
import { type RefreshResult, refreshRates } from '../core/rates/refresh-job';

export async function ratesOncePerDay(db: PrismaClient, opts: { now?: Date; fetcher?: typeof fetch } = {}): Promise<RefreshResult> {
  return refreshRates(db, { userId: null, ...opts });
}
