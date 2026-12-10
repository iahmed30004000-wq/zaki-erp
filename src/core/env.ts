/**
 * The ONLY place the environment is read. Bootstrap variables are exactly three:
 * DATABASE_URL (read by Prisma itself), ENCRYPTION_KEY and BOOTSTRAP_TOKEN.
 * Every other key, token and link is typed in the ERP's own settings screens and stored sealed.
 * `no-env-settings.test.ts` fails the build on any other `process.env.` read under src/.
 */
export function encryptionKeyHex(): string {
  const v = process.env.ENCRYPTION_KEY ?? '';
  if (!/^[0-9a-fA-F]{64}$/.test(v)) throw new Error('ENCRYPTION_KEY must be 64 hex characters');
  return v;
}

export function bootstrapToken(): string {
  return process.env.BOOTSTRAP_TOKEN ?? '';
}

export function isProduction(): boolean {
  return process.env.NODE_ENV === 'production';
}
