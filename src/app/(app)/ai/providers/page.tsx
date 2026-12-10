import { ProvidersScreen } from '@/components/screens/ProvidersScreen';
import { requirePermission } from '@/core/auth/guard';
import { db } from '@/core/db';
import { KINDS, listProviders } from '@/core/ai/providers';
import { moveProviderAction, saveProviderAction, testProviderAction } from './actions';

// Clarity check. Seen first: the providers in their order, each with one word of state · Behind a tap: the key and the budget.
export default async function ProvidersPage() {
  await requirePermission('ai.settings');
  const rows = await listProviders(db);
  return (
    <div className="page">
      <div className="page-head">
        <h1>المزوّدون</h1>
        <p>اللي بيجاوب أسئلتك بكلامك. الترتيب مهم: إذا الأول وقف أو خلصت ميزانيته بنجرّب اللي بعده. من غير مزوّد كل الأرقام والشرح شغّالين عادي.</p>
      </div>
      <ProvidersScreen
        rows={rows.map((r) => ({ id: r.id, name: r.name, kind: r.kind, model: r.model, isLocal: r.isLocal, enabled: r.enabled, budgetK: r.monthlyBudgetK, usedK: r.usedK, hasKey: r.hasKey, keyHint: r.keyHint, hasUrl: r.hasUrl, state: r.state }))}
        kinds={KINDS.map((k) => ({ kind: k.kind, label: k.label }))}
        save={saveProviderAction}
        move={moveProviderAction}
        test={testProviderAction}
      />
      <p className="note">تسجيل الدخول بحساب بدل المفتاح بنضيفه بس لمزوّد بيقدّمه رسميًا للاستعمال البرمجي، ولهلّق ما في. شغّالين بالمفتاح.</p>
    </div>
  );
}
