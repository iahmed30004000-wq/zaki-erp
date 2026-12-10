'use client';

import { useActionState, useState } from 'react';
import { Sheet } from '@/components/ui/Sheet';
import type { MoneyState } from '@/app/(app)/money/wallets/actions';
import { KIND_LABEL, WALLET_KINDS } from '@/core/wallets/labels';

export interface Opt { id: string; label: string }
export interface WalletOpt { id: string; label: string; currencyCode: string; stores: Opt[] }
type FormAction = (prev: MoneyState, fd: FormData) => Promise<MoneyState>;

/** The wallet form: made once, so the name, currency, kind, home country and stores are all asked here and nowhere else. */
export function NewWalletSheet({ countries, stores, currencies, action, onClose, onDone }: {
  countries: Opt[];
  stores: Opt[];
  currencies: string[];
  action: FormAction;
  onClose: () => void;
  onDone?: (id?: string) => void;
}) {
  const [state, act, pending] = useActionState<MoneyState, FormData>(async (p, fd) => {
    const r = await action(p, fd);
    if (r.ok) { onClose(); onDone?.(r.id); }
    return r;
  }, {});
  return (
    <Sheet title="محفظة جديدة" onClose={onClose}>
      <form action={act} style={{ display: 'grid', gap: 14 }}>
        <div className="field"><label htmlFor="nw-name">اسم المحفظة</label><input id="nw-name" name="name" className="input" required autoComplete="off" /></div>
        <div className="field">
          <label htmlFor="nw-cur">العملة</label>
          <input id="nw-cur" name="currencyCode" className="input" required dir="ltr" autoComplete="off" list="nw-cur-list" maxLength={5} style={{ textTransform: 'uppercase' }} />
          <datalist id="nw-cur-list">{currencies.map((c) => <option key={c} value={c} />)}</datalist>
        </div>
        <div className="field">
          <label htmlFor="nw-kind">النوع</label>
          <select id="nw-kind" name="kind" className="select" defaultValue="BANK">
            {WALLET_KINDS.map((k) => <option key={k} value={k}>{KIND_LABEL[k]}</option>)}
          </select>
        </div>
        <div className="field">
          <label htmlFor="nw-country">البلد</label>
          <select id="nw-country" name="countryId" className="select" required defaultValue="">
            <option value="" disabled>اختار البلد</option>
            {countries.map((c) => <option key={c.id} value={c.id}>{c.label}</option>)}
          </select>
        </div>
        <fieldset className="field" style={{ border: 0, padding: 0 }}>
          <legend className="lbl">المتاجر اللي بتستعملها</legend>
          {stores.length === 0 && <p className="note">ما في متاجر لسا. اربط مدير الطلبات من «الربط».</p>}
          {stores.map((s) => (
            <label key={s.id} className="rowitem" style={{ minHeight: 48 }}><input type="checkbox" name="storeIds" value={s.id} /> <span className="grow">{s.label}</span></label>
          ))}
        </fieldset>
        {state.error && <p className="err" role="alert">{state.error}</p>}
        <button className="btn btn-primary" type="submit" disabled={pending}>{pending ? 'لحظة…' : 'أضف'}</button>
      </form>
    </Sheet>
  );
}

/** «حركة جديدة»: a movement of money in. The store is asked only when the wallet has several. */
export function NewMovementSheet({ wallets, countries, today, walletId, action, onClose }: {
  wallets: WalletOpt[];
  countries: Opt[];
  today: string;
  walletId?: string;
  action: FormAction;
  onClose: () => void;
}) {
  const [picked, setPicked] = useState(walletId ?? wallets[0]?.id ?? '');
  const w = wallets.find((x) => x.id === picked);
  const [state, act, pending] = useActionState<MoneyState, FormData>(async (p, fd) => {
    const r = await action(p, fd);
    if (r.ok) onClose();
    return r;
  }, {});
  return (
    <Sheet title="حركة جديدة" onClose={onClose}>
      <form action={act} style={{ display: 'grid', gap: 14 }}>
        <input type="hidden" name="type" value="OTHER_IN" />
        <div className="field">
          <label htmlFor="nm-wallet">المحفظة</label>
          <select id="nm-wallet" name="walletId" className="select" value={picked} onChange={(e) => setPicked(e.target.value)} required>
            {wallets.map((x) => <option key={x.id} value={x.id}>{x.label}</option>)}
          </select>
        </div>
        <p className="note">النوع: داخل آخر. المصروف بيتسجّل من «المصاريف»، وسحب الشريك من «الشركاء».</p>
        <div className="field">
          <label htmlFor="nm-amount">المبلغ {w ? <>(<bdi dir="ltr">{w.currencyCode}</bdi>)</> : null}</label>
          <input id="nm-amount" name="amount" className="input" inputMode="decimal" dir="ltr" required autoComplete="off" />
        </div>
        <div className="field"><label htmlFor="nm-day">اليوم اللي صار فيه فعلاً</label><input id="nm-day" name="day" type="date" className="input" defaultValue={today} max={today} required /></div>
        {w && w.stores.length > 0 && (
          <div className="field">
            <label htmlFor="nm-store">المتجر</label>
            <select id="nm-store" name="storeId" className="select" key={w.id} defaultValue={w.stores.length === 1 ? w.stores[0]!.id : ''} required={w.stores.length > 1}>
              {w.stores.length > 1 && <option value="" disabled>اختار المتجر</option>}
              {w.stores.map((s) => <option key={s.id} value={s.id}>{s.label}</option>)}
            </select>
          </div>
        )}
        <details>
          <summary>عمولة، بلد، ملاحظة</summary>
          <div style={{ display: 'grid', gap: 14, marginTop: 12 }}>
            <div className="field"><label htmlFor="nm-comm">عمولة (اختياري)</label><input id="nm-comm" name="commission" className="input" inputMode="decimal" dir="ltr" autoComplete="off" /></div>
            <div className="field">
              <label htmlFor="nm-country">البلد (إذا غير بلد المتجر أو المحفظة)</label>
              <select id="nm-country" name="countryId" className="select" defaultValue="">
                <option value="">حسب المتجر</option>
                {countries.map((c) => <option key={c.id} value={c.id}>{c.label}</option>)}
              </select>
            </div>
            <div className="field"><label htmlFor="nm-note">ملاحظة</label><input id="nm-note" name="note" className="input" autoComplete="off" /></div>
          </div>
        </details>
        {state.error && <p className="err" role="alert">{state.error}</p>}
        <button className="btn btn-primary" type="submit" disabled={pending || wallets.length === 0}>{pending ? 'لحظة…' : 'سجّل'}</button>
      </form>
    </Sheet>
  );
}
