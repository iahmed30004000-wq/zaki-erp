'use client';

import { useActionState, useState } from 'react';
import type { WsState } from '@/app/(app)/links/workspace/actions';
import { formatDecimalString } from '@/core/money/format';

interface Values { tasksOn: boolean; cardsOn: boolean; approvalsOn: boolean; restockOn: boolean; topic: string; boxWallets: string; countEveryDays: number; leadDays: number }
type Act = (prev: WsState, fd: FormData) => Promise<WsState>;

const SWITCHES: { name: keyof Values; field: string; label: string; hint: string }[] = [
  { name: 'tasksOn', field: 'tasksOn', label: 'افتح مهام للأمين', hint: 'استلم نقل · فرق مطابقة · مادة قرّبت تخلص · إتلاف بانتظار اعتمادك · جرد دوري. كل وثيقة بتفتح مهمة وحدة بس.' },
  { name: 'cardsOn', field: 'cardsOn', label: 'ابعت بطاقات للموضوع', hint: 'بطاقة قصيرة لما يوصل نقل أو يخلص أمر تجميع.' },
  { name: 'approvalsOn', field: 'approvalsOn', label: 'استقبل الطلبات المعتمدة', hint: 'طلب المصروف المعتمد بيجي مسودة «مصروف بانتظار التسجيل». ما بيحرّك أي فلوس لحاله.' },
  { name: 'restockOn', field: 'restockOn', label: 'قول لمدير الطلبات «بيرجع إمتى»', hint: 'لما يفتح أمر تجميع لمنتج خلص أو تحت حده، بنكتب تاريخ الرجوع، وبنمسحه لما توصل البضاعة.' },
];

export function WorkspaceSettings({ values, warehouses, boards, items, alerts, wallets, save, saveAlert }: {
  values: Values;
  warehouses: { id: string; name: string }[];
  boards: Record<string, string>;
  items: { id: string; name: string }[];
  alerts: { itemId: string; name: string; level: string }[];
  wallets: string[];
  save: Act;
  saveAlert: Act;
}) {
  const [state, act, pending] = useActionState<WsState, FormData>(save, {});
  return (
    <>
      <form action={act} className="card" style={{ display: 'grid', gap: 14 }}>
        {SWITCHES.map((s) => (
          <label key={s.field} className="rowitem" style={{ borderBottom: 0, padding: 0, minHeight: 44, alignItems: 'flex-start' }}>
            <input type="checkbox" name={s.field} defaultChecked={Boolean(values[s.name])} style={{ width: 22, height: 22, marginTop: 4 }} />
            <span className="grow"><b>{s.label}</b><br /><small className="note">{s.hint}</small></span>
          </label>
        ))}
        <details>
          <summary>اللوحات والإعدادات</summary>
          <div style={{ display: 'grid', gap: 14, marginTop: 12 }}>
            <p className="note">اكتب رقم اللوحة (من مدير المهمات) اللي بتنفتح فيها مهام كل مخزن. «الباقي» لأي مهمة مش تابعة لمخزن.</p>
            {[...warehouses, { id: 'default', name: 'الباقي' }].map((w) => (
              <div className="field" key={w.id}>
                <label htmlFor={`b-${w.id}`}>لوحة {w.name}</label>
                <input id={`b-${w.id}`} name={`board:${w.id}`} className="input" dir="ltr" defaultValue={boards[w.id] ?? ''} autoComplete="off" />
              </div>
            ))}
            <div className="field">
              <label htmlFor="ws-topic">اسم الموضوع للبطاقات</label>
              <input id="ws-topic" name="topic" className="input" dir="ltr" defaultValue={values.topic} autoComplete="off" />
            </div>
            <div className="field">
              <label htmlFor="ws-box">كل صندوق لأي محفظة؟</label>
              <textarea id="ws-box" name="boxWallets" className="input" rows={4} defaultValue={values.boxWallets} placeholder="اسم الصندوق = اسم المحفظة" style={{ fontSize: 16 }} />
              <p className="note">سطر لكل صندوق. المحافظ: {wallets.join('، ') || 'ما في'}. إذا الصندوق ما إله محفظة بنفس العملة، المسودة بتستنى وبتقلك «اختر المحفظة».</p>
            </div>
            <div className="field">
              <label htmlFor="ws-count">كل كم يوم جرد دوري؟</label>
              <input id="ws-count" name="countEveryDays" className="input" inputMode="numeric" dir="ltr" defaultValue={String(values.countEveryDays)} />
            </div>
            <div className="field">
              <label htmlFor="ws-lead">كم يوم بياخد أمر التجميع؟</label>
              <input id="ws-lead" name="leadDays" className="input" inputMode="numeric" dir="ltr" defaultValue={String(values.leadDays)} />
              <p className="note">تاريخ «بيرجع إمتى» = يوم فتح الأمر + هالأيام.</p>
            </div>
          </div>
        </details>
        {state.error && <p className="err" role="alert">{state.error}</p>}
        {state.ok && <p className="note" role="status">انحفظ</p>}
        <button className="btn btn-primary" type="submit" disabled={pending}>{pending ? 'لحظة…' : 'احفظ'}</button>
      </form>
      <Alerts items={items} alerts={alerts} saveAlert={saveAlert} />
    </>
  );
}

function Alerts({ items, alerts, saveAlert }: { items: { id: string; name: string }[]; alerts: { itemId: string; name: string; level: string }[]; saveAlert: Act }) {
  const [state, act, pending] = useActionState<WsState, FormData>(saveAlert, {});
  const [open, setOpen] = useState(false);
  return (
    <section className="card" style={{ display: 'grid', gap: 10 }}>
      <h2 style={{ fontSize: 18 }}>حدود التنبيه</h2>
      <p className="note">لما يصير المتاح بصنف على الحد أو تحته، بيصير «قرّبت تخلص». بدون حد، الصنف بيتنبه بس لما يوصل صفر.</p>
      {alerts.length === 0 ? <p className="note">ما حطيت حد لأي صنف.</p> : (
        <div role="list">
          {alerts.map((a) => (
            <form key={a.itemId} action={act} className="rowitem" role="listitem">
              <input type="hidden" name="itemId" value={a.itemId} />
              <input type="hidden" name="level" value="" />
              <span className="grow">{a.name} · <bdi dir="ltr">{formatDecimalString(a.level, 3)}</bdi></span>
              <button className="btn btn-ghost" type="submit" disabled={pending}>شيل الحد</button>
            </form>
          ))}
        </div>
      )}
      <button type="button" className="btn" aria-expanded={open} onClick={() => setOpen(!open)}>{open ? 'سكّر' : 'حط حد لصنف'}</button>
      {open && (
        <form action={act} style={{ display: 'grid', gap: 10 }}>
          <div className="field">
            <label htmlFor="al-item">الصنف</label>
            <select id="al-item" name="itemId" className="select">
              {items.map((i) => <option key={i.id} value={i.id}>{i.name}</option>)}
            </select>
          </div>
          <div className="field">
            <label htmlFor="al-level">الحد</label>
            <input id="al-level" name="level" className="input" inputMode="decimal" dir="ltr" />
          </div>
          <button className="btn" type="submit" disabled={pending}>احفظ الحد</button>
        </form>
      )}
      {state.error && <p className="err" role="alert">{state.error}</p>}
    </section>
  );
}
