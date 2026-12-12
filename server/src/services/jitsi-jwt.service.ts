import { SignJWT, importPKCS8 } from 'jose';
import type { JitsiJwtAlg, JitsiRoomConfig, JitsiSettingsDTO, TurnAuthType } from '@jitsideck/shared';
import { env } from '../config/env.js';
import { getDb } from '../db/client.js';
import { decryptSecret, encryptSecret, isEncryptedSecret } from './crypto.service.js';
import { buildTurnEnvSnippetLines } from './turn.service.js';

export interface StoredJitsiSettings {
  jitsiDomain: string;
  jitsiProtocol: 'https' | 'http';
  xmppDomain: string;
  mucDomain: string;
  jwtEnabled: boolean;
  jwtAlg: JitsiJwtAlg;
  jwtAppId: string;
  jwtAppSecret: string;
  jwtKid: string;
  jwtPrivateKey: string;
  jwtTtlSeconds: number;
  recordingsDir: string;
  webhookSecret: string;
  defaultSimulationFallback: boolean;
  appPublicUrl: string;
  turnEnabled: boolean;
  stunUrls: string;
  turnUrls: string;
  turnAuthType: TurnAuthType;
  turnUsername: string;
  turnCredential: string;
  turnTtlSeconds: number;
  useTurnUdp: boolean;
  forceTurnRelay: boolean;
  jitsiWebUrl: string;
  prosodyUrl: string;
  jicofoUrl: string;
  jvbUrl: string;
}

const SETTINGS_KEY = 'jitsi_server_settings';
let cachedSettingsDb: ReturnType<typeof getDb> | null = null;
let cachedSettings: StoredJitsiSettings | null = null;

export function clearSettingsCache(): void {
  cachedSettings = null;
  cachedSettingsDb = null;
}

export function getDefaultStoredSettings(): StoredJitsiSettings {
  return {
    jitsiDomain: env.jitsiDomain,
    jitsiProtocol: env.jitsiProtocol,
    xmppDomain: env.xmppDomain,
    mucDomain: env.mucDomain,
    jwtEnabled: env.jitsiJwtEnabled,
    jwtAlg: env.jitsiJwtAlg,
    jwtAppId: env.jitsiJwtAppId,
    jwtAppSecret: env.jitsiJwtAppSecret,
    jwtKid: env.jitsiJwtKid,
    jwtPrivateKey: env.jitsiJwtPrivateKey,
    jwtTtlSeconds: env.jitsiJwtTtlSeconds,
    recordingsDir: env.recordingsDir,
    webhookSecret: env.webhookSecret,
    defaultSimulationFallback: true,
    appPublicUrl: env.appPublicUrl,
    turnEnabled: false,
    stunUrls: '',
    turnUrls: '',
    turnAuthType: 'SHARED_SECRET',
    turnUsername: '',
    turnCredential: '',
    turnTtlSeconds: 86_400,
    useTurnUdp: true,
    forceTurnRelay: false,
    jitsiWebUrl: env.jitsiWebUrl,
    prosodyUrl: env.prosodyUrl,
    jicofoUrl: env.jicofoUrl,
    jvbUrl: env.jvbUrl,
  };
}

function serializeSettingsForDb(s: StoredJitsiSettings): string {
  return JSON.stringify({
    ...s,
    jwtAppSecret: encryptSecret(s.jwtAppSecret),
    jwtPrivateKey: encryptSecret(s.jwtPrivateKey),
    webhookSecret: encryptSecret(s.webhookSecret),
    turnCredential: encryptSecret(s.turnCredential),
  });
}

export function getStoredSettings(): StoredJitsiSettings {
  const db = getDb();
  if (cachedSettings && cachedSettingsDb === db) {
    return cachedSettings;
  }

  const row = db
    .prepare('SELECT value_json FROM settings WHERE key = ?')
    .get(SETTINGS_KEY) as { value_json: string } | undefined;

  const defaults = getDefaultStoredSettings();
  if (!row) {
    const now = new Date().toISOString();
    db.prepare('INSERT OR REPLACE INTO settings (key, value_json, updated_at) VALUES (?, ?, ?)').run(
      SETTINGS_KEY,
      serializeSettingsForDb(defaults),
      now,
    );
    cachedSettingsDb = db;
    cachedSettings = defaults;
    return defaults;
  }

  try {
    const raw = JSON.parse(row.value_json) as Partial<StoredJitsiSettings>;
    const needsEncryptionMigration = Boolean(
      (raw.jwtAppSecret && !isEncryptedSecret(raw.jwtAppSecret)) ||
        (raw.jwtPrivateKey && !isEncryptedSecret(raw.jwtPrivateKey)) ||
        (raw.webhookSecret && !isEncryptedSecret(raw.webhookSecret)) ||
        (raw.turnCredential && !isEncryptedSecret(raw.turnCredential)),
    );

    const merged: StoredJitsiSettings = {
      ...defaults,
      ...raw,
      jwtAppSecret:
        raw.jwtAppSecret !== undefined ? decryptSecret(raw.jwtAppSecret) : defaults.jwtAppSecret,
      jwtPrivateKey:
        raw.jwtPrivateKey !== undefined ? decryptSecret(raw.jwtPrivateKey) : defaults.jwtPrivateKey,
      webhookSecret:
        raw.webhookSecret !== undefined ? decryptSecret(raw.webhookSecret) : defaults.webhookSecret,
      turnCredential:
        raw.turnCredential !== undefined
          ? decryptSecret(raw.turnCredential)
          : defaults.turnCredential,
    };

    if (needsEncryptionMigration) {
      db.prepare('UPDATE settings SET value_json = ?, updated_at = ? WHERE key = ?').run(
        serializeSettingsForDb(merged),
        new Date().toISOString(),
        SETTINGS_KEY,
      );
    }

    cachedSettingsDb = db;
    cachedSettings = merged;
    return merged;
  } catch {
    cachedSettingsDb = db;
    cachedSettings = defaults;
    return defaults;
  }
}

export function updateStoredSettings(
  patch: Partial<StoredJitsiSettings> & { clearTurnCredential?: boolean },
): StoredJitsiSettings {
  const current = getStoredSettings();
  const { clearTurnCredential, ...rest } = patch;
  const merged: StoredJitsiSettings = {
    ...current,
    ...rest,
    // Keep existing secrets if empty string passed by masked UI form
    jwtAppSecret:
      rest.jwtAppSecret !== undefined && rest.jwtAppSecret !== ''
        ? rest.jwtAppSecret
        : current.jwtAppSecret,
    jwtPrivateKey:
      rest.jwtPrivateKey !== undefined && rest.jwtPrivateKey !== ''
        ? rest.jwtPrivateKey
        : current.jwtPrivateKey,
    webhookSecret:
      rest.webhookSecret !== undefined && rest.webhookSecret !== ''
        ? rest.webhookSecret
        : current.webhookSecret,
    turnCredential: clearTurnCredential
      ? ''
      : rest.turnCredential !== undefined && rest.turnCredential !== ''
        ? rest.turnCredential
        : current.turnCredential,
  };

  const db = getDb();
  db.prepare('INSERT OR REPLACE INTO settings (key, value_json, updated_at) VALUES (?, ?, ?)').run(
    SETTINGS_KEY,
    serializeSettingsForDb(merged),
    new Date().toISOString(),
  );
  cachedSettingsDb = db;
  cachedSettings = merged;
  return merged;
}

function maskSecret(secret: string): string {
  if (!secret) return '';
  if (secret.length <= 6) return '••••••';
  return `${secret.slice(0, 3)}${'•'.repeat(Math.min(14, secret.length - 6))}${secret.slice(-3)}`;
}

export function toPublicSettingsDTO(s: StoredJitsiSettings): JitsiSettingsDTO {
  return {
    jitsiDomain: s.jitsiDomain,
    jitsiProtocol: s.jitsiProtocol,
    xmppDomain: s.xmppDomain,
    mucDomain: s.mucDomain,
    jwtEnabled: s.jwtEnabled,
    jwtAlg: s.jwtAlg,
    jwtAppId: s.jwtAppId,
    jwtAppSecretMasked: maskSecret(s.jwtAppSecret),
    jwtHasSecret: Boolean(s.jwtAppSecret),
    jwtKid: s.jwtKid,
    jwtHasPrivateKey: Boolean(s.jwtPrivateKey && s.jwtPrivateKey.includes('PRIVATE KEY')),
    jwtTtlSeconds: s.jwtTtlSeconds,
    recordingsDir: s.recordingsDir,
    webhookSecretMasked: maskSecret(s.webhookSecret),
    webhookHasSecret: Boolean(s.webhookSecret),
    defaultSimulationFallback: s.defaultSimulationFallback,
    appPublicUrl: s.appPublicUrl,
    turnEnabled: s.turnEnabled,
    stunUrls: s.stunUrls,
    turnUrls: s.turnUrls,
    turnAuthType: s.turnAuthType,
    turnUsername: s.turnUsername,
    turnCredentialMasked: maskSecret(s.turnCredential),
    turnHasCredential: Boolean(s.turnCredential),
    turnTtlSeconds: s.turnTtlSeconds,
    useTurnUdp: s.useTurnUdp,
    forceTurnRelay: s.forceTurnRelay,
    jitsiWebUrl: s.jitsiWebUrl,
    prosodyUrl: s.prosodyUrl,
    jicofoUrl: s.jicofoUrl,
    jvbUrl: s.jvbUrl,
  };
}

export interface MintJitsiJwtInput {
  roomSlug: string;
  userId: string;
  displayName: string;
  email: string;
  avatarUrl?: string | null;
  isModerator: boolean;
  config: JitsiRoomConfig;
  ttlSeconds?: number;
}

export interface MintJitsiJwtResult {
  token: string | null;
  payload: Record<string, unknown> | null;
}

export async function mintJitsiJwt(input: MintJitsiJwtInput): Promise<MintJitsiJwtResult> {
  const settings = getStoredSettings();
  if (!settings.jwtEnabled) {
    return { token: null, payload: null };
  }

  const nowSec = Math.floor(Date.now() / 1000);
  const ttl = Math.max(60, input.ttlSeconds ?? settings.jwtTtlSeconds);
  const exp = nowSec + ttl;

  // Jitsi Prosody mod_auth_token standard claims
  const subDomain = settings.jitsiDomain.replace(/:\d+$/, '');
  const claims: Record<string, unknown> = {
    aud: 'jitsi',
    iss: settings.jwtAppId,
    sub: subDomain,
    room: input.roomSlug,
    moderator: input.isModerator,
    context: {
      user: {
        id: input.userId,
        name: input.displayName,
        email: input.email.includes('@') ? input.email : `${input.email}@jitsideck.local`,
        ...(input.avatarUrl ? { avatar: input.avatarUrl } : {}),
        moderator: input.isModerator ? 'true' : 'false',
        affiliation: input.isModerator ? 'owner' : 'member',
        lobby_bypass: input.isModerator,
      },
      features: {
        recording: false,
        livestreaming: Boolean(input.isModerator && input.config.enableLiveStreaming),
        'screen-sharing': Boolean(input.config.enableScreenSharing),
        'outbound-call': false,
        transcription: false,
      },
    },
    iat: nowSec,
    nbf: nowSec - 10,
    exp,
  };

  const signer = new SignJWT(claims);

  if (settings.jwtAlg === 'RS256' && settings.jwtPrivateKey.includes('PRIVATE KEY')) {
    const privateKey = await importPKCS8(settings.jwtPrivateKey, 'RS256');
    signer.setProtectedHeader({
      alg: 'RS256',
      typ: 'JWT',
      ...(settings.jwtKid ? { kid: settings.jwtKid } : {}),
    });
    const token = await signer.sign(privateKey);
    return { token, payload: claims };
  }

  const secret = new TextEncoder().encode(settings.jwtAppSecret || 'fallback-secret');
  signer.setProtectedHeader({
    alg: 'HS256',
    typ: 'JWT',
    ...(settings.jwtKid ? { kid: settings.jwtKid } : {}),
  });
  const token = await signer.sign(secret);
  return { token, payload: claims };
}

export function generateProsodySnippets(settings: StoredJitsiSettings): {
  dockerEnv: string;
  prosodyLua: string;
} {
  const domainClean = settings.jitsiDomain.replace(/:\d+$/, '');
  const dockerEnv = [
    `PUBLIC_URL=${settings.jitsiProtocol}://${settings.jitsiDomain}`,
    `XMPP_DOMAIN=${settings.xmppDomain}`,
    `XMPP_MUC_DOMAIN=${settings.mucDomain}`,
    `ENABLE_AUTH=1`,
    `ENABLE_GUESTS=0`,
    `AUTH_TYPE=jwt`,
    `JWT_APP_ID=${settings.jwtAppId}`,
    settings.jwtAlg === 'HS256'
      ? `JWT_APP_SECRET=<YOUR_JWT_APP_SECRET>`
      : `JWT_ASAP_KEYSERVER=https://${domainClean}/asap-keys`,
    `JWT_ACCEPTED_ISSUERS=${settings.jwtAppId}`,
    `JWT_ACCEPTED_AUDIENCES=jitsi`,
    `JWT_ALLOW_EMPTY=0`,
    `JWT_AUTH_TYPE=token`,
    `JWT_TOKEN_AUTH_MODULE=token_verification`,
    `ENABLE_RECORDING=0`,
    ...buildTurnEnvSnippetLines(settings),
  ].join('\n');

  const prosodyLua = `-- /config/conf.d/jitsideck-jwt.cfg.lua
VirtualHost "${settings.xmppDomain}"
    authentication = "token"
    app_id = "${settings.jwtAppId}"
    ${settings.jwtAlg === 'HS256' ? 'app_secret = os.getenv("JWT_APP_SECRET")' : 'asap_accepted_issuers = { "' + settings.jwtAppId + '" }'}
    allow_empty_token = false
    modules_enabled = {
        "bosh";
        "websocket";
        "smacks";
        "pubsub";
        "ping";
        "speakerstats";
        "conference_duration";
        "muc_lobby_rooms";
        "token_verification";
        "token_affiliation";
        "token_lobby_bypass";
    }
    -- Webhook endpoint for JitsiDeck room events:
    -- POST ${settings.appPublicUrl.replace(/:\d+$/, ':4000')}/api/webhooks/prosody
    -- Header: X-JitsiDeck-Secret: <WEBHOOK_SECRET>`;

  return { dockerEnv, prosodyLua };
}
