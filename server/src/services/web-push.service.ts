import crypto from 'node:crypto';
import { nanoid } from 'nanoid';
import { getDb } from '../db/client.js';
import { decryptSecret, encryptSecret } from './crypto.service.js';
import { getStoredSettings } from './jitsi-jwt.service.js';

const VAPID_SETTINGS_KEY = 'web_push_vapid_keys';

export interface StoredPushSubscription {
  id: string;
  userId: string;
  endpoint: string;
  p256dh: string;
  auth: string;
  userAgent: string | null;
}

export interface WebPushPayload {
  type: 'call.incoming' | 'push.test';
  title: string;
  body: string;
  url: string;
  tag: string;
  callId?: string;
  mode?: 'AUDIO' | 'VIDEO';
  requireInteraction?: boolean;
}

interface CachedVapidKeys {
  publicKey: string;
  privateKeyObj: crypto.KeyObject;
}

let cachedDb: ReturnType<typeof getDb> | null = null;
let cachedVapid: CachedVapidKeys | null = null;

export function clearWebPushCache(): void {
  cachedDb = null;
  cachedVapid = null;
}

function toBase64Url(buf: Buffer): string {
  return buf.toString('base64url');
}

function getVapidSubject(): string {
  const settings = getStoredSettings();
  try {
    const parsed = new URL(settings.appPublicUrl);
    if (parsed.hostname && parsed.hostname !== 'localhost' && !/^\d+(\.\d+){3}$/.test(parsed.hostname)) {
      return `mailto:admin@${parsed.hostname}`;
    }
  } catch {
    // fallback below
  }
  return 'mailto:admin@jitsideck.local';
}

export function getOrCreateVapidKeys(): CachedVapidKeys {
  const db = getDb();
  if (cachedVapid && cachedDb === db) {
    return cachedVapid;
  }

  const row = db
    .prepare('SELECT value_json FROM settings WHERE key = ?')
    .get(VAPID_SETTINGS_KEY) as { value_json: string } | undefined;

  if (row) {
    try {
      const parsed = JSON.parse(row.value_json) as {
        publicKey?: string;
        privateKeyJwk?: string;
      };
      const decryptedJwk = decryptSecret(parsed.privateKeyJwk);
      if (parsed.publicKey && decryptedJwk) {
        const jwk = JSON.parse(decryptedJwk) as crypto.JsonWebKey;
        const privateKeyObj = crypto.createPrivateKey({ key: jwk, format: 'jwk' });
        cachedDb = db;
        cachedVapid = { publicKey: parsed.publicKey, privateKeyObj };
        return cachedVapid;
      }
    } catch {
      // regenerate cleanly below
    }
  }

  const { privateKey } = crypto.generateKeyPairSync('ec', {
    namedCurve: 'prime256v1',
  });
  const jwk = privateKey.export({ format: 'jwk' }) as crypto.JsonWebKey;
  const xBuf = Buffer.from(String(jwk.x), 'base64url');
  const yBuf = Buffer.from(String(jwk.y), 'base64url');
  const uncompressedPub = Buffer.concat([Buffer.from([0x04]), xBuf, yBuf]);
  const publicKey = toBase64Url(uncompressedPub);

  const stored = {
    publicKey,
    privateKeyJwk: encryptSecret(JSON.stringify(jwk)),
  };
  db.prepare('INSERT OR REPLACE INTO settings (key, value_json, updated_at) VALUES (?, ?, ?)').run(
    VAPID_SETTINGS_KEY,
    JSON.stringify(stored),
    new Date().toISOString(),
  );

  cachedDb = db;
  cachedVapid = { publicKey, privateKeyObj: privateKey };
  return cachedVapid;
}

export function getVapidPublicKey(): string {
  return getOrCreateVapidKeys().publicKey;
}

/**
 * Signs an RFC 8292 VAPID Authorization header (`vapid t=<JWT>, k=<pub>`).
 */
export function buildVapidAuthHeader(endpoint: string): string {
  const { publicKey, privateKeyObj } = getOrCreateVapidKeys();
  const origin = new URL(endpoint).origin;
  const exp = Math.floor(Date.now() / 1000) + 12 * 3600;

  const headerB64 = toBase64Url(Buffer.from(JSON.stringify({ typ: 'JWT', alg: 'ES256' }), 'utf8'));
  const payloadB64 = toBase64Url(
    Buffer.from(
      JSON.stringify({
        aud: origin,
        exp,
        sub: getVapidSubject(),
      }),
      'utf8',
    ),
  );

  const signingInput = `${headerB64}.${payloadB64}`;
  const sig = crypto.sign('sha256', Buffer.from(signingInput, 'ascii'), {
    key: privateKeyObj,
    dsaEncoding: 'ieee-p1363',
  });

  return `vapid t=${signingInput}.${toBase64Url(sig)}, k=${publicKey}`;
}

/**
 * Encrypts a Web Push payload using RFC 8291 (`aes128gcm`) & RFC 8188.
 * Compatible with Apple Push Service (iOS 16.4+ PWA), Chrome FCM, and Firefox Autopush.
 */
export function encryptWebPushPayload(
  plaintext: Buffer | string,
  uaPublicBase64Url: string,
  authSecretBase64Url: string,
  deterministicForTests?: {
    asPrivateKey: Buffer;
    salt: Buffer;
  },
): Buffer {
  const uaPublic = Buffer.from(uaPublicBase64Url, 'base64url');
  const authSecret = Buffer.from(authSecretBase64Url, 'base64url');
  if (uaPublic.length !== 65 || uaPublic[0] !== 0x04) {
    throw new Error('Invalid client p256dh public key');
  }
  if (authSecret.length !== 16) {
    throw new Error('Invalid client auth secret');
  }

  const ecdh = crypto.createECDH('prime256v1');
  if (deterministicForTests) {
    ecdh.setPrivateKey(deterministicForTests.asPrivateKey);
  } else {
    ecdh.generateKeys();
  }
  const asPublic = ecdh.getPublicKey();
  const ecdhSecret = ecdh.computeSecret(uaPublic);
  const salt = deterministicForTests ? deterministicForTests.salt : crypto.randomBytes(16);

  // RFC 8291 Section 3.3: IKM = HKDF(salt=auth_secret, ikm=ecdh_secret, info="WebPush: info\0" || ua_pub || as_pub, L=32)
  const keyInfo = Buffer.concat([Buffer.from('WebPush: info\0', 'ascii'), uaPublic, asPublic]);
  const ikm = Buffer.from(crypto.hkdfSync('sha256', ecdhSecret, authSecret, keyInfo, 32));

  // RFC 8291 Section 3.4 / RFC 8188: derive 16-byte CEK and 12-byte NONCE
  const cek = Buffer.from(
    crypto.hkdfSync('sha256', ikm, salt, Buffer.from('Content-Encoding: aes128gcm\0', 'ascii'), 16),
  );
  const nonce = Buffer.from(
    crypto.hkdfSync('sha256', ikm, salt, Buffer.from('Content-Encoding: nonce\0', 'ascii'), 12),
  );

  const plaintextBuf = typeof plaintext === 'string' ? Buffer.from(plaintext, 'utf8') : plaintext;
  const padded = Buffer.concat([plaintextBuf, Buffer.from([0x02])]);

  const cipher = crypto.createCipheriv('aes-128-gcm', cek, nonce);
  const encrypted = Buffer.concat([cipher.update(padded), cipher.final()]);
  const authTag = cipher.getAuthTag();

  // RFC 8188 content coding header: salt(16) || rs(4) || idlen(1) || keyid(65)
  const rsBuf = Buffer.alloc(4);
  rsBuf.writeUInt32BE(4096, 0);
  const header = Buffer.concat([salt, rsBuf, Buffer.from([asPublic.length]), asPublic]);

  return Buffer.concat([header, encrypted, authTag]);
}

export function upsertPushSubscription(input: {
  userId: string;
  endpoint: string;
  p256dh: string;
  auth: string;
  userAgent?: string | null;
}): number {
  // Validate keys early so corrupted subscriptions are rejected cleanly
  const uaPub = Buffer.from(input.p256dh, 'base64url');
  const authBuf = Buffer.from(input.auth, 'base64url');
  if (uaPub.length !== 65 || uaPub[0] !== 0x04 || authBuf.length !== 16) {
    throw new Error('Invalid Web Push encryption keys');
  }

  const db = getDb();
  const nowIso = new Date().toISOString();
  const existing = db
    .prepare('SELECT id FROM push_subscriptions WHERE endpoint = ?')
    .get(input.endpoint) as { id: string } | undefined;

  if (existing) {
    db.prepare(
      `UPDATE push_subscriptions
       SET user_id = ?, p256dh = ?, auth = ?, user_agent = ?, updated_at = ?
       WHERE id = ?`,
    ).run(input.userId, input.p256dh, input.auth, input.userAgent ?? null, nowIso, existing.id);
  } else {
    db.prepare(
      `INSERT INTO push_subscriptions (id, user_id, endpoint, p256dh, auth, user_agent, created_at, updated_at)
       VALUES (?, ?, ?, ?, ?, ?, ?, ?)`,
    ).run(
      `ps_${nanoid(10)}`,
      input.userId,
      input.endpoint,
      input.p256dh,
      input.auth,
      input.userAgent ?? null,
      nowIso,
      nowIso,
    );
  }

  return countUserPushSubscriptions(input.userId);
}

export function removePushSubscription(userId: string, endpoint: string): number {
  const db = getDb();
  db.prepare('DELETE FROM push_subscriptions WHERE user_id = ? AND endpoint = ?').run(
    userId,
    endpoint,
  );
  return countUserPushSubscriptions(userId);
}

export function countUserPushSubscriptions(userId: string): number {
  const db = getDb();
  const row = db
    .prepare('SELECT COUNT(*) AS cnt FROM push_subscriptions WHERE user_id = ?')
    .get(userId) as { cnt: number };
  return Number(row?.cnt ?? 0);
}

export function getUserPushSubscriptions(userId: string): StoredPushSubscription[] {
  const db = getDb();
  const rows = db
    .prepare(
      'SELECT id, user_id, endpoint, p256dh, auth, user_agent FROM push_subscriptions WHERE user_id = ?',
    )
    .all(userId) as Array<{
    id: string;
    user_id: string;
    endpoint: string;
    p256dh: string;
    auth: string;
    user_agent: string | null;
  }>;

  return rows.map((r) => ({
    id: r.id,
    userId: r.user_id,
    endpoint: r.endpoint,
    p256dh: r.p256dh,
    auth: r.auth,
    userAgent: r.user_agent,
  }));
}

export function getAllPushSubscribedUserIds(): Set<string> {
  const db = getDb();
  const rows = db
    .prepare('SELECT DISTINCT user_id FROM push_subscriptions')
    .all() as Array<{ user_id: string }>;
  return new Set(rows.map((r) => r.user_id));
}

export function hasPushSubscriptions(userId: string): boolean {
  return countUserPushSubscriptions(userId) > 0;
}

export async function sendWebPushToUser(
  userId: string,
  payload: WebPushPayload,
  options?: { ttl?: number; urgency?: 'very-low' | 'low' | 'normal' | 'high'; topic?: string },
): Promise<{ sent: number; failed: number; cleaned: number }> {
  const subs = getUserPushSubscriptions(userId);
  if (subs.length === 0) {
    return { sent: 0, failed: 0, cleaned: 0 };
  }

  const jsonPayload = JSON.stringify(payload);
  const ttl = options?.ttl ?? 60;
  const urgency = options?.urgency ?? 'high';
  const topic = options?.topic ? options.topic.replace(/[^A-Za-z0-9_-]/g, '').slice(0, 32) : undefined;

  let sent = 0;
  let failed = 0;
  let cleaned = 0;

  const db = getDb();

  await Promise.all(
    subs.map(async (sub) => {
      try {
        const encryptedBody = encryptWebPushPayload(jsonPayload, sub.p256dh, sub.auth);
        const authHeader = buildVapidAuthHeader(sub.endpoint);

        const headers: Record<string, string> = {
          'Content-Type': 'application/octet-stream',
          'Content-Encoding': 'aes128gcm',
          'Content-Length': String(encryptedBody.length),
          TTL: String(ttl),
          Urgency: urgency,
          Authorization: authHeader,
        };
        if (topic) {
          headers.Topic = topic;
        }

        const controller = new AbortController();
        const timeout = setTimeout(() => controller.abort(), 8000);
        timeout.unref();

        let res: Response;
        try {
          res = await fetch(sub.endpoint, {
            method: 'POST',
            headers,
            body: new Uint8Array(encryptedBody),
            signal: controller.signal,
          });
        } finally {
          clearTimeout(timeout);
        }

        if (res.status >= 200 && res.status < 300) {
          sent += 1;
        } else if (res.status === 404 || res.status === 410) {
          // Subscription expired or revoked on device — prune automatically
          db.prepare('DELETE FROM push_subscriptions WHERE id = ?').run(sub.id);
          cleaned += 1;
        } else {
          failed += 1;
        }
      } catch {
        failed += 1;
      }
    }),
  );

  return { sent, failed, cleaned };
}
