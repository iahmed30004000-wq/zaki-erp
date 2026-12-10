import { describe, expect, it } from 'vitest';
import { read, walk } from '../helpers/files';

describe('money is never deleted: there is no door for it', () => {
  it('no route handler answers DELETE', () => {
    const routes = walk('src/app').filter((f) => /\/route\.ts$/.test(f));
    const bad = routes.filter((f) => /export\s+(async\s+)?(function\s+DELETE|const\s+DELETE)\b/.test(read(f)));
    expect(bad).toEqual([]);
  });

  it('no action of the money screens deletes or removes a movement, a transfer, a count or a closing', () => {
    const files = walk('src/app/(app)/money').filter((f) => /\.tsx?$/.test(f));
    const bad = files.filter((f) => /export\s+async\s+function\s+\w*(delete|remove|erase)\w*/i.test(read(f)));
    expect(bad).toEqual([]);
  });

  it('the ledger, the opening counts and the transfers refuse an edit or a delete in the database itself', () => {
    const m = read('prisma/migrations/0006_wallets/migration.sql');
    expect(m).toMatch(/TRIGGER wallet_opening_write_once BEFORE UPDATE OR DELETE/);
    expect(m).toMatch(/TRIGGER wallet_transfer_write_once BEFORE UPDATE OR DELETE/);
  });
});
