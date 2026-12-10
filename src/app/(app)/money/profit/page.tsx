import { ProfitScreen } from '@/components/screens/ProfitScreen';
import { requirePermission } from '@/core/auth/guard';
import { db } from '@/core/db';
import { type NodeKind, explainNode, profitByNode } from '@/core/profit/by-node';
import { periodOf } from '@/core/profit/periods';
import { explainProfit, realProfit } from '@/core/profit/real';
import { todayOf } from '@/core/rates/rates';

// Clarity check. Seen first: الربح الحقيقي للمدة كرقم كبير وتحته ثلاثة أسطر (ربح الكاش · فرق المخزون · فرق المستحقات) · Behind a tap: «كيف انحسب؟»، اختيار المدة، وربح كل متجر / منتج / بلد (وكل صف إله «كيف انحسب؟»). No filled button: this screen only reads.
export default async function ProfitPage({ searchParams }: { searchParams: Promise<Record<string, string | string[] | undefined>> }) {
  await requirePermission('profit.view');
  const sp = await searchParams;
  const one = (k: string) => (typeof sp[k] === 'string' ? (sp[k] as string) : '');
  const today = await todayOf(db);
  const { key, period } = periodOf(one('p'), today, one('from'), one('to'));
  const by: NodeKind = one('by') === 'ITEM' ? 'ITEM' : one('by') === 'COUNTRY' ? 'COUNTRY' : 'STORE';
  const [real, nodes] = await Promise.all([realProfit(db, period), profitByNode(db, period, by)]);
  return (
    <ProfitScreen
      periodKey={key}
      period={period}
      real={real}
      steps={explainProfit(real)}
      by={by}
      nodes={nodes}
      nodeSteps={Object.fromEntries(nodes.rows.map((r) => [r.nodeId, explainNode(r)]))}
      today={today}
    />
  );
}
