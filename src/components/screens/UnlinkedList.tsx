'use client';

import { useState, useTransition } from 'react';
import type { ItemState } from '@/app/(app)/stock/items/actions';
import type { UnlinkedRow } from '@/core/items/auto-link';

/** One line per store product with no item: a proposal gets one tap «ربطه بـ…», anything else «اعمل صنف جديد». */
export function UnlinkedList({ rows, link, make }: {
  rows: UnlinkedRow[];
  link: (productId: string, itemId: string) => Promise<ItemState>;
  make: (productId: string) => Promise<ItemState>;
}) {
  const [pending, start] = useTransition();
  const [errors, setErrors] = useState<Record<string, string>>({});
  const run = (productId: string, fn: () => Promise<ItemState>) =>
    start(async () => {
      const r = await fn();
      setErrors((e) => ({ ...e, [productId]: r.error ?? '' }));
    });
  return (
    <div className="card">
      {rows.map((r) => (
        <div key={r.productId} className="rowitem" style={{ flexWrap: 'wrap', alignItems: 'flex-start', padding: '12px 4px' }}>
          <span className="grow">
            <b>{r.name}</b>
            <br />
            <small className="note">{r.storeName}{r.sku ? <> · <bdi dir="ltr">{r.sku}</bdi></> : null}</small>
            {errors[r.productId] && <><br /><span className="err" role="alert">{errors[r.productId]}</span></>}
          </span>
          <span className="btn-row">
            {r.proposal && <button type="button" className="btn" disabled={pending} onClick={() => run(r.productId, () => link(r.productId, r.proposal!.itemId))}>ربطه بـ {r.proposal.itemName}</button>}
            <button type="button" className="btn btn-ghost" disabled={pending} onClick={() => run(r.productId, () => make(r.productId))}>اعمل صنف جديد</button>
          </span>
        </div>
      ))}
    </div>
  );
}
