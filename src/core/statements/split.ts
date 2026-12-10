/**
 * One order's money split across its products, by delivered pieces (02 §5.5). Pure: no database.
 *
 *     net(order)   = collected − courierFee
 *     share(line)  = net × deliveredPieces(line) ÷ Σ deliveredPieces(order)
 *
 * Every share is rounded to the amount's three places; whatever rounding leaves goes to the line with the most pieces (a tie: the first), so the shares always
 * add up to the net (`money/split.ts`). Example: collected 30, fee 3, A × 2 and B × 1 → A 18, B 9.
 */
import { type Dec, D, ZERO } from '../money/decimal';
import { split } from '../money/split';
import { StockError } from '../stock/errors';

export interface ShareInput { id: string; pieces: number }
export interface ShareOut { id: string; pieces: number; amount: Dec }

export function netOf(collected: string, fee: string): Dec {
  return D(collected).minus(D(fee));
}

export function splitNet(collected: string, fee: string, lines: ShareInput[]): ShareOut[] {
  const net = netOf(collected, fee);
  if (lines.length === 0 || lines.every((l) => l.pieces <= 0)) {
    if (!net.isZero()) throw new StockError('BAD_INPUT', 'الطلب فيه مبلغ بس ما في ولا قطعة مسلّمة — ما فينا نوزّعه على المنتجات');
    return lines.map((l) => ({ id: l.id, pieces: l.pieces, amount: ZERO }));
  }
  const parts = split(net, lines.map((l) => String(Math.max(0, l.pieces))), 3);
  return lines.map((l, i) => ({ id: l.id, pieces: l.pieces, amount: parts[i]! }));
}
