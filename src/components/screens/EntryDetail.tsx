'use client';

import { useState } from 'react';
import { Sheet } from '@/components/ui/Sheet';

export interface DetailLine {
  id: string;
  account: string;
  amount: string;
  currency: string;
  rate: string;
  base: string;
}

/** One entry's lines, one tap away: each line in its own currency, the rate it froze, and the base amount; the total proves it balances. */
export function EntryDetailButton({ title, lines, total }: { title: string; lines: DetailLine[]; total: string }) {
  const [open, setOpen] = useState(false);
  return (
    <>
      <button type="button" className="btn btn-ghost" onClick={() => setOpen(true)}>التفاصيل</button>
      {open && (
        <Sheet title={title} onClose={() => setOpen(false)}>
          <div>
            {lines.map((l) => (
              <div className="rowitem" key={l.id}>
                <span className="grow">
                  <b>{l.account}</b>
                  <br />
                  <small className="note" dir="ltr" style={{ display: 'inline-block' }}>{l.amount} {l.currency} × {l.rate}</small>
                </span>
                <b dir="ltr">{l.base}</b>
              </div>
            ))}
          </div>
          <p className={total === '0.000000' ? 'chip chip-ok' : 'chip chip-bad'} role="status">
            المجموع <bdi dir="ltr">{total}</bdi> {total === '0.000000' ? '— القيد متوازن' : '— القيد مو متوازن'}
          </p>
        </Sheet>
      )}
    </>
  );
}
