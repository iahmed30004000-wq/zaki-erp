'use client';

import { useActionState, useEffect, useState, useTransition } from 'react';
import { ProductTile } from '@/components/ui/ProductTile';
import { formatDecimalString } from '@/core/money/format';
import type { BatchChoice, StockChoice } from '@/core/damage/view';
import type { DamageState } from '@/app/(app)/stock/damage/actions';

type Kind = 'MATERIAL' | 'BATCH_WHOLE' | 'BATCH_PART' | 'BATCH_COMPONENT';
const KINDS: { id: Kind; title: string; sentence: string }[] = [
  { id: 'MATERIAL', title: 'قطع من المخزون', sentence: 'أي صنف، وبناخدها من أقدم دفعة' },
  { id: 'BATCH_WHOLE', title: 'دفعة كاملة', sentence: 'كل اللي ضل منها' },
  { id: 'BATCH_PART', title: 'جزء من دفعة', sentence: 'دفعة معيّنة وعدد قطع' },
  { id: 'BATCH_COMPONENT', title: 'مكوّن بمنتج جاهز', sentence: 'مثلاً كرتونة تالفة بدفعة جاهزة' },
];
const fig = (v: string) => formatDecimalString(v, 3).replace(/(\.\d*?)0+$/, '$1').replace(/\.$/, '');
const ltr = (s: string) => <bdi dir="ltr" className="nw">{s}</bdi>;

/** «بلّغ عن إتلاف»: شو صار بالبضاعة؟ (أربع خيارات) ← أي قطع ← كم ← ليش. «ابعت للاعتماد» is the one filled button; nothing is posted until a second person decides. */
export function NewDamage({ warehouses, reasons, choices, action }: {
  warehouses: { id: string; label: string }[];
  reasons: { id: string; label: string; needsNote: boolean }[];
  choices: (warehouseId: string) => Promise<{ stock: StockChoice[]; batches: BatchChoice[] }>;
  action: (prev: DamageState, fd: FormData) => Promise<DamageState>;
}) {
  const [state, act, pending] = useActionState<DamageState, FormData>(action, {});
  const [kind, setKind] = useState<Kind | ''>('');
  const [wh, setWh] = useState(warehouses.length === 1 ? warehouses[0]!.id : '');
  const [data, setData] = useState<{ stock: StockChoice[]; batches: BatchChoice[] } | null>(null);
  const [pick, setPick] = useState('');
  const [variant, setVariant] = useState('');
  const [component, setComponent] = useState('');
  const [qty, setQty] = useState('');
  const [reason, setReason] = useState('');
  const [busy, start] = useTransition();

  const load = (id: string) => {
    setWh(id);
    setPick('');
    setVariant('');
    setComponent('');
    setData(null);
    if (id) start(async () => setData(await choices(id)));
  };
  const chooseKind = (k: Kind) => {
    setKind(k);
    setPick('');
    setVariant('');
    setComponent('');
    setQty('');
    if (wh && !data) start(async () => setData(await choices(wh)));
  };
  // a single warehouse is chosen already: read it once the screen opens
  useEffect(() => {
    if (warehouses.length === 1) start(async () => setData(await choices(warehouses[0]!.id)));
  }, [warehouses, choices]);

  const stock = data?.stock.find((s) => `${s.itemId}:${s.variantId ?? ''}` === pick);
  const batches = (data?.batches ?? []).filter((b) => (kind === 'BATCH_COMPONENT' ? b.assembly && b.components.length > 0 : true));
  const batch = data?.batches.find((b) => b.batchId === pick);
  const needsQty = kind === 'MATERIAL' || kind === 'BATCH_PART' || kind === 'BATCH_COMPONENT';
  const free = kind === 'MATERIAL' ? stock?.free : batch ? (variant ? batch.variants.find((v) => v.id === variant)?.free : batch.free) : undefined;
  const r = reasons.find((x) => x.id === reason);
  const ready = !!kind && !!wh && !!pick && !!reason && (!needsQty || !!qty.trim()) && (kind !== 'BATCH_COMPONENT' || !!component) && (!batch || batch.variants.length === 0 || !needsQty || !!variant);

  return (
    <form action={act} style={{ display: 'grid', gap: 16 }}>
      <section className="card" aria-label="شو صار بالبضاعة؟" style={{ display: 'grid', gap: 12 }}>
        <h2 style={{ fontSize: 17 }}>شو صار بالبضاعة؟</h2>
        <div className="pick4" role="group" aria-label="نوع الإتلاف">
          {KINDS.map((k) => (
            <button key={k.id} type="button" aria-pressed={kind === k.id} onClick={() => chooseKind(k.id)}>
              <b>{k.title}</b>
              <small>{k.sentence}</small>
            </button>
          ))}
        </div>
        <input type="hidden" name="targetKind" value={kind} />
      </section>

      {kind && (
        <section className="card" aria-label="أي قطع" style={{ display: 'grid', gap: 12 }}>
          {warehouses.length > 1 && (
            <div className="field">
              <label htmlFor="nd-wh">من أي مخزن؟</label>
              <select id="nd-wh" className="select" value={wh} onChange={(e) => load(e.target.value)} required>
                <option value="">اختار المخزن</option>
                {warehouses.map((w) => <option key={w.id} value={w.id}>{w.label}</option>)}
              </select>
            </div>
          )}
          <input type="hidden" name="warehouseId" value={wh} />
          {wh && busy && !data && <p className="note">لحظة…</p>}
          {wh && data && (kind === 'MATERIAL' ? data.stock.length === 0 : batches.length === 0) && <p className="note">ما في شي متاح للإتلاف بهالمخزن.</p>}
          {kind === 'MATERIAL' && data && data.stock.length > 0 && (
            <div className="order-list" role="radiogroup" aria-label="الصنف">
              {data.stock.map((s) => {
                const k = `${s.itemId}:${s.variantId ?? ''}`;
                return (
                  <button key={k} type="button" role="radio" aria-checked={pick === k} className="order-row" style={{ textAlign: 'start', borderColor: pick === k ? 'var(--sys-primary)' : undefined }} onClick={() => { setPick(k); setQty(''); }}>
                    <ProductTile name={s.itemName} size="md" />
                    <span className="grow"><b>{s.itemName}</b>{s.variantLabel && <small className="note">{s.variantLabel}</small>}</span>
                    <span className="side-fig"><b>{ltr(fig(s.free))}</b><small className="note">متاح</small></span>
                  </button>
                );
              })}
            </div>
          )}
          {kind !== 'MATERIAL' && data && batches.length > 0 && (
            <div className="order-list" role="radiogroup" aria-label="الدفعة">
              {batches.map((b) => (
                <button key={b.batchId} type="button" role="radio" aria-checked={pick === b.batchId} className="order-row" style={{ textAlign: 'start', borderColor: pick === b.batchId ? 'var(--sys-primary)' : undefined }} onClick={() => { setPick(b.batchId); setVariant(''); setComponent(''); setQty(kind === 'BATCH_WHOLE' ? fig(b.free) : ''); }}>
                  <ProductTile name={b.itemName} size="md" />
                  <span className="grow"><b>{b.itemName}</b><small className="note">{ltr(b.number)} · {ltr(b.receivedOn)}</small></span>
                  <span className="side-fig"><b>{ltr(fig(b.free))}</b><small className="note">متاح</small></span>
                </button>
              ))}
            </div>
          )}
          <input type="hidden" name="itemId" value={kind === 'MATERIAL' ? stock?.itemId ?? '' : batch?.itemId ?? ''} />
          <input type="hidden" name="batchId" value={kind === 'MATERIAL' ? '' : batch?.batchId ?? ''} />
          <input type="hidden" name="variantId" value={kind === 'MATERIAL' ? stock?.variantId ?? '' : variant} />
          {kind === 'BATCH_COMPONENT' && batch && (
            <div className="field">
              <label htmlFor="nd-comp">أي مكوّن تلف؟</label>
              <select id="nd-comp" name="componentItemId" className="select" value={component} onChange={(e) => setComponent(e.target.value)} required>
                <option value="">اختار المكوّن</option>
                {batch.components.map((c) => <option key={c.itemId} value={c.itemId}>{c.name}</option>)}
              </select>
              <small className="note">المنتجات بترجع لأمر إعادة تجميع، وبتنزل قيمة المكوّن من الدفعة.</small>
            </div>
          )}
          {kind !== 'MATERIAL' && batch && batch.variants.length > 0 && needsQty && (
            <div className="field">
              <label htmlFor="nd-var">أي لون أو مقاس؟</label>
              <select id="nd-var" className="select" value={variant} onChange={(e) => setVariant(e.target.value)} required>
                <option value="">اختار</option>
                {batch.variants.map((v) => <option key={v.id} value={v.id}>{v.label} ({fig(v.free)})</option>)}
              </select>
            </div>
          )}
          {needsQty && pick && (
            <div className="field">
              <label htmlFor="nd-qty">كم قطعة؟{free ? <> <small className="note">(المتاح {ltr(fig(free))})</small></> : null}</label>
              <input id="nd-qty" name="qty" className="input" inputMode="decimal" dir="ltr" autoComplete="off" value={qty} onChange={(e) => setQty(e.target.value)} required />
            </div>
          )}
        </section>
      )}

      {kind && pick && (
        <section className="card" aria-label="ليش" style={{ display: 'grid', gap: 12 }}>
          <div className="field">
            <label htmlFor="nd-reason">ليش؟</label>
            <select id="nd-reason" name="reasonId" className="select" value={reason} onChange={(e) => setReason(e.target.value)} required>
              <option value="">اختار السبب</option>
              {reasons.map((x) => <option key={x.id} value={x.id}>{x.label}</option>)}
            </select>
          </div>
          <div className="field">
            <label htmlFor="nd-note">{r?.needsNote ? 'اشرح شو صار' : 'ملاحظة (اختياري)'}</label>
            <textarea id="nd-note" name="note" className="input" rows={2} required={!!r?.needsNote} />
          </div>
        </section>
      )}

      {state.error && <p className="err" role="alert">{state.error}</p>}
      <button className="btn btn-primary" type="submit" disabled={pending || !ready}>{pending ? 'لحظة…' : 'ابعت للاعتماد'}</button>
    </form>
  );
}
