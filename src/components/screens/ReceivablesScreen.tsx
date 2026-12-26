'use client';

import { useActionState, useState } from 'react';
import { Sheet } from '@/components/ui/Sheet';
import type { ReceivableRow } from '@/core/damage/view';
import { formatDecimalString } from '@/core/money/format';
import type { ReceivableState } from '@/app/(app)/money/receivables/actions';

const fig = (v: string) => formatDecimalString(v, 3).replace(/(\.\d*?)0+$/, '$1').replace(/\.$/, '');
const ltr = (s: string) => <bdi dir="ltr" className="nw">{s}</bdi>;

/** The claims: who owes, how much, since when. «استلمت التعويض» opens a sheet with the wallet and what arrived; its one filled button closes the claim. */
export interface OffsetTarget { id: string; statement: string; matchedOn: string; room: string; currencyCode: string }

export function ReceivablesScreen({ rows, total, baseCurrency, done, today, canSettle, wallets, settle, payBack, offsets = {}, offset }: {
  rows: ReceivableRow[];
  total: string;
  baseCurrency: string;
  done: boolean;
  today: string;
  canSettle: boolean;
  wallets: { id: string; label: string; currencyCode: string }[];
  settle: (id: string, prev: ReceivableState, fd: FormData) => Promise<ReceivableState>;
  payBack: (id: string, prev: ReceivableState, fd: FormData) => Promise<ReceivableState>;
  offsets?: Record<string, OffsetTarget[]>;
  offset?: (id: string, prev: ReceivableState, fd: FormData) => Promise<ReceivableState>;
}) {
  const [open, setOpen] = useState<ReceivableRow | null>(null);
  const [paying, setPaying] = useState<ReceivableRow | null>(null);
  return (
    <>
      {!done && rows.length > 0 && (
        <section className="card hero" aria-label="المجموع">
          <span className="note">المطلوب لنا</span>
          <b className="hero-fig">{ltr(fig(total))} <small>{ltr(baseCurrency)}</small></b>
        </section>
      )}
      {rows.length === 0 ? (
        <div className="empty"><h2>{done ? 'ما في شي انسدّ' : 'ما في مستحقات'}</h2><p>{done ? 'أول ما ينسدّ مستحق بيظهر هون.' : 'لما قطع تنعتمد «معوَّض» أو كشف شركة شحن ينعلن مطابق، بيفتح مستحق هون.'}</p></div>
      ) : (
        <div className="order-list" role="list" aria-label="المستحقات">
          {rows.map((r) => (
            <div key={r.id} role="listitem" className="order-row">
              <span className="grow">
                <b>{r.debtorRef}</b>
                <small className="note">{r.kind === 'COURIER_STATEMENT' ? (r.amount.startsWith('-') ? 'تصحيح كشف — علينا للشركة' : 'كشف شركة شحن') : r.debtorLabel} · {ltr(r.number)}{r.docNumber ? <> · {ltr(r.docNumber)}</> : null} · {ltr(r.openedOn)}</small>
              </span>
              <span className="side-fig">
                <b>{ltr(fig(r.amount))}</b>
                {done ? <span className="chip chip-dot chip-ok">{r.amount.startsWith('-') ? 'اندفع' : 'وصل'} {r.settledOn ? ltr(r.settledOn) : null}</span> : r.kind === 'COURIER_STATEMENT' ? (r.amount.startsWith('-') && canSettle ? <button type="button" className="btn" onClick={() => setPaying(r)}>سدّ المستحق السالب</button> : <span className="chip chip-dot chip-warn">{r.amount.startsWith('-') ? 'علينا للشركة' : 'بانتظار كشف الشحن'}</span>) : canSettle ? <button type="button" className="btn" onClick={() => setOpen(r)}>استلمت التعويض</button> : <small className="note">مفتوح</small>}
              </span>
            </div>
          ))}
        </div>
      )}
      {paying && <PayBackSheet row={paying} today={today} wallets={wallets} payBack={payBack} targets={offsets[paying.id] ?? []} offset={offset} onClose={() => setPaying(null)} />}
      {open && <SettleSheet row={open} today={today} wallets={wallets} baseCurrency={baseCurrency} settle={settle} onClose={() => setOpen(null)} />}
    </>
  );
}

function SettleSheet({ row, today, wallets, baseCurrency, settle, onClose }: {
  row: ReceivableRow; today: string; wallets: { id: string; label: string; currencyCode: string }[]; baseCurrency: string;
  settle: (id: string, prev: ReceivableState, fd: FormData) => Promise<ReceivableState>; onClose: () => void;
}) {
  const [state, act, busy] = useActionState<ReceivableState, FormData>(async (p, fd) => {
    const r = await settle(row.id, p, fd);
    if (r.ok && !r.note) onClose();
    return r;
  }, {});
  const sameCur = wallets.filter((w) => w.currencyCode === row.currencyCode);
  const [walletId, setWalletId] = useState((sameCur[0] ?? wallets[0])?.id ?? '');
  const w = wallets.find((x) => x.id === walletId);
  return (
    <Sheet title="استلمت التعويض" onClose={onClose}>
      <form action={act} style={{ display: 'grid', gap: 14 }}>
        <p className="note">{row.debtorRef} — المطلوب {ltr(fig(row.amount))} {ltr(baseCurrency)}. اكتب اللي وصل فعلاً، والفرق بينكتب خسارة أو دخل تاني.</p>
        <div className="field"><label htmlFor="rs-w">وين نزل المبلغ؟</label><select id="rs-w" name="walletId" className="select" value={walletId} onChange={(e) => setWalletId(e.target.value)} required>{wallets.map((x) => <option key={x.id} value={x.id}>{x.label}</option>)}</select></div>
        <div className="field"><label htmlFor="rs-a">كم وصل؟ {w ? <>({ltr(w.currencyCode)})</> : null}</label><input id="rs-a" name="amount" className="input" inputMode="decimal" dir="ltr" autoComplete="off" required /></div>
        <div className="field"><label htmlFor="rs-d">بأي يوم؟</label><input id="rs-d" name="day" type="date" className="input" defaultValue={today} dir="ltr" required /></div>
        {state.error && <p className="err" role="alert">{state.error}</p>}
        {state.ok && state.note ? (
          <>
            <p className="note" role="status">✔ انسجّل. ⚠️ {state.note} 🔧 اكتب سعر الصرف من «أسعار الصرف».</p>
            <button className="btn btn-primary" type="button" onClick={onClose}>تمام</button>
          </>
        ) : (
          <button className="btn btn-primary" type="submit" disabled={busy}>{busy ? 'لحظة…' : 'سجّل الاستلام'}</button>
        )}
      </form>
    </Sheet>
  );
}

/** What we owe back to a courier leaves a wallet of the same currency, whole, and the claim closes. One filled button. */
function PayBackSheet({ row, today, wallets, payBack, targets, offset, onClose }: {
  row: ReceivableRow; today: string; wallets: { id: string; label: string; currencyCode: string }[];
  payBack: (id: string, prev: ReceivableState, fd: FormData) => Promise<ReceivableState>;
  targets: OffsetTarget[]; offset?: (id: string, prev: ReceivableState, fd: FormData) => Promise<ReceivableState>; onClose: () => void;
}) {
  // two ways to close what we owe back: money out of a wallet, or taken off a next statement of the same courier (the owner presses it, never by itself)
  const [way, setWay] = useState<'wallet' | 'statement'>('wallet');
  const [state, act, busy] = useActionState<ReceivableState, FormData>(async (p, fd) => {
    const r = way === 'statement' && offset ? await offset(row.id, p, fd) : await payBack(row.id, p, fd);
    if (r.ok && !r.note) onClose();
    return r;
  }, {});
  const sameCur = wallets.filter((w) => w.currencyCode === row.currencyCode);
  const [walletId, setWalletId] = useState(sameCur[0]?.id ?? '');
  const [postingId, setPostingId] = useState(targets[0]?.id ?? '');
  const owed = row.amount.replace('-', '');
  const canWallet = sameCur.length > 0;
  const canStatement = !!offset && targets.length > 0;
  return (
    <Sheet title="سدّ المستحق السالب" onClose={onClose}>
      <form action={act} style={{ display: 'grid', gap: 14 }}>
        <p className="note">{row.debtorRef} — علينا {ltr(fig(owed))} {ltr(row.currencyCode)} بعد تصحيح كشف.</p>
        {offset && (
          <div className="chips" role="group" aria-label="كيف بينسدّ؟">
            <button type="button" className="chipbtn" aria-pressed={way === 'wallet'} onClick={() => setWay('wallet')}>من محفظة</button>
            <button type="button" className="chipbtn" aria-pressed={way === 'statement'} onClick={() => setWay('statement')}>اخصمه من كشف جاي</button>
          </div>
        )}
        {way === 'wallet' ? (
          <>
            <p className="note">بينصرف كامل المبلغ من المحفظة، والمستحق بينسدّ.</p>
            {!canWallet ? <p className="err" role="alert">ما في محفظة بعملة {row.currencyCode}.</p> : (
              <div className="field"><label htmlFor="pn-w">من أي محفظة؟</label><select id="pn-w" name="walletId" className="select" value={walletId} onChange={(e) => setWalletId(e.target.value)} required>{sameCur.map((x) => <option key={x.id} value={x.id}>{x.label}</option>)}</select></div>
            )}
            <div className="field"><label htmlFor="pn-d">بأي يوم؟</label><input id="pn-d" name="day" type="date" className="input" defaultValue={today} dir="ltr" required /></div>
          </>
        ) : (
          <>
            <p className="note">ما بتتحرك ولا محفظة: الكشف اللي بتختارو بيستنى أقل بهالمبلغ، ولما شركة الشحن تدفعه ناقص ما بيطلع فرق تحصيل.</p>
            {!canStatement ? <p className="err" role="alert">ما في كشف لـ«{row.debtorRef}» بعملة {row.currencyCode} لسا ما انقبض.</p> : (
              <div className="field"><label htmlFor="pn-s">من أي كشف؟</label><select id="pn-s" name="postingId" className="select" value={postingId} onChange={(e) => setPostingId(e.target.value)} required>{targets.map((t) => <option key={t.id} value={t.id}>{`كشف ${t.matchedOn} · بيساع ${fig(t.room)} ${t.currencyCode}`}</option>)}</select></div>
            )}
          </>
        )}
        {state.error && <p className="err" role="alert">{state.error}</p>}
        {state.ok && state.note ? (
          <>
            <p className="note" role="status">✔ انسجّل. ⚠️ {state.note} 🔧 اكتب سعر الصرف من «أسعار الصرف».</p>
            <button className="btn" type="button" onClick={onClose}>تمام</button>
          </>
        ) : (
          <button className="btn btn-primary" type="submit" disabled={busy || (way === 'wallet' ? !canWallet : !canStatement)}>{busy ? 'لحظة…' : way === 'wallet' ? 'سدّ المبلغ' : 'اخصمه من الكشف'}</button>
        )}
      </form>
    </Sheet>
  );
}
