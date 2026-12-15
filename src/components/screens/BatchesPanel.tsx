'use client';

import { useActionState, useState } from 'react';
import { ListPicker } from '@/components/screens/ListPicker';
import { CostLines, type Line, type WalletChoice, emptyLine, linesJson } from '@/components/screens/ReceiveScreen';
import { Sheet } from '@/components/ui/Sheet';
import { formatDecimalString } from '@/core/money/format';
import type { BatchRow } from '@/core/stock/figures';
import type { StockState } from '@/app/(app)/stock/receive/actions';

type Act = (id: string, prev: StockState, fd: FormData) => Promise<StockState>;
const fig = (v: string, places = 3) => formatDecimalString(v, places).replace(/(\.\d*?)0+$/, '$1').replace(/\.$/, '');
const ltr = (s: string) => <bdi dir="ltr">{s}</bdi>;
const APPLIES: Record<string, string> = { ALL_UNITS: 'على كل القطع', REMAINING_UNITS: 'على القطع اللي ضلت' };

/** The batches of one item, oldest first: its count, its own unit cost, its age. Cost words are cut on the server for a person without the cost key. */
export function BatchesPanel({ rows, baseCurrency, wallets, today, canAddCost, addCost, priceIt, correct }: {
  rows: BatchRow[];
  baseCurrency: string;
  wallets: WalletChoice[];
  today: string;
  canAddCost: boolean;
  addCost: Act;
  priceIt: Act;
  correct: Act;
}) {
  const [open, setOpen] = useState<{ kind: 'cost' | 'price' | 'fix'; row: BatchRow } | null>(null);
  if (rows.length === 0) return <p className="note">ما في دفعات فيها قطع. استلم دفعة من «استلام دفعة».</p>;
  return (
    <div className="card" role="list" aria-label="الدفعات">
      {rows.map((b) => (
        <div key={b.id} className="mv-row" role="listitem" aria-label={`دفعة ${b.number}`}>
          <div className="mv-main">
            <span className="grow">
              <b>{ltr(b.number)}</b> · {b.warehouseName}<br />
              <small className="note">{ltr(fig(b.qtyOnHand))} من {ltr(fig(b.qtyIn))} · من {b.ageDays} يوم</small>
            </span>
            {b.costPending ? <span className="chip chip-warn">بدون سعر</span> : b.unitCost ? <b>{ltr(fig(b.unitCost, 4))}</b> : null}
          </div>
          <div className="btn-row">
            {b.isNext && <span className="chip chip-ok">الجاي بالدور</span>}
            {b.status === 'CLOSED' && <span className="chip">خلصت</span>}
          </div>
          <details>
            <summary>تفاصيل</summary>
            <div style={{ display: 'grid', gap: 6, paddingTop: 8 }}>
              {b.supplierName && <p className="note">من: {b.supplierName}</p>}
              <p className="note">استلام: {b.receivedAt.slice(0, 10)}</p>
              {b.variants.length > 0 && <p className="note">{b.variants.map((v) => `${v.label}: ${fig(v.qtyOnHand)}`).join(' · ')}</p>}
              {b.valueBase !== null && <p className="note">قيمة اللي ضل: {ltr(fig(b.valueBase))} {ltr(baseCurrency)}</p>}
              {b.costLines?.map((l) => (
                <p key={l.id} className="note">{l.costTypeName}: {l.amountBase === null ? <>{ltr(fig(l.amount))} {ltr(l.currencyCode)} — بده سعر صرف{l.commissionAmount ? <> (+ عمولة {ltr(fig(l.commissionAmount))})</> : null}</> : ltr(fig(l.amountBase))}{l.commissionBase !== '0.000000' ? <> + عمولة {ltr(fig(l.commissionBase))}</> : null} · {l.day} · {APPLIES[l.appliesTo] ?? ''}</p>
              ))}
              {b.corrections > 1 && <p className="note">تصحيحات السعر: {b.corrections - 1}</p>}
              {b.proofFileId ? <p className="note"><a href={`/api/stock/proof/${b.proofFileId}`} target="_blank" rel="noreferrer">صورة الاستلام</a></p> : b.proofNote ? <p className="note">بدون صورة: {b.proofNote}</p> : null}
              {canAddCost && b.status !== 'CLOSED' && (
                <div className="btn-row">
                  {b.costPending && b.costLines?.some((l) => l.amountBase === null) ? <span className="chip chip-warn">بينتظر سعر الصرف</span> : b.costPending ? <button type="button" className="btn" onClick={() => setOpen({ kind: 'price', row: b })}>اكتب السعر</button> : (
                    <>
                      <button type="button" className="btn" onClick={() => setOpen({ kind: 'cost', row: b })}>أضف كلفة</button>
                      <button type="button" className="btn btn-ghost" onClick={() => setOpen({ kind: 'fix', row: b })}>صحّح السعر</button>
                    </>
                  )}
                </div>
              )}
            </div>
          </details>
        </div>
      ))}
      {open?.kind === 'cost' && <CostSheet row={open.row} wallets={wallets} today={today} action={addCost} onClose={() => setOpen(null)} />}
      {open?.kind === 'price' && <PriceSheet row={open.row} wallets={wallets} today={today} action={priceIt} onClose={() => setOpen(null)} />}
      {open?.kind === 'fix' && <FixSheet row={open.row} wallets={wallets} today={today} action={correct} onClose={() => setOpen(null)} />}
    </div>
  );
}

function useSheetAction(action: Act, id: string, onClose: () => void) {
  return useActionState<StockState, FormData>(async (p, fd) => {
    const r = await action(id, p, fd);
    if (r.ok) onClose();
    return r;
  }, {});
}

function DayField({ id, today }: { id: string; today: string }) {
  return (
    <div className="field">
      <label htmlFor={id}>اليوم</label>
      <input id={id} name="day" type="date" className="input" dir="ltr" defaultValue={today} max={today} required />
    </div>
  );
}

/** «أضف كلفة»: freight that came later. It rises the units LEFT; the ones already gone keep the cost they left with. */
function CostSheet({ row, wallets, today, action, onClose }: { row: BatchRow; wallets: WalletChoice[]; today: string; action: Act; onClose: () => void }) {
  const [state, act, pending] = useSheetAction(action, row.id, onClose);
  const [type, setType] = useState<string | null>(null);
  const [walletId, setWalletId] = useState(wallets[0]?.id ?? '');
  const w = wallets.find((x) => x.id === walletId);
  return (
    <Sheet title={`أضف كلفة على ${row.number}`} onClose={onClose}>
      <form action={act} style={{ display: 'grid', gap: 14 }}>
        <p className="note">الكلفة بتنوزّع على القطع اللي ضلت ({fig(row.qtyOnHand)}). القطع اللي طلعت قبل بتضل بكلفتها.</p>
        <ListPicker list="cost-types" label="نوع الكلفة" value={type} onChange={setType} name="costTypeId" required />
        <div className="field"><label htmlFor="ac-amount">المبلغ {w ? <>({ltr(w.currencyCode)})</> : null}</label><input id="ac-amount" name="amount" className="input" inputMode="decimal" dir="ltr" required autoComplete="off" /></div>
        <div className="field"><label htmlFor="ac-wallet">انحسب من محفظة</label><select id="ac-wallet" name="walletId" className="select" value={walletId} onChange={(e) => setWalletId(e.target.value)} required>{wallets.map((x) => <option key={x.id} value={x.id}>{x.label}</option>)}</select></div>
        <details><summary>عمولة</summary><div className="field" style={{ marginTop: 8 }}><label htmlFor="ac-comm">العمولة</label><input id="ac-comm" name="commission" className="input" inputMode="decimal" dir="ltr" autoComplete="off" /></div></details>
        <DayField id="ac-day" today={today} />
        {state.error && <p className="err" role="alert">{state.error}</p>}
        <button className="btn btn-primary" type="submit" disabled={pending}>{pending ? 'لحظة…' : 'أضف الكلفة'}</button>
      </form>
    </Sheet>
  );
}

/** The first price of a batch received «بدون سعر» — written once. */
function PriceSheet({ row, wallets, today, action, onClose }: { row: BatchRow; wallets: WalletChoice[]; today: string; action: Act; onClose: () => void }) {
  const [state, act, pending] = useSheetAction(action, row.id, onClose);
  const [lines, setLines] = useState<Line[]>(() => [emptyLine(wallets[0]?.id ?? '')]);
  return (
    <Sheet title={`سعر ${row.number}`} onClose={onClose}>
      <form action={act} style={{ display: 'grid', gap: 14 }}>
        <p className="note">السعر الأول بينكتب مرة وحدة. بعده أي تغيير بيكون تصحيح برقم وسبب.</p>
        <CostLines lines={lines} wallets={wallets} onChange={setLines} idPrefix="pr" />
        <div className="btn-row"><button type="button" className="btn btn-ghost" onClick={() => setLines((l) => [...l, emptyLine(wallets[0]?.id ?? '')])}>+ كلفة ثانية</button></div>
        <input type="hidden" name="lines" value={linesJson(lines)} />
        <DayField id="pr-day" today={today} />
        {state.error && <p className="err" role="alert">{state.error}</p>}
        <button className="btn btn-primary" type="submit" disabled={pending}>{pending ? 'لحظة…' : 'احفظ السعر'}</button>
      </form>
    </Sheet>
  );
}

/** A numbered correction: a signed amount (+ it cost more, − less) from a wallet, with its reason. The old rows stay. */
function FixSheet({ row, wallets, today, action, onClose }: { row: BatchRow; wallets: WalletChoice[]; today: string; action: Act; onClose: () => void }) {
  const [state, act, pending] = useSheetAction(action, row.id, onClose);
  const [walletId, setWalletId] = useState(wallets[0]?.id ?? '');
  const w = wallets.find((x) => x.id === walletId);
  return (
    <Sheet title={`صحّح سعر ${row.number}`} onClose={onClose}>
      <form action={act} style={{ display: 'grid', gap: 14 }}>
        <p className="note">اكتب الفرق: بالموجب لو كلّفت أكتر، وبالسالب لو كلّفت أقل. بيوصل للقطع اللي ضلت، وحصة اللي طلع بتنكتب فرق سعر.</p>
        <div className="field"><label htmlFor="fx-amount">الفرق {w ? <>({ltr(w.currencyCode)})</> : null}</label><input id="fx-amount" name="amount" className="input" inputMode="decimal" dir="ltr" required autoComplete="off" /></div>
        <div className="field"><label htmlFor="fx-wallet">المحفظة</label><select id="fx-wallet" name="walletId" className="select" value={walletId} onChange={(e) => setWalletId(e.target.value)} required>{wallets.map((x) => <option key={x.id} value={x.id}>{x.label}</option>)}</select></div>
        <div className="field"><label htmlFor="fx-reason">السبب</label><input id="fx-reason" name="reason" className="input" required autoComplete="off" /></div>
        <DayField id="fx-day" today={today} />
        {state.error && <p className="err" role="alert">{state.error}</p>}
        <button className="btn btn-primary" type="submit" disabled={pending}>{pending ? 'لحظة…' : 'سجّل التصحيح'}</button>
      </form>
    </Sheet>
  );
}
