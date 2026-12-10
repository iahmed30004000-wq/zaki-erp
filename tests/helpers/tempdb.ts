import { execFileSync } from 'node:child_process';
import { randomBytes } from 'node:crypto';
import { PrismaClient } from '@prisma/client';

/**
 * A throw-away database, migrated with the real `prisma migrate deploy` from nothing — so every test that uses it also
 * proves the migrations apply on an empty database. Null when DATABASE_URL is not set (the DB tests then skip, loudly).
 */
export async function makeDb() {
  const base = process.env.DATABASE_URL;
  if (!base) return null;
  const name = `erp_it_${randomBytes(4).toString('hex')}`;
  const admin = new PrismaClient({ datasources: { db: { url: base } } });
  await admin.$executeRawUnsafe(`CREATE DATABASE "${name}"`);
  const u = new URL(base);
  u.pathname = `/${name}`;
  const url = u.toString();
  execFileSync('npx', ['prisma', 'migrate', 'deploy'], { env: { ...process.env, DATABASE_URL: url }, stdio: 'pipe' });
  const client = new PrismaClient({ datasources: { db: { url } } });
  return {
    client,
    url,
    async drop() {
      await client.$disconnect();
      await admin.$executeRawUnsafe(`DROP DATABASE "${name}" WITH (FORCE)`);
      await admin.$disconnect();
    },
  };
}

export const hasDb = !!process.env.DATABASE_URL;
