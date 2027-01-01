import { LinkCards, type CardView } from '@/components/screens/LinkCards';
import { PushCountersCard } from '@/components/screens/PushCountersCard';
import { requirePermission } from '@/core/auth/guard';
import { db } from '@/core/db';
import { OMS } from '@/core/links/contract';
import { inboxStatus } from '@/core/links/inbox';
import { linkCards } from '@/core/links/state';
import { sinceWords } from '@/core/links/words';
import { getSetting } from '@/core/settings/settings';
import { acceptGapAction, importRegistryAction, pullNowAction, pushMirrorAction, saveLinkAction, savePushCountersAction, skipStuckAction, testLinkAction } from './actions';

// Clarity check. Seen first: a card per system with one word for its state · Behind a tap: the address and key, «جرّب الاتصال», and what to do about a hole or a stuck event.
export default async function LinksPage() {
  await requirePermission('links.manage');
  const now = new Date();
  const [cards, st, imported, pushMode] = await Promise.all([linkCards(db, now), inboxStatus(db, OMS), getSetting(db, 'links.registryImportedAt'), getSetting(db, 'links.oms.pushCounters')]);
  const views: CardView[] = cards.map((c) => ({
    code: c.code,
    name: c.name,
    ready: c.ready,
    enabled: c.enabled,
    standIn: c.standIn,
    health: c.health,
    downFor: c.failingSince ? sinceWords(now.getTime() - c.failingSince.getTime()) : null,
    lastSuccess: c.lastSuccessAt ? sinceWords(now.getTime() - c.lastSuccessAt.getTime()) : null,
    lastError: c.lastError,
    url: c.url,
    key: c.key,
    signing: c.signing,
    waitingIn: c.waitingIn,
    waitingOut: c.waitingOut,
    gap: c.code === OMS && st.gapAt !== null ? st.gapAt.toString() : null,
    stuck: c.code === OMS && st.stuck ? { type: st.stuck.type, reason: st.stuck.error } : null,
    imported: c.code === OMS ? imported !== '' : false,
  }));
  return (
    <div className="page">
      <div className="page-head">
        <h1>الربط</h1>
        <p>الأنظمة اللي مربوطة مع الإدارة العامة. لو انقطع الربط، الأحداث بتستنى وبتنجاب كلها لما يرجع، بلا ما يضيع شي ولا يتكرر.</p>
      </div>
      <div className="page-act">
        <a className="btn" href="/links/tokens">رموز الأنظمة</a>
        <a className="btn" href="/links/workspace">مدير المهمات</a>
      </div>
      <LinkCards
        cards={views}
        save={saveLinkAction}
        test={testLinkAction}
        pull={pullNowAction}
        importIt={importRegistryAction}
        pushMirror={pushMirrorAction}
        acceptGap={acceptGapAction}
        skip={skipStuckAction}
      />
      <PushCountersCard mode={pushMode} save={savePushCountersAction} />
    </div>
  );
}
