import type { FastifyInstance } from 'fastify';
import { z } from 'zod';
import { getDb } from '../db/client.js';
import {
  getStoredAuthSettings,
  toPublicAuthProvidersDTO,
} from '../services/auth-settings.service.js';
import {
  ExternalAuthError,
  hashPassword,
  issueWsTicket,
  mapUserRow,
  requireAuth,
  signAppToken,
  verifyPassword,
} from '../services/auth.service.js';
import { authenticateWithLdap } from '../services/ldap.service.js';
import {
  buildOidcAuthorizationUrl,
  exchangeSsoCode,
  handleOidcCallback,
} from '../services/oidc.service.js';
import { createRateLimiter } from '../services/rate-limit.service.js';

const loginLimiter = createRateLimiter({
  windowMs: 5 * 60_000,
  max: 15,
  message: 'Too many sign-in attempts. Please try again in a few minutes.',
});

const loginSchema = z.object({
  email: z.string().trim().min(2, 'Enter username').max(120),
  password: z.string().min(4, 'Enter password'),
});

const changePasswordSchema = z.object({
  currentPassword: z.string().min(4),
  newPassword: z.string().min(6, 'Minimum 6 characters'),
});

const ssoExchangeSchema = z.object({
  code: z.string().min(10).max(200),
});

const updateProfileSchema = z.object({
  name: z.string().trim().min(2, 'Enter display name (at least 2 characters)').max(80),
  avatarUrl: z
    .string()
    .trim()
    .max(500)
    .refine(
      (v) => v === '' || v.startsWith('https://') || v.startsWith('http://') || v.startsWith('/'),
      'Avatar must be a valid http(s):// URL',
    )
    .optional()
    .nullable(),
});

function getRequestOrigin(request: {
  headers: Record<string, unknown>;
  protocol?: string;
}): string | undefined {
  const proto = String(request.headers['x-forwarded-proto'] || request.protocol || 'https')
    .split(',')[0]
    ?.trim();
  const host = String(request.headers['x-forwarded-host'] || request.headers.host || '')
    .split(',')[0]
    ?.trim();
  return host ? `${proto}://${host}` : undefined;
}

export async function authRoutes(app: FastifyInstance): Promise<void> {
  // Public auth provider discovery for LoginPage
  app.get('/api/auth/providers', async () => {
    const authSettings = getStoredAuthSettings();
    return toPublicAuthProvidersDTO(authSettings);
  });

  app.post('/api/auth/login', { preHandler: loginLimiter }, async (request, reply) => {
    const parsed = loginSchema.safeParse(request.body);
    if (!parsed.success) {
      return reply.code(400).send({ error: parsed.error.issues[0]?.message ?? 'Validation error' });
    }

    const authSettings = getStoredAuthSettings();
    const loginInput = parsed.data.email.trim();
    const db = getDb();
    const row = db
      .prepare('SELECT * FROM users WHERE email = ? COLLATE NOCASE')
      .get(loginInput) as Record<string, unknown> | undefined;

    const isLocalRow = Boolean(row && String(row.auth_source ?? 'LOCAL') === 'LOCAL');
    const allowLocalForRow =
      isLocalRow && (authSettings.localLoginEnabled || String(row?.role) === 'ADMIN');

    // 1. Try local authentication first when account is local (admins always keep break-glass access)
    if (row && allowLocalForRow && verifyPassword(parsed.data.password, String(row.password_hash))) {
      if (Number(row.is_active) !== 1) {
        return reply.code(403).send({ error: 'Account is deactivated by administrator' });
      }
      const now = new Date().toISOString();
      db.prepare('UPDATE users SET last_login_at = ? WHERE id = ?').run(now, String(row.id));
      row.last_login_at = now;

      const user = mapUserRow(row);
      const token = await signAppToken(user);
      return { token, user };
    }

    // 2. Fallback to LDAP / Active Directory when enabled
    if (authSettings.ldap.enabled && authSettings.ldap.url.trim()) {
      try {
        const ldapUser = await authenticateWithLdap(
          loginInput,
          parsed.data.password,
          authSettings.ldap,
        );
        const token = await signAppToken(ldapUser);
        return { token, user: ldapUser };
      } catch (err) {
        if (err instanceof ExternalAuthError) {
          return reply.code(err.statusCode).send({ error: err.message });
        }
        return reply.code(502).send({ error: 'LDAP server temporarily unavailable' });
      }
    }

    if (!authSettings.localLoginEnabled && !authSettings.ldap.enabled) {
      return reply.code(403).send({ error: 'Password login is disabled. Please use SSO.' });
    }

    return reply.code(401).send({ error: 'Invalid username or password' });
  });

  // Start OIDC / SSO authorization flow
  app.get('/api/auth/sso/login', async (request, reply) => {
    const query = (request.query as { redirect?: string } | undefined) ?? {};
    try {
      const authUrl = await buildOidcAuthorizationUrl(query.redirect, getRequestOrigin(request));
      return reply.redirect(authUrl);
    } catch (err) {
      const msg = err instanceof Error ? err.message : 'Failed to start SSO login';
      return reply.redirect(`/login?sso_error=${encodeURIComponent(msg)}`);
    }
  });

  // OIDC / SSO callback endpoint
  app.get('/api/auth/sso/callback', async (request, reply) => {
    const query =
      (request.query as {
        code?: string;
        state?: string;
        error?: string;
        error_description?: string;
      }) ?? {};
    try {
      const { exchangeCode, redirect } = await handleOidcCallback({
        code: query.code,
        state: query.state,
        error: query.error,
        errorDescription: query.error_description,
        fallbackOrigin: getRequestOrigin(request),
      });
      const qs = new URLSearchParams({ sso_code: exchangeCode });
      if (redirect && redirect !== '/') {
        qs.set('redirect', redirect);
      }
      return reply.redirect(`/login?${qs.toString()}`);
    } catch (err) {
      const msg = err instanceof Error ? err.message : 'SSO authentication error';
      return reply.redirect(`/login?sso_error=${encodeURIComponent(msg)}`);
    }
  });

  // Exchange one-time SSO code for app JWT (keeps JWT out of URLs & browser history)
  app.post('/api/auth/sso/exchange', { preHandler: loginLimiter }, async (request, reply) => {
    const parsed = ssoExchangeSchema.safeParse(request.body);
    if (!parsed.success) {
      return reply.code(400).send({ error: 'Invalid SSO code' });
    }
    try {
      return await exchangeSsoCode(parsed.data.code);
    } catch (err) {
      if (err instanceof ExternalAuthError) {
        return reply.code(err.statusCode).send({ error: err.message });
      }
      return reply.code(401).send({ error: 'Failed to complete SSO sign-in' });
    }
  });

  app.get('/api/auth/me', { preHandler: requireAuth }, async (request) => {
    return { user: request.authUser };
  });

  // Mint a single-use 30s WebSocket handshake ticket (prevents JWT in WS query URLs & logs)
  app.post('/api/auth/ws-ticket', { preHandler: requireAuth }, async (request) => {
    return { ticket: issueWsTicket(request.authUser!.id) };
  });

  app.patch('/api/auth/profile', { preHandler: requireAuth }, async (request, reply) => {
    const parsed = updateProfileSchema.safeParse(request.body);
    if (!parsed.success) {
      return reply.code(400).send({ error: parsed.error.issues[0]?.message ?? 'Validation error' });
    }

    const db = getDb();
    const now = new Date().toISOString();
    const currentAvatar = request.authUser!.avatarUrl;
    const nextAvatar =
      parsed.data.avatarUrl !== undefined ? parsed.data.avatarUrl?.trim() || null : currentAvatar;

    db.prepare('UPDATE users SET name = ?, avatar_url = ?, updated_at = ? WHERE id = ?').run(
      parsed.data.name,
      nextAvatar,
      now,
      request.authUser!.id,
    );

    const updatedRow = db
      .prepare('SELECT * FROM users WHERE id = ?')
      .get(request.authUser!.id) as Record<string, unknown>;
    const user = mapUserRow(updatedRow);
    const token = await signAppToken(user);

    return { user, token };
  });

  app.post('/api/auth/change-password', { preHandler: requireAuth }, async (request, reply) => {
    if (request.authUser!.authSource !== 'LOCAL') {
      return reply.code(400).send({
        error: 'Password for this account is managed by an external provider (LDAP / SSO)',
      });
    }

    const parsed = changePasswordSchema.safeParse(request.body);
    if (!parsed.success) {
      return reply.code(400).send({ error: parsed.error.issues[0]?.message ?? 'Validation error' });
    }

    const db = getDb();
    const row = db
      .prepare('SELECT password_hash FROM users WHERE id = ?')
      .get(request.authUser!.id) as { password_hash: string } | undefined;

    if (!row || !verifyPassword(parsed.data.currentPassword, row.password_hash)) {
      return reply.code(400).send({ error: 'Current password is incorrect' });
    }

    if (parsed.data.newPassword === parsed.data.currentPassword) {
      return reply.code(400).send({ error: 'New password must differ from the current password' });
    }

    db.prepare(
      'UPDATE users SET password_hash = ?, token_version = token_version + 1, updated_at = ? WHERE id = ?',
    ).run(hashPassword(parsed.data.newPassword), new Date().toISOString(), request.authUser!.id);

    // Issue fresh token for the current session while immediately revoking all older sessions
    const freshToken = await signAppToken(request.authUser!);
    return { ok: true, token: freshToken };
  });
}
