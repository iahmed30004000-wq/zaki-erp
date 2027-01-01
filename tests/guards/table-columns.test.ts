import { readdirSync, readFileSync, statSync } from 'node:fs';
import { join } from 'node:path';
import { describe, expect, it } from 'vitest';
import { LIMITS } from '@/components/ui/limits';

const walk = (dir: string): string[] => readdirSync(dir).flatMap((f) => {
  const p = join(dir, f);
  return statSync(p).isDirectory() ? walk(p) : p.endsWith('.tsx') ? [p] : [];
});

/** The columns written for each `<DataTable columns={[ … ]}` of a file. */
function columnCounts(source: string): number[] {
  const out: number[] = [];
  for (const m of source.matchAll(/columns=\{\[/g)) {
    let depth = 1;
    let i = m.index + m[0].length;
    for (; i < source.length && depth > 0; i++) depth += source[i] === '[' ? 1 : source[i] === ']' ? -1 : 0;
    out.push((source.slice(m.index, i).match(/\blabel: '/g) ?? []).length);
  }
  return out;
}

describe('a table never writes a column it cannot draw', () => {
  it('DataTable cuts after five: a sixth column (the «عدّل» of the users, once) would disappear without a word', () => {
    const tables = walk('src').map((f) => ({ f, counts: columnCounts(readFileSync(f, 'utf8')) })).filter((t) => t.counts.length > 0);
    expect(tables.length).toBeGreaterThan(2);
    expect(tables.filter((t) => t.counts.some((c) => c > LIMITS.tableColumnsDesktop)).map((t) => t.f)).toEqual([]);
  });
});
