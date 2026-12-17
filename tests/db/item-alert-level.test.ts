import { afterAll, beforeAll, describe, expect, it, vi } from 'vitest';
import { AlertLevelError, setItemAlertLevel } from '@/core/items/alert';
import { defaultUnitId } from '@/core/items/items';
import { hasDb, makeDb } from '../helpers/tempdb';

vi.stubEnv('ENCRYPTION_KEY', 'ab'.repeat(32));

describe.runIf(hasDb)('«حد التنبيه» of an item, one place for both screens (real Postgres)', () => {
  let h: NonNullable<Awaited<ReturnType<typeof makeDb>>>;
  const c = () => h.client;
  beforeAll(async () => {
    h = (await makeDb())!;
    await c().item.create({ data: { id: 'al-i', sku: 'AL-I', name: 'خيط', kind: 'MATERIAL', sourcing: 'READY', unitId: await defaultUnitId(c()) } });
  }, 60_000);
  afterAll(async () => h?.drop());

  it('sets, changes and clears the level; a bad number or an unknown item is refused; every change is audited', async () => {
    await setItemAlertLevel(c(), 'al-i', '12.5', 'u');
    expect((await c().itemAlert.findUniqueOrThrow({ where: { itemId: 'al-i' } })).level.toString()).toBe('12.5');
    await setItemAlertLevel(c(), 'al-i', '3', 'u');
    expect((await c().itemAlert.findUniqueOrThrow({ where: { itemId: 'al-i' } })).level.toString()).toBe('3');
    await expect(setItemAlertLevel(c(), 'al-i', '-1', 'u')).rejects.toBeInstanceOf(AlertLevelError);
    await expect(setItemAlertLevel(c(), 'al-i', '1.2345', 'u')).rejects.toBeInstanceOf(AlertLevelError);
    await expect(setItemAlertLevel(c(), 'nope', '1', 'u')).rejects.toBeInstanceOf(AlertLevelError);
    expect((await c().itemAlert.findUniqueOrThrow({ where: { itemId: 'al-i' } })).level.toString()).toBe('3');
    await setItemAlertLevel(c(), 'al-i', '  ', 'u');
    expect(await c().itemAlert.findUnique({ where: { itemId: 'al-i' } })).toBeNull();
    expect(await c().auditLog.count({ where: { entityId: 'al-i', action: 'item.alert' } })).toBe(3);
  });
});
