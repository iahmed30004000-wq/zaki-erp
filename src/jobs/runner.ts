/**
 * The background runner: one loop in the server process. Every `links.pullEverySeconds` it pulls the order system's events and delivers the ERP's outbox;
 * once an hour it re-reads the registry; once a day it fetches the exchange rates (when a source link is written) and derives the month's expense shares again. A poke from the other system (the signed hook) calls `pullNow` and does not wait for the clock.
 * A failing pass only logs: the link card shows why.
 */
import { db } from '@/core/db';
import { getSetting } from '@/core/settings/settings';
import { capitalOncePerDay } from './capital-nightly';
import { pullAdsOncePerDay } from './pull-ad-spend';
import { runLinkPass } from './pass';
import { rebuildOncePerDay } from './rebuild-allocations';
import { ratesOncePerDay } from './rates-daily';
import { reconcileOncePerDay } from './reconcile-stock';

const g = globalThis as unknown as { __erpRunner?: boolean };

const REGISTRY_EVERY_PASSES = 60;

export function startRunner(): void {
  if (g.__erpRunner) return;
  g.__erpRunner = true;
  let n = 0;
  const loop = async () => {
    let wait = 60;
    try {
      wait = Math.max(5, await getSetting(db, 'links.pullEverySeconds'));
      await runLinkPass(db, { withRegistry: n % REGISTRY_EVERY_PASSES === 0 });
      n++;
    } catch (e) {
      console.error('link pass failed:', e instanceof Error ? e.message : 'unknown');
    }
    try {
      await ratesOncePerDay(db);
    } catch (e) {
      console.error('exchange rates pass failed:', e instanceof Error ? e.message : 'unknown');
    }
    try {
      await rebuildOncePerDay(db);
    } catch (e) {
      console.error('expense shares pass failed:', e instanceof Error ? e.message : 'unknown');
    }
    try {
      await reconcileOncePerDay(db);
    } catch (e) {
      console.error('stock reconciliation failed:', e instanceof Error ? e.message : 'unknown');
    }
    try {
      await pullAdsOncePerDay(db);
    } catch (e) {
      console.error('ad spend pass failed:', e instanceof Error ? e.message : 'unknown');
    }
    try {
      await capitalOncePerDay(db);
    } catch (e) {
      console.error('capital night failed:', e instanceof Error ? e.message : 'unknown');
    }
    setTimeout(loop, wait * 1000).unref();
  };
  setTimeout(loop, 3000).unref();
}
