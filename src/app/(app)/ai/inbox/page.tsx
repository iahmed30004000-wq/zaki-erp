import { InboxScreen } from '@/components/screens/InboxScreen';
import { requirePermission } from '@/core/auth/guard';
import { db } from '@/core/db';
import { permissionLabel } from '@/core/permissions/catalog';
import { mayDecide } from '@/core/proposals/execute';
import { executionStopped } from '@/core/proposals/kill-switch';
import { listProposals } from '@/core/proposals/view';
import { approveAction, rejectAction, stopAction, undoAction } from './actions';

// Clarity check. Seen first: what waits for me, one card at a time (what changes, its value, «وافق» / «ارفض»), and the red switch · Behind a tap: what was done before, and «تراجع».
export default async function InboxPage() {
  const me = await requirePermission('proposals.decide');
  const [stopped, pending, done] = await Promise.all([
    executionStopped(db),
    listProposals(db, { status: ['PENDING'] }),
    listProposals(db, { status: ['EXECUTED', 'REJECTED', 'FAILED', 'UNDONE'], take: 30 }),
  ]);
  const view = (c: (typeof pending)[number]) => ({ id: c.id, kindLabel: c.kindLabel, sentence: c.sentence, reason: c.reason, figures: c.figures, status: c.status, undoable: c.undoable, allowed: mayDecide(me, c.kind), needs: permissionLabel(c.needs), error: c.error, source: c.source });
  return (
    <div className="page">
      <div className="page-head">
        <h1>صندوق الموافقات</h1>
        <p>اقتراحات المساعد وقواعد النظام. ولا شي بيتنفّذ قبل ما توافق، وبتقدر تتراجع عن اللي ممكن.</p>
      </div>
      <InboxScreen
        stopped={stopped}
        pending={pending.map(view)}
        done={done.map(view)}
        approve={approveAction}
        reject={rejectAction}
        undo={undoAction}
        stop={stopAction}
      />
    </div>
  );
}
