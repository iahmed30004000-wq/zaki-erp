import { describe, expect, it } from 'vitest';
import { ACCOUNTING_SWITCHES } from '@/core/settings/accounting-switches';
import { SETTING_DEFAULTS } from '@/core/settings/settings';

describe('the accounting switches shown to the owner', () => {
  it('each is a real setting, OFF by default (the old rule keeps running until he switches it), with a three-line example', () => {
    expect(ACCOUNTING_SWITCHES.length).toBeGreaterThan(0);
    for (const s of ACCOUNTING_SWITCHES) {
      expect(SETTING_DEFAULTS[s.key]).toBe(false);
      expect(s.example).toHaveLength(3);
      if (s.number) expect(typeof SETTING_DEFAULTS[s.number.key]).toBe('number');
      expect(new Set(ACCOUNTING_SWITCHES.map((x) => x.key)).size).toBe(ACCOUNTING_SWITCHES.length);
    }
  });
});
