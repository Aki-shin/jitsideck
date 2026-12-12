import crypto from 'node:crypto';
import { createRemoteJWKSet, jwtVerify } from 'jose';
import type { UserDTO } from '@jitsideck/shared';
import {
  getOidcCallbackUrl,
  getStoredAuthSettings,
  type StoredOidcSettings,
} from './auth-settings.service.js';
import {
  ExternalAuthError,
  findUserById,
  resolveExternalUserRole,
  signAppToken,
  upsertExternalUser,
} from './auth.service.js';

interface OidcDiscoveryDoc {
  issuer: string;
  authorization_endpoint: string;
  token_endpoint: string;
  userinfo_endpoint?: string;
  jwks_uri: string;
  end_session_endpoint?: string;
}

interface PendingStateEntry {
  codeVerifier: string;
  nonce: string;
  redirect: string;
  createdAt: number;
}

interface PendingExchangeEntry {
  userId: string;
  createdAt: number;
}

const STATE_TTL_MS = 5 * 60_000;
const EXCHANGE_TTL_MS = 60_000;
const DISCOVERY_TTL_MS = 5 * 60_000;

const pendingStates = new Map<string, PendingStateEntry>();
const pendingExchanges = new Map<string, PendingExchangeEntry>();

let discoveryCache: {
  issuerUrl: string;
  fetchedAt: number;
  doc: OidcDiscoveryDoc;
  jwks: ReturnType<typeof createRemoteJWKSet>;
} | null = null;

export function clearOidcDiscoveryCache(): void {
  discoveryCache = null;
}

function pruneExpiredMaps(): void {
  const now = Date.now();
  for (const [k, v] of pendingStates.entries()) {
    if (now - v.createdAt > STATE_TTL_MS) pendingStates.delete(k);
  }
  for (const [k, v] of pendingExchanges.entries()) {
    if (now - v.createdAt > EXCHANGE_TTL_MS) pendingExchanges.delete(k);
  }
  // Hard cap to prevent unbounded memory usage
  if (pendingStates.size > 500) {
    const oldest = pendingStates.keys().next().value;
    if (oldest) pendingStates.delete(oldest);
  }
  if (pendingExchanges.size > 500) {
    const oldest = pendingExchanges.keys().next().value;
    if (oldest) pendingExchanges.delete(oldest);
  }
}

function toBase64Url(buf: Buffer): string {
  return buf.toString('base64').replace(/\+/g, '-').replace(/\//g, '_').replace(/=+$/, '');
}

export function sanitizeRedirectPath(raw?: string): string {
  if (!raw || !raw.startsWith('/') || raw.startsWith('//') || raw.startsWith('/\\')) {
    return '/';
  }
  return raw;
}

async function fetchDiscovery(issuerUrlRaw: string): Promise<{
  doc: OidcDiscoveryDoc;
  jwks: ReturnType<typeof createRemoteJWKSet>;
}> {
  const normalized = issuerUrlRaw.trim().replace(/\/+$/, '');
  if (!normalized) {
    throw new ExternalAuthError('OIDC Issuer URL is not configured', 400);
  }

  if (
    discoveryCache &&
    discoveryCache.issuerUrl === normalized &&
    Date.now() - discoveryCache.fetchedAt < DISCOVERY_TTL_MS
  ) {
    return { doc: discoveryCache.doc, jwks: discoveryCache.jwks };
  }

  const discoveryUrl = normalized.endsWith('/.well-known/openid-configuration')
    ? normalized
    : `${normalized}/.well-known/openid-configuration`;

  const res = await fetch(discoveryUrl, {
    headers: { Accept: 'application/json' },
    signal: AbortSignal.timeout(6000),
  });
  if (!res.ok) {
    throw new ExternalAuthError(
      `OIDC Discovery unavailable (${res.status}) at ${discoveryUrl}`,
      502,
    );
  }

  const doc = (await res.json()) as Partial<OidcDiscoveryDoc>;
  if (!doc.issuer || !doc.authorization_endpoint || !doc.token_endpoint || !doc.jwks_uri) {
    throw new ExternalAuthError(
      'Invalid OpenID Configuration document (missing required endpoints)',
      502,
    );
  }

  const fullDoc = doc as OidcDiscoveryDoc;
  const jwks = createRemoteJWKSet(new URL(fullDoc.jwks_uri));
  discoveryCache = {
    issuerUrl: normalized,
    fetchedAt: Date.now(),
    doc: fullDoc,
    jwks,
  };
  return { doc: fullDoc, jwks };
}

/** Reads nested claim values via dot-path, e.g. `groups` or `realm_access.roles`. */
export function getNestedClaim(obj: Record<string, unknown>, pathExpr: string): unknown {
  const trimmed = pathExpr.trim();
  if (!trimmed) return undefined;
  if (trimmed in obj) return obj[trimmed];
  const parts = trimmed.split('.').filter(Boolean);
  let cur: unknown = obj;
  for (const part of parts) {
    if (cur && typeof cur === 'object' && part in (cur as Record<string, unknown>)) {
      cur = (cur as Record<string, unknown>)[part];
    } else {
      return undefined;
    }
  }
  return cur;
}

function extractGroupsFromClaims(claims: Record<string, unknown>, groupsClaim: string): string[] {
  const raw = getNestedClaim(claims, groupsClaim);
  if (Array.isArray(raw)) {
    return raw.map((item) => String(item).trim()).filter(Boolean);
  }
  if (typeof raw === 'string' && raw.trim()) {
    return raw
      .split(/[\s,;]+/)
      .map((s) => s.trim())
      .filter(Boolean);
  }
  return [];
}

export async function buildOidcAuthorizationUrl(
  redirect?: string,
  fallbackOrigin?: string,
): Promise<string> {
  const authSettings = getStoredAuthSettings();
  const oidc = authSettings.oidc;
  if (!oidc.enabled || !oidc.issuerUrl.trim() || !oidc.clientId.trim()) {
    throw new ExternalAuthError('SSO (OIDC) is disabled or not configured', 400);
  }

  const { doc } = await fetchDiscovery(oidc.issuerUrl);
  pruneExpiredMaps();

  const state = toBase64Url(crypto.randomBytes(24));
  const nonce = toBase64Url(crypto.randomBytes(24));
  const codeVerifier = toBase64Url(crypto.randomBytes(32));
  const codeChallenge = toBase64Url(crypto.createHash('sha256').update(codeVerifier).digest());

  pendingStates.set(state, {
    codeVerifier,
    nonce,
    redirect: sanitizeRedirectPath(redirect),
    createdAt: Date.now(),
  });

  const callbackUrl = getOidcCallbackUrl(fallbackOrigin);
  const authUrl = new URL(doc.authorization_endpoint);
  authUrl.searchParams.set('response_type', 'code');
  authUrl.searchParams.set('client_id', oidc.clientId.trim());
  authUrl.searchParams.set('redirect_uri', callbackUrl);
  authUrl.searchParams.set('scope', oidc.scopes.trim() || 'openid profile email');
  authUrl.searchParams.set('state', state);
  authUrl.searchParams.set('nonce', nonce);
  authUrl.searchParams.set('code_challenge', codeChallenge);
  authUrl.searchParams.set('code_challenge_method', 'S256');

  return authUrl.toString();
}

export async function handleOidcCallback(params: {
  code?: string;
  state?: string;
  error?: string;
  errorDescription?: string;
  fallbackOrigin?: string;
}): Promise<{ exchangeCode: string; redirect: string }> {
  pruneExpiredMaps();

  if (params.error) {
    throw new ExternalAuthError(
      params.errorDescription || `SSO provider returned error: ${params.error}`,
      401,
    );
  }

  if (!params.code || !params.state) {
    throw new ExternalAuthError('Missing SSO authorization parameters (code / state)', 400);
  }

  const pending = pendingStates.get(params.state);
  pendingStates.delete(params.state);
  if (!pending || Date.now() - pending.createdAt > STATE_TTL_MS) {
    throw new ExternalAuthError('SSO login session expired. Please try signing in again.', 400);
  }

  const authSettings = getStoredAuthSettings();
  const oidc = authSettings.oidc;
  if (!oidc.enabled || !oidc.issuerUrl.trim() || !oidc.clientId.trim()) {
    throw new ExternalAuthError('SSO (OIDC) is disabled', 400);
  }

  const { doc, jwks } = await fetchDiscovery(oidc.issuerUrl);
  const callbackUrl = getOidcCallbackUrl(fallbackOriginOrDefault(params.fallbackOrigin));

  const body = new URLSearchParams({
    grant_type: 'authorization_code',
    code: params.code,
    redirect_uri: callbackUrl,
    client_id: oidc.clientId.trim(),
    code_verifier: pending.codeVerifier,
  });
  if (oidc.clientSecret) {
    body.set('client_secret', oidc.clientSecret);
  }

  const tokenRes = await fetch(doc.token_endpoint, {
    method: 'POST',
    headers: {
      'Content-Type': 'application/x-www-form-urlencoded',
      Accept: 'application/json',
    },
    body: body.toString(),
    signal: AbortSignal.timeout(8000),
  });

  if (!tokenRes.ok) {
    const errText = await tokenRes.text().catch(() => '');
    throw new ExternalAuthError(
      `SSO token exchange failed (${tokenRes.status})${errText ? `: ${errText.slice(0, 160)}` : ''}`,
      502,
    );
  }

  const tokenData = (await tokenRes.json()) as {
    id_token?: string;
    access_token?: string;
  };

  let mergedClaims: Record<string, unknown> = {};

  if (tokenData.id_token) {
    try {
      const verified = await jwtVerify(tokenData.id_token, jwks, {
        issuer: doc.issuer,
        audience: oidc.clientId.trim(),
      });
      if (verified.payload.nonce && verified.payload.nonce !== pending.nonce) {
        throw new ExternalAuthError('Invalid SSO token nonce', 401);
      }
      mergedClaims = { ...(verified.payload as Record<string, unknown>) };
    } catch (err) {
      if (err instanceof ExternalAuthError) throw err;
      throw new ExternalAuthError(
        `Failed to verify SSO ID token signature: ${err instanceof Error ? err.message : 'JWT invalid'}`,
        401,
      );
    }
  }

  // Enrich with userinfo endpoint if available (some IdPs only include groups/name there)
  if (doc.userinfo_endpoint && tokenData.access_token) {
    try {
      const uiRes = await fetch(doc.userinfo_endpoint, {
        headers: {
          Authorization: `Bearer ${tokenData.access_token}`,
          Accept: 'application/json',
        },
        signal: AbortSignal.timeout(6000),
      });
      if (uiRes.ok) {
        const uiJson = (await uiRes.json()) as Record<string, unknown>;
        mergedClaims = { ...uiJson, ...mergedClaims };
        // Prefer non-empty groups from userinfo if missing in id_token
        if (
          extractGroupsFromClaims(mergedClaims, oidc.groupsClaim).length === 0 &&
          extractGroupsFromClaims(uiJson, oidc.groupsClaim).length > 0
        ) {
          mergedClaims[oidc.groupsClaim] = getNestedClaim(uiJson, oidc.groupsClaim);
        }
      }
    } catch {
      // Non-fatal if id_token already verified
    }
  }

  const sub = typeof mergedClaims.sub === 'string' ? mergedClaims.sub : '';
  if (!sub) {
    throw new ExternalAuthError('SSO provider did not return a user identifier (sub)', 502);
  }

  const rawLogin =
    getNestedClaim(mergedClaims, oidc.usernameClaim) ??
    mergedClaims.preferred_username ??
    mergedClaims.email ??
    sub;
  const login = String(rawLogin).trim().toLowerCase();

  const rawName =
    getNestedClaim(mergedClaims, oidc.nameClaim) ??
    mergedClaims.name ??
    [mergedClaims.given_name, mergedClaims.family_name].filter(Boolean).join(' ') ??
    login;
  const displayName = String(rawName || login).trim();
  const avatarUrl = typeof mergedClaims.picture === 'string' ? mergedClaims.picture : null;

  const groups = extractGroupsFromClaims(mergedClaims, oidc.groupsClaim);
  const resolvedRole = resolveExternalUserRole(groups, {
    groupRoleMappings: oidc.groupRoleMappings,
    adminGroup: oidc.adminGroup,
    moderatorGroup: oidc.moderatorGroup,
    requiredGroup: oidc.requiredGroup,
    defaultRole: oidc.defaultRole,
  });

  const user = upsertExternalUser({
    authSource: 'OIDC',
    externalId: sub,
    login,
    displayName,
    role: resolvedRole,
    avatarUrl,
    autoCreateUsers: oidc.autoCreateUsers,
    syncRoleOnLogin: oidc.syncRoleOnLogin,
  });

  const exchangeCode = toBase64Url(crypto.randomBytes(24));
  pendingExchanges.set(exchangeCode, {
    userId: user.id,
    createdAt: Date.now(),
  });

  return {
    exchangeCode,
    redirect: pending.redirect,
  };
}

function fallbackOriginOrDefault(origin?: string): string | undefined {
  return origin;
}

export async function exchangeSsoCode(
  code: string,
): Promise<{ token: string; user: UserDTO }> {
  pruneExpiredMaps();
  const entry = pendingExchanges.get(code);
  pendingExchanges.delete(code);
  if (!entry || Date.now() - entry.createdAt > EXCHANGE_TTL_MS) {
    throw new ExternalAuthError('One-time SSO code is invalid or expired', 401);
  }

  const user = findUserById(entry.userId);
  if (!user || !user.isActive) {
    throw new ExternalAuthError('Account is inactive or not found', 403);
  }

  const token = await signAppToken(user);
  return { token, user };
}

export interface OidcTestResult {
  ok: boolean;
  latencyMs: number;
  message: string;
  issuer?: string;
  authorizationEndpoint?: string;
  tokenEndpoint?: string;
  jwksKeysCount?: number;
}

export async function testOidcDiscovery(settings: StoredOidcSettings): Promise<OidcTestResult> {
  const started = Date.now();
  if (!settings.issuerUrl.trim()) {
    return {
      ok: false,
      latencyMs: Date.now() - started,
      message: 'Enter an Issuer URL (e.g. https://auth.example.com/realms/main)',
    };
  }
  try {
    clearOidcDiscoveryCache();
    const { doc } = await fetchDiscovery(settings.issuerUrl);
    const jwksRes = await fetch(doc.jwks_uri, {
      headers: { Accept: 'application/json' },
      signal: AbortSignal.timeout(6000),
    });
    if (!jwksRes.ok) {
      return {
        ok: false,
        latencyMs: Date.now() - started,
        message: `Discovery fetched, but JWKS is unreachable (${jwksRes.status})`,
        issuer: doc.issuer,
      };
    }
    const jwksJson = (await jwksRes.json()) as { keys?: unknown[] };
    const keysCount = Array.isArray(jwksJson.keys) ? jwksJson.keys.length : 0;
    return {
      ok: true,
      latencyMs: Date.now() - started,
      message: `OIDC Discovery and JWKS verified (keys: ${keysCount})`,
      issuer: doc.issuer,
      authorizationEndpoint: doc.authorization_endpoint,
      tokenEndpoint: doc.token_endpoint,
      jwksKeysCount: keysCount,
    };
  } catch (err) {
    return {
      ok: false,
      latencyMs: Date.now() - started,
      message: err instanceof Error ? err.message : 'Failed to connect to OIDC provider',
    };
  }
}
