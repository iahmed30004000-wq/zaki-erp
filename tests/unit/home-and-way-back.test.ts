import { describe, expect, it } from 'vitest';
import { alertsTitle, homeAlerts, homeCards, linkSummary, waitingFor, waitingLines, type LinkFacts } from '@/core/home/summary';
import { parentLine } from '@/core/layout/more';
import { DASHBOARD_CARDS, NAV_ITEMS } from '@/core/layout/registry';
import { LIMITS } from '@/components/ui/limits';
import { DEFAULT_THEME, themeByKey } from '@/styles/themes';

const now = new Date('2026-12-28T10:00:00Z');
const ago = (min: number) => new Date(now.getTime() - min * 60_000);
const card = (o: Partial<LinkFacts> = {}): LinkFacts => ({
  health: 'OK',
  enabled: true,
  standIn: false,
  ready: true,
  failingSince: null,
  lastSuccessAt: ago(5),
  waitingIn: 0,
  waitingOut: 0,
  ...o,
});

describe('the home card «الربط مع نظام الطلبات»', () => {
  it('no link row, or no address and key: «مش مربوط», and where to link it', () => {
    expect(linkSummary(null, now)).toMatchObject({ tone: 'off', word: 'مش مربوط' });
    expect(linkSummary(card({ health: 'OFF', enabled: false, ready: false }), now).word).toBe('مش مربوط');
  });
  it('address and key saved but switched off (the owner’s choice for now): «جاهز ومطفي»', () => {
    expect(linkSummary(card({ health: 'OFF', enabled: false }), now)).toMatchObject({ tone: 'off', word: 'جاهز ومطفي' });
  });
  it('talking to the stand-in is never called «شغّال»', () => {
    expect(linkSummary(card({ standIn: true }), now)).toMatchObject({ tone: 'warn', word: 'عيّنة تجريبية' });
  });
  it('working: «شغّال» and when something last arrived; the queue only when there is one', () => {
    expect(linkSummary(card(), now)).toEqual({ tone: 'ok', word: 'شغّال', line: 'آخر وصول منذ 5 دقيقة' });
    expect(linkSummary(card({ waitingIn: 2, waitingOut: 1 }), now).line).toBe('آخر وصول منذ 5 دقيقة · 3 حدث بالدور');
    expect(linkSummary(card({ lastSuccessAt: null }), now).line).toBe('ما وصل شي لسا');
  });
  it('down: amber, then red; how long, and that nothing is lost', () => {
    const down = linkSummary(card({ health: 'DOWN', failingSince: ago(12) }), now);
    expect(down).toMatchObject({ tone: 'warn', word: 'مقطوع منذ 12 دقيقة' });
    const red = linkSummary(card({ health: 'RED', failingSince: ago(180), waitingIn: 7 }), now);
    expect(red.tone).toBe('bad');
    expect(red.line).toContain('7 حدث ناطر');
  });
});

describe('the home card «ناطر قرارك»', () => {
  it('a line per kind with something waiting; none for a key the person lacks (null) or for zero', () => {
    expect(waitingLines({ proposals: 3, damage: 0, counts: null }).map((w) => [w.id, w.count, w.href])).toEqual([['proposals', 3, '/ai/inbox']]);
    expect(waitingLines({ proposals: null, damage: 1, counts: 2 }).map((w) => w.href)).toEqual(['/stock/damage', '/stock/counts?status=SUBMITTED']);
    expect(waitingLines({ proposals: 0, damage: null, counts: 0 })).toEqual([]);
  });
  it('every line opens a screen that is in the menu', () => {
    const hrefs = new Set(NAV_ITEMS.map((n) => n.href));
    for (const w of waitingLines({ proposals: 1, damage: 1, counts: 1 })) expect(hrefs.has(w.href.split('?')[0]), w.href).toBe(true);
  });
  it('counts only what this person may decide, and asks nothing for a key they lack', async () => {
    const asked: string[] = [];
    const fake = {
      proposal: {
        groupBy: async () => (asked.push('proposal'), [{ kind: 'ADS_APPROVE', _count: { _all: 4 } }, { kind: 'NOT_A_KIND', _count: { _all: 9 } }]),
      },
      damageOrder: { count: async (q: { where: { requestedById: { not: string } } }) => (asked.push(`damage:${q.where.requestedById.not}`), 2) },
      countSheet: { count: async (q: { where: { NOT: { writerIds: { has: string } } } }) => (asked.push(`counts:${q.where.NOT.writerIds.has}`), 1) },
    } as unknown as Parameters<typeof waitingFor>[0];
    // proposals.decide without the kind's own key: the ads proposals are not hers to decide; an unknown kind never counts.
    const lines = await waitingFor(fake, { id: 'me', permissions: new Set(['proposals.decide', 'damage.approve']) });
    expect(lines.map((l) => [l.id, l.count])).toEqual([['damage', 2]]);
    expect(asked).toEqual(['proposal', 'damage:me']);
  });

  it('the home offers the blocks of the dashboard the owner chose (1/1), and no more than its limit', () => {
    expect(DASHBOARD_CARDS.map((c) => c.id)).toEqual(['start', 'capital', 'sales', 'expenses', 'profit', 'chart', 'types', 'links', 'waiting', 'moves']);
    expect(DASHBOARD_CARDS.length).toBeLessThanOrEqual(LIMITS.homeBlocks);
  });

  it('all the alerts are one card, and with it the welcome card steps aside: never more than the home’s limit', () => {
    const withAlerts = homeCards(DASHBOARD_CARDS, true);
    expect(withAlerts.map((c) => c.id)).not.toContain('start');
    expect(withAlerts.length + 1).toBeLessThanOrEqual(LIMITS.homeBlocks);
    expect(homeCards(DASHBOARD_CARDS, false)).toEqual(DASHBOARD_CARDS);
    // a layout without the welcome card is already small enough
    const noStart = DASHBOARD_CARDS.filter((c) => c.id !== 'start');
    expect(homeCards(noStart, true)).toEqual(noStart);
    expect(homeCards(noStart, true).length + 1).toBeLessThanOrEqual(LIMITS.homeBlocks);
  });

  it('the alerts card says the one alert, or how many there are', () => {
    expect(alertsTitle(['الدفاتر ما سكّرت'])).toBe('الدفاتر ما سكّرت');
    expect(alertsTitle(['أ', 'ب'])).toBe('في شغلتين بدهن انتباهك');
    expect(alertsTitle(['أ', 'ب', 'ج'])).toBe('في 3 شغلات بدها انتباهك');
  });

  it('the alerts card: none → no card; one → its own title and button; several → a part each; red wins over amber', () => {
    const ledger = { id: 'ledger', title: 'الدفاتر ما سكّرت', tone: 'bad' as const, href: '/money/ledger', action: 'افتح دفتر القيود' };
    const rates = { id: 'rates', title: 'في مبالغ ما انحسبت', tone: 'warn' as const };
    expect(homeAlerts([])).toBeNull();
    expect(homeAlerts([ledger])).toEqual({ title: 'الدفاتر ما سكّرت', tone: 'bad', href: '/money/ledger', action: 'افتح دفتر القيود', parts: [] });
    expect(homeAlerts([rates])).toMatchObject({ tone: 'warn', href: undefined, action: undefined, parts: [] });
    const two = homeAlerts([rates, ledger])!;
    expect(two).toMatchObject({ title: 'في شغلتين بدهن انتباهك', tone: 'bad', parts: [rates, ledger] });
    expect(two.href).toBeUndefined();
  });
});

describe('«رجوع إلى …» on an inner page', () => {
  it('an inner page goes back to its line', () => {
    expect(parentLine('/stock/items/abc', NAV_ITEMS)?.id).toBe('items');
    expect(parentLine('/stock/transfers/new', NAV_ITEMS)?.id).toBe('stock-transfers');
    expect(parentLine('/money/expenses/drafts', NAV_ITEMS)?.id).toBe('expenses');
    expect(parentLine('/money/wallets/w1', NAV_ITEMS)?.id).toBe('wallets');
  });
  it('none on a line’s own page, on home, on an analytics tab, or on a page no line holds', () => {
    expect(parentLine('/stock/items', NAV_ITEMS)).toBeNull();
    expect(parentLine('/links/tokens', NAV_ITEMS)).toBeNull();
    expect(parentLine('/', NAV_ITEMS)).toBeNull();
    expect(parentLine('/analytics/stock', NAV_ITEMS)).toBeNull();
    expect(parentLine('/nowhere/x', NAV_ITEMS)).toBeNull();
  });
  it('a line the person cannot see is never offered (the list is already filtered by permission)', () => {
    expect(parentLine('/stock/items/abc', NAV_ITEMS.filter((n) => n.id !== 'items'))).toBeNull();
  });
});

describe('the look', () => {
  it('a person who never chose a theme opens on «نظيف»: light pages, white cards', () => {
    expect(DEFAULT_THEME).toBe('clean');
    expect(themeByKey(DEFAULT_THEME).dark).toBe(false);
    expect(themeByKey(DEFAULT_THEME).vars.card).toBe('#FFFFFF');
  });
});
