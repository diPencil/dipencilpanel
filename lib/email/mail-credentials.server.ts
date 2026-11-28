/**
 * Mail credential encryption (server-only).
 *
 * B29: Company.smtpPass / imapPass are encrypted at rest with AES-256-CBC
 * and stored as `ivHex:cipherHex`, using the same key derivation as the
 * website-migration password encryption in
 * lib/migration/migration-utils.server.ts (AUTH_SECRET truncated/padded to
 * 32 bytes). There is no fallback secret: a missing AUTH_SECRET fails
 * closed at encrypt time.
 *
 * NEVER import this file from client components. The stored value is never
 * returned to the browser; only `decryptMailPassword` reads it back, on the
 * server, to authenticate against the mail server.
 */

import { createCipheriv, createDecipheriv, randomBytes } from 'crypto';

const ALGORITHM = 'aes-256-cbc';

function getEncryptionKey(): Buffer {
  const secret = process.env.AUTH_SECRET;
  if (!secret) {
    throw new Error('AUTH_SECRET environment variable is not set. Set AUTH_SECRET in the environment to enable mail password encryption.');
  }
  return Buffer.from(secret.substring(0, 32).padEnd(32, '0'));
}

/** True when a stored value is already in `ivHex:cipherHex` form. */
function isEncryptedFormat(value: string): boolean {
  const parts = value.split(':');
  if (parts.length !== 2) return false;
  const [ivHex, dataHex] = parts;
  return /^[0-9a-fA-F]{32}$/.test(ivHex) && /^[0-9a-fA-F]+$/.test(dataHex) && dataHex.length % 2 === 0;
}

/** Encrypt a plain-text mail password. Returns `iv:ciphertext` (hex). */
export function encryptMailPassword(plain: string): string {
  const key = getEncryptionKey();
  const iv = randomBytes(16);
  const cipher = createCipheriv(ALGORITHM, key, iv);
  const encrypted = Buffer.concat([cipher.update(plain, 'utf8'), cipher.final()]);
  return `${iv.toString('hex')}:${encrypted.toString('hex')}`;
}

/**
 * Decrypt a value stored by `encryptMailPassword`.
 * Returns '' for null/undefined/'' and for values that fail to decrypt
 * (bad padding, wrong key, truncated data): decryption must never throw.
 * A value that is not in `iv:cipher` form is returned as-is, so rows stored
 * as legacy plaintext keep working until they are re-encrypted on save.
 */
export function decryptMailPassword(value: string | null | undefined): string {
  if (!value) return '';
  if (!isEncryptedFormat(value)) return value;
  try {
    const [ivHex, dataHex] = value.split(':');
    const key = getEncryptionKey();
    const iv = Buffer.from(ivHex, 'hex');
    const data = Buffer.from(dataHex, 'hex');
    const decipher = createDecipheriv(ALGORITHM, key, iv);
    return Buffer.concat([decipher.update(data), decipher.final()]).toString('utf8');
  } catch {
    return '';
  }
}
