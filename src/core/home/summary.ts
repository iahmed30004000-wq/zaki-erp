import type { Prisma, PrismaClient } from '@prisma/client';
import { OMS } from '../links/contract';
import { linkCards, type LinkHealth } from '../links/state';
import { sinceWords } from '../links/words';
import { mayDecide } from '../proposals/execute';

type Client = PrismaClient | Prisma.TransactionClient;

/**
 * THE HOME'S TWO NEW CARDS — what the owner looks at first.
 *  • «الربط مع نظام الطلبات»: one word for its state and one line for what it means. Read-only: the switch stays on «الأنظمة».
 *  • «ناطر قرارك»: what waits for THIS person's decision — only what they may decide (not their own requests, not a sheet
 *    they counted, not a proposal kind their keys don't cover), a line per kind.
 * The words are pure functions, so a test pins them; the counts are a few `count` queries.
 */

export interface LinkSummary {
  tone: 'ok' | 'warn' | 'bad' | 'off';
  word: string;
  line: string;
}

export interface LinkFacts {
  health: LinkHealth;
  enabled: boolean;
  standIn: boolean;
  /** The address and the key are both saved. */
  ready: boolean;
  failingSince: Date | null;
  lastSuccessAt: Date | null;
  waitingIn: number;
  waitingOut: number;
}

export function linkSummary(card: LinkFacts | null, now: Date): LinkSummary {
  if (!card || (!card.ready && card.health === 'OFF')) {
    return { tone: 'off', word: 'مش مربوط', line: 'نظام الطلبات مش مربوط لسا: العنوان والمفتاح بينحطّوا من «الأنظمة».' };
  }
  if (card.health === 'OFF') {
    return { tone: 'off', word: 'جاهز ومطفي', line: 'العنوان والمفتاح محطوطين، والربط مطفي لحد ما ينشغّل من «الأنظمة».' };
  }
  const waiting = card.waitingIn + card.waitingOut;
  if (card.health === 'OK') {
    if (card.standIn) return { tone: 'warn', word: 'عيّنة تجريبية', line: 'عم يحكي مع عيّنة تجريبية، مش مع نظام الطلبات الحقيقي.' };
    const last = card.lastSuccessAt ? `آخر وصول ${sinceWords(now.getTime() - card.lastSuccessAt.getTime())}` : 'ما وصل شي لسا';
    return { tone: 'ok', word: 'شغّال', line: waiting > 0 ? `${last} · ${waiting} حدث بالدور` : last };
  }
  const since = card.failingSince ? sinceWords(now.getTime() - card.failingSince.getTime()) : '';
  return {
    tone: card.health === 'RED' ? 'bad' : 'warn',
    word: `مقطوع ${since}`.trim(),
    line: waiting > 0 ? `${waiting} حدث ناطر، وبينجابوا كلهم لما يرجع بلا ما يضيع شي.` : 'الأحداث بتستنى وبتنجاب كلها لما يرجع.',
  };
}

export interface WaitingLine {
  id: 'proposals' | 'damage' | 'counts';
  label: string;
  count: number;
  href: string;
}

/** A line per kind this person may decide and that has something waiting; nothing when nothing waits. */
export function waitingLines(c: { proposals: number | null; damage: number | null; counts: number | null }): WaitingLine[] {
  const out: WaitingLine[] = [];
  if (c.proposals) out.push({ id: 'proposals', label: 'بصندوق الموافقات', count: c.proposals, href: '/ai/inbox' });
  if (c.damage) out.push({ id: 'damage', label: 'طلبات إتلاف', count: c.damage, href: '/stock/damage' });
  // The counts screen opens on «مفتوحة» for whoever also counts: go straight to the submitted ones.
  if (c.counts) out.push({ id: 'counts', label: 'أوراق جرد مقدَّمة', count: c.counts, href: '/stock/counts?status=SUBMITTED' });
  return out;
}

/** The OMS link's facts for the card (null when this ERP has no such row). */
export async function omsLinkSummary(client: Client, now: Date = new Date()): Promise<LinkSummary> {
  const c = (await linkCards(client, now)).find((l) => l.code === OMS);
  return linkSummary(
    c
      ? {
          health: c.health,
          enabled: c.enabled,
          standIn: c.standIn,
          ready: c.url.isSet && c.key.isSet,
          failingSince: c.failingSince,
          lastSuccessAt: c.lastSuccessAt,
          waitingIn: c.waitingIn,
          waitingOut: c.waitingOut,
        }
      : null,
    now
  );
}

/** What waits for THIS person's decision — counted only for the keys they hold, and only what they may decide. */
export async function waitingFor(client: Client, me: { id: string; permissions: ReadonlySet<string> }): Promise<WaitingLine[]> {
  const has = (k: string) => me.permissions.has(k);
  const [byKind, damage, counts] = await Promise.all([
    has('proposals.decide') ? client.proposal.groupBy({ by: ['kind'], where: { status: 'PENDING' }, _count: { _all: true } }) : Promise.resolve(null),
    has('damage.approve') ? client.damageOrder.count({ where: { status: 'PENDING', requestedById: { not: me.id } } }) : Promise.resolve(null),
    has('counts.approve') ? client.countSheet.count({ where: { status: 'SUBMITTED', NOT: { writerIds: { has: me.id } } } }) : Promise.resolve(null),
  ]);
  const proposals = byKind ? byKind.filter((g) => mayDecide(me, g.kind)).reduce((n, g) => n + g._count._all, 0) : null;
  return waitingLines({ proposals, damage, counts });
}

/**
 * The home's alerts (the books did not close, stock differs, totals left lines out) are ONE card, not a card each (owner, 28/12).
 * Its title: the alert's own when there is one, a count when there are more.
 */
export const alertsTitle = (titles: string[]): string =>
  titles.length === 1 ? titles[0] : titles.length === 2 ? 'في شغلتين بدهن انتباهك' : `في ${titles.length} شغلات بدها انتباهك`;

export interface AlertPart {
  id: string;
  title: string;
  tone: 'bad' | 'warn';
  href?: string;
  action?: string;
}

/**
 * The one alerts card from its parts: red when any part is red; one part → its own title and button on the card; several → a
 * count for a title and a part each with its own button. null = no card.
 */
export function homeAlerts(parts: AlertPart[]): { title: string; tone: 'bad' | 'warn'; href?: string; action?: string; parts: AlertPart[] } | null {
  if (parts.length === 0) return null;
  const tone = parts.some((p) => p.tone === 'bad') ? 'bad' : 'warn';
  if (parts.length === 1) return { title: parts[0].title, tone, href: parts[0].href, action: parts[0].action, parts: [] };
  return { title: alertsTitle(parts.map((p) => p.title)), tone, parts };
}

/**
 * With the alerts card on screen, the welcome card («ابدأ») steps aside so the home stays within five cards
 * (`LIMITS.cardsPerScreen`): the alert is what matters that day, and «ترتيبي» is always in the menu.
 */
export function homeCards<T extends { id: string }>(cards: T[], hasAlerts: boolean): T[] {
  return hasAlerts ? cards.filter((c) => c.id !== 'start') : cards;
}
