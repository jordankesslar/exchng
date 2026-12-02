import { createCipheriv, createDecipheriv, createHash, randomBytes, randomInt, scryptSync } from 'node:crypto';
import { env } from '../config';

/**
 * Crypto helpers for secrets at rest and opaque tokens.
 *
 * SMTP passwords and TOTP seeds are AES-256-GCM encrypted with a key derived
 * from ENCRYPTION_KEY, so a database dump alone cannot be replayed. Tokens and
 * OTP codes are stored only as SHA-256 hashes.
 */

const KEY = scryptSync(env.ENCRYPTION_KEY, 'exchange-secret-salt', 32);

export function encryptSecret(plaintext: string): string {
  const iv = randomBytes(12);
  const cipher = createCipheriv('aes-256-gcm', KEY, iv);
  const encrypted = Buffer.concat([cipher.update(plaintext, 'utf8'), cipher.final()]);
  const tag = cipher.getAuthTag();
  return [iv.toString('base64'), tag.toString('base64'), encrypted.toString('base64')].join('.');
}

export function decryptSecret(payload: string): string {
  const [ivPart, tagPart, dataPart] = payload.split('.');
  if (!ivPart || !tagPart || !dataPart) throw new Error('Malformed ciphertext');
  const decipher = createDecipheriv('aes-256-gcm', KEY, Buffer.from(ivPart, 'base64'));
  decipher.setAuthTag(Buffer.from(tagPart, 'base64'));
  return Buffer.concat([decipher.update(Buffer.from(dataPart, 'base64')), decipher.final()]).toString('utf8');
}

export function sha256(value: string): string {
  return createHash('sha256').update(value).digest('hex');
}

export function randomToken(bytes = 32): string {
  return randomBytes(bytes).toString('base64url');
}

/** Numeric OTP with a leading-zero-safe fixed width. */
export function numericCode(digits = 6): string {
  return String(randomInt(0, 10 ** digits)).padStart(digits, '0');
}

export function referralCode(): string {
  return randomBytes(5).toString('hex').toUpperCase();
}
