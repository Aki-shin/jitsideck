import http from 'node:http';
import https from 'node:https';
import type { FastifyInstance } from 'fastify';
import { z } from 'zod';
import { DEFAULT_JITSI_CONFIG } from '@jitsideck/shared';
import { requireAuth, requirePermission } from '../services/auth.service.js';
import {
  getStoredAuthSettings,
  toPublicAuthSettingsDTO,
  updateStoredAuthSettings,
} from '../services/auth-settings.service.js';
import { testLdapConnection } from '../services/ldap.service.js';
import { clearOidcDiscoveryCache, testOidcDiscovery } from '../services/oidc.service.js';
import {
  getStoredRoomDefaults,
  resetStoredRoomDefaults,
  updateStoredRoomDefaults,
} from '../services/room-defaults.service.js';
import { testTurnConnectivity } from '../services/turn.service.js';
import {
  clearModulesHealthCache,
  collectJitsiModulesReport,
  isValidOptionalModuleUrl,
} from '../services/jitsi-modules.service.js';
import {
  generateProsodySnippets,
  getStoredSettings,
  mintJitsiJwt,
  toPublicSettingsDTO,
  updateStoredSettings,
} from '../services/jitsi-jwt.service.js';

const updateSettingsSchema = z.object({
  jitsiDomain: z.string().min(2).max(200).optional(),
  jitsiProtocol: z.enum(['https', 'http']).optional(),
  xmppDomain: z.string().min(2).max(200).optional(),
  mucDomain: z.string().min(2).max(200).optional(),
  jwtEnabled: z.boolean().optional(),
  jwtAlg: z.enum(['HS256', 'RS256']).optional(),
  jwtAppId: z.string().min(1).max(100).optional(),
  jwtAppSecret: z.string().max(500).optional(),
  jwtKid: z.string().max(120).optional(),
  jwtPrivateKey: z.string().max(10000).optional(),
  jwtTtlSeconds: z.number().int().min(60).max(86400).optional(),
  recordingsDir: z.string().min(1).max(500).optional(),
  webhookSecret: z.string().max(500).optional(),
  defaultSimulationFallback: z.boolean().optional(),
  appPublicUrl: z.string().min(4).max(300).optional(),
  turnEnabled: z.boolean().optional(),
  stunUrls: z.string().max(2000).optional(),
  turnUrls: z.string().max(2000).optional(),
  turnAuthType: z.enum(['STATIC', 'SHARED_SECRET']).optional(),
  turnUsername: z.string().max(200).optional(),
  turnCredential: z.string().max(500).optional(),
  clearTurnCredential: z.boolean().optional(),
  turnTtlSeconds: z.number().int().min(60).max(604_800).optional(),
  useTurnUdp: z.boolean().optional(),
  forceTurnRelay: z.boolean().optional(),
  jitsiWebUrl: z
    .string()
    .max(300)
    .refine(isValidOptionalModuleUrl, 'Enter a valid http:// or https:// URL for Jitsi Web')
    .optional(),
  prosodyUrl: z
    .string()
    .max(300)
    .refine(isValidOptionalModuleUrl, 'Enter a valid http:// or https:// URL for Prosody')
    .optional(),
  jicofoUrl: z
    .string()
    .max(300)
    .refine(isValidOptionalModuleUrl, 'Enter a valid http:// or https:// URL for Jicofo')
    .optional(),
  jvbUrl: z
    .string()
    .max(300)
    .refine(isValidOptionalModuleUrl, 'Enter a valid http:// or https:// URL for JVB')
    .optional(),
});

const testTurnSchema = z.object({
  stunUrls: z.string().max(2000).optional(),
  turnUrls: z.string().max(2000).optional(),
});

const roleIdSchema = z.string().trim().min(2).max(40);

const groupRoleMappingSchema = z.object({
  group: z.string().trim().max(300),
  roleId: roleIdSchema,
});

const updateRoomDefaultsSchema = z.object({
  lobbyEnabled: z.boolean().optional(),
  allowPublicJoin: z.boolean().optional(),
  maxParticipants: z.number().int().min(0).max(1000).optional(),
  config: z.record(z.unknown()).optional(),
});

const updateOidcSchema = z.object({
  enabled: z.boolean().optional(),
  displayName: z.string().max(80).optional(),
  issuerUrl: z.string().max(500).optional(),
  clientId: z.string().max(200).optional(),
  clientSecret: z.string().max(500).optional(),
  clearClientSecret: z.boolean().optional(),
  scopes: z.string().max(300).optional(),
  usernameClaim: z.string().max(120).optional(),
  nameClaim: z.string().max(120).optional(),
  groupsClaim: z.string().max(120).optional(),
  groupRoleMappings: z.array(groupRoleMappingSchema).max(50).optional(),
  adminGroup: z.string().max(500).optional(),
  moderatorGroup: z.string().max(500).optional(),
  requiredGroup: z.string().max(500).optional(),
  defaultRole: roleIdSchema.optional(),
  autoCreateUsers: z.boolean().optional(),
  syncRoleOnLogin: z.boolean().optional(),
});

const updateLdapSchema = z.object({
  enabled: z.boolean().optional(),
  url: z.string().max(400).optional(),
  startTls: z.boolean().optional(),
  tlsRejectUnauthorized: z.boolean().optional(),
  bindDn: z.string().max(400).optional(),
  bindPassword: z.string().max(500).optional(),
  clearBindPassword: z.boolean().optional(),
  baseDn: z.string().max(400).optional(),
  userFilter: z.string().max(400).optional(),
  directBindDnTemplate: z.string().max(400).optional(),
  usernameAttribute: z.string().max(120).optional(),
  displayNameAttribute: z.string().max(120).optional(),
  emailAttribute: z.string().max(120).optional(),
  groupAttribute: z.string().max(120).optional(),
  groupSearchBaseDn: z.string().max(400).optional(),
  groupSearchFilter: z.string().max(400).optional(),
  groupRoleMappings: z.array(groupRoleMappingSchema).max(50).optional(),
  adminGroup: z.string().max(500).optional(),
  moderatorGroup: z.string().max(500).optional(),
  requiredGroup: z.string().max(500).optional(),
  defaultRole: roleIdSchema.optional(),
  autoCreateUsers: z.boolean().optional(),
  syncRoleOnLogin: z.boolean().optional(),
  timeoutMs: z.number().int().min(1000).max(30_000).optional(),
});

const updateAuthSettingsSchema = z.object({
  localLoginEnabled: z.boolean().optional(),
  oidc: updateOidcSchema.optional(),
  ldap: updateLdapSchema.optional(),
});

const testLdapSchema = z.object({
  ldap: updateLdapSchema.optional(),
  testUsername: z.string().max(120).optional(),
  testPassword: z.string().max(200).optional(),
});

const testOidcSchema = z.object({
  oidc: updateOidcSchema.optional(),
});

export async function settingsRoutes(app: FastifyInstance): Promise<void> {
  app.get('/api/settings', { preHandler: requireAuth }, async () => {
    const settings = getStoredSettings();
    return {
      settings: toPublicSettingsDTO(settings),
      snippets: generateProsodySnippets(settings),
    };
  });

  app.patch('/api/settings', { preHandler: requirePermission('canManageSettings') }, async (request, reply) => {
    const parsed = updateSettingsSchema.safeParse(request.body);
    if (!parsed.success) {
      return reply.code(400).send({ error: parsed.error.issues[0]?.message ?? 'Validation error' });
    }

    const updated = updateStoredSettings(parsed.data);
    clearModulesHealthCache();
    return {
      settings: toPublicSettingsDTO(updated),
      snippets: generateProsodySnippets(updated),
    };
  });

  // Default room settings (applied to quick calls and pre-filled in New Room modal)
  app.get('/api/settings/room-defaults', { preHandler: requireAuth }, async () => {
    return { defaults: getStoredRoomDefaults() };
  });

  app.patch(
    '/api/settings/room-defaults',
    { preHandler: requirePermission('canManageSettings') },
    async (request, reply) => {
      const parsed = updateRoomDefaultsSchema.safeParse(request.body);
      if (!parsed.success) {
        return reply.code(400).send({ error: parsed.error.issues[0]?.message ?? 'Validation error' });
      }
      const updated = updateStoredRoomDefaults({
        lobbyEnabled: parsed.data.lobbyEnabled,
        allowPublicJoin: parsed.data.allowPublicJoin,
        maxParticipants: parsed.data.maxParticipants,
        config: parsed.data.config as Parameters<typeof updateStoredRoomDefaults>[0]['config'],
      });
      return { defaults: updated };
    },
  );

  app.post(
    '/api/settings/room-defaults/reset',
    { preHandler: requirePermission('canManageSettings') },
    async () => {
      return { defaults: resetStoredRoomDefaults() };
    },
  );

  // SSO (OIDC) & LDAP settings (Admin / Settings Managers only)
  app.get('/api/settings/auth', { preHandler: requirePermission('canManageSettings') }, async (request) => {
    const proto = String(request.headers['x-forwarded-proto'] || request.protocol || 'https')
      .split(',')[0]
      ?.trim();
    const host = String(request.headers['x-forwarded-host'] || request.headers.host || '')
      .split(',')[0]
      ?.trim();
    const origin = host ? `${proto}://${host}` : undefined;
    return { auth: toPublicAuthSettingsDTO(getStoredAuthSettings(), origin) };
  });

  app.patch(
    '/api/settings/auth',
    { preHandler: requirePermission('canManageSettings') },
    async (request, reply) => {
      const parsed = updateAuthSettingsSchema.safeParse(request.body);
      if (!parsed.success) {
        return reply.code(400).send({ error: parsed.error.issues[0]?.message ?? 'Validation error' });
      }
      const updated = updateStoredAuthSettings(parsed.data);
      clearOidcDiscoveryCache();
      const proto = String(request.headers['x-forwarded-proto'] || request.protocol || 'https')
        .split(',')[0]
        ?.trim();
      const host = String(request.headers['x-forwarded-host'] || request.headers.host || '')
        .split(',')[0]
        ?.trim();
      const origin = host ? `${proto}://${host}` : undefined;
      return { auth: toPublicAuthSettingsDTO(updated, origin) };
    },
  );

  app.post(
    '/api/settings/auth/test-oidc',
    { preHandler: requirePermission('canManageSettings') },
    async (request, reply) => {
      const parsed = testOidcSchema.safeParse(request.body ?? {});
      if (!parsed.success) {
        return reply.code(400).send({ error: 'Invalid OIDC settings' });
      }
      const stored = getStoredAuthSettings().oidc;
      const merged = {
        ...stored,
        ...(parsed.data.oidc ?? {}),
        clientSecret:
          parsed.data.oidc?.clientSecret !== undefined && parsed.data.oidc.clientSecret !== ''
            ? parsed.data.oidc.clientSecret
            : stored.clientSecret,
      };
      return await testOidcDiscovery(merged);
    },
  );

  app.post(
    '/api/settings/auth/test-ldap',
    { preHandler: requirePermission('canManageSettings') },
    async (request, reply) => {
      const parsed = testLdapSchema.safeParse(request.body ?? {});
      if (!parsed.success) {
        return reply.code(400).send({ error: 'Invalid LDAP settings' });
      }
      const stored = getStoredAuthSettings().ldap;
      const merged = {
        ...stored,
        ...(parsed.data.ldap ?? {}),
        bindPassword:
          parsed.data.ldap?.bindPassword !== undefined && parsed.data.ldap.bindPassword !== ''
            ? parsed.data.ldap.bindPassword
            : stored.bindPassword,
      };
      return await testLdapConnection(merged, {
        username: parsed.data.testUsername,
        password: parsed.data.testPassword,
      });
    },
  );

  // Test JWT generator for Prosody verification
  app.post(
    '/api/settings/test-jwt',
    { preHandler: requirePermission('canModerateRooms') },
    async (request) => {
      const body = (request.body as { roomSlug?: string; isModerator?: boolean }) ?? {};
      const roomSlug = body.roomSlug?.trim() || 'test-room';
      const isModerator = body.isModerator !== false;
      const settings = getStoredSettings();

      const result = await mintJitsiJwt({
        roomSlug,
        userId: request.authUser!.id,
        displayName: request.authUser!.name,
        email: request.authUser!.email,
        isModerator,
        config: DEFAULT_JITSI_CONFIG,
      });

      const directJitsiUrl = `${settings.jitsiProtocol}://${settings.jitsiDomain}/${encodeURIComponent(roomSlug)}${result.token ? `?jwt=${result.token}` : ''}`;

      return {
        jwtEnabled: settings.jwtEnabled,
        alg: settings.jwtAlg,
        token: result.token,
        payload: result.payload,
        directJitsiUrl,
      };
    },
  );

  // Probe configured STUN/TURN servers (TCP/TLS or UDP RFC 5389 STUN Binding Request)
  app.post(
    '/api/settings/test-turn',
    { preHandler: requirePermission('canManageSettings') },
    async (request, reply) => {
      const parsed = testTurnSchema.safeParse(request.body ?? {});
      if (!parsed.success) {
        return reply.code(400).send({ error: 'Invalid TURN/STUN settings' });
      }
      const stored = getStoredSettings();
      return await testTurnConnectivity({
        ...stored,
        turnEnabled: true,
        stunUrls: parsed.data.stunUrls ?? stored.stunUrls,
        turnUrls: parsed.data.turnUrls ?? stored.turnUrls,
      });
    },
  );

  // Proxy-independent health & metrics monitor for core Jitsi modules (Web, Prosody, Jicofo, JVB + optional TURN)
  app.get('/api/settings/modules', { preHandler: requireAuth }, async (request, reply) => {
    const perms = request.authUser?.permissions;
    if (!perms?.canManageSettings && !perms?.canModerateRooms) {
      return reply.code(403).send({ error: 'Insufficient permissions to view module status' });
    }
    const q = request.query as { refresh?: string } | undefined;
    const forceRefresh = q?.refresh === '1' || q?.refresh === 'true';
    return await collectJitsiModulesReport(getStoredSettings(), { forceRefresh });
  });

  // Check reachability of external_api.js on configured self-hosted Jitsi server (tolerates self-signed LAN certs)
  app.get('/api/settings/health-jitsi', { preHandler: requireAuth }, async () => {
    const settings = getStoredSettings();
    const url = `${settings.jitsiProtocol}://${settings.jitsiDomain}/external_api.js`;
    const started = Date.now();
    try {
      const status = await new Promise<number>((resolve, reject) => {
        const mod = settings.jitsiProtocol === 'https' ? https : http;
        const req = mod.request(
          url,
          {
            method: 'HEAD',
            timeout: 3000,
            ...(settings.jitsiProtocol === 'https' ? { rejectUnauthorized: false } : {}),
          },
          (res) => {
            res.resume();
            resolve(res.statusCode ?? 0);
          },
        );
        req.on('timeout', () => {
          req.destroy(new Error('Jitsi connection timeout'));
        });
        req.on('error', reject);
        req.end();
      });
      return {
        reachable: status >= 200 && status < 400,
        status,
        url,
        latencyMs: Date.now() - started,
      };
    } catch (err) {
      return {
        reachable: false,
        status: null,
        url,
        latencyMs: Date.now() - started,
        error: err instanceof Error ? err.message : 'Jitsi server is unreachable',
      };
    }
  });
}
