'use client';

import { useState, useTransition } from 'react';
import type { ExpenseState } from '@/app/(app)/money/expenses/actions';
import type { Tree } from '@/core/expenses/allocate';
import type { Preview } from '@/core/expenses/expenses';
import { formatDecimalString } from '@/core/money/format';
import { ExpenseSheet, type TypeDefaults, type WalletChoice } from './ExpenseSheet';

export interface DraftView { id: string; purpose: string; isExpense: boolean; box: string; currency: string; amount: string | null; walletId: string | null; day: string }

export function DraftsScreen({ rows, wallets, types, tree, today, baseCurrency, save, dismiss, preview }: {
  rows: DraftView[];
  wallets: WalletChoice[];
  types: TypeDefaults[];
  tree: Tree;
  today: string;
  baseCurrency: string;
  save: (id: string, prev: ExpenseState, fd: FormData) => Promise<ExpenseState>;
  dismiss: (id: string) => Promise<ExpenseState>;
  preview: (fd: FormData) => Promise<{ preview?: Preview; hint?: string }>;
}) {
  const [open, setOpen] = useState<DraftView | null>(null);
  const [busy, start] = useTransition();
  const [err, setErr] = useState('');
  if (rows.length === 0) return <div className="empty"><p>ما في مصاريف بانتظار التسجيل.</p><p className="note">لما يعتمد مدير المهمات طلب مصروف بيطلع هون.</p></div>;
  return (
    <>
      {err && <p className="err" role="alert">{err}</p>}
      <div className="card" role="list">
        {rows.map((d) => {
          const wallet = wallets.find((w) => w.id === d.walletId);
          return (
            <div key={d.id} className="rowitem" role="listitem" style={{ display: 'grid', gap: 6 }}>
              <div className="rowitem" style={{ borderBottom: 0, padding: 0 }}>
                <b className="grow">{d.purpose}</b>
                <b><bdi dir="ltr">{d.amount ? formatDecimalString(d.amount, 2) : '—'}</bdi> <bdi dir="ltr" className="nw">{d.currency}</bdi></b>
              </div>
              <p className="note">{d.box ? `من ${d.box} · ` : ''}{d.isExpense ? (wallet ? `المحفظة: ${wallet.label}` : 'اختر المحفظة') : 'سجّله من شاشة التحويلات'} · {d.day}</p>
              <div className="btn-row">
                {d.isExpense && <button type="button" className="btn" onClick={() => setOpen(d)}>سجّله مصروف</button>}
                <button type="button" className="btn btn-ghost" disabled={busy} onClick={() => start(async () => { const r = await dismiss(d.id); setErr(r.error ?? ''); })}>{d.isExpense ? 'تجاهله' : 'سجّلته من التحويلات'}</button>
              </div>
            </div>
          );
        })}
      </div>
      {open && (
        <ExpenseSheet
          title="سجّل المصروف"
          wallets={wallets}
          tree={tree}
          types={types}
          today={today}
          baseCurrency={baseCurrency}
          action={(p, fd) => save(open.id, p, fd)}
          preview={preview}
          onClose={() => setOpen(null)}
          initial={{ amount: open.amount ?? '', walletId: open.walletId ?? wallets.find((w) => w.currencyCode === open.currency)?.id, note: '' }}
        />
      )}
    </>
  );
}
