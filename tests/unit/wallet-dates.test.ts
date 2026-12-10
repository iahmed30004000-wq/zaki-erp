import { describe, expect, it } from 'vitest';
import { momentInZone } from '@/core/wallets/dates';

describe('a wall-clock moment in the owner’s zone', () => {
  it('is the right instant', () => {
    expect(momentInZone('UTC', '2026-12-10', '14:30').toISOString()).toBe('2026-12-10T14:30:00.000Z');
    expect(momentInZone('Asia/Dubai', '2026-12-10', '14:30').toISOString()).toBe('2026-12-10T10:30:00.000Z');
    expect(momentInZone('America/New_York', '2026-12-10', '14:30').toISOString()).toBe('2026-12-10T19:30:00.000Z');
    // across a day boundary
    expect(momentInZone('Asia/Dubai', '2026-12-10', '01:00').toISOString()).toBe('2026-12-09T21:00:00.000Z');
  });
});
