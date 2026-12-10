/** The pure part of the recipe builder: where a drop lands, and what each drop does to the lines. Tested without a browser. */

export interface BuilderLine {
  materialItemId: string;
  /** As typed: `12`, `0.5`, `1/50`. */
  qty: string;
  /** Empty = the component's own unit. */
  unitLabel: string;
}

/** The slot a pointer at `y` points to among rows with these tops and heights: before the first row whose middle is below the pointer. */
export function insertIndex(rects: { top: number; height: number }[], y: number): number {
  for (let i = 0; i < rects.length; i++) if (y < rects[i]!.top + rects[i]!.height / 2) return i;
  return rects.length;
}

/** Moves a line to slot `to` as counted BEFORE it is lifted (the slot it was dropped into), so dropping it on its own place changes nothing. */
export function moveLine<T>(lines: T[], from: number, to: number): T[] {
  if (from < 0 || from >= lines.length) return lines;
  const next = lines.slice();
  const [item] = next.splice(from, 1);
  const at = to > from ? to - 1 : to;
  next.splice(Math.max(0, Math.min(at, next.length)), 0, item!);
  return next;
}

export function insertLine<T>(lines: T[], line: T, at: number): T[] {
  const next = lines.slice();
  next.splice(Math.max(0, Math.min(at, next.length)), 0, line);
  return next;
}

export const removeAt = <T,>(lines: T[], index: number): T[] => lines.filter((_, i) => i !== index);

export type Zone = 'product' | 'list' | 'remove';
export type Origin = { kind: 'line'; id: string } | { kind: 'component'; id: string };

export type DropResult =
  | { type: 'add'; id: string; at: number }
  | { type: 'move'; id: string; to: number }
  | { type: 'remove'; id: string }
  | { type: 'none' };

/** What a drop of `origin` on `zone` (at slot `at` of the product's lines) means. */
export function dropResult(origin: Origin, zone: Zone | null, at: number, lines: BuilderLine[]): DropResult {
  if (zone === null) return { type: 'none' };
  const has = lines.some((l) => l.materialItemId === origin.id);
  if (origin.kind === 'component') return zone === 'product' && !has ? { type: 'add', id: origin.id, at } : { type: 'none' };
  if (zone === 'product') return { type: 'move', id: origin.id, to: at };
  return { type: 'remove', id: origin.id };
}
