import { AssistantScreen } from '@/components/screens/AssistantScreen';
import { requirePermission } from '@/core/auth/guard';
import { db } from '@/core/db';
import { READY_QUESTIONS } from '@/core/ai/explain';
import { listProviders } from '@/core/ai/providers';
import { askAction } from './actions';

// Clarity check. Seen first: the question box and three ready questions · Behind a tap: where each number in an answer came from.
export default async function AssistantPage() {
  const me = await requirePermission('ai.use');
  const providers = await listProviders(db);
  const linked = providers.some((p) => p.state === 'READY');
  return (
    <div className="page">
      <div className="page-head">
        <h1>المساعد</h1>
        <p>اسأل عن أرقامك. كل رقم بيجي معه «من وين؟»، وأي اقتراح بينكتب بصندوق الموافقات وبينتظرك — ما بينفّذ شي لحاله.</p>
      </div>
      <AssistantScreen
        ready={READY_QUESTIONS.map((q) => ({ id: q.id, text: q.text }))}
        linked={linked}
        canDecide={me.permissions.has('proposals.decide')}
        ask={askAction}
      />
    </div>
  );
}
