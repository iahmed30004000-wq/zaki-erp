import Link from 'next/link';
import { notFound } from 'next/navigation';
import { MovementList } from '@/components/screens/MovementList';
import { WalletPanel } from '@/components/screens/WalletPanel';
import { EmptyState } from '@/components/ui/DataTable';
import { Explain } from '@/components/ui/Explain';
import { requirePermission } from '@/core/auth/guard';
import { db } from '@/core/db';
import { formatDecimalString } from '@/core/money/format';
import { todayOf } from '@/core/rates/rates';
import { KIND_LABEL, type WalletKind } from '@/core/wallets/labels';
import { explainBalance, listMovements } from '@/core/wallets/movements';
import { BELOW_ZERO_NOTE, isBelowZero } from '@/core/wallets/below-zero';
import { balanceOf } from '@/core/wallets/wallets';
import { joinWalletAction, openingCountAction, recordMovementAction, reverseMovementAction, setWalletActiveAction, updateWalletAction } from '../actions';

// Clarity check. Seen first: the balance, then the last movements, one line each (what, how much, which day) · Behind a tap: a movement's store, rate and commission; «عكس»; the filters; «كيف انحسب؟».
export default async function WalletPage({ params, searchParams }: { params: Promise<{ id: string }>; searchParams: Promise<Record<string, string | string[] | undefined>> }) {
  const me = await requirePermission('wallets.view');
  const { id } = await params;
  const sp = await searchParams;
  const one = (k: string) => (typeof sp[k] === 'string' ? (sp[k] as string) : '');
  const wallet = await db.wallet.findUnique({ where: { id }, include: { stores: true, opening: true } });
  if (!wallet) notFound();
  const filters = { from: one('from'), to: one('to'), kind: one('kind'), storeId: one('store'), countryId: one('country') };
  const [balance, explained, list, stores, countries, today, moved] = await Promise.all([
    balanceOf(db, wallet),
    explainBalance(db, id),
    listMovements(db, id, { ...filters, before: one('before') || undefined }),
    db.storeMirror.findMany({ select: { id: true, name: true, goneAt: true }, orderBy: { name: 'asc' } }),
    db.country.findMany({ select: { id: true, name: true }, orderBy: { name: 'asc' } }),
    todayOf(db),
    db.journalLine.count({ where: { account: 'WALLET', walletId: id } }),
  ]);
  const storeNames = Object.fromEntries(stores.map((s) => [s.id, s.name]));
  const countryNames = Object.fromEntries(countries.map((c) => [c.id, c.name]));
  const linked = wallet.stores.map((s) => ({ id: s.storeId, label: storeNames[s.storeId] ?? '—' }));
  const next = list.more ? list.rows.at(-1)!.seq : null;
  const keep = new URLSearchParams(Object.entries(filters).filter(([, v]) => v).map(([k, v]) => [k, v]));
  const can = (k: string) => me.permissions.has(k);
  return (
    <div className="page">
      <div className="page-head">
        <h1>{wallet.name}</h1>
        <p>{KIND_LABEL[wallet.kind as WalletKind]} · <bdi dir="ltr">{wallet.currencyCode}</bdi> · {countryNames[wallet.countryId] ?? '—'}{linked.length ? ` · ${linked.map((s) => s.label).join('، ')}` : ''}{wallet.isActive ? '' : ' · موقوفة'}</p>
      </div>
      <section className="card stack-xs" aria-label="الرصيد">
        <p className="note">الرصيد الحقيقي</p>
        <p className={isBelowZero(balance) ? 'bigfig bigfig-bad' : 'bigfig'}><bdi dir="ltr">{formatDecimalString(balance, 2)}</bdi> <small><bdi dir="ltr">{wallet.currencyCode}</bdi></small></p>
        {isBelowZero(balance) && <p className="err" role="status">{BELOW_ZERO_NOTE}</p>}
        <Explain
          steps={[
            `الرصيد الافتتاحي: ${formatDecimalString(explained.opening, 3)}`,
            `زائد الداخل (${explained.inCount} حركة): ${formatDecimalString(explained.in, 3)}`,
            `ناقص الطالع (${explained.outCount} حركة): ${formatDecimalString(explained.out, 3)}`,
            `= ${formatDecimalString(explained.balance, 3)} ${wallet.currencyCode}`,
          ]}
        />
      </section>
      <WalletPanel
        wallet={{ id, name: wallet.name, kind: wallet.kind as WalletKind, countryId: wallet.countryId, currencyCode: wallet.currencyCode, isActive: wallet.isActive, storeIds: wallet.stores.map((s) => s.storeId) }}
        stores={stores.filter((s) => !s.goneAt || wallet.stores.some((l) => l.storeId === s.id)).map((s) => ({ id: s.id, label: s.goneAt ? `${s.name} (انحذف)` : s.name }))}
        countries={countries.map((c) => ({ id: c.id, label: c.name }))}
        today={today}
        canManage={can('wallets.manage')}
        canMove={can('wallets.move')}
        canCount={can('wallets.manage') && !wallet.opening && moved === 0}
        filters={filters}
        move={recordMovementAction}
        update={updateWalletAction.bind(null, id)}
        setActive={setWalletActiveAction.bind(null, id)}
        join={joinWalletAction.bind(null, id)}
        joinTargets={(await db.wallet.findMany({ where: { isActive: true, currencyCode: wallet.currencyCode, id: { not: id } }, orderBy: { name: 'asc' }, select: { id: true, name: true } })).map((w) => ({ id: w.id, label: w.name }))}
        opening={openingCountAction.bind(null, id)}
      />
      {wallet.opening && <p className="note">انفتحت برصيد <bdi dir="ltr">{formatDecimalString(String(wallet.opening.countedAmount), 3)}</bdi> بعدّ {wallet.opening.countedByName} بتاريخ <bdi dir="ltr">{wallet.opening.countedAt.toISOString().slice(0, 10)}</bdi>.</p>}
      {list.rows.length === 0 ? (
        <EmptyState title="ما في حركات" sentence={Object.values(filters).some(Boolean) ? 'ما في حركة بهالفلاتر.' : 'أول حركة بتنسجّل من «حركة جديدة».'} />
      ) : (
        <MovementList
          rows={list.rows}
          currencyCode={wallet.currencyCode}
          storeNames={storeNames}
          countryNames={countryNames}
          canReverse={can('wallets.move')}
          reverse={reverseMovementAction.bind(null, id)}
        />
      )}
      {next && (
        <div className="btn-row">
          <Link className="btn" href={`?${new URLSearchParams([...keep.entries(), ['before', next]]).toString()}`}>أقدم</Link>
        </div>
      )}
    </div>
  );
}
