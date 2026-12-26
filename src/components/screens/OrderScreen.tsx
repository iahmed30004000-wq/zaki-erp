'use client';

import Link from 'next/link';
import { useRouter } from 'next/navigation';
import { useActionState, useEffect, useRef, useState, useTransition } from 'react';
import { ListPicker } from '@/components/screens/ListPicker';
import { ComponentLines, usePull } from '@/components/screens/NewAssembly';
import { ProductTile } from '@/components/ui/ProductTile';
import { Sheet } from '@/components/ui/Sheet';
import { formatDecimalString } from '@/core/money/format';
import type { ComponentsAnswer, PullPreview } from '@/core/assembly/suggest';
import type { OrderView } from '@/core/assembly/view';
import type { AssemblyState } from '@/app/(app)/stock/assembly/actions';

type Act = (prev: AssemblyState, fd: FormData) => Promise<AssemblyState>;
export interface WalletChoice { id: string; label: string; currencyCode: string }
const fig = (v: string, places = 3) => formatDecimalString(v, places).replace(/(\.\d*?)0+$/, '$1').replace(/\.$/, '');
const ltr = (s: string) => <bdi dir="ltr">{s}</bdi>;
const STATUS: Record<string, string> = { OPEN: 'قيد التجميع', DONE: 'خلص', CANCELLED: 'ملغي' };

function useSheet(action: Act, onClose: () => void, then?: (s: AssemblyState) => void) {
  return useActionState<AssemblyState, FormData>(async (p, fd) => {
    const r = await action(p, fd);
    if (r.ok) { onClose(); then?.(r); }
    return r;
  }, {});
}

/** One order: the key figure and «جاهز» first; the three lines (المواد المسحوبة · التكاليف · الناتج) open on a tap. */
export function OrderScreen({ order, wallets, today, can, reasons = [], broke, components, preview, previewFinish, link, pullMore, giveBack, addCost, reverseCost, finish, cancel, saveRecipe, dismissOffer }: {
  order: OrderView;
  wallets: WalletChoice[];
  today: string;
  can: { pull: boolean; cost: boolean; finish: boolean; open: boolean; link: boolean; recipe: boolean; seeCost: boolean; broke?: boolean };
  reasons?: { id: string; label: string; needsNote: boolean }[];
  broke?: (materialItemId: string, prev: AssemblyState, fd: FormData) => Promise<AssemblyState>;
  components: (productId: string, warehouseId: string, all: boolean, pieces: string) => Promise<ComponentsAnswer>;
  preview: (w: string, lines: { materialItemId: string; qty: string }[]) => Promise<PullPreview>;
  previewFinish: (orderId: string, pieces: string) => Promise<{ unitCost: string | null }>;
  link: (materialId: string, productId: string) => Promise<{ error?: string }>;
  pullMore: Act;
  giveBack: (pullNo: number, materialItemId: string, prev: AssemblyState, fd: FormData) => Promise<AssemblyState>;
  addCost: Act;
  reverseCost: (costId: string, prev: AssemblyState, fd: FormData) => Promise<AssemblyState>;
  finish: Act;
  cancel: Act;
  saveRecipe: Act;
  dismissOffer: Act;
}) {
  const [sheet, setSheet] = useState<null | 'pull' | 'cost' | 'finish' | 'offer' | { back: { pullNo: number; materialItemId: string; name: string } } | { broke: { materialItemId: string; name: string; qty: string } }>(null);
  const router = useRouter();
  const open = order.status === 'OPEN';
  const close = () => setSheet(null);
  const empty = order.materials.length === 0 && (order.costs?.length ?? 0) === 0;
  return (
    <div style={{ display: 'grid', gap: 14 }}>
      <section className="hero" aria-label="ملخّص الأمر">
        <div className="hero-top">
          <ProductTile name={order.productName} size="lg" />
          <div className="grow">
            <span className="note">{order.wip !== null ? (open ? 'قيمة اللي انسحب لهلّق' : order.unitCost ? 'كلفة القطعة' : 'القيمة') : 'القطع اللي طلعت'}</span>
            {order.wip !== null
              ? <span className="hero-fig">{ltr(fig(open ? order.wip : order.unitCost ?? order.wip, open ? 3 : 4))}</span>
              : <span className="hero-fig">{ltr(fig(order.producedQty ?? '0'))}<small>قطعة</small></span>}
          </div>
        </div>
        <div className="hero-sub">
          <span className={`chip chip-big chip-dot ${open ? 'chip-warn' : order.status === 'DONE' ? 'chip-ok' : 'chip-bad'}`}>{STATUS[order.status]}</span>
          {order.incompleteCost && <span className="chip chip-big chip-warn">كلفة ناقصة</span>}
          {order.wasteNote && <span className="note">الهدر: {order.wasteNote}</span>}
          {!open && order.producedQty && order.wip !== null && <span className="chip chip-big">{ltr(fig(order.producedQty))} قطعة</span>}
        </div>
        <div className="steps" aria-label="مراحل الأمر">
          <span className="step" data-done={order.status === 'DONE' || order.materials.length > 0}><i />سحب المواد</span>
          <span className="step" data-done={order.status === 'DONE' || (order.costs?.length ?? 0) > 0}><i />الكلف</span>
          <span className="step" data-done={order.status === 'DONE'}><i />جاهز</span>
        </div>
      </section>

      <details className="card" open={open && order.materials.length > 0}>
        <summary>المواد المسحوبة ({order.materials.length})</summary>
        <div style={{ display: 'grid', gap: 8, paddingTop: 8 }}>
          {order.materials.length === 0 && <p className="note">ما انسحب شي لسا.</p>}
          {order.materials.map((m) => (
            <div key={m.materialItemId} className="mv-row">
              <div className="mat">
                <ProductTile name={m.name} size="sm" />
                <span className="grow"><b>{m.name}</b>{m.value !== null && <small className="note">{ltr(fig(m.value))}</small>}</span>
                <span className="mat-qty">{ltr(fig(m.qty))}<small>{m.unitName}</small></span>
              </div>
              {open && can.broke && broke && <div className="btn-row"><button type="button" className="btn btn-ghost" onClick={() => setSheet({ broke: { materialItemId: m.materialItemId, name: m.name, qty: m.qty } })}>انكسر منه</button></div>}
              <details>
                <summary>من وين؟</summary>
                <div style={{ display: 'grid', gap: 6, paddingTop: 8 }}>
                  {m.pulls.map((p) => (
                    <div key={p.pullNo} className="mv-row">
                      <p className="note">سحب {p.pullNo}: {ltr(fig(p.qty))} · {p.lots.map((l) => `${l.batchNumber}${l.unpriced ? ' (بدون سعر)' : ''}`).join('، ')}{p.returned ? (p.gone ? ' · ما ضل منها شي (فيها تالف انشطب)' : ' · مرجّع') : ''}</p>
                      {open && can.pull && !p.returned && <div className="btn-row"><button type="button" className="btn btn-ghost" onClick={() => setSheet({ back: { pullNo: p.pullNo, materialItemId: m.materialItemId, name: m.name } })}>رجّع</button></div>}
                    </div>
                  ))}
                </div>
              </details>
            </div>
          ))}
          {open && can.pull && <div className="btn-row"><button type="button" className="btn" onClick={() => setSheet('pull')}>اسحب كمان</button></div>}
        </div>
      </details>

      <details className="card">
        <summary>التكاليف{order.costs ? ` (${order.costs.length})` : ''}</summary>
        <div style={{ display: 'grid', gap: 8, paddingTop: 8 }}>
          {order.costs?.length === 0 && <p className="note">ما انضافت كلفة.</p>}
          {order.costs === null && <p className="note">الكلف بتظهر لمين عنده صلاحية الأسعار.</p>}
          {order.costs?.map((c) => (
            <div key={c.id} style={{ display: 'grid', gap: 6 }}>
              <p className="note" style={c.reversed ? { textDecoration: 'line-through' } : undefined}>{c.typeName}: {ltr(fig(c.amountBase))}{c.commissionBase !== '0.000000' ? <> + عمولة {ltr(fig(c.commissionBase))}</> : null} · {c.day}{c.reversed ? ' · انلغت' : ''}</p>
              {open && can.cost && c.canReverse && <ReverseCost reverse={reverseCost.bind(null, c.id)} />}
            </div>
          ))}
          {open && can.cost && <div className="btn-row"><button type="button" className="btn" onClick={() => setSheet('cost')}>أضف كلفة</button></div>}
        </div>
      </details>

      <details className="card">
        <summary>الناتج</summary>
        <div style={{ display: 'grid', gap: 8, paddingTop: 8 }}>
          {order.outputBatchNumber ? <p className="note">دفعة {ltr(order.outputBatchNumber)} · <Link href={`/stock/items/${order.productItemId}`}>شوفها عند الصنف</Link></p> : <p className="note">لسا ما خلص.</p>}
        </div>
      </details>

      {order.recipeOffer && can.recipe && (
        <div className="card" style={{ display: 'grid', gap: 8 }}>
          <p>هالمنتج ما إله وصفة. بدك نحفظ اللي انسحب وصفة له؟</p>
          <div className="btn-row"><button type="button" className="btn" onClick={() => setSheet('offer')}>احفظها وصفة</button></div>
        </div>
      )}

      {open && (
        <div style={{ display: 'grid', gap: 8 }}>
          {can.finish && <button type="button" className="btn btn-primary" disabled={empty} onClick={() => setSheet('finish')}>جاهز</button>}
          {empty && can.open && <CancelLine action={cancel} onDone={() => router.push('/stock/assembly')} />}
        </div>
      )}

      {sheet === 'pull' && <PullSheet order={order} components={components} preview={preview} link={link} canLink={can.link} action={pullMore} onClose={close} />}
      {sheet === 'cost' && <CostSheet wallets={wallets} today={today} action={addCost} onClose={close} />}
      {sheet === 'finish' && <FinishSheet order={order} orderId={order.id} previewFinish={previewFinish} seeCost={can.seeCost} action={finish} onClose={close} />}
      {sheet === 'offer' && <OfferSheet save={saveRecipe} dismiss={dismissOffer} onClose={close} onSaved={(next) => router.push(next)} />}
      {sheet && typeof sheet === 'object' && 'back' in sheet && <BackSheet info={sheet.back} action={giveBack} onClose={close} />}
      {sheet && typeof sheet === 'object' && 'broke' in sheet && broke && <BrokeSheet info={sheet.broke} reasons={reasons} action={broke} onClose={close} />}
    </div>
  );
}

function CancelLine({ action, onDone }: { action: Act; onDone: () => void }) {
  const [state, act, pending] = useActionState<AssemblyState, FormData>(async (p, fd) => {
    const r = await action(p, fd);
    if (r.ok) onDone();
    return r;
  }, {});
  return (
    <form action={act} style={{ display: 'grid', gap: 6 }}>
      <button type="submit" className="btn btn-ghost" disabled={pending}>ألغِ الأمر الفاضي</button>
      {state.error && <p className="err" role="alert">{state.error}</p>}
    </form>
  );
}

/** «اسحب كمان»: the same lines as the new-order screen, with what is left. */
function PullSheet({ order, components, preview, link, canLink, action, onClose }: {
  order: OrderView;
  components: (productId: string, warehouseId: string, all: boolean, pieces: string) => Promise<ComponentsAnswer>;
  preview: (w: string, lines: { materialItemId: string; qty: string }[]) => Promise<PullPreview>;
  link: (materialId: string, productId: string) => Promise<{ error?: string }>;
  canLink: boolean;
  action: Act;
  onClose: () => void;
}) {
  const [state, act, pending] = useSheet(action, onClose);
  const [answer, setAnswer] = useState<ComponentsAnswer | null>(null);
  const [all, setAll] = useState(false);
  const [, start] = useTransition();
  const pull = usePull(order.warehouseId, preview);
  const load = (a: boolean) => start(async () => setAnswer(await components(order.productItemId, order.warehouseId, a, '')));
  const first = useRef(true);
  useEffect(() => {
    if (!first.current) return;
    first.current = false;
    load(false);
    // runs once, when the sheet opens
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);
  const problems = pull.preview?.problems ?? {};
  return (
    <Sheet title="اسحب كمان" onClose={onClose}>
      <form action={act} style={{ display: 'grid', gap: 14 }}>
        {!answer ? <p className="note">لحظة…</p> : (
          <>
            <ComponentLines lines={answer.lines} qty={pull.qty} ticked={pull.ticked} problems={problems} canLink={canLink} productName={order.productName} idPrefix="pm" onQty={pull.setQty} onTick={pull.setTick} onLink={(mid) => void link(mid, order.productItemId).then(() => load(all))} />
            {!all && answer.extra > 0 && <div className="btn-row"><button type="button" className="btn" onClick={() => { setAll(true); load(true); }}>كل المكوّنات</button></div>}
          </>
        )}
        <input type="hidden" name="lines" value={pull.json} />
        {pull.preview?.value != null && <p role="status">قيمة اللي بتسحبه: {ltr(fig(pull.preview.value))}</p>}
        {state.error && <p className="err" role="alert">{state.error}</p>}
        <button className="btn btn-primary" type="submit" disabled={pending || pull.count === 0 || Object.keys(problems).length > 0}>{pending ? 'لحظة…' : 'اسحب'}</button>
      </form>
    </Sheet>
  );
}

function BackSheet({ info, action, onClose }: { info: { pullNo: number; materialItemId: string; name: string }; action: (pullNo: number, materialItemId: string, prev: AssemblyState, fd: FormData) => Promise<AssemblyState>; onClose: () => void }) {
  const [state, act, pending] = useSheet(action.bind(null, info.pullNo, info.materialItemId), onClose);
  return (
    <Sheet title={`رجّع ${info.name}`} onClose={onClose}>
      <form action={act} style={{ display: 'grid', gap: 14 }}>
        <p className="note">بترجع لنفس الدفعات اللي طلعت منها، بنفس سعرها. السحبة الأصلية بتضل ظاهرة.</p>
        {state.error && <p className="err" role="alert">{state.error}</p>}
        <button className="btn btn-primary" type="submit" disabled={pending}>{pending ? 'لحظة…' : 'رجّعه'}</button>
      </form>
    </Sheet>
  );
}

function BrokeSheet({ info, reasons, action, onClose }: { info: { materialItemId: string; name: string; qty: string }; reasons: { id: string; label: string; needsNote: boolean }[]; action: (materialItemId: string, prev: AssemblyState, fd: FormData) => Promise<AssemblyState>; onClose: () => void }) {
  const [state, act, pending] = useSheet(action.bind(null, info.materialItemId), onClose);
  const [reasonId, setReasonId] = useState(reasons[0]?.id ?? '');
  const reason = reasons.find((r) => r.id === reasonId);
  return (
    <Sheet title={`انكسر من ${info.name}`} onClose={onClose}>
      <form action={act} style={{ display: 'grid', gap: 14 }}>
        <p className="note">بينشطب التالف بس، بكلفة دفعته، وبينسحب بداله من المخزن. ما بيصير شي لحد ما شخص تاني يوافق من «إتلاف».</p>
        <div className="field"><label htmlFor="bk-q">كم قطعة انكسرت؟ (بالأمر {ltr(fig(info.qty))})</label><input id="bk-q" name="qty" className="input" inputMode="decimal" dir="ltr" autoComplete="off" required /></div>
        <div className="field"><label htmlFor="bk-r">السبب</label><select id="bk-r" name="reasonId" className="select" value={reasonId} onChange={(e) => setReasonId(e.target.value)} required>{reasons.map((r) => <option key={r.id} value={r.id}>{r.label}</option>)}</select></div>
        <div className="field"><label htmlFor="bk-n">شو صار{reason?.needsNote ? '' : ' (اختياري)'}</label><input id="bk-n" name="note" className="input" autoComplete="off" required={!!reason?.needsNote} /></div>
        {state.error && <p className="err" role="alert">{state.error}</p>}
        <button className="btn btn-primary" type="submit" disabled={pending || reasons.length === 0}>{pending ? 'لحظة…' : 'ابعته للموافقة'}</button>
      </form>
    </Sheet>
  );
}

function CostSheet({ wallets, today, action, onClose }: { wallets: WalletChoice[]; today: string; action: Act; onClose: () => void }) {
  const [state, act, pending] = useSheet(action, onClose);
  const [type, setType] = useState<string | null>(null);
  const [walletId, setWalletId] = useState(wallets[0]?.id ?? '');
  const w = wallets.find((x) => x.id === walletId);
  return (
    <Sheet title="أضف كلفة" onClose={onClose}>
      <form action={act} style={{ display: 'grid', gap: 14 }}>
        <ListPicker list="cost-types" label="نوع الكلفة" value={type} onChange={setType} name="costTypeId" required />
        <div className="field"><label htmlFor="oc-amount">المبلغ {w ? <>({ltr(w.currencyCode)})</> : null}</label><input id="oc-amount" name="amount" className="input" inputMode="decimal" dir="ltr" required autoComplete="off" /></div>
        <div className="field"><label htmlFor="oc-wallet">انحسب من محفظة</label><select id="oc-wallet" name="walletId" className="select" value={walletId} onChange={(e) => setWalletId(e.target.value)} required>{wallets.map((x) => <option key={x.id} value={x.id}>{x.label}</option>)}</select></div>
        <details><summary>عمولة</summary><div className="field" style={{ marginTop: 8 }}><label htmlFor="oc-comm">العمولة</label><input id="oc-comm" name="commission" className="input" inputMode="decimal" dir="ltr" autoComplete="off" /></div></details>
        <div className="field"><label htmlFor="oc-day">اليوم</label><input id="oc-day" name="day" type="date" className="input" dir="ltr" defaultValue={today} max={today} required /></div>
        {state.error && <p className="err" role="alert">{state.error}</p>}
        <button className="btn btn-primary" type="submit" disabled={pending}>{pending ? 'لحظة…' : 'أضف الكلفة'}</button>
      </form>
    </Sheet>
  );
}

/** «جاهز»: one field, «كم قطعة طلعت؟», typed by hand; a recipe offers its figure as a tap-to-fill hint, never as the default. */
function FinishSheet({ order, orderId, previewFinish, seeCost, action, onClose }: { order: OrderView; orderId: string; previewFinish: (orderId: string, pieces: string) => Promise<{ unitCost: string | null }>; seeCost: boolean; action: Act; onClose: () => void }) {
  const [state, act, pending] = useSheet(action, onClose);
  const [pieces, setPieces] = useState('');
  const [vq, setVq] = useState<Record<string, string>>({});
  const [unit, setUnit] = useState<string | null>(null);
  const seq = useRef(0);
  useEffect(() => {
    const mine = ++seq.current;
    if (!seeCost || !pieces.trim()) return;
    const t = setTimeout(() => void previewFinish(orderId, pieces).then((r) => mine === seq.current && setUnit(r.unitCost)), 300);
    return () => clearTimeout(t);
  }, [pieces, orderId, previewFinish, seeCost]);
  const typed = order.variants.reduce((a, v) => a + (Number.parseFloat(vq[v.id] || '0') || 0), 0);
  const total = Number.parseFloat(pieces || '0') || 0;
  const off = order.hasVariants && total > 0 && Math.abs(typed - total) > 0.0005;
  return (
    <Sheet title="جاهز" onClose={onClose}>
      <form action={act} style={{ display: 'grid', gap: 14 }}>
        <div className="field">
          <label htmlFor="fn-pieces">كم قطعة طلعت؟</label>
          <input id="fn-pieces" name="pieces" className="input" inputMode="decimal" dir="ltr" required autoComplete="off" value={pieces} onChange={(e) => setPieces(e.target.value)} />
        </div>
        {order.suggestedPieces && <div className="btn-row"><button type="button" className="chipbtn" onClick={() => setPieces(order.suggestedPieces!)}>حسب الوصفة: {ltr(fig(order.suggestedPieces, 0))}</button></div>}
        {order.hasVariants && (
          <div style={{ display: 'grid', gap: 10 }}>
            <p className="note">وزّع القطع على الألوان والمقاسات.</p>
            {order.variants.map((v) => (
              <div key={v.id} className="field"><label htmlFor={`fn-v-${v.id}`}>{v.label}</label><input id={`fn-v-${v.id}`} name={`variant:${v.id}`} className="input" inputMode="decimal" dir="ltr" autoComplete="off" value={vq[v.id] ?? ''} onChange={(e) => setVq((x) => ({ ...x, [v.id]: e.target.value }))} /></div>
            ))}
            <p className={off ? 'err' : 'note'} role={off ? 'alert' : undefined}>{off ? `المجموع ${fig(String(typed))} والدفعة ${fig(String(total))} — الفرق ${fig(String(Math.abs(total - typed)))}` : <>المجموع {ltr(fig(String(typed)))} من {ltr(fig(String(total)))}</>}</p>
          </div>
        )}
        <div className="field"><label htmlFor="fn-waste">ملاحظة عن الهدر (اختياري)</label><input id="fn-waste" name="wasteNote" className="input" autoComplete="off" maxLength={300} /></div>
        {seeCost && unit && <p role="status">لو خلصت هلّق: كلفة القطعة = {ltr(fig(unit, 4))}</p>}
        {order.incompleteCost && <p className="note">في مكوّن انسحب بدون سعر: الكلفة ناقصة، والدفعة الجاهزة بتضل بدون سعر لحد ما يتسعّر.</p>}
        {state.error && <p className="err" role="alert">{state.error}</p>}
        <button className="btn btn-primary" type="submit" disabled={pending || !pieces.trim() || off}>{pending ? 'لحظة…' : 'خلّص الأمر'}</button>
      </form>
    </Sheet>
  );
}

function OfferSheet({ save, dismiss, onClose, onSaved }: { save: Act; dismiss: Act; onClose: () => void; onSaved: (next: string) => void }) {
  const [state, act, pending] = useSheet(save, onClose, (s) => s.next && onSaved(s.next));
  const [, act2, pending2] = useSheet(dismiss, onClose);
  return (
    <Sheet title="احفظها وصفة؟" onClose={onClose}>
      <div style={{ display: 'grid', gap: 14 }}>
        <p className="note">بتنكتب وصفة نسخة 1 من اللي انسحب (منه اللي رجّعته) على عدد القطع اللي طلعت. بعدها بتعدّلها بالسحب والإفلات.</p>
        {state.error && <p className="err" role="alert">{state.error}</p>}
        <form action={act}><button className="btn btn-primary" type="submit" disabled={pending || pending2} style={{ width: '100%' }}>{pending ? 'لحظة…' : 'احفظها وصفة'}</button></form>
        <form action={act2}><button className="btn btn-ghost" type="submit" disabled={pending || pending2} style={{ width: '100%' }}>مش هلّق</button></form>
      </div>
    </Sheet>
  );
}

/** «ألغِ الكلفة»: a reason, then a reversing entry (the cost stays on the list, struck through). */
function ReverseCost({ reverse }: { reverse: Act }) {
  const [state, act, pending] = useActionState<AssemblyState, FormData>(reverse, {});
  return (
    <details>
      <summary>ألغِ الكلفة</summary>
      <form action={act} style={{ display: 'grid', gap: 8, paddingTop: 8 }}>
        <div className="field"><label>ليش؟</label><input name="reason" className="input" autoComplete="off" maxLength={300} required /></div>
        {state.error && <p className="err" role="alert">{state.error}</p>}
        <div className="btn-row"><button className="btn btn-danger" type="submit" disabled={pending}>ألغِ</button></div>
      </form>
    </details>
  );
}
