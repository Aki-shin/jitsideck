import path from 'node:path';
import { fileURLToPath } from 'node:url';
import dotenv from 'dotenv';

const __filename = fileURLToPath(import.meta.url);
const __dirname = path.dirname(__filename);
const workspaceRoot = path.resolve(__dirname, '..', '..', '..');

dotenv.config({ path: path.join(workspaceRoot, '.env') });
dotenv.config({ path: path.join(workspaceRoot, 'server', '.env') });

function resolveFromRoot(p: string): string {
  return path.isAbsolute(p) ? p : path.resolve(workspaceRoot, p);
}

export const env = {
  port: Number(process.env.PORT || 4000),
  host: process.env.HOST || '0.0.0.0',
  nodeEnv: process.env.NODE_ENV || 'development',
  appPublicUrl: process.env.APP_PUBLIC_URL || 'http://localhost:5173',
  appJwtSecret:
    process.env.APP_JWT_SECRET || 'jitsideck-dev-secret-change-in-production-32bytes!',
  databasePath: resolveFromRoot(process.env.DATABASE_PATH || './data/jitsideck.db'),
  recordingsDir: resolveFromRoot(process.env.RECORDINGS_DIR || './data/recordings'),
  jitsiDomain: process.env.JITSI_DOMAIN || 'localhost:8443',
  jitsiProtocol: (process.env.JITSI_PROTOCOL === 'http' ? 'http' : 'https') as 'https' | 'http',
  xmppDomain: process.env.JITSI_XMPP_DOMAIN || 'meet.jitsi',
  mucDomain: process.env.JITSI_MUC_DOMAIN || 'muc.meet.jitsi',
  jitsiWebUrl: process.env.JITSI_WEB_INTERNAL_URL ?? 'http://jitsi-web:80',
  prosodyUrl: process.env.JITSI_PROSODY_URL ?? 'http://jitsi-prosody:5280',
  jicofoUrl: process.env.JITSI_JICOFO_URL ?? 'http://jitsi-jicofo:8888',
  jvbUrl: process.env.JITSI_JVB_URL ?? 'http://jitsi-jvb:8080',
  jitsiJwtEnabled: process.env.JITSI_JWT_ENABLED !== 'false',
  jitsiJwtAlg: (process.env.JITSI_JWT_ALG === 'RS256' ? 'RS256' : 'HS256') as 'HS256' | 'RS256',
  jitsiJwtAppId: process.env.JITSI_JWT_APP_ID || 'jitsideck',
  jitsiJwtAppSecret:
    process.env.JITSI_JWT_APP_SECRET || 'jitsideck-prosody-jwt-secret-change-me',
  jitsiJwtKid: process.env.JITSI_JWT_KID || '',
  jitsiJwtPrivateKey: (process.env.JITSI_JWT_PRIVATE_KEY || '').replace(/\\n/g, '\n'),
  jitsiJwtTtlSeconds: Number(process.env.JITSI_JWT_TTL_SECONDS || 7200),
  webhookSecret: process.env.WEBHOOK_SECRET || 'jitsideck-webhook-secret-change-me',
  seedAdminEmail: process.env.SEED_ADMIN_EMAIL || 'admin@jitsideck.local',
  seedAdminPassword: process.env.SEED_ADMIN_PASSWORD || 'admin12345',
  seedDemoData: process.env.SEED_DEMO_DATA !== 'false',
  workspaceRoot,
};
