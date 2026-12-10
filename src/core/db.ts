import { PrismaClient } from '@prisma/client';

const g = globalThis as unknown as { __erpPrisma?: PrismaClient };

export const db: PrismaClient = g.__erpPrisma ?? new PrismaClient();
if (process.env.NODE_ENV !== 'production') g.__erpPrisma = db;
