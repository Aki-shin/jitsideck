import crypto from 'node:crypto';
import { env } from '../config/env.js';

const ENC_PREFIX = 'enc:v1:';
const HKDF_SALT = 'jitsideck-settings-at-rest-v1';
const HKDF_INFO = 'aes-256-gcm-secret-key';

let cachedSecretInput = '';
let cachedKey: Buffer | null = null;

function getEncryptionKey(): Buffer {
  if (!cachedKey || cachedSecretInput !== env.appJwtSecret) {
    cachedSecretInput = env.appJwtSecret;
    const derived = crypto.hkdfSync(
      'sha256',
      Buffer.from(env.appJwtSecret, 'utf8'),
      Buffer.from(HKDF_SALT, 'utf8'),
      Buffer.from(HKDF_INFO, 'utf8'),
      32,
    );
    cachedKey = Buffer.from(derived);
  }
  return cachedKey;
}

export function isEncryptedSecret(value: string | undefined | null): boolean {
  return typeof value === 'string' && value.startsWith(ENC_PREFIX);
}

/** Encrypts a non-empty secret with AES-256-GCM. Already-encrypted strings are returned as-is. */
export function encryptSecret(plaintext: string): string {
  if (!plaintext) return '';
  if (isEncryptedSecret(plaintext)) return plaintext;

  const key = getEncryptionKey();
  const iv = crypto.randomBytes(12);
  const cipher = crypto.createCipheriv('aes-256-gcm', key, iv);
  const encrypted = Buffer.concat([cipher.update(plaintext, 'utf8'), cipher.final()]);
  const tag = cipher.getAuthTag();

  return `${ENC_PREFIX}${iv.toString('base64')}:${tag.toString('base64')}:${encrypted.toString('base64')}`;
}

/** Transparently decrypts AES-256-GCM secrets while passing through legacy plaintext values cleanly. */
export function decryptSecret(stored: string | undefined | null): string {
  if (!stored) return '';
  if (!isEncryptedSecret(stored)) return stored;

  const body = stored.slice(ENC_PREFIX.length);
  const parts = body.split(':');
  if (parts.length !== 3) return '';

  try {
    const key = getEncryptionKey();
    const iv = Buffer.from(parts[0], 'base64');
    const tag = Buffer.from(parts[1], 'base64');
    const ciphertext = Buffer.from(parts[2], 'base64');
    const decipher = crypto.createDecipheriv('aes-256-gcm', key, iv);
    decipher.setAuthTag(tag);
    return Buffer.concat([decipher.update(ciphertext), decipher.final()]).toString('utf8');
  } catch {
    return '';
  }
}
