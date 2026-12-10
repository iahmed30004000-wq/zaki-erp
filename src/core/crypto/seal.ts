import { createCipheriv, createDecipheriv, randomBytes } from 'node:crypto';
import { encryptionKeyHex } from '../env';

/**
 * Sealing for every key, token and link the owner types in a settings screen.
 * AES-256-GCM, a fresh 12-byte nonce each time, the format `v1.<iv>.<tag>.<data>` (base64url).
 * Write-only: nothing returns a sealed value to a browser; only `hintOf` (the last four characters) is ever shown.
 */
const PREFIX = 'v1';

function keyBytes(keyHex?: string): Buffer {
  return Buffer.from(keyHex ?? encryptionKeyHex(), 'hex');
}

export function seal(plain: string, keyHex?: string): string {
  const iv = randomBytes(12);
  const cipher = createCipheriv('aes-256-gcm', keyBytes(keyHex), iv);
  const data = Buffer.concat([cipher.update(plain, 'utf8'), cipher.final()]);
  const tag = cipher.getAuthTag();
  return [PREFIX, iv.toString('base64url'), tag.toString('base64url'), data.toString('base64url')].join('.');
}

export function unseal(sealed: string, keyHex?: string): string {
  const [v, iv, tag, data] = sealed.split('.');
  if (v !== PREFIX || !iv || !tag || data === undefined) throw new Error('not a sealed value');
  const decipher = createDecipheriv('aes-256-gcm', keyBytes(keyHex), Buffer.from(iv, 'base64url'));
  decipher.setAuthTag(Buffer.from(tag, 'base64url'));
  return Buffer.concat([decipher.update(Buffer.from(data, 'base64url')), decipher.final()]).toString('utf8');
}

/** The last four characters — the only part of a secret that is ever shown. */
export function hintOf(plain: string): string {
  const t = plain.trim();
  return t.length <= 4 ? '••••' : t.slice(-4);
}
