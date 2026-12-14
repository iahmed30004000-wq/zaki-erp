import { EntryDetailButton } from '@/components/screens/EntryDetail';
import { DataTable, EmptyState } from '@/components/ui/DataTable';
import { requirePermission } from '@/core/auth/guard';
import { db } from '@/core/db';
import { ACCOUNTS, isAccount } from '@/core/ledger/accounts';
import { D, ZERO, fixed, sum } from '@/core/money/decimal';
import { dateToDay, baseCurrency } from '@/core/rates/rates';

const PAGE = 30;

// Clarity check. Seen first: آخر القيود وكل واحد متوازن · Behind a tap: سطور القيد بعملتها وسعرها (لوح).
export default async function LedgerPage() {
  await requirePermission('ledger.view');
  const [entries, base] = await Promise.all([
    db.journalEntry.findMany({ orderBy: { seq: 'desc' }, take: PAGE, include: { lines: { orderBy: { pos: 'asc' } } } }),
    baseCurrency(db),
  ]);
  return (
    <div className="page">
      <div className="page-head">
        <h1>دفتر القيود</h1>
        <p>
          كل حركة مال أو مخزون بتنكتب هون قيد متوازن، وما بيتعدّل ولا بينحذف. التصحيح قيد عكسي. بنعرض آخر {PAGE}، والمبالغ بـ<bdi dir="ltr">{base}</bdi>.
        </p>
      </div>
      <section aria-label="القيود">
        <DataTable
          columns={[
            { id: 'day', label: 'اليوم', phone: 'title', render: (e) => <span dir="ltr">{dateToDay(e.occurredOn)}</span> },
            { id: 'doc', label: 'المستند', render: (e) => <bdi dir="ltr">{e.number ?? e.docType}</bdi> },
            {
              id: 'size',
              label: 'الحجم',
              render: (e) => (e.lines.some((l) => l.amountBase === null) ? <span>— بده سعر صرف</span> : <span dir="ltr">{fixed(sum(e.lines.filter((l) => !D(l.amountBase!).isNegative()).map((l) => D(l.amountBase!))), 6)}</span>),
            },
            {
              id: 'detail',
              label: 'تفاصيل',
              render: (e) => (
                <EntryDetailButton
                  title={e.memo ?? e.number ?? e.docType}
                  total={e.lines.some((l) => l.amountBase === null) ? '—' : fixed(e.lines.reduce((a, l) => a.plus(D(l.amountBase!)), ZERO), 6)}
                  lines={e.lines.map((l) => ({
                    id: l.id,
                    account: isAccount(l.account) ? ACCOUNTS[l.account].label : l.account,
                    amount: fixed(D(l.amount), 3),
                    currency: l.currencyCode,
                    rate: l.rate === null ? '—' : D(l.rate).toString(),
                    base: l.amountBase === null ? '— بده سعر صرف' : fixed(D(l.amountBase), 6),
                  }))}
                />
              ),
            },
          ]}
          rows={entries}
          rowKey={(e) => e.id}
          empty={<EmptyState title="ما في قيود لسا" sentence="أول حركة مال أو مخزون رح تظهر هون." />}
        />
      </section>
    </div>
  );
}
