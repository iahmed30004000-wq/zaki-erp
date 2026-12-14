import { PartnersScreen } from '@/components/screens/PartnersScreen';
import { NeedsRate } from '@/components/ui/NeedsRate';
import { requirePermission } from '@/core/auth/guard';
import { db } from '@/core/db';
import { mergeNotes } from '@/core/ledger/unrated';
import { listMoves, statementOf } from '@/core/partners/partners';
import { profitSinceLaunch } from '@/core/profit/real';
import { todayOf } from '@/core/rates/rates';
import { previewMoveAction, recordMoveAction, reverseMoveAction, saveSharesAction } from './actions';

// Clarity check. Seen first: a card per partner (share, نصيبه, سحوباته, الرصيد or red «مكسور عليه») and «سحب جديد» · Behind a tap: «عدّل الشركاء» (names, shares, stop), the list of draws with «عكس», the store and the note of a draw.
export default async function PartnersPage() {
  const me = await requirePermission('partners.draw');
  const today = await todayOf(db);
  const [{ statement, profitNeedsRate }, moves, wallets, stores] = await Promise.all([
    // a partner's share is of the real profit since the launch (02 §7)
    profitSinceLaunch(db, today).then(async (p) => ({ statement: await statementOf(db, p.real), profitNeedsRate: p.needsRate })),
    listMoves(db),
    db.wallet.findMany({ where: { isActive: true }, orderBy: { name: 'asc' }, select: { id: true, name: true, currencyCode: true } }),
    db.storeMirror.findMany({ where: { isTest: false, goneAt: null }, orderBy: { name: 'asc' }, select: { id: true, name: true } }),
  ]);
  return (
    <div className="page">
      <div className="page-head">
        <h1>الشركاء</h1>
        <p>نصيب كل شريك من الربح الحقيقي، وشو سحب. السحب فوق النسبة بيتسجّل، وبيظهر «مكسور عليه».</p>
      </div>
      <NeedsRate note={mergeNotes(profitNeedsRate, statement.needsRate)} />
      <PartnersScreen
        statement={statement}
        moves={moves.rows}
        wallets={wallets.map((w) => ({ id: w.id, label: w.name, currencyCode: w.currencyCode }))}
        stores={stores.map((s) => ({ id: s.id, label: s.name }))}
        today={today}
        canManage={me.permissions.has('partners.manage')}
        canDraw={me.permissions.has('partners.draw')}
        save={saveSharesAction}
        record={recordMoveAction}
        reverse={reverseMoveAction}
        preview={previewMoveAction}
      />
    </div>
  );
}
