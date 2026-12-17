'use client';

import Link from 'next/link';
import { useActionState, useEffect, useRef, useState } from 'react';
import { ListPicker } from '@/components/screens/ListPicker';
import { formatDecimalString } from '@/core/money/format';
import type { ReceiptPreview } from '@/core/stock/receive';
import type { StockState } from '@/app/(app)/stock/receive/actions';

export interface ItemChoice { id: string; label: string; unit: string; variants: { id: string; label: string }[] | null }
export interface WalletChoice { id: string; label: string; currencyCode: string }
interface Line { key: number; costTypeId: string | null; amount: string; walletId: string; commission: string }

const fig = (v: string, places = 3) => formatDecimalString(v, places).replace(/(\.\d*?)0+$/, '$1').replace(/\.$/, '');
const ltr = (s: string) => <bdi dir="ltr">{s}</bdi>;
let nextKey = 1;

/** One cost line: the type from the list, the amount in the wallet's own currency, the wallet; the commission is one tap away. */
export function CostLines({ lines, wallets, onChange, idPrefix, openingCurrency }: { lines: Line[]; wallets: WalletChoice[]; onChange: (l: Line[]) => void; idPrefix: string; openingCurrency?: string }) {
  const set = (key: number, patch: Partial<Line>) => onChange(lines.map((l) => (l.key === key ? { ...l, ...patch } : l)));
  return (
    <div style={{ display: 'grid', gap: 12 }}>
      {lines.map((l, i) => {
        const w = openingCurrency ? { currencyCode: openingCurrency } : wallets.find((x) => x.id === l.walletId);
        return (
          <div key={l.key} className="card" style={{ display: 'grid', gap: 10 }}>
            <ListPicker list="cost-types" label="نوع الكلفة" value={l.costTypeId} onChange={(id) => set(l.key, { costTypeId: id })} />
            <div className="field">
              <label htmlFor={`${idPrefix}-a-${l.key}`}>المبلغ {w ? <>({ltr(w.currencyCode)})</> : null}</label>
              <input id={`${idPrefix}-a-${l.key}`} className="input" inputMode="decimal" dir="ltr" autoComplete="off" value={l.amount} onChange={(e) => set(l.key, { amount: e.target.value })} />
            </div>
            {!openingCurrency && (
              <>
                <div className="field">
                  <label htmlFor={`${idPrefix}-w-${l.key}`}>انحسب من محفظة</label>
                  <select id={`${idPrefix}-w-${l.key}`} className="select" value={l.walletId} onChange={(e) => set(l.key, { walletId: e.target.value })}>
                    {wallets.map((x) => <option key={x.id} value={x.id}>{x.label}</option>)}
                  </select>
                </div>
                <details>
                  <summary>عمولة</summary>
                  <div className="field" style={{ marginTop: 8 }}>
                    <label htmlFor={`${idPrefix}-c-${l.key}`}>العمولة (بتنضاف على كلفة الصنف)</label>
                    <input id={`${idPrefix}-c-${l.key}`} className="input" inputMode="decimal" dir="ltr" autoComplete="off" value={l.commission} onChange={(e) => set(l.key, { commission: e.target.value })} />
                  </div>
                </details>
              </>
            )}
            {lines.length > 1 && <div className="btn-row"><button type="button" className="btn btn-ghost" onClick={() => onChange(lines.filter((x) => x.key !== l.key))}>شيل هالكلفة {i + 1}</button></div>}
          </div>
        );
      })}
    </div>
  );
}

export const emptyLine = (walletId: string): Line => ({ key: nextKey++, costTypeId: null, amount: '', walletId, commission: '' });
export type { Line };
export const linesJson = (lines: Line[]) => JSON.stringify(lines.map((l) => ({ costTypeId: l.costTypeId ?? '', amount: l.amount, walletId: l.walletId, commission: l.commission })));

/**
 * «استلام دفعة»: one page, three blocks — شو استلمنا · الألوان والمقاسات · التكاليف. «كلفة القطعة» is drawn live under the costs; the save button
 * stays off until the batch balances (the count, the colours that add up to it, a price or «بدون سعر», a photo or a reason).
 */
export function ReceiveScreen({ items, wallets, today, canPrice, canOpening = false, baseCurrency = '', minReason, action, preview, initial }: {
  items: ItemChoice[];
  wallets: WalletChoice[];
  today: string;
  canPrice: boolean;
  /** «رصيد افتتاحي» is offered only to a person who holds the price key and the second-hand key. */
  canOpening?: boolean;
  baseCurrency?: string;
  minReason: number;
  action: (prev: StockState, fd: FormData) => Promise<StockState>;
  preview: (fd: FormData) => Promise<{ preview?: ReceiptPreview; hint?: string }>;
  /** Opened from a purchase draft: the item, the warehouse and the count it reminded of (the person can change them), and the draft the receipt closes. */
  initial?: { itemId: string; warehouseId: string; qty: string; draftId: string };
}) {
  const [state, act, pending] = useActionState<StockState, FormData>(action, {});
  const [itemId, setItemId] = useState(initial?.itemId ?? '');
  const [warehouseId, setWarehouseId] = useState<string | null>(initial?.warehouseId ?? null);
  const [supplierId, setSupplierId] = useState<string | null>(null);
  const [qty, setQty] = useState(initial?.qty ?? '');
  const [day, setDay] = useState(today);
  const [vq, setVq] = useState<Record<string, string>>({});
  const [lines, setLines] = useState<Line[]>(() => [emptyLine(wallets[0]?.id ?? '')]);
  const [noPrice, setNoPrice] = useState(!canPrice);
  const [opening, setOpening] = useState(false);
  const [reason, setReason] = useState('');
  const [hasPhoto, setHasPhoto] = useState(false);
  const [photoName, setPhotoName] = useState('');
  const [shown, setShown] = useState<{ preview?: ReceiptPreview; hint?: string }>({});
  const seq = useRef(0);
  const item = items.find((i) => i.id === itemId);
  const variants = item?.variants ?? null;

  const fdOf = () => {
    const fd = new FormData();
    fd.set('qty', qty); fd.set('day', day); fd.set('lines', linesJson(opening ? lines.map((l) => ({ ...l, commission: '', walletId: '' })) : lines)); fd.set('hasVariants', variants ? '1' : ''); fd.set('opening', opening ? '1' : '');
    if (variants) for (const v of variants) fd.set(`variant:${v.id}`, vq[v.id] ?? '');
    return fd;
  };
  const key = JSON.stringify([qty, day, vq, lines, variants?.length ?? 0, opening]);
  useEffect(() => {
    const mine = ++seq.current;
    if (!qty.trim()) return;
    const t = setTimeout(() => {
      void preview(fdOf()).then((r) => mine === seq.current && setShown(r));
    }, 350);
    return () => clearTimeout(t);
    // fdOf reads the same state the key already holds
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [key, preview]);

  const p = qty.trim() ? shown.preview : undefined;
  const typed = variants ? variants.reduce((a, v) => a + (Number.parseFloat(vq[v.id] || '0') || 0), 0) : 0;
  const total = Number.parseFloat(qty || '0') || 0;
  const variantsOff = !!variants && total > 0 && Math.abs(typed - total) > 0.0005;
  const priced = lines.some((l) => l.amount.trim() && l.costTypeId && (opening || l.walletId));
  const proofOk = hasPhoto || reason.trim().length >= minReason;
  const ready = !!item && !!warehouseId && total > 0 && !variantsOff && (!variants || typed > 0) && (noPrice || priced) && proofOk;

  if (state.ok) {
    return (
      <div className="card" role="status" style={{ display: 'grid', gap: 10 }}>
        <h2>انحفظت الدفعة <bdi dir="ltr">{state.number}</bdi></h2>
        <p className="note">بتلاقيها بتبويب «الدفعات» عند الصنف، والحركة بسجل «حركات المخزون».</p>
        <div className="btn-row"><a className="btn" href="/stock/receive">استلام دفعة ثانية</a><Link className="btn btn-ghost" href="/stock/items">رجوع للأصناف</Link></div>
      </div>
    );
  }

  return (
    <form action={act} style={{ display: 'grid', gap: 16 }}>
      {initial && <input type="hidden" name="draftId" value={initial.draftId} />}
      <section className="card" aria-label="شو استلمنا" style={{ display: 'grid', gap: 12 }}>
        <h2>شو استلمنا</h2>
        <div className="field">
          <label htmlFor="rc-item">الصنف</label>
          <select id="rc-item" name="itemId" className="select" value={itemId} onChange={(e) => { setItemId(e.target.value); setVq({}); }} required>
            <option value="">اختار الصنف</option>
            {items.map((i) => <option key={i.id} value={i.id}>{i.label}</option>)}
          </select>
        </div>
        <ListPicker list="warehouses" label="المخزن" value={warehouseId} onChange={setWarehouseId} name="warehouseId" required />
        <div className="field">
          <label htmlFor="rc-qty">العدد {item ? <>({item.unit})</> : null}</label>
          <input id="rc-qty" name="qty" className="input" inputMode="decimal" dir="ltr" autoComplete="off" required value={qty} onChange={(e) => setQty(e.target.value)} />
        </div>
        <ListPicker list="suppliers" label="من مين (اختياري)" value={supplierId} onChange={setSupplierId} name="supplierId" />
        <div className="field">
          <label htmlFor="rc-day">يوم الاستلام</label>
          <input id="rc-day" name="day" type="date" className="input" dir="ltr" required value={day} max={today} onChange={(e) => setDay(e.target.value)} />
        </div>
      </section>

      {variants && (
        <section className="card" aria-label="الألوان والمقاسات" style={{ display: 'grid', gap: 12 }}>
          <h2>الألوان والمقاسات</h2>
          <p className="note">وزّع العدد على الألوان والمقاسات. المجموع لازم يطلع مثل عدد الدفعة.</p>
          {variants.length === 0 && <p className="err">هالصنف ما إلو ألوان ولا مقاسات — أضفها من صفحة الصنف.</p>}
          {variants.map((v) => (
            <div key={v.id} className="field">
              <label htmlFor={`rc-v-${v.id}`}>{v.label}</label>
              <input id={`rc-v-${v.id}`} name={`variant:${v.id}`} className="input" inputMode="decimal" dir="ltr" autoComplete="off" value={vq[v.id] ?? ''} onChange={(e) => setVq((x) => ({ ...x, [v.id]: e.target.value }))} />
            </div>
          ))}
          <p className={variantsOff ? 'err' : 'note'} role={variantsOff ? 'alert' : undefined}>
            {variantsOff ? (shown.preview?.variantsProblem ?? `المجموع ${fig(String(typed))} والدفعة ${fig(String(total))} — الفرق ${fig(String(Math.abs(total - typed)))}`) : <>المجموع {ltr(fig(String(typed)))} من {ltr(fig(String(total)))}</>}
          </p>
        </section>
      )}

      <section className="card" aria-label="التكاليف" style={{ display: 'grid', gap: 12 }}>
        <h2>التكاليف</h2>
        {!canPrice ? (
          <p className="note">سعر الدفعة بينكتب من الشخص المسؤول عن الأسعار. بتنحفظ هلق «بدون سعر».</p>
        ) : (
          <>
            <div className="chips" role="group" aria-label="السعر">
              <button type="button" className="chipbtn" aria-pressed={!noPrice && !opening} onClick={() => { setNoPrice(false); setOpening(false); }}>بسعر</button>
              {canOpening && <button type="button" className="chipbtn" aria-pressed={!noPrice && opening} onClick={() => { setNoPrice(false); setOpening(true); }}>رصيد افتتاحي</button>}
              <button type="button" className="chipbtn" aria-pressed={noPrice} onClick={() => { setNoPrice(true); setOpening(false); }}>بدون سعر</button>
            </div>
            {!noPrice && opening && <p className="note">بضاعة مدفوعة من قبل النظام: بتدخل المخزون وقيمتها برأس المال بسعرها بـ{baseCurrency ? <>{ltr(baseCurrency)}</> : 'عملة الأساس'}، وما بينقص شي من أي محفظة.</p>}
            {noPrice ? (
              <p className="note">الدفعة بتدخل المخزون بس ما بتنحسب بأي كلفة لحد ما تكتب سعرها (مرة وحدة، وبعدها تصحيحات بسبب).</p>
            ) : (
              <>
                <CostLines lines={lines} wallets={wallets} onChange={setLines} idPrefix="rc" openingCurrency={opening ? baseCurrency : undefined} />
                <div className="btn-row"><button type="button" className="btn btn-ghost" onClick={() => setLines((l) => [...l, emptyLine(wallets[0]?.id ?? '')])}>+ كلفة ثانية</button></div>
                {p && p.unitCost && (
                  <div className="card" role="status" aria-live="polite" style={{ display: 'grid', gap: 6 }}>
                    <span className="note">كلفة القطعة</span>
                    <span className="bigfig">{ltr(fig(p.unitCost, 6))} {ltr(p.baseCurrency)}</span>
                    <details>
                      <summary>كيف انحسب؟</summary>
                      <div style={{ display: 'grid', gap: 4, paddingTop: 8 }}>
                        {p.lines.map((l, i) => <p key={i} className="note">{l.label}: {ltr(fig(l.amountBase, 3))}{l.commissionBase !== '0.000000' ? <> + عمولة {ltr(fig(l.commissionBase, 3))}</> : null}</p>)}
                        <p className="note">المجموع {ltr(fig(p.total, 3))} ÷ العدد {ltr(fig(p.qty))} = {ltr(fig(p.unitCost, 6))}</p>
                      </div>
                    </details>
                  </div>
                )}
                {p?.missing && <p className="err" role="alert">{p.missing}</p>}
                {p?.pendingRate && <p className="note" role="status">⚠️ {p.pendingRate}</p>}
                {!p && shown.hint && <p className="note">{shown.hint}</p>}
              </>
            )}
          </>
        )}
        <input type="hidden" name="lines" value={noPrice || !canPrice ? '[]' : linesJson(opening ? lines.map((l) => ({ ...l, commission: '', walletId: '' })) : lines)} />
        <input type="hidden" name="noPrice" value={noPrice || !canPrice ? '1' : ''} />
        <input type="hidden" name="opening" value={opening && !noPrice && canPrice && canOpening ? '1' : ''} />
      </section>

      <section className="card" aria-label="الإثبات" style={{ display: 'grid', gap: 12 }}>
        <h2>إثبات الاستلام</h2>
        <div className="field">
          <span>صورة الفاتورة أو البضاعة</span>
          <label className="btn" style={{ position: 'relative', overflow: 'hidden', cursor: 'pointer' }}>
            {photoName ? 'تم اختيار الصورة — غيّرها' : 'اختار أو صوّر'}
            <input id="rc-proof" name="proof" type="file" accept="image/*" style={{ position: 'absolute', inset: 0, opacity: 0, fontSize: 16, width: '100%', height: '100%', cursor: 'pointer' }} onChange={(e) => { setHasPhoto((e.target.files?.length ?? 0) > 0); setPhotoName(e.target.files?.[0]?.name ?? ''); }} />
          </label>
        </div>
        {!hasPhoto && (
          <div className="field">
            <label htmlFor="rc-reason">أو اكتب ليش ما في صورة</label>
            <input id="rc-reason" name="proofNote" className="input" autoComplete="off" value={reason} onChange={(e) => setReason(e.target.value)} />
          </div>
        )}
        <div className="field">
          <label htmlFor="rc-note">ملاحظة (اختياري)</label>
          <input id="rc-note" name="note" className="input" autoComplete="off" />
        </div>
      </section>

      {state.error && <p className="err" role="alert">{state.error}</p>}
      <button className="btn btn-primary" type="submit" disabled={!ready || pending}>{pending ? 'لحظة…' : 'احفظ الدفعة'}</button>
    </form>
  );
}
