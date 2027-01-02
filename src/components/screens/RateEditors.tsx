'use client';

import { useActionState, useState } from 'react';
import { Sheet } from '@/components/ui/Sheet';
import type { RateState } from '@/app/(app)/admin/rates/actions';

type Act = (prev: RateState, fd: FormData) => Promise<RateState>;
export interface HistoryRow {
  day: string;
  rate: string;
  kind: 'AUTO' | 'MANUAL' | 'FIXED';
}

const kindWord = (k: HistoryRow['kind']) => (k === 'MANUAL' ? 'يدوي' : k === 'FIXED' ? 'ثابت' : 'تلقائي');

/** «عدّل سعر اليوم» / «اكتب السعر»: one number for one day; the past days are behind it. */
export function RateEditButton({ code, day, current, label, hold, history, save }: {
  code: string;
  day: string;
  current: string;
  label: string;
  /** «خلّي هالسعر ماشي لحد ما أغيّره» is on for this currency. */
  hold: boolean;
  history: HistoryRow[];
  save: Act;
}) {
  const [open, setOpen] = useState(false);
  return (
    <>
      <button type="button" className="btn" onClick={() => setOpen(true)}>{label}</button>
      {open && (
        <Sheet title={`سعر ${code} لليوم`} onClose={() => setOpen(false)}>
          <RateForm code={code} day={day} current={current} hold={hold} save={save} done={() => setOpen(false)} />
          {history.length > 0 && (
            <div className="split">
              <h3 className="subhead">الأيام اللي فاتت</h3>
              {history.map((h) => (
                <div className="rowitem" key={`${h.day}-${h.kind}`}>
                  <span className="grow ta-start" dir="ltr">{h.day}</span>
                  <b dir="ltr">{h.rate}</b>
                  <span className="chip">{kindWord(h.kind)}</span>
                </div>
              ))}
            </div>
          )}
        </Sheet>
      )}
    </>
  );
}

function RateForm({ code, day, current, hold, save, done }: { code: string; day: string; current: string; hold: boolean; save: Act; done: () => void }) {
  const [state, action, pending] = useActionState<RateState, FormData>(async (p, fd) => {
    const r = await save(p, fd);
    if (r.ok && !r.note) done(); // a note (what the new rate finished) stays on screen until it is read
    return r;
  }, {});
  return (
    <form action={action} className="stack">
      <input type="hidden" name="code" value={code} />
      <div className="field">
        <label htmlFor={`r-day-${code}`}>اليوم</label>
        <input id={`r-day-${code}`} name="day" type="date" className="input" defaultValue={day} required dir="ltr" />
      </div>
      <div className="field">
        <label htmlFor={`r-rate-${code}`}>كم بتسوى وحدة وحدة من {code} بعملة الأساس؟</label>
        <input id={`r-rate-${code}`} name="rate" className="input" inputMode="decimal" defaultValue={current} required dir="ltr" autoComplete="off" />
      </div>
      <label className="hrow">
        <input type="checkbox" name="hold" defaultChecked={hold} />
        <span>خلّي هالسعر ماشي لحد ما أغيّره</span>
      </label>
      <p className="note">السعر اللي بتكتبه بيمشي على هاليوم وبيغلب السعر التلقائي. القيود اللي انسجلت قبل ما بتتغيّر.</p>
      {state.error && <p className="err" role="alert">{state.error}</p>}
      {state.confirm && (
        <>
          <input type="hidden" name="confirm" value={state.confirmKey ?? ''} />
          <p className="err" role="alert">⚠️ {state.confirm}</p>
        </>
      )}
      {state.ok && state.note && <p className="note" role="status">انحفظ السعر. {state.note}</p>}
      {/* one main button: «احفظ السعر», and once the note is shown, «تمام» closes the sheet */}
      <button className="btn btn-primary" type={state.ok && state.note ? 'button' : 'submit'} disabled={pending} onClick={state.ok && state.note ? done : undefined}>{pending ? 'لحظة…' : state.ok && state.note ? 'تمام' : state.confirm ? 'أكّد وسجّل' : 'احفظ السعر'}</button>
    </form>
  );
}

export function AddCurrencyButton({ add, primary }: { add: Act; primary: boolean }) {
  const [open, setOpen] = useState(false);
  return (
    <>
      <button type="button" className={primary ? 'btn btn-primary' : 'btn'} onClick={() => setOpen(true)}>أضف عملة</button>
      {open && (
        <Sheet title="عملة جديدة" onClose={() => setOpen(false)}>
          <AddForm add={add} done={() => setOpen(false)} />
        </Sheet>
      )}
    </>
  );
}

function AddForm({ add, done }: { add: Act; done: () => void }) {
  const [state, action, pending] = useActionState<RateState, FormData>(async (p, fd) => {
    const r = await add(p, fd);
    if (r.ok) done();
    return r;
  }, {});
  return (
    <form action={action} className="stack">
      <div className="field">
        <label htmlFor="c-code">رمز العملة (3 لـ5 أحرف)</label>
        <input id="c-code" name="code" className="input" required dir="ltr" maxLength={5} autoCapitalize="characters" autoComplete="off" />
      </div>
      {state.error && <p className="err" role="alert">{state.error}</p>}
      <button className="btn btn-primary" type="submit" disabled={pending}>{pending ? 'لحظة…' : 'أضف'}</button>
    </form>
  );
}

const WEEKDAYS = ['الأحد', 'الاثنين', 'الثلاثاء', 'الأربعاء', 'الخميس', 'الجمعة', 'السبت'];

/** The provider's link: written once, never shown again — only its last four characters. */
export function ProviderButton({ hint, save, refresh, lastError, autoRating, saveAuto, carry, saveCarry }: { hint: string | null; save: Act; refresh: Act; lastError: string; autoRating: boolean; saveAuto: Act; carry: { on: boolean; days: number; weekend: string; holidays: string }; saveCarry: Act }) {
  const [open, setOpen] = useState(false);
  const [sState, sAction, sPending] = useActionState<RateState, FormData>(save, {});
  const [rState, rAction, rPending] = useActionState<RateState, FormData>(refresh, {});
  const [aState, aAction, aPending] = useActionState<RateState, FormData>(saveAuto, {});
  const [cState, cAction, cPending] = useActionState<RateState, FormData>(saveCarry, {});
  return (
    <>
      <button type="button" className="btn btn-ghost" onClick={() => setOpen(true)}>مصدر الأسعار التلقائي</button>
      {open && (
        <Sheet title="مصدر الأسعار التلقائي" onClose={() => setOpen(false)}>
          <p className="note">{hint ? `الرابط محفوظ ومخفي (آخره ${hint}). اكتب رابط جديد إذا بدك تغيّره.` : 'ما في رابط مكتوب. الأسعار بتنكتب بإيدك.'}</p>
          <form action={sAction} className="stack">
            <div className="field">
              <label htmlFor="p-url">رابط المصدر</label>
              <input id="p-url" name="url" className="input" type="password" dir="ltr" autoComplete="off" placeholder="https://" required />
            </div>
            {sState.error && <p className="err" role="alert">{sState.error}</p>}
            {sState.ok && <p className="note" role="status">انحفظ</p>}
            <button className="btn btn-primary" type="submit" disabled={sPending}>احفظ الرابط</button>
          </form>
          <form action={rAction} className="stack-sm split">
            {lastError && <p className="err">{`آخر محاولة: ${lastError}`}</p>}
            {rState.error && <p className="err" role="alert">{rState.error}</p>}
            {rState.ok && <p className="note" role="status">{rState.note ?? 'تم'}</p>}
            <button className="btn" type="submit" disabled={rPending || !hint}>{rPending ? 'لحظة…' : 'جيب الأسعار هلق'}</button>
          </form>
          <form action={aAction} className="stack-sm split">
            <label className="hrow">
              <input type="checkbox" name="on" defaultChecked={autoRating} />
              <span>سعّر الحركات المنتظرة بالسعر التلقائي</span>
            </label>
            <p className="note">إذا طفيته، الحركة اللي بتنتظر سعر الصرف بتضل منتظرة لحد ما تكتب سعرها بإيدك.</p>
            {aState.error && <p className="err" role="alert">{aState.error}</p>}
            {aState.ok && <p className="note" role="status">{aState.note ?? 'انحفظ'}</p>}
            <button className="btn" type="submit" disabled={aPending}>احفظ</button>
          </form>
          <form action={cAction} className="stack-sm split">
            <label className="hrow">
              <input type="checkbox" name="on" defaultChecked={carry.on} />
              <span>يوم العطلة بلا سعر بياخد آخر سعر معروف</span>
            </label>
            <fieldset className="field fs">
              <legend className="lbl">أيام العطلة بالأسبوع</legend>
              <div className="chips">
                {WEEKDAYS.map((name, i) => (
                  <label key={name} className="hrow"><input type="checkbox" name="weekend" value={String(i)} defaultChecked={carry.weekend.split(',').includes(String(i))} /><span>{name}</span></label>
                ))}
              </div>
            </fieldset>
            <div className="field"><label htmlFor="c-hol">عطل رسمية (تاريخ ورا تاريخ)</label><input id="c-hol" name="holidays" className="input" dir="ltr" autoComplete="off" placeholder="2027-01-01, 2027-04-10" defaultValue={carry.holidays.split(',').join(', ')} /></div>
            <div className="field"><label htmlFor="c-days">لكم يوم لورا؟</label><input id="c-days" name="days" className="input" inputMode="numeric" dir="ltr" defaultValue={String(carry.days)} required /></div>
            <p className="note">بيوم الشغل ما بيصير هالشي: العملة بتستنى سعر اليوم (اللي بتكتبو بإيدك أو اللي بينجاب). بيوم العطلة السعر بيبين «سعر قديم». أول ما ينكتب أو ينجاب سعر اليوم، هو اللي بيمشي من بعدها، والحركات اللي انكتبت بتضل بسعرها. الحركة المنتظرة ما بتتسعّر بسعر قديم.</p>
            {cState.error && <p className="err" role="alert">{cState.error}</p>}
            {cState.ok && <p className="note" role="status">انحفظ</p>}
            <button className="btn" type="submit" disabled={cPending}>احفظ</button>
          </form>
        </Sheet>
      )}
    </>
  );
}
