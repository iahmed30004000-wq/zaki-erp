/**
 * The ring of the wheel («عجلة»): the centre card faces you, its neighbours tilt and recede.
 * PORTED — attribution (AGENTS.md §2). Source repo: MKory18/zaki-pages · path: admin/src/PagesView.tsx (Coverflow) ·
 * commit 48d89a36 —
 * ROTATE 42 · DEPTH 0.6 · FALLOFF 0.56 · FADE 0.12 · GAP 0.06 · DIR −1 (reading runs right to left, so the next card is on the left).
 * Written as a pure function so it is tested; the component only paints what it returns.
 */
export const RING = { ROTATE: 42, DEPTH: 0.6, FALLOFF: 0.56, FADE: 0.12, GAP: 0.06, DIR: -1 } as const;

/** How many cards are drawn at all: the nearest nine. */
export const RING_WINDOW = 4;

/** Signed distance of card `i` from the position `pos`; on a loop it wraps to the shorter way round. */
export function ringOffset(i: number, pos: number, count: number, loop: boolean): number {
  let off = i - pos;
  if (loop) {
    off = ((off % count) + count) % count;
    if (off > count / 2) off -= count;
  }
  return off;
}

export interface RingPose {
  /** Pixels from the centre line (the card is already centred with translateX(-50%)). */
  x: number;
  z: number;
  rotateY: number;
  opacity: number;
  zIndex: number;
  interactive: boolean;
  active: boolean;
}

export function ringPose(off: number, cardWidth: number, count: number, loop: boolean): RingPose {
  const pitch = cardWidth * (1 + RING.GAP);
  const dist = Math.abs(off);
  const ramp = Math.pow(dist, RING.FALLOFF);
  const tilt = Math.min(RING.ROTATE * ramp, 82) * Math.sign(off) * RING.DIR;
  const edge = loop ? Math.min(1, Math.max(0, count / 2 - dist)) : 1;
  return {
    x: off * pitch * RING.DIR,
    z: -RING.DEPTH * cardWidth * ramp,
    rotateY: -tilt,
    opacity: Math.max(0, 1 - RING.FADE * dist) * edge,
    zIndex: 100 - Math.round(dist),
    interactive: dist <= 3.5,
    active: dist < 0.5,
  };
}

/** Indices drawn for a selection: only the nearest nine exist in the page. */
export function windowIndices(sel: number, count: number, loop: boolean): number[] {
  const out: number[] = [];
  for (let i = 0; i < count; i++) {
    const off = loop ? Math.abs(ringOffset(i, sel, count, true)) : Math.abs(i - sel);
    if (off <= RING_WINDOW) out.push(i);
  }
  return out;
}
