import { ReadinessScreen } from '@/components/screens/ReadinessScreen';
import { requirePermission } from '@/core/auth/guard';
import { db } from '@/core/db';
import { readiness } from '@/core/links/readiness';
import { getSetting } from '@/core/settings/settings';
import { saveDaysAction } from './actions';

// Clarity check. Seen first: بطاقة لكل بلد، عليها «جاهز لكلمة المالك» أو «لسا مش جاهز»، وتحتها ستة أسطر ✓/✗ بجملة وحدة لكل سطر · Behind a tap: الشاشة اللي بتصلّح السطر، وعدد الأيام النضيفة اللازم.
export default async function ReadinessPage() {
  await requirePermission('links.manage');
  const [countries, days] = await Promise.all([readiness(db), getSetting(db, 'links.goLiveCleanDays')]);
  return (
    <div className="page">
      <div className="page-head">
        <h1>جاهزية الربط</h1>
        <p>قديش كل بلد قريب من تشغيل الربط الحقيقي مع نظام الطلبات. هالشاشة بتقرا بس: ما بتشغّل شي، والتشغيل بيصير من نظام الطلبات بعد كلمة المالك.</p>
      </div>
      <ReadinessScreen countries={countries} days={days} saveDays={saveDaysAction} />
    </div>
  );
}
