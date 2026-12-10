'use client';

import { useActionState, useState, useTransition } from 'react';
import { Sheet } from '@/components/ui/Sheet';
import type { MoneyState } from '@/app/(app)/money/wallets/actions';
import { KIND_LABEL, WALLET_KINDS, type WalletKind } from '@/core/wallets/labels';
import { NewMovementSheet, type Opt, type WalletOpt } from './MoneySheets';

type FormAction = (prev: MoneyState, fd: FormData) => Promise<MoneyState>;

export interface PanelWallet { id: string; name: string; kind: WalletKind; countryId: string; currencyCode: string; isActive: boolean; storeIds: string[] }

/** What a wallet's page can do: a new movement (the one filled button), edit, the opening count, and the filters. */
export function WalletPanel({ wallet, stores, countries, today, canManage, canMove, canCount, filters, move, update, setActive, opening }: {
  wallet: PanelWallet;
  stores: Opt[];
  countries: Opt[];
  today: string;
  canManage: boolean;
  canMove: boolean;
  canCount: boolean;
  filters: { from: string; to: string; kind: string; storeId: string; countryId: string };
  move: FormAction;
  update: FormAction;
  setActive: (active: boolean) => Promise<MoneyState>;
  opening: FormAction;
}) {
  const [sheet, setSheet] = useState<'move' | 'edit' | 'opening' | 'filters' | null>(null);
  const close = () => setSheet(null);
  const walletOpt: WalletOpt = { id: wallet.id, label: wallet.name, currencyCode: wallet.currencyCode, stores: stores.filter((s) => wallet.storeIds.includes(s.id)) };
  const activeFilters = Object.values(filters).filter(Boolean).length;
  return (
    <>
      <div className="btn-row">
        {canMove && wallet.isActive && <button type="button" className="btn btn-primary" onClick={() => setSheet('move')}>حركة جديدة</button>}
        <button type="button" className="btn" onClick={() => setSheet('filters')}>فلاتر ({activeFilters})</button>
        {canManage && <button type="button" className="btn" onClick={() => setSheet('edit')}>عدّل</button>}
        {canCount && <button type="button" className="btn" onClick={() => setSheet('opening')}>رصيد افتتاحي</button>}
      </div>
      {sheet === 'move' && <NewMovementSheet wallets={[walletOpt]} countries={countries} today={today} walletId={wallet.id} action={move} onClose={close} />}
      {sheet === 'edit' && <EditSheet wallet={wallet} stores={stores} countries={countries} update={update} setActive={setActive} onClose={close} />}
      {sheet === 'opening' && <OpeningSheet today={today} action={opening} onClose={close} currencyCode={wallet.currencyCode} />}
      {sheet === 'filters' && (
        <Sheet title="فلاتر الحركات" onClose={close}>
          <form method="get" style={{ display: 'grid', gap: 14 }}>
            <div className="field"><label htmlFor="mf-from">من يوم</label><input id="mf-from" name="from" type="date" className="input" defaultValue={filters.from} /></div>
            <div className="field"><label htmlFor="mf-to">لحد يوم</label><input id="mf-to" name="to" type="date" className="input" defaultValue={filters.to} /></div>
            <div className="field">
              <label htmlFor="mf-kind">النوع</label>
              <select id="mf-kind" name="kind" className="select" defaultValue={filters.kind}>
                <option value="">كله</option>
                <option value="IN">داخل</option>
                <option value="OUT">طالع</option>
                <option value="WALLET_TRANSFER">تحويلات</option>
              </select>
            </div>
            <div className="field">
              <label htmlFor="mf-store">المتجر</label>
              <select id="mf-store" name="store" className="select" defaultValue={filters.storeId}>
                <option value="">كل المتاجر</option>
                {stores.map((s) => <option key={s.id} value={s.id}>{s.label}</option>)}
              </select>
            </div>
            <div className="field">
              <label htmlFor="mf-country">البلد</label>
              <select id="mf-country" name="country" className="select" defaultValue={filters.countryId}>
                <option value="">كل البلدان</option>
                {countries.map((c) => <option key={c.id} value={c.id}>{c.label}</option>)}
              </select>
            </div>
            <div className="btn-row">
              <button type="submit" className="btn">طبّق</button>
              <a className="btn btn-ghost" href="?">امسح الفلاتر</a>
            </div>
          </form>
        </Sheet>
      )}
    </>
  );
}

function EditSheet({ wallet, stores, countries, update, setActive, onClose }: {
  wallet: PanelWallet;
  stores: Opt[];
  countries: Opt[];
  update: FormAction;
  setActive: (active: boolean) => Promise<MoneyState>;
  onClose: () => void;
}) {
  const [state, act, pending] = useActionState<MoneyState, FormData>(async (p, fd) => {
    const r = await update(p, fd);
    if (r.ok) onClose();
    return r;
  }, {});
  const [busy, start] = useTransition();
  const [stopErr, setStopErr] = useState('');
  return (
    <Sheet title="عدّل المحفظة" onClose={onClose}>
      <form action={act} style={{ display: 'grid', gap: 14 }}>
        <div className="field"><label htmlFor="ew-name">الاسم</label><input id="ew-name" name="name" className="input" required defaultValue={wallet.name} autoComplete="off" /></div>
        <p className="note">العملة (<bdi dir="ltr">{wallet.currencyCode}</bdi>) ما بتتغيّر: الرصيد محسوب فيها.</p>
        <div className="field">
          <label htmlFor="ew-kind">النوع</label>
          <select id="ew-kind" name="kind" className="select" defaultValue={wallet.kind}>
            {WALLET_KINDS.map((k) => <option key={k} value={k}>{KIND_LABEL[k]}</option>)}
          </select>
        </div>
        <div className="field">
          <label htmlFor="ew-country">البلد</label>
          <select id="ew-country" name="countryId" className="select" defaultValue={wallet.countryId}>
            {countries.map((c) => <option key={c.id} value={c.id}>{c.label}</option>)}
          </select>
        </div>
        <fieldset className="field" style={{ border: 0, padding: 0 }}>
          <legend className="lbl">المتاجر اللي بتستعملها</legend>
          {stores.map((s) => (
            <label key={s.id} className="rowitem" style={{ minHeight: 48 }}><input type="checkbox" name="storeIds" value={s.id} defaultChecked={wallet.storeIds.includes(s.id)} /> <span className="grow">{s.label}</span></label>
          ))}
        </fieldset>
        {state.error && <p className="err" role="alert">{state.error}</p>}
        <button className="btn btn-primary" type="submit" disabled={pending}>{pending ? 'لحظة…' : 'احفظ'}</button>
      </form>
      <div className="btn-row">
        <button type="button" className={wallet.isActive ? 'btn btn-danger' : 'btn'} disabled={busy} onClick={() => start(async () => {
          const r = await setActive(!wallet.isActive);
          if (r.error) setStopErr(r.error); else onClose();
        })}>{wallet.isActive ? 'وقّفها' : 'رجّعها'}</button>
      </div>
      {stopErr && <p className="err" role="alert">{stopErr}</p>}
    </Sheet>
  );
}

function OpeningSheet({ today, currencyCode, action, onClose }: { today: string; currencyCode: string; action: FormAction; onClose: () => void }) {
  const [state, act, pending] = useActionState<MoneyState, FormData>(async (p, fd) => {
    const r = await action(p, fd);
    if (r.ok) onClose();
    return r;
  }, {});
  return (
    <Sheet title="رصيد افتتاحي" onClose={onClose}>
      <form action={act} style={{ display: 'grid', gap: 14 }}>
        <p className="note">بيتسجّل مرة وحدة بس، من عدّ حقيقي للمبلغ، وقبل أي حركة على المحفظة.</p>
        <div className="field"><label htmlFor="oc-amount">المبلغ المعدود (<bdi dir="ltr">{currencyCode}</bdi>)</label><input id="oc-amount" name="amount" className="input" inputMode="decimal" dir="ltr" required autoComplete="off" /></div>
        <div className="field"><label htmlFor="oc-by">مين عدّه؟</label><input id="oc-by" name="by" className="input" required autoComplete="off" /></div>
        <div className="field"><label htmlFor="oc-day">يوم العدّ</label><input id="oc-day" name="day" type="date" className="input" defaultValue={today} max={today} required /></div>
        <div className="field"><label htmlFor="oc-time">ساعة العدّ (اختياري)</label><input id="oc-time" name="time" type="time" className="input" /></div>
        <div className="field"><label htmlFor="oc-note">ملاحظة</label><input id="oc-note" name="note" className="input" autoComplete="off" /></div>
        {state.error && <p className="err" role="alert">{state.error}</p>}
        <button className="btn btn-primary" type="submit" disabled={pending}>{pending ? 'لحظة…' : 'سجّل الرصيد الافتتاحي'}</button>
      </form>
    </Sheet>
  );
}
