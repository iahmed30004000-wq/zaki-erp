#!/usr/bin/env node
/**
 * MIGRATION LINT (AGENTS.md §4). Migrations are hand-written, additive, and each has a `rollback.sql`.
 * A migration that drops or rewrites data is DESTRUCTIVE: this fails the build and the step stops and reports to the supervisor.
 *
 * What is refused in a migration.sql: DROP TABLE / COLUMN / SCHEMA / DATABASE, TRUNCATE, DELETE FROM, UPDATE … SET, RENAME,
 * ALTER COLUMN … TYPE, SET NOT NULL on an existing column (rewrites the promise made to old rows), DROP CONSTRAINT/INDEX of data tables.
 * A line may carry `-- lint:allow <reason>` ONLY with the supervisor's word; the reason is printed.
 * `DROP TRIGGER IF EXISTS` / `CREATE OR REPLACE FUNCTION` inside the migration itself are fine (they touch no row).
 */
import { existsSync, readdirSync, readFileSync, statSync } from 'node:fs';
import { join } from 'node:path';

export const RULES = [
  [/\bDROP\s+(TABLE|COLUMN|SCHEMA|DATABASE|TYPE)\b/i, 'drops structure that may hold data'],
  [/\bTRUNCATE\b/i, 'empties a table'],
  [/\bDELETE\s+FROM\b/i, 'deletes rows'],
  [/\bUPDATE\s+("?[\w.]+"?)\s+SET\b/i, 'rewrites rows'],
  [/\bRENAME\b/i, 'renames something other code and data rely on'],
  [/\bALTER\s+COLUMN\b[^;]*\bTYPE\b/i, 'changes a column type'],
  [/\bALTER\s+COLUMN\b[^;]*\bSET\s+NOT\s+NULL\b/i, 'adds NOT NULL to an existing column'],
  [/\bDROP\s+(CONSTRAINT|INDEX)\b/i, 'drops a constraint or index'],
];

/** Returns the findings of one migration.sql text: [{line, why, text}]. */
export function lintSql(sql) {
  const out = [];
  sql.split('\n').forEach((raw, i) => {
    const allow = /--\s*lint:allow\s+(.+)$/.exec(raw);
    const line = raw.replace(/--.*$/, '');
    for (const [re, why] of RULES) {
      if (re.test(line)) {
        if (allow) { out.push({ line: i + 1, why: `ALLOWED (${allow[1]}): ${why}`, text: raw.trim(), allowed: true }); continue; }
        out.push({ line: i + 1, why, text: raw.trim() });
      }
    }
  });
  return out;
}

export function lintTree(root = 'prisma/migrations') {
  const problems = [];
  if (!existsSync(root)) return problems;
  for (const name of readdirSync(root).sort()) {
    const dir = join(root, name);
    if (!statSync(dir).isDirectory()) continue;
    if (!/^\d{4}_[a-z0-9_]+$/.test(name)) problems.push(`${name}: the name must be NNNN_snake_case`);
    if (!existsSync(join(dir, 'migration.sql'))) { problems.push(`${name}: no migration.sql`); continue; }
    if (!existsSync(join(dir, 'rollback.sql'))) problems.push(`${name}: no rollback.sql`);
    for (const f of lintSql(readFileSync(join(dir, 'migration.sql'), 'utf8'))) {
      if (f.allowed) console.log(`${name}:${f.line} ${f.why}`);
      else problems.push(`${name}:${f.line} DESTRUCTIVE — ${f.why}: ${f.text}`);
    }
  }
  return problems;
}

if (import.meta.url === `file://${process.argv[1]}`) {
  const problems = lintTree();
  if (problems.length) {
    console.error(problems.join('\n') + '\n\nA destructive migration is never merged by a build agent: stop and report to the supervisor.');
    process.exit(1);
  }
  console.log('Migration lint clean.');
}
