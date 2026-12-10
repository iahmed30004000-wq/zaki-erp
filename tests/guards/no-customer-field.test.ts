import { describe, expect, it } from 'vitest';
import { customerFields } from '../helpers/guards';
import { isTest, read, walk } from '../helpers/files';

/** Fields that are about our own staff or suppliers, named one by one with the reason. */
const ALLOW: string[] = [];

describe('the ERP holds no customer name, phone or address', () => {
  it('no model or field of the Prisma schema is about a customer', () => {
    expect(customerFields(read('prisma/schema.prisma'), ALLOW)).toEqual([]);
  });

  it('and the guard can tell: it catches a customer model and a phone field', () => {
    expect(customerFields('model OrderRef {\n  id String @id\n  customerPhone String\n}')).toEqual(['OrderRef.customerPhone']);
    expect(customerFields('model Customer {\n  id String @id\n}')).toEqual(['Customer']);
    expect(customerFields('model OrderRef {\n  id String @id\n  orderNumber String\n}')).toEqual([]);
  });

  it('no phone-number-shaped string in code, seeds, tests or contracts', () => {
    const files = [...walk('src'), ...walk('tests'), ...walk('e2e'), ...walk('prisma', (p) => !p.endsWith('.sql'))];
    const phone = /(?:\+|00)(?:962|963)\s?\d{8,9}|\b0?9[3-9]\d{7}\b|\b07[789]\d{7}\b/;
    const bad = files.filter((f) => !/helpers\/guards|no-customer-field/.test(f) && phone.test(read(f)));
    expect(bad).toEqual([]);
    expect(phone.test('+962791234567')).toBe(true); // the pattern itself works
    expect(isTest('a.test.ts')).toBe(true);
  });
});
