/**
 * THE PARTNERS' ARITHMETIC — pure, the same for the server, the settings card and the draw dialog.
 *
 * Ported from the order system's `src/lib/partner-statement-core.ts` (iahmed30004000-wq/zaki-ai-OSM @ 7cc5527): the rules are the owner's own
 * (13/11) and are kept word for word; the numbers are rewritten from floats to Decimal, as every figure in this repository is.
 *
 *   · a partner's ENTITLEMENT is his share of the real profit since the launch — `share% × max(0, profit)`, the whole split rounded once and
 *     leftover to the biggest share (`money/split.ts`), so the entitlements add up to the profit exactly;
 *   · his DRAWS are what he took out (an injection counts against them), in the base currency at the rate frozen when each was posted;
 *   · his BALANCE is the one minus the other; «مكسور عليه» is the balance below zero. EQUAL IS NOT BROKEN. It is shown, never a refusal.
 *
 * Nothing here reads a database or a clock. The real profit comes IN (S16 computes it); until then it is null and the entitlement shows «—».
 */
import { type Dec, D, Decimal, ZERO, fixed, sum } from '../money/decimal';
import { split } from '../money/split';

/** The shares of the ACTIVE partners add up to exactly this many percent. */
export const SHARE_TOTAL = D('100');
export const MAX_PARTNERS = 20;
const NAME_MIN = 2;
const NAME_MAX = 60;

export interface ShareRow {
  name: string;
  /** What a box or a request held: judged here, never trusted. */
  sharePercent: unknown;
  isActive: boolean;
}

export interface SharesRefusal {
  code: 'NO_PARTNERS' | 'TOO_MANY' | 'NAME_REQUIRED' | 'NAME_TOO_LONG' | 'NAME_TWICE' | 'SHARE_INVALID' | 'NO_ACTIVE' | 'SHARES_NOT_100';
  error: string;
}

/** A name compared the way a person would: spaces collapsed, case ignored. */
export const nameKey = (name: string) => name.trim().replace(/\s+/g, ' ').toLowerCase();

/**
 * A share as a decimal, or null when it is not a number in (0, 100] with at most two decimals. A string is read only when it is written the
 * way a plain decimal is — «15», «33.33», «.5» — never «0x10», «1e1» or «2,5»: the box holds characters, and the characters are judged, not repaired.
 */
export function shareValue(value: unknown): Dec | null {
  let text: string;
  if (typeof value === 'string') text = value.trim();
  else if (Decimal.isDecimal(value)) text = String(value);
  else return null;
  if (!/^(\d+(\.\d{1,2})?|\.\d{1,2})$/.test(text)) return null;
  const v = D(text.startsWith('.') ? `0${text}` : text);
  return v.greaterThan(ZERO) && v.lessThanOrEqualTo(SHARE_TOTAL) ? v : null;
}

/** The ACTIVE shares added up, as a percent — what the card prints live. Rows that are not shares count nothing. */
export function activeSharesTotal(rows: readonly ShareRow[]): Dec {
  return sum(rows.filter((r) => r.isActive).map((r) => shareValue(r.sharePercent) ?? ZERO));
}

/** MAY THIS LIST OF PARTNERS BE SAVED? Null when it may; otherwise the refusal in the words the card prints and the service answers with. */
export function sharesProblem(rows: readonly ShareRow[]): SharesRefusal | null {
  if (rows.length === 0) return { code: 'NO_PARTNERS', error: 'أضف شريك واحد على الأقل.' };
  if (rows.length > MAX_PARTNERS) return { code: 'TOO_MANY', error: `أكتر من ${MAX_PARTNERS} شريك — هاد كتير.` };
  const seen = new Set<string>();
  for (const r of rows) {
    const name = typeof r.name === 'string' ? r.name.trim() : '';
    if ([...name].length < NAME_MIN) return { code: 'NAME_REQUIRED', error: 'اكتب اسم كل شريك (حرفين على الأقل).' };
    if ([...name].length > NAME_MAX) return { code: 'NAME_TOO_LONG', error: `اسم الشريك طويل — ${NAME_MAX} حرف على الأكتر.` };
    const key = nameKey(name);
    if (seen.has(key)) return { code: 'NAME_TWICE', error: `في اسمين متشابهين: «${name}». غيّر واحد منهم.` };
    seen.add(key);
    if (shareValue(r.sharePercent) === null) {
      return { code: 'SHARE_INVALID', error: `نسبة «${name}» لازم تكون رقم أكبر من صفر وما تزيد عن ${SHARE_TOTAL.toString()}، وبخانتين عشريتين على الأكتر.` };
    }
  }
  if (!rows.some((r) => r.isActive)) return { code: 'NO_ACTIVE', error: 'لازم يضل شريك شغّال واحد على الأقل.' };
  const total = activeSharesTotal(rows);
  if (!total.equals(SHARE_TOTAL)) return { code: 'SHARES_NOT_100', error: `مجموع نسب الشركاء الشغّالين ${total.toString()} — لازم يكون ${SHARE_TOTAL.toString()} بالضبط.` };
  return null;
}

/** What a partner has and has taken: the balance, and what is «مكسور عليه» (never below zero). */
export function positionOf(entitlement: Dec, draws: Dec): { balance: Dec; broken: Dec } {
  const balance = entitlement.minus(draws);
  return { balance, broken: balance.isNegative() ? balance.negated() : ZERO };
}

export interface StatementPartner {
  id: string;
  name: string;
  sharePercent: string;
  isActive: boolean;
}

export interface StatementLine extends StatementPartner {
  /** His share of the real profit since the launch; null while it cannot be cut (see `state`, `profitKnown`). */
  entitlement: string | null;
  /** What he has drawn net of what he put in, in the base currency; reversed draws are not in it. */
  draws: string;
  /** entitlement − draws; null when there is no entitlement to measure against. */
  balance: string | null;
  /** «مكسور عليه»: what he has drawn beyond his entitlement, or 0 — and null when it cannot be said. */
  broken: string | null;
}

export type StatementState = 'OK' | 'NO_PARTNERS' | 'SHARES_NOT_100';

export interface StatementLines {
  /** `OK` when the active shares total exactly 100.00; otherwise nothing is split and no one is «مكسور عليه». */
  state: StatementState;
  /** False while the real profit is not computed (before S16): entitlements show «—». */
  profitKnown: boolean;
  sharesTotal: string;
  lines: StatementLine[];
  totals: { entitlement: string | null; draws: string; broken: string | null };
}

/**
 * THE STATEMENT, FROM THREE INPUTS: the real profit since the launch (null until it is computed), the partners, and each partner's net draws.
 * The partners are taken in the order given — that order also decides who gets the last cent of the split.
 *
 * A partner who is stopped is out of the split (his entitlement is 0: shares are today's shares for all history) and is listed only while he has
 * draws that stand, so money he took never disappears from the table. If the active shares do not total exactly 100.00 — or there is no active
 * partner — or the profit is not known — NOTHING IS SPLIT: entitlements, balances and «مكسور عليه» are null rather than zeros, because a zero
 * entitlement would make every draw look broken.
 */
export function partnerLines(input: { netProfit: string | null; partners: readonly StatementPartner[]; draws: Readonly<Record<string, string>>; places: number }): StatementLines {
  const { partners, draws, places } = input;
  const active = partners.filter((p) => p.isActive);
  const total = activeSharesTotal(active);
  const state: StatementState = active.length === 0 ? 'NO_PARTNERS' : total.equals(SHARE_TOTAL) ? 'OK' : 'SHARES_NOT_100';
  const profitKnown = input.netProfit !== null;
  const cut = state === 'OK' && profitKnown;
  // A loss gives everyone nothing: the floor is the partners' rule, the profit itself is left as it is.
  const profit = input.netProfit !== null && D(input.netProfit).isPositive() ? D(input.netProfit) : ZERO;
  const parts = cut ? split(profit, active.map((p) => D(p.sharePercent)), places) : [];
  const entitled = new Map(active.map((p, i) => [p.id, parts[i] ?? ZERO]));
  const drawOf = (id: string): Dec => (draws[id] === undefined ? ZERO : D(draws[id]!));

  const shown = partners.filter((p) => p.isActive || !drawOf(p.id).isZero());
  const lines: StatementLine[] = shown.map((p) => {
    const d = drawOf(p.id);
    if (!cut) return { ...p, entitlement: null, draws: fixed(d, places), balance: null, broken: null };
    const e = entitled.get(p.id) ?? ZERO;
    const { balance, broken } = positionOf(e, d);
    return { ...p, entitlement: fixed(e, places), draws: fixed(d, places), balance: fixed(balance, places), broken: fixed(broken, places) };
  });
  const add = (pick: (l: StatementLine) => string | null) => fixed(sum(lines.map((l) => D(pick(l) ?? '0'))), places);
  return {
    state,
    profitKnown,
    sharesTotal: total.toString(),
    lines,
    totals: { entitlement: cut ? add((l) => l.entitlement) : null, draws: add((l) => l.draws), broken: cut ? add((l) => l.broken) : null },
  };
}

/**
 * «بعد هالسحب» — what one more draw would leave, by the same subtraction the statement makes. The draw is ALLOWED either way: this only says,
 * before the press, how much would be «مكسور عليه». Null figures stay null (the shares or the profit cannot be cut).
 */
export function afterDraw(line: { entitlement: string | null; draws: string }, value: string, places: number): { draws: string; balance: string | null; broken: string | null } {
  const draws = D(line.draws).plus(D(value));
  if (line.entitlement === null) return { draws: fixed(draws, places), balance: null, broken: null };
  const { balance, broken } = positionOf(D(line.entitlement), draws);
  return { draws: fixed(draws, places), balance: fixed(balance, places), broken: fixed(broken, places) };
}
