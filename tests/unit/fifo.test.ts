import { describe, expect, it } from 'vitest';
import { allocate, fifoOrder, takeValue, unitCost } from '@/core/stock/fifo';
import { D, sum } from '@/core/money/decimal';

const b = (id: string, day: string, qty: string, value: string, extra: Record<string, unknown> = {}) => ({ id, fifoAt: `${day}T12:00:00Z`, receivedAt: `${day}T12:00:00Z`, avail: qty, qtyOnHand: qty, valueBase: value, ...extra });

describe('first in, first out', () => {
  it('1,200 at 0.14 then 1,200 at 0.12 stay two batches, and 1,300 takes 1,200 + 100 from the older one first', () => {
    const batches = [b('b2', '2026-12-02', '1200', '144'), b('b1', '2026-12-01', '1200', '168')];
    const { pieces, shortfall } = allocate(batches, '1300');
    expect(pieces.map((p) => [p.batchId, p.qty.toString(), p.valueBase.toString()])).toEqual([['b1', '1200', '168'], ['b2', '100', '12']]);
    expect(shortfall.toString()).toBe('0');
    expect(unitCost('168', '1200')!.toString()).toBe('0.14');
    expect(unitCost('144', '1200')!.toString()).toBe('0.12');
  });

  it('the order is (fifoAt, receivedAt, id): a moved batch keeps its age, ties fall to the receipt and then the id', () => {
    const old = { id: 'z', fifoAt: '2026-01-01T00:00:00Z', receivedAt: '2026-12-09T00:00:00Z' };
    const newer = { id: 'a', fifoAt: '2026-06-01T00:00:00Z', receivedAt: '2026-06-01T00:00:00Z' };
    expect([newer, old].sort(fifoOrder).map((x) => x.id)).toEqual(['z', 'a']);
    const t1 = { id: 'b', fifoAt: '2026-06-01T00:00:00Z', receivedAt: '2026-06-01T00:00:00Z' };
    const t2 = { id: 'a', fifoAt: '2026-06-01T00:00:00Z', receivedAt: '2026-06-01T00:00:00Z' };
    expect([t1, t2].sort(fifoOrder).map((x) => x.id)).toEqual(['a', 'b']);
  });

  it('a batch used up in pieces carries exactly its value: each piece rounds once, the last takes what is left', () => {
    let onHand = D('3');
    let value = D('10');
    const taken: string[] = [];
    for (let i = 0; i < 3; i++) {
      const v = takeValue(value, onHand, '1');
      taken.push(v.toString());
      value = value.minus(v);
      onHand = onHand.minus(1);
    }
    expect(taken).toEqual(['3.333333', '3.333334', '3.333333']);
    expect(sum(taken.map((x) => D(x))).toString()).toBe('10');
    expect(takeValue('10', '3', '3').toString()).toBe('10');
  });

  it('a shortage is reported, not invented; empty batches are skipped', () => {
    const r = allocate([b('b1', '2026-12-01', '5', '10'), b('b0', '2026-11-01', '0', '0')], '8');
    expect(r.pieces.map((p) => p.batchId)).toEqual(['b1']);
    expect(r.shortfall.toString()).toBe('3');
    expect(allocate([], '4').shortfall.toString()).toBe('4');
  });

  it('a batch without a price is taken in its turn, valued at nothing, and flagged', () => {
    const r = allocate([b('p', '2026-12-01', '10', '0', { costPending: true }), b('q', '2026-12-02', '10', '20')], '15');
    expect(r.pieces.map((x) => [x.batchId, x.valueBase.toString(), x.unpriced])).toEqual([['p', '0', true], ['q', '10', false]]);
    expect(unitCost('0', '10', true)).toBeNull();
  });

  it('a request for one variant takes only what that variant has, at the batch’s own price per unit', () => {
    const r = allocate([{ ...b('v', '2026-12-01', '10', '50'), avail: '4' }], '6');
    expect(r.pieces[0]!.qty.toString()).toBe('4');
    expect(r.pieces[0]!.valueBase.toString()).toBe('20');
    expect(r.shortfall.toString()).toBe('2');
  });
});
