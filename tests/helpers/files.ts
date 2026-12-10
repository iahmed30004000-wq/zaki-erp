import { readdirSync, readFileSync, statSync } from 'node:fs';
import { join, relative } from 'node:path';

export const ROOT = process.cwd();

export function walk(dir: string, accept: (path: string) => boolean = () => true): string[] {
  const out: string[] = [];
  const base = join(ROOT, dir);
  const go = (d: string) => {
    for (const name of readdirSync(d)) {
      if (name === 'node_modules' || name === '.next' || name.startsWith('.next-')) continue;
      const p = join(d, name);
      if (statSync(p).isDirectory()) go(p);
      else if (accept(p)) out.push(relative(ROOT, p).replace(/\\/g, '/'));
    }
  };
  go(base);
  return out;
}

export const read = (rel: string): string => readFileSync(join(ROOT, rel), 'utf8');

/** Source with comments removed, so a rule is judged by code and a comment that explains a ban does not trip it. */
export function stripComments(src: string): string {
  return src.replace(/\/\*[\s\S]*?\*\//g, ' ').replace(/(^|[^:'"`])\/\/.*$/gm, '$1');
}

export const isTest = (p: string) => /\.test\.[tj]sx?$|\.e2e\.ts$/.test(p);
