/**
 * The phone's «المزيد» sheet and «which line is this page» — pure, so the shell draws what these say and a test pins it.
 */

export interface MenuLine {
  id: string;
  href: string;
  group: string;
}

export interface MoreSection<T> {
  /** A group's key, or `pinned` for the lines the arrangement lifted to the top. */
  key: string;
  /** The heading drawn above the lines; null for the pinned ones (they come first, without a heading). */
  label: string | null;
  items: T[];
}

/**
 * The sheet: what is not on the bottom bar, the PINNED lines first (as the flat list always had them), then each group in the
 * menu's group order, its lines in the arranged order. An empty group draws nothing.
 */
export function moreSections<T extends MenuLine>(
  all: readonly T[],
  bottom: readonly T[],
  groups: readonly { key: string; label: string }[],
  pinned: readonly string[]
): MoreSection<T>[] {
  const onBar = new Set(bottom.map((b) => b.id));
  const rest = all.filter((l) => !onBar.has(l.id));
  const lifted = rest.filter((l) => pinned.includes(l.id));
  const out: MoreSection<T>[] = [];
  if (lifted.length) out.push({ key: 'pinned', label: null, items: lifted });
  for (const g of groups) {
    const mine = rest.filter((l) => l.group === g.key && !pinned.includes(l.id));
    if (mine.length) out.push({ key: g.key, label: g.label, items: mine });
  }
  return out;
}

/** Lines whose inner pages are their own tabs (the tab bar is the way around), so they draw no «رجوع». */
export const TABBED_LINES: readonly string[] = ['/analytics'];

/**
 * The line an INNER page goes back to: `/stock/items/abc` → «الأصناف». Null on a line's own page, on a tab of a tabbed line,
 * and on a page no line holds. One rule in the shell instead of a link typed into every detail page.
 */
export function parentLine<T extends { href: string }>(path: string, all: readonly T[], tabbed: readonly string[] = TABBED_LINES): T | null {
  const h = currentHref(path, all.map((a) => a.href));
  if (h === null || h === path || tabbed.includes(h)) return null;
  return all.find((a) => a.href === h) ?? null;
}

/** Arabic typed loosely still finds the line: hamzas on alef, final ya/alef maqsura, ta marbuta/ha, tatweel and short vowels are folded. */
export const foldArabic = (s: string): string =>
  s
    .replace(/[\u064B-\u0652\u0640]/g, '')
    .replace(/[أإآ]/g, 'ا')
    .replace(/ى/g, 'ي')
    .replace(/ة/g, 'ه')
    .replace(/\s+/g, ' ')
    .trim()
    .toLowerCase();

/**
 * «روح لشاشة…» in the desktop top bar: the lines this person may open whose name, short name or group holds every typed word,
 * name matches first, at most `max`. An empty search finds nothing (the menu is right there).
 */
export function jumpMatches<T extends { label: string; short?: string; group: string }>(
  all: readonly T[],
  q: string,
  groups: readonly { key: string; label: string }[],
  max = 6
): T[] {
  const words = foldArabic(q).split(' ').filter(Boolean);
  if (words.length === 0) return [];
  const groupLabel = new Map(groups.map((g) => [g.key, g.label]));
  const scored: { t: T; s: number }[] = [];
  for (const t of all) {
    const name = foldArabic(`${t.label} ${t.short ?? ''}`);
    const hay = `${name} ${foldArabic(groupLabel.get(t.group) ?? '')}`;
    if (!words.every((w) => hay.includes(w))) continue;
    scored.push({ t, s: words.every((w) => name.includes(w)) ? (name.startsWith(words[0]) ? 0 : 1) : 2 });
  }
  return scored.sort((a, b) => a.s - b.s).slice(0, max).map((x) => x.t);
}

/** The line this page belongs to: the LONGEST address that matches, so `/links/tokens` is «رموز الأنظمة», not «الأنظمة». */
export function currentHref(path: string, hrefs: readonly string[]): string | null {
  let best: string | null = null;
  for (const h of hrefs) {
    const hit = h === '/' ? path === '/' : path === h || path.startsWith(h + '/');
    if (hit && (best === null || h.length > best.length)) best = h;
  }
  return best;
}

/** The desktop menu folded to its pictures: a choice of this browser (`mini`), read by the layout so the first paint is already right. */
export const SIDE_COOKIE = 'erp-side';

/** The menu line each kind of waiting decision is taken on. */
const WAITS_ON: Record<string, string> = { proposals: 'inbox', damage: 'damage', counts: 'counts' };
/** How many decisions wait on each line, by the line's id. */
export function waitingBadges(waiting: readonly { id: string; count: number }[]): Record<string, number> {
  return Object.fromEntries(waiting.filter((w) => w.count > 0 && WAITS_ON[w.id]).map((w) => [WAITS_ON[w.id], w.count]));
}
