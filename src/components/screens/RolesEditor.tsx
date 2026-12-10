'use client';

import { useRouter } from 'next/navigation';
import { useActionState, useState, useTransition } from 'react';
import { PERMISSION_GROUPS } from '@/core/permissions/catalog';
import { Sheet } from '@/components/ui/Sheet';
import type { RoleState } from '@/app/(app)/admin/roles/actions';

type FormAct = (prev: RoleState, fd: FormData) => Promise<RoleState>;

export function NameSheetButton({ label, title, action }: { label: string; title: string; action: FormAct }) {
  const router = useRouter();
  const [open, setOpen] = useState(false);
  const [state, act, pending] = useActionState<RoleState, FormData>(async (p, fd) => {
    const r = await action(p, fd);
    if (r.ok) { setOpen(false); if (r.id) router.push(`/admin/roles?r=${r.id}`); }
    return r;
  }, {});
  return (
    <>
      <button type="button" className="btn" onClick={() => setOpen(true)}>{label}</button>
      {open && (
        <Sheet title={title} onClose={() => setOpen(false)}>
          <form action={act} style={{ display: 'grid', gap: 14 }}>
            <div className="field"><label htmlFor="rname">الاسم</label><input id="rname" name="name" className="input" required autoFocus /></div>
            {state.error && <p className="err" role="alert">{state.error}</p>}
            <button className="btn btn-primary" type="submit" disabled={pending}>{pending ? 'لحظة…' : 'تمام'}</button>
          </form>
        </Sheet>
      )}
    </>
  );
}

export function RoleKeys({ role, held, locked, save, reset, canReset }: {
  role: { id: string; name: string; isSystem: boolean };
  held: string[];
  locked: boolean;
  save: (name: string, keys: string[]) => Promise<RoleState>;
  reset: () => Promise<RoleState>;
  canReset: boolean;
}) {
  const [name, setName] = useState(role.name);
  const [keys, setKeys] = useState<string[]>(held);
  const [msg, setMsg] = useState<RoleState | null>(null);
  const [pending, start] = useTransition();
  const toggle = (k: string) => { setKeys((cur) => (cur.includes(k) ? cur.filter((x) => x !== k) : [...cur, k])); setMsg(null); };
  return (
    <div style={{ display: 'grid', gap: 14 }}>
      <div className="field">
        <label htmlFor="role-name">اسم الدور</label>
        <input id="role-name" className="input" value={name} onChange={(e) => { setName(e.target.value); setMsg(null); }} />
      </div>
      {locked && <p className="note">دور المالك بيحمل كل الصلاحيات دايماً — ما بينقص منه شي، عشان النظام يضل إله مفتاح.</p>}
      {PERMISSION_GROUPS.map((g) => (
        <fieldset key={g.key} className="perm-group" style={{ border: 0, padding: 0, margin: 0 }}>
          <legend><h3>{g.label}</h3></legend>
          {g.keys.map((k) => (
            <label key={k.key} className="check">
              <input type="checkbox" checked={locked || keys.includes(k.key)} disabled={locked} onChange={() => toggle(k.key)} />
              {k.label}
            </label>
          ))}
        </fieldset>
      ))}
      <div className="btn-row">
        <button type="button" className="btn btn-primary" disabled={pending} onClick={() => start(async () => setMsg(await save(name, keys)))}>{pending ? 'لحظة…' : 'احفظ'}</button>
        {canReset && <button type="button" className="btn" disabled={pending} onClick={() => start(async () => { const r = await reset(); setMsg(r); if (r.ok) location.reload(); })}>إرجاع للافتراضي</button>}
      </div>
      {msg?.error && <p className="err" role="alert">{msg.error}</p>}
      {msg?.ok && <p className="note" role="status">انحفظ</p>}
    </div>
  );
}
