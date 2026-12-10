/**
 * The live half-sums of the transfer and closing forms, in exact integer arithmetic on the typed text — no floating point, and the same
 * rounding as the server (`deriveTransfer`, `recordClosing`): half away from zero. The server redoes every figure; this only shows it.
 */
const ARABIC = /[\u0660-\u0669]/g;
const norm = (t: string) => t.trim().replace(ARABIC, (c) => String(c.charCodeAt(0) - 0x0660)).replace(/,/g, '');

/** «12.5» with 3 places → 12500n scaled; null when it is not a plain non-negative decimal of at most `max` places. */
function scaled(t: string, places: number, max: number): bigint | null {
  const m = /^(\d+)(?:\.(\d+))?$/.exec(norm(t));
  if (!m || (m[2] ?? '').length > max) return null;
  return BigInt(m[1] + (m[2] ?? '').padEnd(places, '0'));
}

function show(n: bigint, places: number): string {
  const neg = n < BigInt(0);
  const s = (neg ? -n : n).toString().padStart(places + 1, '0');
  const int = s.slice(0, s.length - places);
  const frac = s.slice(s.length - places);
  return `${neg ? '-' : ''}${int}${places ? `.${frac}` : ''}`;
}

const divRound = (a: bigint, b: bigint): bigint => {
  const q = a / b;
  const r = a % b;
  return r * BigInt(2) >= b ? q + BigInt(1) : q;
};

/** amount out × rate, to three places (half up): the amount that arrives. */
export function amountInFrom(out: string, rate: string): string | null {
  const o = scaled(out, 3, 3);
  const r = scaled(rate, 12, 12);
  if (o === null || r === null) return null;
  return show(divRound(o * r, BigInt(10) ** BigInt(12)), 3);
}

/** amount in ÷ amount out, to twelve places: the rate that ties them. */
export function rateFrom(out: string, amountIn: string): string | null {
  const o = scaled(out, 3, 3);
  const i = scaled(amountIn, 3, 3);
  if (o === null || i === null || o === BigInt(0)) return null;
  return show(divRound(i * BigInt(10) ** BigInt(12), o), 12).replace(/(\.\d*?)0+$/, '$1').replace(/\.$/, '');
}

/** counted − book, three places, signed. */
export function difference(counted: string, book: string): string | null {
  const c = scaled(counted, 3, 3);
  const neg = book.trim().startsWith('-');
  const b = scaled(neg ? book.trim().slice(1) : book, 3, 3);
  if (c === null || b === null) return null;
  return show(c - (neg ? -b : b), 3);
}
