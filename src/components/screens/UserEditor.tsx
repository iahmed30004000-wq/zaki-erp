'use client';

import { useActionState, useState } from 'react';
import { Sheet } from '@/components/ui/Sheet';
import { PasswordInput } from '@/components/ui/PasswordInput';
import type { UserState } from '@/app/(app)/admin/users/actions';

export interface RoleOption {
  id: string;
  name: string;
}

type Act = (prev: UserState, fd: FormData) => Promise<UserState>;

export function NewUserButton({ roles, create, primary }: { roles: RoleOption[]; create: Act; primary: boolean }) {
  const [open, setOpen] = useState(false);
  return (
    <>
      <button type="button" className={primary ? 'btn btn-primary' : 'btn'} onClick={() => setOpen(true)}>مستخدم جديد</button>
      {open && (
        <Sheet title="مستخدم جديد" onClose={() => setOpen(false)}>
          <NewUserForm roles={roles} create={create} done={() => setOpen(false)} />
        </Sheet>
      )}
    </>
  );
}

function NewUserForm({ roles, create, done }: { roles: RoleOption[]; create: Act; done: () => void }) {
  const [state, action, pending] = useActionState<UserState, FormData>(async (p, fd) => {
    const r = await create(p, fd);
    if (r.ok) done();
    return r;
  }, {});
  return (
    <form action={action} style={{ display: 'grid', gap: 14 }}>
      <div className="field"><label htmlFor="n-name">الاسم</label><input id="n-name" name="name" className="input" required /></div>
      <div className="field"><label htmlFor="n-email">الإيميل</label><input id="n-email" name="email" type="email" className="input" required dir="ltr" /></div>
      <PasswordInput name="password" label="كلمة المرور (10 أحرف أو أكتر)" autoComplete="new-password" minLength={10} />
      <div className="field">
        <label htmlFor="n-role">الدور</label>
        <select id="n-role" name="roleId" className="select" required defaultValue="">
          <option value="" disabled>اختار دور</option>
          {roles.map((r) => <option key={r.id} value={r.id}>{r.name}</option>)}
        </select>
      </div>
      {state.error && <p className="err" role="alert">{state.error}</p>}
      <button className="btn btn-primary" type="submit" disabled={pending}>{pending ? 'لحظة…' : 'أضف'}</button>
    </form>
  );
}

export function EditUserButton({ user, roles, update, setPassword }: {
  user: { id: string; name: string; email: string; roleId: string; status: string };
  roles: RoleOption[];
  update: Act;
  setPassword: Act;
}) {
  const [open, setOpen] = useState(false);
  const [uState, uAction, uPending] = useActionState<UserState, FormData>(update, {});
  const [pState, pAction, pPending] = useActionState<UserState, FormData>(setPassword, {});
  return (
    <>
      <button type="button" className="btn btn-ghost" onClick={() => setOpen(true)}>عدّل</button>
      {open && (
        <Sheet title={user.name} onClose={() => setOpen(false)}>
          <p className="note" dir="ltr" style={{ textAlign: 'start' }}>{user.email}</p>
          <form action={uAction} style={{ display: 'grid', gap: 14 }}>
            <div className="field"><label htmlFor={`e-name-${user.id}`}>الاسم</label><input id={`e-name-${user.id}`} name="name" className="input" defaultValue={user.name} required /></div>
            <div className="field">
              <label htmlFor={`e-role-${user.id}`}>الدور</label>
              <select id={`e-role-${user.id}`} name="roleId" className="select" defaultValue={user.roleId}>
                {roles.map((r) => <option key={r.id} value={r.id}>{r.name}</option>)}
              </select>
            </div>
            <div className="field">
              <label htmlFor={`e-st-${user.id}`}>الحالة</label>
              <select id={`e-st-${user.id}`} name="status" className="select" defaultValue={user.status}>
                <option value="ACTIVE">شغّال</option>
                <option value="STOPPED">موقوف</option>
              </select>
            </div>
            {uState.error && <p className="err" role="alert">{uState.error}</p>}
            {uState.ok && <p className="note" role="status">انحفظ</p>}
            <button className="btn" type="submit" disabled={uPending}>احفظ التعديل</button>
          </form>
          <form action={pAction} style={{ display: 'grid', gap: 14, borderTop: '1px solid var(--sys-border)', paddingTop: 14 }}>
            <PasswordInput name="password" label="كلمة مرور جديدة" autoComplete="new-password" minLength={10} />
            {pState.error && <p className="err" role="alert">{pState.error}</p>}
            {pState.ok && <p className="note" role="status">انغيّرت كلمة المرور وطلعت كل جلساته</p>}
            <button className="btn" type="submit" disabled={pPending}>غيّر كلمة المرور</button>
          </form>
        </Sheet>
      )}
    </>
  );
}

export interface ScopeChoices {
  countries: { id: string; name: string }[];
  warehouses: { id: string; name: string }[];
}

/** «نطاق المخازن»: tick the countries and warehouses this person works in; nothing ticked = no limit. Only the stock-moving doors (send, cancel, receive a transfer) look at it. */
export function ScopeButton({ choices, current, save }: { choices: ScopeChoices; current: { countryIds: string[]; warehouseIds: string[] }; save: Act }) {
  const [open, setOpen] = useState(false);
  const [state, action, pending] = useActionState<UserState, FormData>(async (p, fd) => {
    const r = await save(p, fd);
    if (r.ok) setOpen(false);
    return r;
  }, {});
  const label = current.countryIds.length + current.warehouseIds.length === 0 ? 'كل المخازن' : `${current.countryIds.length + current.warehouseIds.length} مقيَّد`;
  return (
    <>
      <button type="button" className="btn btn-ghost" onClick={() => setOpen(true)}>{label}</button>
      {open && (
        <Sheet title="نطاق المخازن" onClose={() => setOpen(false)}>
          <form action={action} style={{ display: 'grid', gap: 14 }}>
            <p className="note">اختار البلدان والمخازن اللي بيشتغل فيها. إذا ما اخترت شي ما في حد عليه. بيأثر على إرسال وإلغاء واستلام النقل بين المخازن.</p>
            <fieldset style={{ border: 0, padding: 0, display: 'grid', gap: 6 }}><legend><b>بلدان (كل مخازنها)</b></legend>
              {choices.countries.map((c) => <label key={c.id} style={{ display: 'flex', gap: 10, alignItems: 'center', minHeight: 44 }}><input type="checkbox" name="country" value={c.id} defaultChecked={current.countryIds.includes(c.id)} style={{ width: 22, height: 22 }} /><span>{c.name}</span></label>)}
            </fieldset>
            <fieldset style={{ border: 0, padding: 0, display: 'grid', gap: 6 }}><legend><b>مخازن</b></legend>
              {choices.warehouses.map((w) => <label key={w.id} style={{ display: 'flex', gap: 10, alignItems: 'center', minHeight: 44 }}><input type="checkbox" name="warehouse" value={w.id} defaultChecked={current.warehouseIds.includes(w.id)} style={{ width: 22, height: 22 }} /><span>{w.name}</span></label>)}
            </fieldset>
            {state.error && <p className="err" role="alert">{state.error}</p>}
            <button className="btn btn-primary" type="submit" disabled={pending}>احفظ النطاق</button>
          </form>
        </Sheet>
      )}
    </>
  );
}
