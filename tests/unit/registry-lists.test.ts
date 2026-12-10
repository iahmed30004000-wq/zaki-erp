import { describe, expect, it } from 'vitest';
import { NAV_ITEMS } from '@/core/layout/registry';
import { ALL_PERMISSION_KEYS } from '@/core/permissions/catalog';
import { LISTS, LIST_KEYS, listOf, normName } from '@/core/registry/lists';

describe('the seven lists are data that agrees with the rest of the system', () => {
  it('each list is guarded by a key the catalogue knows, and has a menu line that needs the same key', () => {
    for (const k of LIST_KEYS) {
      const def = LISTS[k];
      expect(ALL_PERMISSION_KEYS, k).toContain(def.permission);
      const nav = NAV_ITEMS.find((n) => n.href === `/general/${k}`);
      expect(nav?.permission, k).toBe(def.permission);
    }
  });

  it('every menu line names a key that exists (a typo would hide the screen from everyone but the owner)', () => {
    for (const n of NAV_ITEMS) if (n.permission) expect(ALL_PERMISSION_KEYS, n.id).toContain(n.permission);
  });

  it('every list has a name field first and no English word in its labels', () => {
    for (const k of LIST_KEYS) {
      const def = LISTS[k];
      expect(def.fields[0].id).toBe('name');
      const words = [def.label, def.newLabel, def.emptyTitle, def.emptySentence, ...def.fields.flatMap((f) => [f.label, f.hint ?? '', ...(f.options?.map((o) => o.label) ?? [])])];
      expect(words.filter((w) => /[A-Za-z]{2,}/.test(w)), k).toEqual([]);
    }
  });

  it('an unknown list is not a list; names are compared trimmed and with single spaces', () => {
    expect(listOf('wallets')).toBeNull();
    expect(listOf('units')?.key).toBe('units');
    expect(normName('  مخزن   عين  ترما ')).toBe('مخزن عين ترما');
  });
});
