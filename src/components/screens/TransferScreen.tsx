'use client';

import { useRouter } from 'next/navigation';
import { useActionState, useState } from 'react';
import { ListPicker } from '@/components/screens/ListPicker';
import { type WalletChoice, CostLines, emptyLine, linesJson } from '@/components/screens/ReceiveScreen';
import { ProductTile } from '@/components/ui/ProductTile';
import { Sheet } from '@/components/ui/Sheet';
import { formatDecimalString } from '@/core/money/format';
import type { TransferView } from '@/core/transfers/view';
import type { TransferState } from '@/app/(app)/stock/transfers/actions';

type Act = (prev: TransferState, fd: FormData) => Promise<TransferState>;
const fig = (v: string, places = 3) => formatDecimalString(v, places).replace(/(\.\d*?)0+$/, '$1').replace(/\.$/, '');
const ltr = (s: string) => <bdi dir="ltr">{s}</bdi>;
const chipOf = (status: string) => (status === 'SENT' || status === 'DRAFT' || status === 'AWAITING_COUNTER' ? 'chip-warn' : status === 'RECEIVED' ? 'chip-ok' : status === 'RECEIVED_WITH_DIFFERENCE' ? 'chip-bad' : '');

function useSheet(action: Act, onClose: () => void) {
  const router = useRouter();
  return useActionState<TransferState, FormData>(async (p, fd) => {
    const r = await action(p, fd);
    if (r.ok) { onClose(); router.refresh(); }
    return r;
  }, {});
}

/** One transfer: where from and to, the state, the pieces; «قبل / بعد» of both warehouses; behind a tap the costs. The one filled button is the next step: «أرسل» on a draft, «استلمت» on the road. */
export function TransferScreen({ view, wallets, can, send, receive, addCost, cancel }: {
  view: TransferView;
  wallets: WalletChoice[];
  can: { send: boolean; receive: boolean; cost: boolean; seeCost: boolean };
  send: Act;
  receive: Act;
  addCost: Act;
  cancel: Act;
}) {
  const [sheet, setSheet] = useState<null | 'receive' | 'cost' | 'cancel'>(null);
  const router = useRouter();
  const close = () => setSheet(null);
  const done = view.status === 'RECEIVED' || view.status === 'RECEIVED_WITH_DIFFERENCE';
  const pieces = view.lines.reduce((a, l) => a + (Number.parseFloat(done ? l.qtyReceived ?? '0' : l.qtySent ?? '0') || 0), 0);
  const showPieces = done || view.lines.every((l) => l.qtySent !== null);
  return (
    <div style={{ display: 'grid', gap: 14 }}>
      <section className="hero" aria-label="ملخّص النقل">
        <div className="route" data-state={view.status}>
          <span className="stop"><small className="note">من</small><b>{view.fromName}</b></span>
          <span className="rail" aria-hidden="true" />
          <span className="stop"><small className="note">إلى</small><b>{view.toName}</b></span>
        </div>
        <div className="hero-top">
          <div className="grow">
            <span className="note">{done ? 'القطع اللي وصلت' : 'القطع'}</span>
            {showPieces ? <span className="hero-fig">{ltr(fig(String(pieces)))}</span> : <span className="hero-fig note">—</span>}
          </div>
        </div>
        <div className="hero-sub">
          <span className={`chip chip-big chip-dot ${chipOf(view.status)}`}>{view.statusLabel}</span>
          {view.hasDifference && <span className="chip chip-big chip-bad">في فرق بالعدّ</span>}
          {can.seeCost && view.totalCost && view.totalCost !== '0.000000' && <span className="chip chip-big">كلف {ltr(fig(view.totalCost))}</span>}
        </div>
      </section>

      <section className="card ba" aria-label="قبل وبعد">
        <h2>{done ? 'قبل / بعد' : 'الأصناف'}</h2>
        {view.lines.map((l) => (
          <div key={l.id} className="ba-row">
            <div className="mat">
              <ProductTile name={l.name} size="sm" />
              <span className="grow"><b>{l.name}</b>{l.variantLabel && <small className="note">{l.variantLabel}</small>}</span>
              <span className="mat-qty">{l.qtySent !== null || l.qtyReceived !== null ? ltr(fig(done ? l.qtyReceived ?? '0' : l.qtySent ?? '0')) : '—'}<small>{l.unitName}</small></span>
            </div>
            {done && l.fromBefore !== null && l.toBefore !== null && (
              <div className="ba-grid">
                <span className="note">{view.fromName}</span>
                <span className="ba-fig">{ltr(fig(l.fromBefore))} ← {ltr(fig(String(Number.parseFloat(l.fromBefore) - Number.parseFloat(l.qtySent ?? '0'))))}</span>
                <span className="note">{view.toName}</span>
                <span className="ba-fig">{ltr(fig(l.toBefore))} ← {ltr(fig(String(Number.parseFloat(l.toBefore) + Number.parseFloat(l.qtyReceived ?? '0'))))}</span>
                {l.unitCostOut && l.unitCostIn && <><span className="note">كلفة القطعة</span><span className="ba-fig">{ltr(fig(l.unitCostOut, 4))} ← {ltr(fig(l.unitCostIn, 4))}</span></>}
              </div>
            )}
            {done && l.qtySent !== null && l.qtyReceived !== null && Number.parseFloat(l.qtyReceived) < Number.parseFloat(l.qtySent) && (
              <p className="err">انبعت {ltr(fig(l.qtySent))} ووصل {ltr(fig(l.qtyReceived))}</p>
            )}
          </div>
        ))}
      </section>

      {can.seeCost && (
        <details className="card">
          <summary>التكاليف{view.costs ? ` (${view.costs.length + view.draftCosts})` : ''}</summary>
          <div style={{ display: 'grid', gap: 8, paddingTop: 8 }}>
            {view.costs?.length === 0 && view.draftCosts === 0 && <p className="note">ما انضافت كلفة.</p>}
            {view.draftCosts > 0 && <p className="note">في {view.draftCosts} كلفة مكتوبة بتنحسب لما ينبعث النقل.</p>}
            {view.costs?.map((c) => <p key={c.id} className="note">{c.typeName}: {ltr(fig(c.amountBase))}{c.commissionBase !== '0.000000' ? <> + عمولة {ltr(fig(c.commissionBase))}</> : null}</p>)}
            {can.cost && (view.status === 'SENT' || view.status === 'DRAFT') && <div className="btn-row"><button type="button" className="btn" onClick={() => setSheet('cost')}>أضف كلفة</button></div>}
          </div>
        </details>
      )}
      {view.note && <p className="note">{view.note}</p>}

      {view.status === 'DRAFT' && can.send && <SendForm action={send} />}
      {view.status === 'SENT' && can.receive && <button type="button" className="btn btn-primary" onClick={() => setSheet('receive')}>استلمت</button>}
      {(view.status === 'DRAFT' || view.status === 'SENT') && can.send && (
        <div className="btn-row"><button type="button" className="btn btn-ghost" onClick={() => setSheet('cancel')}>{view.status === 'DRAFT' ? 'احذف المسودة' : 'ألغِ النقل'}</button></div>
      )}

      {sheet === 'receive' && <ReceiveSheet view={view} wallets={wallets} canPay={can.cost} action={receive} onClose={close} />}
      {sheet === 'cost' && <CostSheet wallets={wallets} action={addCost} onClose={close} />}
      {sheet === 'cancel' && <CancelSheet view={view} action={cancel} onClose={close} onDone={() => router.push('/stock/transfers')} />}
    </div>
  );
}

function SendForm({ action }: { action: Act }) {
  const router = useRouter();
  const [state, act, pending] = useActionState<TransferState, FormData>(async (p, fd) => {
    const r = await action(p, fd);
    if (r.ok) router.refresh();
    return r;
  }, {});
  return (
    <form action={act} style={{ display: 'grid', gap: 8 }}>
      {state.error && <p className="err" role="alert">{state.error}</p>}
      <button type="submit" className="btn btn-primary" disabled={pending}>{pending ? 'لحظة…' : 'أرسل'}</button>
    </form>
  );
}

/** The receiver types what she counted, line by line. The sent figure is not on this sheet, and not on the page for her either. */
function ReceiveSheet({ view, wallets, canPay, action, onClose }: { view: TransferView; wallets: WalletChoice[]; canPay: boolean; action: Act; onClose: () => void }) {
  const [state, act, pending] = useSheet(action, onClose);
  const [counts, setCounts] = useState<Record<string, string>>({});
  const [costs, setCosts] = useState(() => [emptyLine(wallets[0]?.id ?? '')]);
  const all = view.lines.every((l) => (counts[l.id] ?? '').trim() !== '');
  return (
    <Sheet title="استلمت" onClose={onClose}>
      <form action={act} style={{ display: 'grid', gap: 14 }}>
        <p className="note">عدّ اللي وصل بإيدك واكتب العدد لكل صنف. الصفر رقم كمان.</p>
        {view.lines.map((l) => (
          <div key={l.id} className="qty-row">
            <label className="grow" htmlFor={`rc-${l.id}`}><b>{l.name}</b>{l.variantLabel ? <> · {l.variantLabel}</> : null} <small className="note">({l.unitName})</small></label>
            <input id={`rc-${l.id}`} className="input" inputMode="decimal" dir="ltr" autoComplete="off" value={counts[l.id] ?? ''} onChange={(e) => setCounts((c) => ({ ...c, [l.id]: e.target.value }))} />
          </div>
        ))}
        {canPay && (
          <details>
            <summary>كلفة بالاستلام</summary>
            <div style={{ paddingTop: 10 }}><CostLines lines={costs} wallets={wallets} onChange={setCosts} idPrefix="rc-c" /></div>
          </details>
        )}
        <input type="hidden" name="counts" value={JSON.stringify(view.lines.map((l) => ({ lineId: l.id, qty: counts[l.id] ?? '' })))} />
        <input type="hidden" name="costs" value={canPay ? linesJson(costs) : '[]'} />
        {state.error && <p className="err" role="alert">{state.error}</p>}
        <button className="btn btn-primary" type="submit" disabled={pending || !all}>{pending ? 'لحظة…' : 'سجّل الوصول'}</button>
      </form>
    </Sheet>
  );
}

function CostSheet({ wallets, action, onClose }: { wallets: WalletChoice[]; action: Act; onClose: () => void }) {
  const [state, act, pending] = useSheet(action, onClose);
  const [type, setType] = useState<string | null>(null);
  const [walletId, setWalletId] = useState(wallets[0]?.id ?? '');
  const w = wallets.find((x) => x.id === walletId);
  return (
    <Sheet title="أضف كلفة" onClose={onClose}>
      <form action={act} style={{ display: 'grid', gap: 14 }}>
        <ListPicker list="cost-types" label="نوع الكلفة" value={type} onChange={setType} name="costTypeId" required />
        <div className="field"><label htmlFor="tc-amount">المبلغ {w ? <>({ltr(w.currencyCode)})</> : null}</label><input id="tc-amount" name="amount" className="input" inputMode="decimal" dir="ltr" required autoComplete="off" /></div>
        <div className="field"><label htmlFor="tc-wallet">انحسب من محفظة</label><select id="tc-wallet" name="walletId" className="select" value={walletId} onChange={(e) => setWalletId(e.target.value)} required>{wallets.map((x) => <option key={x.id} value={x.id}>{x.label}</option>)}</select></div>
        <details><summary>عمولة</summary><div className="field" style={{ marginTop: 8 }}><label htmlFor="tc-comm">العمولة</label><input id="tc-comm" name="commission" className="input" inputMode="decimal" dir="ltr" autoComplete="off" /></div></details>
        {state.error && <p className="err" role="alert">{state.error}</p>}
        <button className="btn btn-primary" type="submit" disabled={pending}>{pending ? 'لحظة…' : 'أضف الكلفة'}</button>
      </form>
    </Sheet>
  );
}

function CancelSheet({ view, action, onClose, onDone }: { view: TransferView; action: Act; onClose: () => void; onDone: () => void }) {
  const [state, act, pending] = useActionState<TransferState, FormData>(async (p, fd) => {
    const r = await action(p, fd);
    if (r.ok) onDone();
    return r;
  }, {});
  const draft = view.status === 'DRAFT';
  return (
    <Sheet title={draft ? 'احذف المسودة' : 'ألغِ النقل'} onClose={onClose}>
      <form action={act} style={{ display: 'grid', gap: 14 }}>
        <p className="note">{draft ? 'المسودة ما أخدت شي ولا دفعت شي. بتنلغي وبس.' : 'القطع بترجع لنفس الدفعات اللي طلعت منها بنفس أسعارها، والكلف اللي انحسبت بترجع لمحافظها.'}</p>
        {state.error && <p className="err" role="alert">{state.error}</p>}
        <button className="btn btn-danger" type="submit" disabled={pending}>{pending ? 'لحظة…' : draft ? 'احذفها' : 'ألغِ النقل ورجّع القطع'}</button>
      </form>
    </Sheet>
  );
}
