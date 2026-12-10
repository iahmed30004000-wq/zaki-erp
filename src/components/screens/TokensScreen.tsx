'use client';

import { useActionState, useState, useTransition } from 'react';
import type { TokenState } from '@/app/(app)/links/tokens/actions';
import { Sheet } from '@/components/ui/Sheet';

export interface TokenRow { id: string; name: string; system: string; prefix: string; scopes: string[]; withCosts: boolean; revoked: boolean; lastUsed: string | null }
export interface ScopeChoice { scope: string; label: string; money: boolean }

export function TokensScreen({ rows, scopes, systems, canCosts, create, revoke }: {
  rows: TokenRow[];
  scopes: ScopeChoice[];
  systems: { code: string; name: string }[];
  canCosts: boolean;
  create: (prev: TokenState, fd: FormData) => Promise<TokenState>;
  revoke: (id: string) => Promise<TokenState>;
}) {
  const [sheet, setSheet] = useState(false);
  return (
    <>
      {rows.length === 0 ? (
        <div className="empty"><p>لسا ما عملت أي مفتاح.</p><p className="note">اعمل مفتاح لكل نظام لحاله، وإذا بدك توقف نظام الغي مفتاحه بس.</p></div>
      ) : (
        <div className="card" role="list">
          {rows.map((r) => <Row key={r.id} r={r} revoke={revoke} />)}
        </div>
      )}
      <div className="btn-row"><button type="button" className="btn btn-primary" onClick={() => setSheet(true)}>مفتاح جديد</button></div>
      {sheet && (
        <Sheet title="مفتاح جديد" onClose={() => setSheet(false)}>
          <NewKey scopes={scopes} systems={systems} canCosts={canCosts} create={create} onClose={() => setSheet(false)} />
        </Sheet>
      )}
    </>
  );
}

function Row({ r, revoke }: { r: TokenRow; revoke: (id: string) => Promise<TokenState> }) {
  const [open, setOpen] = useState(false);
  const [busy, start] = useTransition();
  const [msg, setMsg] = useState<TokenState>({});
  return (
    <div className="rowitem" role="listitem" style={{ display: 'grid', gap: 6, opacity: r.revoked ? 0.55 : 1 }}>
      <div className="rowitem" style={{ borderBottom: 0, padding: 0 }}>
        <b className="grow">{r.name}</b>
        {r.revoked ? <span className="chip chip-bad">ملغي</span> : <span className="chip chip-ok">شغّال</span>}
      </div>
      <p className="note">{r.system} · آخر استعمال: {r.lastUsed ?? 'ما انستعمل'}</p>
      <button type="button" className="btn btn-ghost" aria-expanded={open} onClick={() => setOpen(!open)}>{open ? 'خبّي التفاصيل' : 'شو بيقدر يقرا؟'}</button>
      {open && (
        <div style={{ display: 'grid', gap: 8 }}>
          <ul style={{ paddingInlineStart: 18 }}>
            {r.scopes.map((s) => <li key={s}>{s}</li>)}
            {r.withCosts && <li>بيشوف الأسعار والكلف</li>}
          </ul>
          <p className="note">بداية المفتاح: <bdi dir="ltr" className="nw">{r.prefix}</bdi></p>
          {!r.revoked && <button type="button" className="btn btn-danger" disabled={busy} onClick={() => start(async () => setMsg(await revoke(r.id)))}>إلغاء</button>}
          {msg.error && <p className="err" role="alert">{msg.error}</p>}
        </div>
      )}
    </div>
  );
}

function NewKey({ scopes, systems, canCosts, create, onClose }: { scopes: ScopeChoice[]; systems: { code: string; name: string }[]; canCosts: boolean; create: (prev: TokenState, fd: FormData) => Promise<TokenState>; onClose: () => void }) {
  const [state, act, pending] = useActionState<TokenState, FormData>(create, {});
  if (state.ok && state.key) {
    return (
      <div style={{ display: 'grid', gap: 12 }}>
        <p>مفتاح «{state.name}» جاهز. انسخه هلّق: ما رح تقدر تشوفه مرة ثانية.</p>
        <p className="card" style={{ wordBreak: 'break-all', userSelect: 'all' }}><bdi dir="ltr" className="nw" style={{ whiteSpace: 'normal' }}>{state.key}</bdi></p>
        <button type="button" className="btn" onClick={onClose}>نسخته، سكّر</button>
      </div>
    );
  }
  return (
    <form action={act} style={{ display: 'grid', gap: 14 }}>
      <div className="field">
        <label htmlFor="tk-name">اسم المفتاح</label>
        <input id="tk-name" name="name" className="input" autoComplete="off" required />
      </div>
      <div className="field">
        <label htmlFor="tk-system">لأي نظام؟</label>
        <select id="tk-system" name="system" className="select">
          {systems.map((s) => <option key={s.code} value={s.code}>{s.name}</option>)}
        </select>
      </div>
      <fieldset style={{ border: 0, padding: 0, display: 'grid', gap: 6 }}>
        <legend>شو بيقدر يقرا؟</legend>
        {scopes.map((s) => (
          <label key={s.scope} className="rowitem" style={{ borderBottom: 0, padding: 0, minHeight: 44, opacity: s.money && !canCosts ? 0.5 : 1 }}>
            <input type="checkbox" name="scope" value={s.scope} disabled={s.money && !canCosts} style={{ width: 22, height: 22 }} />
            <span className="grow">{s.label}</span>
          </label>
        ))}
      </fieldset>
      <label className="rowitem" style={{ borderBottom: 0, padding: 0, minHeight: 44, opacity: canCosts ? 1 : 0.5 }}>
        <input type="checkbox" name="costs" disabled={!canCosts} style={{ width: 22, height: 22 }} />
        <span className="grow">بيشوف الأسعار والكلف كمان</span>
      </label>
      {!canCosts && <p className="note">الأسعار والكلف وأرقام الفلوس بيفتحها بس اللي معه صلاحية «شوف الأسعار والكلف».</p>}
      {state.error && <p className="err" role="alert">{state.error}</p>}
      <button className="btn btn-primary" type="submit" disabled={pending}>{pending ? 'لحظة…' : 'اعمل المفتاح'}</button>
    </form>
  );
}
