/**
 * The deterministic side of the assistant (S19): the three ready questions are answered from the ERP's own numbers and formulas with NO provider — so with none linked
 * everything still works and «كيف انحسب؟» is the very text the screens show. A provider only adds free questions on top.
 */
import type { Figure } from '../proposals/kinds';
import { type ToolCtx, runTool } from './tools';

export interface ReadyQuestion { id: 'low' | 'capital' | 'profit'; text: string }
export const READY_QUESTIONS: ReadyQuestion[] = [
  { id: 'low', text: 'شو المواد اللي قرّبت تخلص؟' },
  { id: 'capital', text: 'قديش رأس المال هلّق؟' },
  { id: 'profit', text: 'قديش الربح الحقيقي هالشهر؟' },
];

export interface Answer { text: string; sources: Figure[]; proposalIds: string[]; provider: string | null; notes: string[] }

export async function answerReady(ctx: ToolCtx, id: ReadyQuestion['id']): Promise<Answer> {
  if (id === 'low') {
    const r = await runTool(ctx, 'low_stock', {});
    if (!r.ok || !r.out) return { text: r.text, sources: [], proposalIds: [], provider: null, notes: [] };
    const d = r.out.data as { withAlert: number; low: { name: string; available: string; level: string }[] };
    if (d.withAlert === 0) return { text: 'ما حدّدت «حد تنبيه» لأي صنف لسا، فما عندي شي أقارنه فيه. حدّد الحد من شاشة الربط بتيم ذكي.', sources: [], proposalIds: [], provider: null, notes: [] };
    if (d.low.length === 0) return { text: 'ولا صنف واصل لحد التنبيه حاليًا.', sources: [], proposalIds: [], provider: null, notes: [] };
    return { text: `${d.low.length} من الأصناف قرّبت تخلص:\n${d.low.map((x) => `• ${x.name}: المتاح ${x.available} (الحد ${x.level})`).join('\n')}`, sources: r.out.figures, proposalIds: [], provider: null, notes: [] };
  }
  const r = id === 'capital' ? await runTool(ctx, 'capital_now', {}) : await runTool(ctx, 'profit_period', { period: 'month' });
  if (!r.ok || !r.out) return { text: r.text, sources: [], proposalIds: [], provider: null, notes: [] };
  const f = r.out.figures[0]!;
  return { text: id === 'capital' ? `رأس المال هلّق: ${f.value}.` : `الربح الحقيقي هالشهر: ${f.value}.`, sources: r.out.figures, proposalIds: [], provider: null, notes: [] };
}
