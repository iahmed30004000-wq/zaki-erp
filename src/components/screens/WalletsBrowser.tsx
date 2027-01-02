'use client';

import { BELOW_ZERO_CHIP, isBelowZero } from '@/core/wallets/below-zero';
import Link from 'next/link';
import { useRouter } from 'next/navigation';
import { useState } from 'react';
import { EmptyState } from '@/components/ui/DataTable';
import { FilterBar } from '@/components/ui/FilterBar';
import { Sheet } from '@/components/ui/Sheet';
import { type View, Viewable } from '@/components/ui/ViewSwitch';
import { formatDecimalString } from '@/core/money/format';
import { KIND_LABEL, WALLET_KINDS, type WalletKind } from '@/core/wallets/labels';
import type { WalletRow } from '@/core/wallets/wallets';
import type { MoneyState } from '@/app/(app)/money/wallets/actions';
import { NewMovementSheet, NewWalletSheet, type Opt, type WalletOpt } from './MoneySheets';

export interface WalletsQuery { level: 'all' | 'country' | 'store'; id: string; currency: string; kind: string; stopped: boolean }

const paramsOf = (q: WalletsQuery): string => {
  const p = new URLSearchParams();
  if (q.level !== 'all') { p.set('level', q.level); if (q.id) p.set('id', q.id); }
  if (q.currency) p.set('currency', q.currency);
  if (q.kind) p.set('kind', q.kind);
  if (q.stopped) p.set('stopped', '1');
  const s = p.toString();
  return s ? `?${s}` : '';
};

const money = (v: string) => formatDecimalString(v, 3).replace(/(\.\d*?)0+$/, '$1').replace(/\.$/, '');

/** The wallets: the total for the chosen level, and each wallet as a card (wheel · grid · list). */
export function WalletsBrowser({ rows, totals, query, initialView, countries, stores, currencies, today, canManage, canMove, createWallet, recordMovement }: {
  rows: WalletRow[];
  totals: { base: string; baseCurrency: string; perCurrency: { currencyCode: string; amount: string }[] };
  query: WalletsQuery;
  initialView: View;
  countries: Opt[];
  stores: Opt[];
  currencies: string[];
  today: string;
  canManage: boolean;
  canMove: boolean;
  createWallet: (prev: MoneyState, fd: FormData) => Promise<MoneyState>;
  recordMovement: (prev: MoneyState, fd: FormData) => Promise<MoneyState>;
}) {
  const router = useRouter();
  const go = (patch: Partial<WalletsQuery>) => router.push(`/money/wallets${paramsOf({ ...query, ...patch })}`);
  const [menu, setMenu] = useState(false);
  const [sheet, setSheet] = useState<'wallet' | 'move' | null>(null);
  const filtered = query.level !== 'all' && !!query.id;
  const chips = [
    ...currencies.map((c) => ({ id: `c:${c}`, label: <bdi dir="ltr">{c}</bdi>, active: query.currency === c })),
    ...WALLET_KINDS.map((k) => ({ id: `k:${k}`, label: KIND_LABEL[k], active: query.kind === k })),
    { id: 'stopped', label: 'مع الموقوفة', active: query.stopped },
  ];
  const toggle = (id: string) => {
    if (id === 'stopped') go({ stopped: !query.stopped });
    else if (id.startsWith('c:')) go({ currency: query.currency === id.slice(2) ? '' : id.slice(2) });
    else if (id.startsWith('k:')) go({ kind: query.kind === id.slice(2) ? '' : id.slice(2) });
  };
  const figureWord = query.level === 'store' ? 'حركة المتجر على هالمحفظة' : 'حركة البلد على هالمحفظة';
  const walletOpts: WalletOpt[] = rows.filter((r) => r.isActive).map((r) => ({ id: r.id, label: r.name, currencyCode: r.currencyCode, stores: r.stores.map((s) => ({ id: s.id, label: s.name })) }));
  const figure = (r: WalletRow) => (
    <>
      <p className={isBelowZero(r.balance) ? 'bigfig bigfig-bad' : 'bigfig'}><bdi dir="ltr">{money(filtered && r.filtered !== null ? r.filtered : r.balance)}</bdi> <small><bdi dir="ltr">{r.currencyCode}</bdi></small></p>
      {filtered && r.filtered !== null && (
        <p className="note">{figureWord} · الرصيد الحقيقي <bdi dir="ltr">{money(r.balance)}</bdi></p>
      )}
    </>
  );
  // one real account serving several countries is shown once, with what each country holds of its balance (owner, 2/1/2027)
  const countriesOf = (r: WalletRow) => r.countries.length > 1 && (
    <ul className="note stack-xs by-country" aria-label="حسب البلد">
      {r.countries.map((c) => <li key={c.id}>{c.name} · <bdi dir="ltr">{money(c.balance)}</bdi></li>)}
    </ul>
  );
  const chipsOf = (r: WalletRow) => (
    <span className="btn-row">
      <span className="chip">{KIND_LABEL[r.kind as WalletKind]}</span>
      {isBelowZero(r.balance) && <span className="chip chip-bad">{BELOW_ZERO_CHIP}</span>}
      {!r.isActive && <span className="chip chip-bad">موقوفة</span>}
      {r.stores.slice(0, 3).map((s) => <span key={s.id} className="chip">{s.name}</span>)}
      {r.stores.length > 3 && <span className="chip">+{r.stores.length - 3}</span>}
    </span>
  );
  const card = (r: WalletRow) => (
    <Link className="card wallet-card stack-sm" href={`/money/wallets/${r.id}`}>
      <h2>{r.name}</h2>
      {figure(r)}
      {countriesOf(r)}
      {chipsOf(r)}
    </Link>
  );
  const row = (r: WalletRow) => (
    <>
      <Link className="grow" href={`/money/wallets/${r.id}`}>
        <b>{r.name}</b>
        <br />
        <small className="note">{KIND_LABEL[r.kind as WalletKind]}{r.stores.length ? ` · ${r.stores.map((s) => s.name).join('، ')}` : ''}</small>
        {isBelowZero(r.balance) && <> <span className="chip chip-bad">{BELOW_ZERO_CHIP}</span></>}
        {countriesOf(r)}
      </Link>
      <span className="ta-end">{figure(r)}</span>
    </>
  );
  const filterBar = (
    <FilterBar
      level={[{ id: 'all', label: 'الكل' }, { id: 'country', label: 'بلد' }, { id: 'store', label: 'متجر' }]}
      levelValue={query.level}
      onLevel={(id) => go({ level: id as WalletsQuery['level'], id: '' })}
      chips={chips}
      onToggle={toggle}
    />
  );
  return (
    <>
      {(canManage || canMove) && (
        <div className="page-act">
          <button type="button" className="btn btn-primary" aria-label="جديد" onClick={() => setMenu(true)}>+ جديد</button>
        </div>
      )}
      <section className="card stack-xs" aria-label="المجموع">
        <p className="note">{filtered ? (query.level === 'store' ? 'حركة المتجر على المحافظ' : 'حركة البلد على المحافظ') : 'مجموع المحافظ'} · بعملة الأساس <bdi dir="ltr">{totals.baseCurrency}</bdi></p>
        <p className="bigfig"><bdi dir="ltr">{formatDecimalString(totals.base, 2)}</bdi></p>
        {totals.perCurrency.length > 0 && (
          <p className="note">{totals.perCurrency.slice(0, 3).map((p, i) => <span key={p.currencyCode}>{i > 0 ? ' · ' : ''}<bdi dir="ltr">{money(p.amount)} {p.currencyCode}</bdi></span>)}</p>
        )}
        <p className="note">بسعر يوم كل حركة، مو بسعر اليوم.</p>
      </section>
      {rows.length === 0 && <div className="tools">{filterBar}</div>}
      {query.level !== 'all' && (
        <div className="field">
          <label htmlFor="wf-id">{query.level === 'store' ? 'أي متجر؟' : 'أي بلد؟'}</label>
          <select id="wf-id" className="select" value={query.id} onChange={(e) => go({ id: e.target.value })}>
            <option value="">اختار</option>
            {(query.level === 'store' ? stores : countries).map((o) => <option key={o.id} value={o.id}>{o.label}</option>)}
          </select>
        </div>
      )}
      {rows.length === 0 ? (
        <EmptyState title="ما في محافظ" sentence="أضف أول محفظة من «+ جديد»." />
      ) : (
        <Viewable tools={filterBar} screen="money/wallets" initial={initialView} items={rows} id={(r) => r.id} card={card} row={row} title={(r) => r.name} label="المحافظ" />
      )}
      {menu && (
        <Sheet title="شو بدك تسجّل؟" onClose={() => setMenu(false)}>
          <div className="stack-sm">
            {canManage && <button type="button" className="btn" onClick={() => { setMenu(false); setSheet('wallet'); }}>محفظة جديدة</button>}
            {canMove && <button type="button" className="btn" disabled={walletOpts.length === 0} onClick={() => { setMenu(false); setSheet('move'); }}>حركة جديدة</button>}
          </div>
        </Sheet>
      )}
      {sheet === 'wallet' && <NewWalletSheet countries={countries} stores={stores} currencies={currencies} action={createWallet} onClose={() => setSheet(null)} onDone={(id) => id && router.push(`/money/wallets/${id}`)} />}
      {sheet === 'move' && <NewMovementSheet wallets={walletOpts} countries={countries} today={today} action={recordMovement} onClose={() => setSheet(null)} />}
    </>
  );
}
