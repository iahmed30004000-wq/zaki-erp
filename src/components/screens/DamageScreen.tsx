'use client';

import { useActionState, useState } from 'react';
import { ProductTile } from '@/components/ui/ProductTile';
import { Sheet } from '@/components/ui/Sheet';
import { DEBTOR_LABEL, EFFECT_TEXT, OUTCOME_LABEL } from '@/core/damage/words';
import type { DamageRow } from '@/core/damage/view';
import { formatDecimalString } from '@/core/money/format';
import type { DamageState } from '@/app/(app)/stock/damage/actions';

interface Choice { id: string; label: string }

const fig = (v: string, places = 3) => formatDecimalString(v, places).replace(/(\.\d*?)0+$/, '$1').replace(/\.$/, '');
const ltr = (s: string) => <bdi dir="ltr" className="nw">{s}</bdi>;
const chipOf = (s: string) => (s === 'PENDING' ? 'chip-warn' : s === 'APPROVED' ? 'chip-ok' : 'chip-bad');

/** The damage list and the sheet of one request. The person who decides sees what the units are worth (with the cost key) and picks what happened; the one who asked can only withdraw. */
export function DamageScreen({ rows, old, canApprove, expenseTypes, partners, wallets, approve, reject }: {
  rows: DamageRow[];
  old: boolean;
  canApprove: boolean;
  expenseTypes: Choice[];
  partners: Choice[];
  wallets: Choice[];
  approve: (id: string, prev: DamageState, fd: FormData) => Promise<DamageState>;
  reject: (id: string, prev: DamageState, fd: FormData) => Promise<DamageState>;
}) {
  const [open, setOpen] = useState<DamageRow | null>(null);
  if (rows.length === 0) {
    return <div className="empty"><h2>{old ? 'ما في شي قديم' : 'ما في شي بانتظار الاعتماد'}</h2><p>{old ? 'أول ما ينحسم طلب بيظهر هون.' : 'لما حدا يبلّغ عن إتلاف بيظهر هون.'}</p></div>;
  }
  return (
    <>
      <div className="order-list" role="list" aria-label="الإتلاف">
        {rows.map((r) => (
          <button key={r.id} type="button" role="listitem" className="order-row" style={{ textAlign: 'start' }} aria-label={`إتلاف ${r.number}`} onClick={() => setOpen(r)}>
            <ProductTile name={r.itemName} size="md" />
            <span className="grow">
              <b>{r.itemName}</b>
              <small className="note">{ltr(r.number)} · {r.reasonName} · {r.requestedBy}</small>
            </span>
            <span className="side-fig">
              <b>{ltr(fig(r.qty))}</b>
              <span className={`chip chip-dot ${chipOf(r.status)}`}>{r.outcomeLabel ?? r.statusLabel}</span>
            </span>
          </button>
        ))}
      </div>
      {open && <DamageSheet row={open} canApprove={canApprove && !old} expenseTypes={expenseTypes} partners={partners} wallets={wallets} approve={approve} reject={reject} onClose={() => setOpen(null)} />}
    </>
  );
}

function DamageSheet({ row, canApprove, expenseTypes, partners, wallets, approve, reject, onClose }: {
  row: DamageRow; canApprove: boolean; expenseTypes: Choice[]; partners: Choice[]; wallets: Choice[];
  approve: (id: string, prev: DamageState, fd: FormData) => Promise<DamageState>; reject: (id: string, prev: DamageState, fd: FormData) => Promise<DamageState>; onClose: () => void;
}) {
  const pending = row.status === 'PENDING';
  const mayDecide = pending && canApprove && !row.mine;
  const [outcome, setOutcome] = useState(row.defaultOutcome);
  const [ok, okAct, okBusy] = useActionState<DamageState, FormData>(async (p, fd) => {
    const r = await approve(row.id, p, fd);
    if (r.ok && !r.note && !r.info) onClose();
    return r;
  }, {});
  const [no, noAct, noBusy] = useActionState<DamageState, FormData>(async (p, fd) => {
    const r = await reject(row.id, p, fd);
    if (r.ok) onClose();
    return r;
  }, {});
  return (
    <Sheet title={`إتلاف ${row.number}`} onClose={onClose}>
      <div style={{ display: 'grid', gap: 14 }}>
        <dl className="kv">
          <div><dt>الصنف</dt><dd>{row.itemName}{row.orderNumber ? <> — بأمر تجميع <bdi dir="ltr">{row.orderNumber}</bdi></> : row.componentName ? <> — المكوّن: {row.componentName}</> : null}</dd></div>
          <div><dt>الكمية</dt><dd>{ltr(fig(row.qty))}</dd></div>
          <div><dt>المخزن</dt><dd>{row.warehouseName}</dd></div>
          <div><dt>النوع</dt><dd>{row.targetLabel}</dd></div>
          {row.batchNumbers.length > 0 && <div><dt>من دفعة</dt><dd>{row.batchNumbers.map((n) => <span key={n} className="nw">{ltr(n)} </span>)}</dd></div>}
          <div><dt>السبب</dt><dd>{row.reasonName}</dd></div>
          {row.note && <div><dt>ملاحظة</dt><dd>{row.note}</dd></div>}
          <div><dt>طلبه</dt><dd>{row.requestedBy} · {ltr(row.requestedOn)}</dd></div>
          {row.value !== null && <div><dt>قيمتها بسعر التكلفة</dt><dd>{ltr(fig(row.value, 3))}</dd></div>}
          {!pending && <div><dt>الحالة</dt><dd>{row.statusLabel}{row.outcomeLabel ? ` — ${row.outcomeLabel}` : ''}</dd></div>}
          {row.decidedBy && <div><dt>حسمه</dt><dd>{row.decidedBy} · {ltr(row.decidedOn ?? '')}</dd></div>}
          {row.debtor && <div><dt>التعويض على</dt><dd>{row.debtor}</dd></div>}
          {row.decisionNote && <div><dt>ملاحظة القرار</dt><dd>{row.decisionNote}</dd></div>}
        </dl>

        {mayDecide && (
          <form action={okAct} style={{ display: 'grid', gap: 12 }}>
            <div className="field">
              <label htmlFor="dm-out">شو صار فيها؟</label>
              <select id="dm-out" name="outcome" className="select" value={outcome} onChange={(e) => setOutcome(e.target.value)} required>
                {Object.entries(OUTCOME_LABEL).map(([id, label]) => <option key={id} value={id}>{label}</option>)}
              </select>
            </div>
            <p className="effect">{EFFECT_TEXT[outcome]}</p>
            {outcome === 'COMPENSATED' && (
              <>
                <div className="field">
                  <label htmlFor="dm-dk">مين بيعوّض؟</label>
                  <select id="dm-dk" name="debtorKind" className="select" defaultValue="COURIER" required>
                    {Object.entries(DEBTOR_LABEL).map(([id, label]) => <option key={id} value={id}>{label}</option>)}
                  </select>
                </div>
                <div className="field"><label htmlFor="dm-dr">اسمه</label><input id="dm-dr" name="debtorRef" className="input" autoComplete="off" required /></div>
              </>
            )}
            {outcome === 'EXPENSE' && (
              <div className="field">
                <label htmlFor="dm-et">نوع المصروف</label>
                <select id="dm-et" name="expenseTypeId" className="select" defaultValue={row.defaultExpenseTypeId ?? ''} required>
                  <option value="">اختار</option>
                  {expenseTypes.map((t) => <option key={t.id} value={t.id}>{t.label}</option>)}
                </select>
              </div>
            )}
            {outcome === 'PARTNER' && (
              <div className="field">
                <label htmlFor="dm-pt">أي شريك؟</label>
                <select id="dm-pt" name="partnerId" className="select" defaultValue="" required>
                  <option value="">اختار</option>
                  {partners.map((p) => <option key={p.id} value={p.id}>{p.label}</option>)}
                </select>
              </div>
            )}
            {outcome === 'SOLD_OUTSIDE' && (
              <>
                <div className="field">
                  <label htmlFor="dm-w">وين نزل المبلغ؟</label>
                  <select id="dm-w" name="walletId" className="select" defaultValue="" required>
                    <option value="">اختار المحفظة</option>
                    {wallets.map((w) => <option key={w.id} value={w.id}>{w.label}</option>)}
                  </select>
                </div>
                <div className="field"><label htmlFor="dm-sa">كم انقبض؟</label><input id="dm-sa" name="soldAmount" className="input" inputMode="decimal" dir="ltr" autoComplete="off" required /></div>
              </>
            )}
            <div className="field"><label htmlFor="dm-n">ملاحظة (اختياري)</label><input id="dm-n" name="note" className="input" autoComplete="off" /></div>
            {ok.error && <p className="err" role="alert">{ok.error}</p>}
            {ok.ok && (ok.note || ok.info) ? (
              <>
                {ok.note && <p className="note" role="status">✔ انحفظ. ⚠️ {ok.note} 🔧 اكتب سعر الصرف من «أسعار الصرف».</p>}
                {ok.info && <p className="note" role="status">✔ انحفظ. {ok.info}</p>}
                <button className="btn btn-primary" type="button" onClick={onClose}>تمام</button>
              </>
            ) : (
              <button className="btn btn-primary" type="submit" disabled={okBusy}>{okBusy ? 'لحظة…' : 'وافق'}</button>
            )}
          </form>
        )}
        {pending && row.mine && !mayDecide && <p className="note">طلبك بانتظار شخص ثاني. ما بتقدر توافق على طلبك، بس بتقدر تسحبه.</p>}
        {pending && (mayDecide || row.mine) && (
          <form action={noAct} style={{ display: 'grid', gap: 10 }}>
            {mayDecide && <div className="field"><label htmlFor="dm-rn">سبب الرفض (اختياري)</label><input id="dm-rn" name="note" className="input" autoComplete="off" /></div>}
            {no.error && <p className="err" role="alert">{no.error}</p>}
            <button className="btn btn-ghost" type="submit" disabled={noBusy}>{noBusy ? 'لحظة…' : mayDecide ? 'ارفض وفكّ الحجز' : 'اسحب طلبي'}</button>
          </form>
        )}
      </div>
    </Sheet>
  );
}
