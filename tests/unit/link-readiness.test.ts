import { describe, expect, it } from 'vitest';
import { checksFor, cleanStreak, readyForOwner, watchOf, type CountryFacts, type WatchFacts } from '@/core/links/readiness';
import { NAV_ITEMS } from '@/core/layout/registry';

const facts = (o: Partial<CountryFacts> = {}): CountryFacts => ({
  link: { health: 'OK', standIn: false },
  stores: [{ name: 'صحة بلس', hasWarehouse: true, hasWallet: true }],
  unlinked: 0,
  wallets: 2,
  warehouses: 1,
  cleanDays: 7,
  neededDays: 7,
  watch: null,
  erpDiffs: null,
  ...o,
});
const line = (f: CountryFacts, id: string) => checksFor(f).find((c) => c.id === id)!;

describe('«جاهزية الربط»: the lines of a country', () => {
  it('all green but the owner’s own word: ready for him, and his line is never ticked here', () => {
    const c = checksFor(facts());
    expect(c.map((x) => x.id)).toEqual(['link', 'stores', 'products', 'wallets', 'recon', 'owner']);
    expect(c.filter((x) => x.id !== 'owner').every((x) => x.ok)).toBe(true);
    expect(line(facts(), 'owner').ok).toBe(false);
    expect(readyForOwner(c)).toBe(true);
  });

  it('the link off, down, or on the stand-in is never green', () => {
    expect(line(facts({ link: null }), 'link').ok).toBe(false);
    expect(line(facts({ link: { health: 'OFF', standIn: false } }), 'link').ok).toBe(false);
    expect(line(facts({ link: { health: 'RED', standIn: false } }), 'link').line).toBe('الربط مقطوع هلق.');
    expect(line(facts({ link: { health: 'OK', standIn: true } }), 'link').ok).toBe(false);
  });

  it('a store without a warehouse is named; a country with no store is not green', () => {
    const s = line(facts({ stores: [{ name: 'أ', hasWarehouse: true, hasWallet: true }, { name: 'ب', hasWarehouse: false, hasWallet: true }] }), 'stores');
    expect(s).toMatchObject({ ok: false, line: '1 من 2 بلا مخزن: ب.', action: 'اربطهن بمخزن' });
    expect(line(facts({ stores: [] }), 'stores').ok).toBe(false);
  });

  it('long lists of names are cut after three', () => {
    const many = ['أ', 'ب', 'ج', 'د', 'ه'].map((name) => ({ name, hasWarehouse: false, hasWallet: true }));
    expect(line(facts({ stores: many }), 'stores').line).toBe('5 من 5 بلا مخزن: أ، ب، ج و2 غيرهم.');
  });

  it('no product list yet is not «nothing unlinked»', () => {
    expect(line(facts({ unlinked: null }), 'products')).toMatchObject({ ok: false, line: 'قائمة المنتجات ما وصلت من نظام الطلبات لسا.' });
    expect(line(facts({ unlinked: 3 }), 'products').ok).toBe(false);
  });

  it('wallets: none, or a store without one, is not green', () => {
    expect(line(facts({ wallets: 0 }), 'wallets').ok).toBe(false);
    expect(line(facts({ stores: [{ name: 'أ', hasWarehouse: true, hasWallet: false }] }), 'wallets').line).toBe('1 متجر بلا محفظة: أ.');
  });

  it('the clean days come from the setting, not a constant', () => {
    expect(line(facts({ cleanDays: 4, neededDays: 7 }), 'recon')).toMatchObject({ ok: false, line: 'نضيفة 4 من 7 يوم.' });
    expect(line(facts({ cleanDays: 3, neededDays: 3 }), 'recon')).toMatchObject({ ok: true, title: 'مطابقة المخزون نضيفة 3 يوم ورا بعض' });
  });

  it('a country with no warehouse is never «clean»', () => {
    expect(line(facts({ warehouses: 0, cleanDays: 9 }), 'recon')).toMatchObject({ ok: false, line: 'ما في مخزن لهالبلد، فما في شي ينطابق.', action: null });
  });

  it('with the order system’s own comparison, its days count and not the nights here', () => {
    const w = (o: Partial<WatchFacts> = {}): WatchFacts => ({ mode: 'SHADOW', checked: true, stale: false, wrong: 0, days: 7, ...o });
    const recon = (watch: WatchFacts, o: Partial<CountryFacts> = {}) => line(facts({ watch, cleanDays: 0, ...o }), 'recon');
    expect(recon(w())).toMatchObject({ ok: true, line: 'صفر فروقات من 7 يوم.', action: null });
    expect(recon(w({ days: 2 }))).toMatchObject({ ok: false, line: 'صفر فروقات لهلق: 2 من 7 يوم.', action: null });
    expect(recon(w({ wrong: 3, days: 0 }))).toMatchObject({ ok: false, line: 'في 3 فرق بين العدّاد والرفوف بنظام الطلبات. العدّ بيبدا من جديد لما ينحلّ.' });
    expect(recon(w({ stale: true }))).toMatchObject({ ok: false, line: 'آخر مقارنة بنظام الطلبات أقدم من يوم، فما منقدر نعدّ عليها.' });
    expect(recon(w({ checked: false, days: 0 }))).toMatchObject({ ok: false, line: 'المراقبة شغّالة، وأول مقارنة لسا ما وصلت.' });
    // nothing is being compared for this country: clean nights here prove nothing
    expect(recon(w({ mode: 'OFF', checked: false, days: 0 }), { cleanDays: 9 })).toMatchObject({ ok: false, line: 'المراقبة مطفية لهالبلد بنظام الطلبات، فما في أيام تنعدّ لسا.' });
    // the goods are in our books: our own last comparison has a say too
    expect(recon(w(), { erpDiffs: 2 })).toMatchObject({ ok: false, line: 'نظام الطلبات بلا فروقات، بس في 2 فرق مفتوح بـ«الموجود» بين دفاترنا وعدّاده.', action: 'افتح «مطابقة المخزون»' });
    expect(recon(w(), { erpDiffs: 0 }).ok).toBe(true);
    expect(recon(w(), { warehouses: 0 }).ok).toBe(false);
  });

  it('reads the order system’s entry of a country: whole days up to its last comparison', () => {
    const now = new Date('2027-01-09T12:00:00Z');
    const entry = (o: object = {}) => ({ stock_watch: [{ country_id: 'c', mode: 'SHADOW', checked_at: '2027-01-09T11:00:00Z', clean_since: '2027-01-02T11:00:00Z', differences: 0, problems: 0, ...o }] });
    expect(watchOf(entry(), 'c', now)).toEqual({ mode: 'SHADOW', checked: true, stale: false, wrong: 0, days: 7 });
    expect(watchOf(entry({ clean_since: '2027-01-02T11:00:01Z' }), 'c', now)?.days).toBe(6);
    expect(watchOf(entry({ clean_since: null, differences: 1, problems: 2 }), 'c', now)).toMatchObject({ wrong: 3, days: 0 });
    expect(watchOf(entry({ checked_at: '2027-01-08T11:59:59Z' }), 'c', now)?.stale).toBe(true);
    expect(watchOf(entry({ checked_at: null, clean_since: null }), 'c', now)).toMatchObject({ checked: false, days: 0 });
    expect(watchOf(entry({ mode: 'OFF' }), 'c', now)).toMatchObject({ mode: 'OFF', checked: false });
    expect(watchOf(entry(), 'another', now)?.mode).toBe('OFF'); // it sends the list, and this country is not in it
    for (const old of [undefined, null, {}, { products: [] }]) expect(watchOf(old, 'c', now)).toBeNull();
  });

  it('every fixing screen is in the menu', () => {
    const hrefs = new Set(NAV_ITEMS.map((n) => n.href));
    for (const c of checksFor(facts())) if (c.href) expect(hrefs.has(c.href), c.href).toBe(true);
    expect(hrefs.has('/links/status')).toBe(true);
  });
});

describe('the clean streak of «مطابقة المخزون»', () => {
  const mine = new Set(['w1']);
  const run = (day: string, status = 'CLEAN', diffWarehouses: string[] = []) => ({ day, status, diffWarehouses });

  it('counts back from today while each day’s last run is clean for this country', () => {
    const runs = [run('2026-12-25'), run('2026-12-26'), run('2026-12-27'), run('2026-12-28')];
    expect(cleanStreak(runs, mine, '2026-12-28')).toBe(4);
  });
  it('today without a run yet starts from yesterday', () => {
    expect(cleanStreak([run('2026-12-26'), run('2026-12-27')], mine, '2026-12-28')).toBe(2);
  });
  it('a missing day, a day of failed runs only, or a difference in this country ends it; a difference elsewhere does not', () => {
    expect(cleanStreak([run('2026-12-25'), run('2026-12-27')], mine, '2026-12-27')).toBe(1);
    // today has only a failed run: it is not counted yet, and yesterday still is
    expect(cleanStreak([run('2026-12-26'), run('2026-12-27', 'FAILED')], mine, '2026-12-27')).toBe(1);
    expect(cleanStreak([run('2026-12-25'), run('2026-12-26', 'FAILED'), run('2026-12-27')], mine, '2026-12-27')).toBe(1);
    expect(cleanStreak([run('2026-12-26'), run('2026-12-27', 'DIFFS', ['w1'])], mine, '2026-12-27')).toBe(0);
    expect(cleanStreak([run('2026-12-26'), run('2026-12-27', 'DIFFS', ['w9'])], mine, '2026-12-27')).toBe(2);
  });
  it('the last run of a day decides it, but a failed one after a clean one proves nothing', () => {
    expect(cleanStreak([run('2026-12-27', 'DIFFS', ['w1']), run('2026-12-27')], mine, '2026-12-27')).toBe(1);
    expect(cleanStreak([run('2026-12-27'), run('2026-12-27', 'FAILED')], mine, '2026-12-27')).toBe(1);
  });
});
