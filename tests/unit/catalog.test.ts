import { describe, expect, it } from 'vitest';
import { ALL_PERMISSION_KEYS, SYSTEM_ROLE_SEEDS, hasPermission, isPermissionKey, permissionLabel } from '@/core/permissions/catalog';
import { read } from '../helpers/files';

describe('the permission catalogue', () => {
  it('holds every key of 02-architecture.md §9, once each', () => {
    const plan = read('docs/plan/02-architecture.md');
    const section = plan.slice(plan.indexOf('## 9. Permissions'), plan.indexOf('## 10. Contracts'));
    const wanted = [...section.matchAll(/`([a-z_]+\.[a-z_]+)`/g)].map((m) => m[1]).filter((k) => !k.includes('catalog'));
    const planKeys = [...new Set(wanted.filter((k) => /^[a-z]+\.[a-z_]+$/.test(k) && !k.endsWith('.ts')))];
    const missing = planKeys.filter((k) => !ALL_PERMISSION_KEYS.includes(k) && k !== 'src.core');
    expect(missing).toEqual([]);
    expect(new Set(ALL_PERMISSION_KEYS).size).toBe(ALL_PERMISSION_KEYS.length);
  });

  it('seeds the six roles of the plan, each with known keys only, and the owner holds all', () => {
    expect(SYSTEM_ROLE_SEEDS.map((r) => r.code)).toEqual(['owner', 'accountant', 'keeper', 'assembler', 'checker', 'viewer']);
    for (const r of SYSTEM_ROLE_SEEDS) for (const k of r.keys) expect(isPermissionKey(k), `${r.code}: ${k}`).toBe(true);
    expect(SYSTEM_ROLE_SEEDS[0].keys).toEqual(ALL_PERMISSION_KEYS);
  });

  it('the second hand is not the first: the keeper requests, the checker approves, and no one role does both', () => {
    const keys = (code: string) => SYSTEM_ROLE_SEEDS.find((r) => r.code === code)!.keys;
    expect(keys('keeper')).toContain('damage.request');
    expect(keys('keeper')).not.toContain('damage.approve');
    expect(keys('keeper')).toContain('counts.count');
    expect(keys('keeper')).not.toContain('counts.approve');
    expect(keys('checker')).toContain('counts.approve');
    expect(keys('checker')).not.toContain('counts.count');
  });

  it('the accounting rules screen is the owner’s alone (decision 26/12): its own key, held by the owner seed and by no other role', () => {
    expect(ALL_PERMISSION_KEYS).toContain('accounting.manage');
    for (const r of SYSTEM_ROLE_SEEDS) expect(r.keys.includes('accounting.manage'), r.code).toBe(r.code === 'owner');
    const page = read('src/app/(app)/admin/accounting/page.tsx');
    const actions = read('src/app/(app)/admin/accounting/actions.ts');
    expect(page).toContain("requirePermission('accounting.manage')");
    expect(actions).toContain("requirePermission('accounting.manage')");
    expect(page + actions).not.toContain("'rates.manage'");
  });

  it('answers questions about held keys, and labels every key in the team’s words', () => {
    expect(hasPermission(new Set(['a']), 'a')).toBe(true);
    expect(hasPermission(['a'], 'b')).toBe(false);
    for (const k of ALL_PERMISSION_KEYS) expect(permissionLabel(k)).not.toBe(k);
  });
});
