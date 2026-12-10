/**
 * PORTED, NOT REWRITTEN — attribution (AGENTS.md §2).
 * Source repo: iahmed30004000-wq/zaki-workspace · path: src/lib/knowledge/cover-flow-math.ts · commit: b2b48546
 * Kept byte for byte below this header. Display maths only: it never touches money or stock, so it lives outside src/core.
 */
/**
 * The arithmetic of the cover-flow (Q1.4). Everything is a function of ONE number, the continuous position `p` (in cards: 2.0 is the third card exactly
 * in the middle, 2.4 is on its way to the fourth). Depth, tilt, size, shade and shadow all change continuously with it, so a drag feels like holding the
 * cards, not like switching between states. Only transform and opacity are produced: nothing here makes the browser lay anything out again.
 */
export interface FlowGeometry {
  /** how far (px) one card step moves the card sideways, before the centre gap */
  step: number;
  /** the extra gap that pushes the neighbours away from the centre card */
  gap: number;
  /** the tilt of a card one step away (degrees) */
  tilt: number;
  /** how far back (px) a card one step away is pushed */
  depth: number;
  /** how far (px) the centre card stands above the others */
  lift: number;
}

export const DEFAULT_GEOMETRY: FlowGeometry = { step: 64, gap: 92, tilt: 52, depth: 150, lift: 10 };

/** The geometry for a card of this width, so the same look holds from a phone to a desk; with reduced motion the cards are flat (no tilt, little depth). */
export function geometryFor(cardWidth: number, reduced = false): FlowGeometry {
  return { step: cardWidth * 0.29, gap: cardWidth * 0.42, tilt: reduced ? 0 : 52, depth: reduced ? cardWidth * 0.1 : cardWidth * 0.68, lift: reduced ? 0 : Math.max(6, cardWidth * 0.045) };
}

export interface Pose {
  /** px along the line, already signed for the reading direction (+ goes toward the END side: left in Arabic) */
  x: number;
  /** the centre card is raised a little (px, negative is up) */
  y: number;
  z: number;
  rotateY: number;
  scale: number;
  opacity: number;
  /** 0 on the centre card, 1 far away: drives the shade */
  away: number;
  /** the soft shadow under the card, 1 under the centre card */
  shadow: number;
  /** stacking: the centre card on top, the others by distance */
  zIndex: number;
  /** is the card close enough to the middle to be the active one */
  active: boolean;
}

const clamp = (v: number, lo: number, hi: number): number => Math.min(hi, Math.max(lo, v));
/** A smooth step: 0 at 0, 1 at 1, no corner at either end — so a card does not jump when it leaves the middle. */
const smooth = (v: number): number => {
  const t = clamp(v, 0, 1);
  return t * t * (3 - 2 * t);
};

/**
 * The pose of the card `index` when the position is `p`. `dir` is +1 when a higher index lies toward the right (left-to-right) and −1 when it lies toward the
 * left (Arabic): the same card is on the other side, tilted the other way, and nothing else changes.
 */
export function poseOf(index: number, p: number, dir: 1 | -1 = 1, geo: FlowGeometry = DEFAULT_GEOMETRY): Pose {
  const d = index - p;
  const a = Math.abs(d);
  const sign = Math.sign(d);
  // the first step away from the middle moves fast (the card clears the centre), the later ones are evenly spaced
  const lead = smooth(a) * geo.gap;
  const x = dir * sign * (a * geo.step + lead);
  const z = -geo.depth * Math.min(a, 3) * 0.55 - geo.depth * 0.45 * smooth(a);
  const rotateY = -dir * sign * geo.tilt * smooth(a * 1.25);
  const scale = 1 - 0.12 * Math.min(a, 2.5);
  const opacity = a >= 3.5 ? 0 : 1 - 0.18 * Math.min(a, 3);
  return {
    x,
    y: -geo.lift * (1 - smooth(a)),
    z,
    rotateY,
    scale,
    opacity: clamp(opacity, 0, 1),
    away: clamp(a / 2, 0, 1),
    shadow: 1 - smooth(a * 0.9),
    zIndex: 1000 - Math.round(a * 10),
    active: a < 0.5,
  };
}

/** The CSS of a pose: a single transform and an opacity (both are handled by the compositor). */
export function poseStyle(pose: Pose): { transform: string; opacity: string; zIndex: string } {
  return {
    transform: `translate3d(${pose.x.toFixed(2)}px,${pose.y.toFixed(2)}px,${pose.z.toFixed(2)}px) rotateY(${pose.rotateY.toFixed(2)}deg) scale(${pose.scale.toFixed(4)})`,
    opacity: pose.opacity.toFixed(3),
    zIndex: String(pose.zIndex),
  };
}

export const clampIndex = (i: number, count: number): number => (count <= 0 ? 0 : clamp(Math.round(i), 0, count - 1));

/** The card a drag is heading for when it lets go: the throw (px per ms, in card steps) carries it on, then it snaps to a whole card. */
export function snapTarget(p: number, velocity: number, count: number, opts: { throwMs?: number; maxSteps?: number } = {}): number {
  const throwMs = opts.throwMs ?? 220;
  const max = opts.maxSteps ?? 4;
  const carried = clamp(velocity * throwMs, -max, max);
  return clampIndex(p + carried, count);
}

/** Dragging past the first or last card is resisted (rubber band), not stopped dead and not allowed to fly off. */
export function rubber(p: number, count: number, tension = 0.35): number {
  const hi = Math.max(0, count - 1);
  if (p < 0) return p * tension;
  if (p > hi) return hi + (p - hi) * tension;
  return p;
}

export interface SpringState {
  p: number;
  v: number;
}

/**
 * One step of a critically-damped-ish spring toward `target` (semi-implicit Euler, split into small slices so a long frame cannot make it explode).
 * `dt` is in seconds. It is what gives the snap its «spring» and keeps the momentum of the throw.
 */
export function springStep(s: SpringState, target: number, dt: number, stiffness = 170, damping = 24): SpringState {
  let { p, v } = s;
  let left = Math.min(dt, 0.064);
  while (left > 0) {
    const h = Math.min(left, 1 / 240);
    const a = stiffness * (target - p) - damping * v;
    v += a * h;
    p += v * h;
    left -= h;
  }
  return { p, v };
}

/** At rest when it sits on the target and has stopped. */
export const settled = (s: SpringState, target: number): boolean => Math.abs(s.p - target) < 0.0005 && Math.abs(s.v) < 0.0005;

/**
 * A drag of `dx` pixels moves the position by `dx / step` cards, in the reading direction (dragging toward the START side brings the NEXT card, which is why
 * the sign is flipped by `dir`). The step used here is the felt distance between two cards, a little more than the geometry's, so the card under the finger
 * stays under the finger.
 */
export const dragToCards = (dx: number, dir: 1 | -1, feel: number): number => (-dir * dx) / feel;

/** A keyboard arrow moves toward the side it points at: in Arabic the left arrow brings the next card. */
export function keyStep(key: string, dir: 1 | -1): -1 | 0 | 1 {
  if (key === "ArrowRight") return dir === 1 ? 1 : -1;
  if (key === "ArrowLeft") return dir === 1 ? -1 : 1;
  if (key === "Home") return 0;
  return 0;
}
