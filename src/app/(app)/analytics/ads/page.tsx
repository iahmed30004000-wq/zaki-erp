import { AnalyticsFrame } from '@/components/screens/AnalyticsFrame';
import { AdsTab } from '@/components/screens/AnalyticsTabs';
import { requirePermission } from '@/core/auth/guard';
import { db } from '@/core/db';
import { adsAnalysis } from '@/core/analytics/ads';
import { loadFrame } from '../_load';

// Clarity check. Seen first: جملة بتقول أغلى منتج بالإعلان، وأشرطة لكلفة الطلب المؤكد · Behind a tap: the table and the formula (المعادلة)، the level chip (الكل · بلد · متجر · مخزن) and the period. No filled button (reads only).
export default async function Page({ searchParams }: { searchParams: Promise<Record<string, string | string[] | undefined>> }) {
  await requirePermission('analytics.view');
  const f = await loadFrame(await searchParams);
  const data = await adsAnalysis(db, f.period, f.scope);
  return (
    <AnalyticsFrame tab="ads" level={f.level} periodKey={f.periodKey} scopeLabel={f.scope.label} choices={f.choices}>
      <AdsTab data={data} />
    </AnalyticsFrame>
  );
}
