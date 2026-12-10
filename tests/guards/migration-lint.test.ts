import { mkdirSync, mkdtempSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { describe, expect, it } from 'vitest';
import { lintSql, lintTree } from '../../scripts/lint-migrations.mjs';

describe('migration lint', () => {
  it('the repository’s own migrations are additive and each has a rollback', () => {
    expect(lintTree()).toEqual([]);
  });

  it('refuses every kind of destructive statement', () => {
    for (const sql of [
      'DROP TABLE "x";', 'ALTER TABLE "x" DROP COLUMN "y";', 'TRUNCATE "x";', 'DELETE FROM "x";', 'UPDATE "x" SET a = 1;',
      'ALTER TABLE "x" RENAME COLUMN a TO b;', 'ALTER TABLE "x" ALTER COLUMN "a" TYPE TEXT;', 'ALTER TABLE "x" ALTER COLUMN "a" SET NOT NULL;',
      'DROP INDEX "i";',
    ]) expect(lintSql(sql), sql).not.toEqual([]);
  });

  it('allows what only adds', () => {
    expect(lintSql('CREATE TABLE "x" ("id" TEXT NOT NULL);\nALTER TABLE "x" ADD COLUMN "y" TEXT;\nCREATE INDEX "i" ON "x"("y");\nCREATE UNIQUE INDEX "u" ON "x"("id");')).toEqual([]);
    expect(lintSql('-- DROP TABLE in a comment is only a comment\nCREATE TABLE "x" ();')).toEqual([]);
  });

  it('flags a migration without a rollback, and a badly named one', () => {
    const root = mkdtempSync(join(tmpdir(), 'mig-'));
    mkdirSync(join(root, '0001_ok'));
    writeFileSync(join(root, '0001_ok', 'migration.sql'), 'CREATE TABLE a ();');
    mkdirSync(join(root, 'BadName'));
    writeFileSync(join(root, 'BadName', 'migration.sql'), 'CREATE TABLE b ();');
    const problems = lintTree(root) as string[];
    expect(problems.some((p) => p.includes('0001_ok: no rollback.sql'))).toBe(true);
    expect(problems.some((p) => p.includes('BadName: the name must be'))).toBe(true);
  });
});
