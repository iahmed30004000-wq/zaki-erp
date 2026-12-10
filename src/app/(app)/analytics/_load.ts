import { db } from '@/core/db';
import { type Level, levelChoices, parseLevel, resolveScope } from '@/core/analytics/scope';
import { periodOf } from '@/core/profit/periods';
import { todayOf } from '@/core/rates/rates';

/** What every analytics tab reads from its address: the level, the period and the nodes a level chip can pick. */
export async function loadFrame(sp: Record<string, string | string[] | undefined>) {
  const one = (k: string) => (typeof sp[k] === 'string' ? (sp[k] as string) : undefined);
  const level: Level = parseLevel(one('level'), one('id'));
  const today = await todayOf(db);
  const { key, period } = periodOf(one('p'), today);
  const [scope, choices] = await Promise.all([resolveScope(db, level), levelChoices(db)]);
  return { level: scope.level, scope, periodKey: key, period, choices, today };
}
