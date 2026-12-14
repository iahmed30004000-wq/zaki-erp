import { WalletsBrowser, type WalletsQuery } from '@/components/screens/WalletsBrowser';
import { requirePermission } from '@/core/auth/guard';
import { db } from '@/core/db';
import { viewOf } from '@/core/layout/store';
import { baseCurrency, knownCurrencies, todayOf } from '@/core/rates/rates';
import { WALLET_KINDS } from '@/core/wallets/labels';
import { NeedsRate } from '@/components/ui/NeedsRate';
import { listWallets, totalsOf } from '@/core/wallets/wallets';
import { createWalletAction, recordMovementAction } from './actions';

// Clarity check. Seen first: the total for the chosen filter (الكل · بلد · متجر) and the wallets as cards: name, currency, balance · Behind a tap: a wallet's movements; «محفظة جديدة» and «حركة جديدة» under one «+ جديد»; the other filters under «فلاتر (n)».
export default async function WalletsPage({ searchParams }: { searchParams: Promise<Record<string, string | string[] | undefined>> }) {
  const me = await requirePermission('wallets.view');
  const sp = await searchParams;
  const one = (k: string) => (typeof sp[k] === 'string' ? (sp[k] as string) : '');
  const level = one('level') === 'country' ? 'country' : one('level') === 'store' ? 'store' : 'all';
  const query: WalletsQuery = {
    level,
    id: level === 'all' ? '' : one('id'),
    currency: one('currency').toUpperCase(),
    kind: (WALLET_KINDS as readonly string[]).includes(one('kind')) ? one('kind') : '',
    stopped: one('stopped') === '1',
  };
  const [rows, view, countries, stores, currencies, base, today] = await Promise.all([
    listWallets(db, {
      countryId: level === 'country' && query.id ? query.id : undefined,
      storeId: level === 'store' && query.id ? query.id : undefined,
      currencyCode: query.currency || undefined,
      kind: query.kind || undefined,
      includeStopped: query.stopped,
    }),
    viewOf(db, me.id, 'money/wallets'),
    db.country.findMany({ where: { isActive: true }, orderBy: { name: 'asc' }, select: { id: true, name: true } }),
    db.storeMirror.findMany({ where: { goneAt: null }, orderBy: { name: 'asc' }, select: { id: true, name: true } }),
    knownCurrencies(db),
    baseCurrency(db),
    todayOf(db),
  ]);
  const totals = await totalsOf(db, rows.map((r) => r.id), { storeId: level === 'store' && query.id ? query.id : undefined, countryId: level === 'country' && query.id ? query.id : undefined });
  return (
    <div className="page">
      <div className="page-head">
        <h1>المحافظ</h1>
        <p>كل محفظة بتنعمل مرة وحدة وبتنربط بمتجر أو أكتر. رصيدها هو مجموع حركاتها، مافي رقم تاني.</p>
      </div>
      <NeedsRate note={totals.needsRate} />
      <WalletsBrowser
        rows={rows}
        totals={{ ...totals, baseCurrency: base }}
        query={query}
        initialView={view}
        countries={countries.map((c) => ({ id: c.id, label: c.name }))}
        stores={stores.map((s) => ({ id: s.id, label: s.name }))}
        currencies={currencies}
        today={today}
        canManage={me.permissions.has('wallets.manage')}
        canMove={me.permissions.has('wallets.move')}
        createWallet={createWalletAction}
        recordMovement={recordMovementAction}
      />
    </div>
  );
}
