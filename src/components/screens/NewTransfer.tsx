'use client';

import { useActionState, useEffect, useRef, useState, useTransition } from 'react';
import { CostLines, type Line, type WalletChoice, emptyLine, linesJson } from '@/components/screens/ReceiveScreen';
import { ProductTile } from '@/components/ui/ProductTile';
import { formatDecimalString } from '@/core/money/format';
import type { CostLineInput } from '@/core/stock/cost-lines';
import type { Transferable, TransferPreview } from '@/core/transfers/view';
import type { TransferState } from '@/app/(app)/stock/transfers/actions';

const fig = (v: string, places = 3) => formatDecimalString(v, places).replace(/(\.\d*?)0+$/, '$1').replace(/\.$/, '');
const ltr = (s: string) => <bdi dir="ltr">{s}</bdi>;

interface Row { itemId: string; qty: string; variants: Record<string, string> }
export interface WarehouseChoice { id: string; label: string }

/** «نقل جديد»: من · إلى · الأصناف (كمية، أو «الكل المتاح») · التكاليف، وتحتها بطاقة «قبل / بعد». «أرسل» is the one filled button; «احفظ مسودة» holds everything and pays nothing. */
export function NewTransfer({ warehouses, wallets, canPay, seeCost, things, preview, action }: {
  warehouses: WarehouseChoice[];
  wallets: WalletChoice[];
  canPay: boolean;
  seeCost: boolean;
  things: (warehouseId: string) => Promise<Transferable[]>;
  preview: (from: string, to: string, lines: { itemId: string; itemVariantId?: string | null; qty: string }[], costs: CostLineInput[]) => Promise<{ preview?: TransferPreview; hint?: string }>;
  action: (prev: TransferState, fd: FormData) => Promise<TransferState>;
}) {
  const [state, act, pending] = useActionState<TransferState, FormData>(action, {});
  const [from, setFrom] = useState('');
  const [to, setTo] = useState('');
  const [avail, setAvail] = useState<Transferable[]>([]);
  const [rows, setRows] = useState<Row[]>([]);
  const [costs, setCosts] = useState<Line[]>(() => [emptyLine(wallets[0]?.id ?? '')]);
  const [shown, setShown] = useState<{ preview?: TransferPreview; hint?: string }>({});
  const [, start] = useTransition();
  const seq = useRef(0);

  const chooseFrom = (id: string) => {
    setFrom(id);
    setRows([]);
    setShown({});
    setAvail([]);
    if (id) start(async () => setAvail(await things(id)));
  };
  const flat = rows.flatMap((r) => {
    const t = avail.find((x) => x.itemId === r.itemId);
    if (t && t.variants.length) return t.variants.map((v) => ({ itemId: r.itemId, itemVariantId: v.id as string | null, qty: r.variants[v.id] ?? '' }));
    return [{ itemId: r.itemId, itemVariantId: null as string | null, qty: r.qty }];
  }).filter((l) => l.qty.trim());
  const costKey = linesJson(costs);
  const key = JSON.stringify([from, to, flat, costKey]);
  useEffect(() => {
    const mine = ++seq.current;
    if (!from || !to || flat.length === 0) return;
    const t = setTimeout(() => {
      const cl = (JSON.parse(costKey) as CostLineInput[]);
      void preview(from, to, flat, canPay ? cl : []).then((r) => mine === seq.current && setShown(r));
    }, 350);
    return () => clearTimeout(t);
    // `key` holds every input the preview reads
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [key, preview]);

  const used = new Set(rows.map((r) => r.itemId));
  const pv = flat.length > 0 ? shown.preview : undefined;
  const problems = pv?.lines.filter((l) => l.problem) ?? [];
  const ready = !!from && !!to && from !== to && flat.length > 0 && problems.length === 0;
  const setRow = (itemId: string, patch: Partial<Row>) => setRows((rs) => rs.map((r) => (r.itemId === itemId ? { ...r, ...patch } : r)));

  return (
    <form action={act} style={{ display: 'grid', gap: 16 }}>
      <section className="card" aria-label="من وإلى" style={{ display: 'grid', gap: 12 }}>
        <div className="field">
          <label htmlFor="nt-from">من مخزن</label>
          <select id="nt-from" name="from" className="select" value={from} onChange={(e) => chooseFrom(e.target.value)} required>
            <option value="">اختار المخزن</option>
            {warehouses.filter((w) => w.id !== to).map((w) => <option key={w.id} value={w.id}>{w.label}</option>)}
          </select>
        </div>
        <div className="field">
          <label htmlFor="nt-to">إلى مخزن</label>
          <select id="nt-to" name="to" className="select" value={to} onChange={(e) => setTo(e.target.value)} required>
            <option value="">اختار المخزن</option>
            {warehouses.filter((w) => w.id !== from).map((w) => <option key={w.id} value={w.id}>{w.label}</option>)}
          </select>
        </div>
      </section>

      {from && (
        <section className="card" aria-label="الأصناف" style={{ display: 'grid', gap: 12 }}>
          <h2>شو بدك تنقل</h2>
          {rows.map((r) => {
            const t = avail.find((x) => x.itemId === r.itemId)!;
            return (
              <div key={r.itemId} className="xfer-line" style={{ display: 'grid', gap: 10 }}>
                <div className="mat">
                  <ProductTile name={t.name} size="sm" />
                  <span className="grow"><b>{t.name}</b><small className="note">المتاح {ltr(fig(t.available))} {t.unitName}</small></span>
                  <button type="button" className="btn btn-ghost" aria-label={`شيل ${t.name}`} onClick={() => setRows((rs) => rs.filter((x) => x.itemId !== r.itemId))}>شيل</button>
                </div>
                {t.variants.length === 0 ? (
                  <div className="qty-row">
                    <input className="input" inputMode="decimal" dir="ltr" autoComplete="off" aria-label={`كمية ${t.name}`} value={r.qty} onChange={(e) => setRow(r.itemId, { qty: e.target.value })} />
                    <button type="button" className="chipbtn" onClick={() => setRow(r.itemId, { qty: fig(t.available) })}>الكل المتاح</button>
                  </div>
                ) : t.variants.map((v) => (
                  <div key={v.id} className="qty-row">
                    <label className="grow" htmlFor={`nt-v-${v.id}`}>{v.label} <small className="note">({ltr(fig(v.available))})</small></label>
                    <input id={`nt-v-${v.id}`} className="input" inputMode="decimal" dir="ltr" autoComplete="off" value={r.variants[v.id] ?? ''} onChange={(e) => setRow(r.itemId, { variants: { ...r.variants, [v.id]: e.target.value } })} />
                    <button type="button" className="chipbtn" onClick={() => setRow(r.itemId, { variants: { ...r.variants, [v.id]: fig(v.available) } })}>الكل</button>
                  </div>
                ))}
              </div>
            );
          })}
          {avail.length === 0 ? <p className="note">ما في شي بهالمخزن ينتقل.</p> : (
            <div className="field">
              <label htmlFor="nt-add">أضف صنف</label>
              <select id="nt-add" className="select" value="" onChange={(e) => e.target.value && setRows((rs) => [...rs, { itemId: e.target.value, qty: '', variants: {} }])}>
                <option value="">اختار صنف</option>
                {avail.filter((t) => !used.has(t.itemId)).map((t) => <option key={t.itemId} value={t.itemId}>{t.name}</option>)}
              </select>
            </div>
          )}
        </section>
      )}

      {canPay && from && (
        <details className="card">
          <summary>التكاليف (شحن، جمرك…)</summary>
          <div style={{ paddingTop: 10 }}>
            <p className="note" style={{ paddingBottom: 10 }}>بتنحسب من المحفظة وبتنضاف على كلفة القطع اللي بتوصل بس.</p>
            <CostLines lines={costs} wallets={wallets} onChange={setCosts} idPrefix="nt-c" />
            <div className="btn-row" style={{ paddingTop: 10 }}><button type="button" className="btn" onClick={() => setCosts((c) => [...c, emptyLine(wallets[0]?.id ?? '')])}>كلفة تانية</button></div>
          </div>
        </details>
      )}

      {pv && pv.lines.length > 0 && (
        <section className="card ba" aria-label="قبل وبعد" style={{ display: 'grid', gap: 10 }}>
          <h2>قبل / بعد</h2>
          {pv.lines.map((l) => (
            <div key={`${l.itemId}|${l.itemVariantId ?? ''}`} className="ba-row">
              <b>{l.name}</b>
              <div className="ba-grid">
                <span className="note">{warehouses.find((w) => w.id === from)?.label}</span>
                <span className="ba-fig">{ltr(fig(l.fromBefore))} ← {ltr(fig(l.fromAfter))}</span>
                <span className="note">{warehouses.find((w) => w.id === to)?.label}</span>
                <span className="ba-fig">{ltr(fig(l.toBefore))} ← {ltr(fig(l.toAfter))}</span>
                {seeCost && l.unitCostOut && <><span className="note">كلفة القطعة</span><span className="ba-fig">{ltr(fig(l.unitCostOut, 4))}{l.unitCostIn ? <> ← {ltr(fig(l.unitCostIn, 4))}</> : null}</span></>}
              </div>
              {l.problem && <p className="err" role="alert">{l.problem}</p>}
            </div>
          ))}
          {pv.missing && <p className="err" role="alert">{pv.missing}</p>}
        </section>
      )}
      {shown.hint && <p className="err" role="alert">{shown.hint}</p>}

      <input type="hidden" name="lines" value={JSON.stringify(flat)} />
      <input type="hidden" name="costs" value={canPay ? costKey : '[]'} />
      {state.error && <p className="err" role="alert">{state.error}</p>}
      <div className="btn-row">
        <button type="submit" name="intent" value="send" className="btn btn-primary" disabled={pending || !ready}>{pending ? 'لحظة…' : 'أرسل'}</button>
        <button type="submit" name="intent" value="draft" className="btn btn-ghost" disabled={pending || !from || !to || from === to || flat.length === 0}>احفظ مسودة</button>
      </div>
    </form>
  );
}
