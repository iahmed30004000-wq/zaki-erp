import { describe, expect, it } from 'vitest';
import { ENV_ALLOWED, envReads } from '../helpers/guards';
import { isTest, read, walk } from '../helpers/files';

describe('only the bootstrap variables are read from the environment', () => {
  it('src reads DATABASE_URL, ENCRYPTION_KEY, BOOTSTRAP_TOKEN (and the framework’s NODE_ENV) — nothing else', () => {
    const files = walk('src', (p) => /\.tsx?$/.test(p) && !isTest(p));
    const bad = files.flatMap((f) => envReads(read(f)).filter((n) => !(ENV_ALLOWED as readonly string[]).includes(n)).map((n) => `${f}: ${n}`));
    expect(bad).toEqual([]);
  });

  it('and the reads live in three files only: core/env.ts, core/db.ts, and instrumentation.ts (Next needs the literal NEXT_RUNTIME there)', () => {
    const files = walk('src', (p) => /\.tsx?$/.test(p) && !isTest(p)).filter((f) => envReads(read(f)).length > 0);
    expect(files.sort()).toEqual(['src/core/db.ts', 'src/core/env.ts', 'src/instrumentation.ts']);
    expect(envReads(read('src/instrumentation.ts'))).toEqual(['NEXT_RUNTIME']);
  });

  it('and the guard can tell: another variable, and a dynamic read, are both caught', () => {
    expect(envReads('const k = process.env.OPENAI_API_KEY')).toEqual(['OPENAI_API_KEY']);
    expect(envReads("const k = process.env['META_TOKEN']")).toEqual(['META_TOKEN']);
    expect(envReads('const k = process.env[name]')).toEqual(['<dynamic>']);
    expect(envReads('const e = { ...process.env }')).toContain('<dynamic>');
    expect(envReads('const k = process.env.DATABASE_URL')).toEqual(['DATABASE_URL']);
  });

  it('and .env.example names exactly those three', () => {
    const names = read('.env.example').split('\n').filter((l) => /^[A-Z_]+=/.test(l)).map((l) => l.split('=')[0]);
    expect(names.sort()).toEqual(['BOOTSTRAP_TOKEN', 'DATABASE_URL', 'ENCRYPTION_KEY']);
  });
});
