/**
 * ARRANGING IS COSMETIC — a rule, not a hope. (Idea ported from OMS `src/lib/nav-arrangement.ts`, rewritten for the ERP's
 * surfaces and kept small.)
 *
 * A layout is a PREFERENCE over a list the code already filtered by permission. It can reorder, hide and pin; it can never add
 * an entry, and hiding one opens nothing and closes nothing: every door still checks its own key on the server.
 * An entry that is new in the registry is in nobody's saved order, so it shows at the end — nobody's layout needs migrating.
 */
export interface Layout {
  /** Ids in the order wanted. Unlisted ones keep registry order, after. */
  order: string[];
  /** Ids to leave out. */
  hidden: string[];
  /** Ids lifted to the top. */
  pinned: string[];
  /** SIDEBAR only: the ids of the phone's bottom bar (at most `BOTTOM_SLOTS`). */
  slots?: string[];
}

export const BOTTOM_SLOTS = 4;
export const EMPTY_LAYOUT: Layout = { order: [], hidden: [], pinned: [] };

const strings = (v: unknown): string[] =>
  Array.isArray(v) ? [...new Set(v.filter((x): x is string => typeof x === 'string' && x !== ''))] : [];

/** Stored JSON can be anything; a menu must never fail to draw. */
export function parseLayout(raw: unknown): Layout {
  if (!raw || typeof raw !== 'object' || Array.isArray(raw)) return EMPTY_LAYOUT;
  const o = raw as Record<string, unknown>;
  const slots = strings(o.slots).slice(0, BOTTOM_SLOTS);
  return { order: strings(o.order), hidden: strings(o.hidden), pinned: strings(o.pinned), ...(slots.length ? { slots } : {}) };
}

/**
 * The owner's base for the role, then the person's own on top — PER LIST. A person who reordered but hid nothing
 * keeps the role's hidden entries. `own = null` (never saved, or «ارجع لترتيب المالك») is the base exactly.
 */
export function resolveLayout(base: Layout | null, own: Layout | null): Layout {
  const b = base ?? EMPTY_LAYOUT;
  const o = own ?? EMPTY_LAYOUT;
  const slots = o.slots && o.slots.length ? o.slots : b.slots;
  return {
    order: o.order.length ? o.order : b.order,
    hidden: o.hidden.length ? o.hidden : b.hidden,
    pinned: o.pinned.length ? o.pinned : b.pinned,
    ...(slots && slots.length ? { slots } : {}),
  };
}

export interface Entry {
  id: string;
}

/** Pinned first (in `order`), then the rest in `order`, then the unlisted in registry order. Hidden ones are dropped. */
export function applyLayout<T extends Entry>(entries: readonly T[], layout: Layout): T[] {
  const rank = (id: string): number => {
    const i = layout.order.indexOf(id);
    return i === -1 ? Number.MAX_SAFE_INTEGER : i;
  };
  const visible = entries.filter((e) => !layout.hidden.includes(e.id));
  const sorted = [...visible].sort((a, b) => rank(a.id) - rank(b.id)); // stable: registry order breaks ties
  const pinned = sorted.filter((e) => layout.pinned.includes(e.id));
  const rest = sorted.filter((e) => !layout.pinned.includes(e.id));
  return [...pinned, ...rest];
}

/** The four screens of the phone's bottom bar: the saved ones the person can still open, topped up from the menu order. */
export function bottomBar<T extends Entry>(menu: readonly T[], layout: Layout): T[] {
  const chosen = (layout.slots ?? []).map((id) => menu.find((m) => m.id === id)).filter((m): m is T => !!m);
  const out = chosen.slice(0, BOTTOM_SLOTS);
  for (const m of menu) {
    if (out.length >= BOTTOM_SLOTS) break;
    if (!out.includes(m)) out.push(m);
  }
  return out;
}
