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

/** The line this page belongs to: the LONGEST address that matches, so `/links/tokens` is «رموز الأنظمة», not «الأنظمة». */
export function currentHref(path: string, hrefs: readonly string[]): string | null {
  let best: string | null = null;
  for (const h of hrefs) {
    const hit = h === '/' ? path === '/' : path === h || path.startsWith(h + '/');
    if (hit && (best === null || h.length > best.length)) best = h;
  }
  return best;
}
