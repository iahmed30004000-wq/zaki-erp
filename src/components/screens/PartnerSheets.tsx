'use client';

import { useActionState, useEffect, useRef, useState } from 'react';
import { Sheet } from '@/components/ui/Sheet';
import { formatDecimalString } from '@/core/money/format';
import { SHARE_TOTAL, activeSharesTotal } from '@/core/partners/statement';
import type { AfterPreview, PartnerState } from '@/app/(app)/money/partners/actions';

type FormAction = (prev: PartnerState, fd: FormData) => Promise<PartnerState>;
export interface Choice { id: string; label: string }
export interface WalletChoice extends Choice { currencyCode: string }
export interface PartnerChoice extends Choice { balanceNote?: string }
export interface ShareDraft { key: string; id: string; name: string; share: string; active: boolean }

/** «سحب جديد»: who, from which wallet, how much — and under it what the statement would say after it. A draw is never refused for being above the share. */
export function MoveSheet({ partners, wallets, stores, today, action, preview, onClose }: {
  partners: PartnerChoice[];
  wallets: WalletChoice[];
  stores: Choice[];
  today: string;
  action: FormAction;
  preview: (fd: FormData) => Promise<{ preview?: AfterPreview; hint?: string }>;
  onClose: () => void;
}) {
  const [state, act, pending] = useActionState<PartnerState, FormData>(async (p, fd) => {
    const r = await action(p, fd);
    if (r.ok) onClose();
    return r;
  }, {});
  const [f, setF] = useState({ kind: 'DRAW', partnerId: partners[0]?.id ?? '', walletId: wallets[0]?.id ?? '', amount: '', day: today });
  const set = (patch: Partial<typeof f>) => setF((x) => ({ ...x, ...patch }));
  const wallet = wallets.find((w) => w.id === f.walletId);
  const [shown, setShown] = useState<{ preview?: AfterPreview; hint?: string }>({});
  const seq = useRef(0);
  useEffect(() => {
    const mine = ++seq.current;
    if (!f.amount.trim()) return;
    const t = setTimeout(() => {
      const fd = new FormData();
      for (const [k, v] of Object.entries(f)) fd.set(k, v);
      void preview(fd).then((r) => mine === seq.current && setShown(r));
    }, 350);
    return () => clearTimeout(t);
  }, [f, preview]);
  const fig = (v: string, places: number) => formatDecimalString(v, places);
  const p = shown.preview;
  return (
    <Sheet title="سحب جديد" onClose={onClose}>
      <form action={act} style={{ display: 'grid', gap: 14 }}>
        <div className="field">
          <span id="pm-kind-l">شو صار؟</span>
          <div className="chips" role="group" aria-labelledby="pm-kind-l">
            <button type="button" className="chipbtn" aria-pressed={f.kind === 'DRAW'} onClick={() => set({ kind: 'DRAW' })}>سحب</button>
            <button type="button" className="chipbtn" aria-pressed={f.kind === 'INJECTION'} onClick={() => set({ kind: 'INJECTION' })}>إيداع</button>
          </div>
          <input type="hidden" name="kind" value={f.kind} />
        </div>
        <div className="field">
          <label htmlFor="pm-partner">الشريك</label>
          <select id="pm-partner" name="partnerId" className="select" value={f.partnerId} onChange={(e) => set({ partnerId: e.target.value })} required>
            {partners.map((x) => <option key={x.id} value={x.id}>{x.label}</option>)}
          </select>
        </div>
        <div className="field">
          <label htmlFor="pm-wallet">{f.kind === 'DRAW' ? 'من محفظة' : 'إلى محفظة'}</label>
          <select id="pm-wallet" name="walletId" className="select" value={f.walletId} onChange={(e) => set({ walletId: e.target.value })} required>
            {wallets.map((w) => <option key={w.id} value={w.id}>{w.label} ({w.currencyCode})</option>)}
          </select>
        </div>
        <div className="field">
          <label htmlFor="pm-amount">المبلغ {wallet ? <>(<bdi dir="ltr">{wallet.currencyCode}</bdi>)</> : null}</label>
          <input id="pm-amount" name="amount" className="input" inputMode="decimal" dir="ltr" required autoComplete="off" value={f.amount} onChange={(e) => set({ amount: e.target.value })} />
        </div>
        <div className="field"><label htmlFor="pm-day">اليوم</label><input id="pm-day" name="day" type="date" className="input" value={f.day} max={today} required onChange={(e) => set({ day: e.target.value })} /></div>
        <details>
          <summary>متجر وملاحظة</summary>
          <div style={{ display: 'grid', gap: 14, marginTop: 12 }}>
            <div className="field">
              <label htmlFor="pm-store">المتجر (إذا غير متجر المحفظة)</label>
              <select id="pm-store" name="storeId" className="select" defaultValue="">
                <option value="">حسب المحفظة</option>
                {stores.map((s) => <option key={s.id} value={s.id}>{s.label}</option>)}
              </select>
            </div>
            <div className="field"><label htmlFor="pm-note">ملاحظة</label><input id="pm-note" name="note" className="input" autoComplete="off" /></div>
          </div>
        </details>
        <section aria-label="بعد هالحركة" className="card" style={{ display: 'grid', gap: 6 }}>
          <h3 style={{ fontSize: 16, color: 'var(--sys-heading)' }}>بعد هالحركة</h3>
          {p && f.amount.trim() ? (
            <>
              <p className="note">بعملة الحساب (<bdi dir="ltr">{p.baseCurrency}</bdi>): <b><bdi dir="ltr">{fig(p.baseValue, 2)}</bdi></b></p>
              <p className="note">سحوباته بتصير: <b><bdi dir="ltr">{fig(p.draws, 2)}</bdi></b></p>
              {p.balance === null ? (
                <p className="note">الرصيد بيظهر لما يتحسب الربح الحقيقي.</p>
              ) : p.broken && !/^0(\.0+)?$/.test(p.broken) ? (
                <p className="err" role="status">بيصير مكسور عليه <bdi dir="ltr">{fig(p.broken, 2)}</bdi> — بينسجّل وما بنمنعه.</p>
              ) : (
                <p className="note">الرصيد بعدها: <b><bdi dir="ltr">{fig(p.balance, 2)}</bdi></b></p>
              )}
            </>
          ) : (
            <p className="note" role="status">{!f.amount.trim() ? 'اكتب المبلغ وبتشوف شو بيصير بحسابه' : shown.hint ?? 'لحظة…'}</p>
          )}
        </section>
        {state.error && <p className="err" role="alert">{state.error}</p>}
        <button className="btn btn-primary" type="submit" disabled={pending || partners.length === 0 || wallets.length === 0}>{pending ? 'لحظة…' : f.kind === 'DRAW' ? 'سجّل السحب' : 'سجّل الإيداع'}</button>
      </form>
    </Sheet>
  );
}

/** «الشركاء ونسبهم»: one row per partner, the total printed live, and the save refused until the active shares make exactly 100. */
export function SharesSheet({ initial, action, onClose }: { initial: ShareDraft[]; action: FormAction; onClose: () => void }) {
  const [state, act, pending] = useActionState<PartnerState, FormData>(async (p, fd) => {
    const r = await action(p, fd);
    if (r.ok) onClose();
    return r;
  }, {});
  const [rows, setRows] = useState<ShareDraft[]>(initial);
  const total = activeSharesTotal(rows.map((r) => ({ name: r.name, sharePercent: r.share, isActive: r.active })));
  const exact = total.equals(SHARE_TOTAL);
  const patch = (key: string, p: Partial<ShareDraft>) => setRows((a) => a.map((r) => (r.key === key ? { ...r, ...p } : r)));
  return (
    <Sheet title="الشركاء ونسبهم" onClose={onClose}>
      <form action={act} style={{ display: 'grid', gap: 14 }}>
        <p className="note">مجموع نسب الشركاء الشغّالين لازم يكون 100 بالضبط. اللي بتوقّفه بيضل اسمه بسحوباته.</p>
        {rows.map((r, i) => (
          <div key={r.key} className="card" style={{ display: 'grid', gap: 10 }}>
            <input type="hidden" name="row" value={r.key} />
            <input type="hidden" name={`id:${r.key}`} value={r.id} />
            <div className="field"><label htmlFor={`sh-n-${r.key}`}>اسم الشريك {i + 1}</label><input id={`sh-n-${r.key}`} name={`name:${r.key}`} className="input" autoComplete="off" value={r.name} onChange={(e) => patch(r.key, { name: e.target.value })} /></div>
            <div className="field"><label htmlFor={`sh-s-${r.key}`}>نسبته (٪)</label><input id={`sh-s-${r.key}`} name={`share:${r.key}`} className="input" inputMode="decimal" dir="ltr" autoComplete="off" value={r.share} onChange={(e) => patch(r.key, { share: e.target.value })} /></div>
            <label className="check"><input type="checkbox" name={`active:${r.key}`} checked={r.active} onChange={(e) => patch(r.key, { active: e.target.checked })} /> شغّال</label>
          </div>
        ))}
        <button type="button" className="btn" onClick={() => setRows((a) => [...a, { key: `n${a.length}-${Date.now()}`, id: '', name: '', share: '', active: true }])}>+ شريك</button>
        <p className={exact ? 'note' : 'err'} role="status">المجموع: <bdi dir="ltr">{total.toString()}</bdi> من <bdi dir="ltr">100</bdi></p>
        {state.error && <p className="err" role="alert">{state.error}</p>}
        <button className="btn btn-primary" type="submit" disabled={pending || !exact}>{pending ? 'لحظة…' : 'احفظ'}</button>
      </form>
    </Sheet>
  );
}
