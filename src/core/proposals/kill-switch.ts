/** The red switch (S19): while it is on nothing executes — proposals keep arriving and wait, none is lost. Data (`ai.executionStopped`), audited on every flip. */
import type { PrismaClient } from '@prisma/client';
import { audit } from '../audit/log';
import { getSetting, setSetting } from '../settings/settings';

export const executionStopped = (db: PrismaClient) => getSetting(db, 'ai.executionStopped');

export async function setExecutionStopped(db: PrismaClient, stopped: boolean, userId: string): Promise<void> {
  await db.$transaction(async (tx) => {
    await setSetting(tx, 'ai.executionStopped', stopped, userId);
    await audit(tx, { userId, action: stopped ? 'proposals.stop' : 'proposals.resume', entity: 'Setting', entityId: 'ai.executionStopped', after: { stopped } });
  });
}
