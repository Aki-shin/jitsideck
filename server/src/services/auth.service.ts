import crypto from 'node:crypto';
import { SignJWT, jwtVerify } from 'jose';
import { nanoid } from 'nanoid';
import type { FastifyReply, FastifyRequest } from 'fastify';
import type {
  GroupRoleMapping,
  RolePermissions,
  UserAuthSource,
  UserDTO,
  UserRole,
} from '@jitsideck/shared';
import { env } from '../config/env.js';
import { getDb } from '../db/client.js';
import { getPermissionsForRole, getRoleById, roleExists } from './roles.service.js';

export interface AuthTokenPayload {
  sub: string;
  email: string;
  role: UserRole;
  name: string;
  tv?: number;
}

declare module 'fastify' {
  interface FastifyRequest {
    authUser?: UserDTO;
  }
}

export function hashPassword(password: string): string {
  const salt = crypto.randomBytes(16).toString('hex');
  const derived = crypto.scryptSync(password, salt, 64).toString('hex');
  return `${salt}:${derived}`;
}

export function verifyPassword(password: string, storedHash: string): boolean {
  const [salt, keyHex] = storedHash.split(':');
  if (!salt || !keyHex) return false;
  const derived = crypto.scryptSync(password, salt, 64);
  const storedBuf = Buffer.from(keyHex, 'hex');
  if (derived.length !== storedBuf.length) return false;
  return crypto.timingSafeEqual(derived, storedBuf);
}

const textEncoder = new TextEncoder();
let cachedSecretStr = '';
let cachedSecretKey: Uint8Array | null = null;

function getJwtSecretKey(): Uint8Array {
  if (!cachedSecretKey || cachedSecretStr !== env.appJwtSecret) {
    cachedSecretStr = env.appJwtSecret;
    cachedSecretKey = textEncoder.encode(env.appJwtSecret);
  }
  return cachedSecretKey;
}

export function getUserTokenVersion(userId: string): number {
  const db = getDb();
  const row = db
    .prepare('SELECT token_version FROM users WHERE id = ?')
    .get(userId) as { token_version?: number } | undefined;
  return Number(row?.token_version ?? 1);
}

export async function signAppToken(user: UserDTO): Promise<string> {
  const secret = getJwtSecretKey();
  const tv = getUserTokenVersion(user.id);
  return new SignJWT({
    email: user.email,
    role: user.role,
    name: user.name,
    tv,
  })
    .setProtectedHeader({ alg: 'HS256', typ: 'JWT' })
    .setSubject(user.id)
    .setIssuer('jitsideck-api')
    .setIssuedAt()
    .setExpirationTime('24h')
    .sign(secret);
}

export async function verifyAppToken(token: string): Promise<AuthTokenPayload | null> {
  try {
    const secret = getJwtSecretKey();
    const { payload } = await jwtVerify(token, secret, { issuer: 'jitsideck-api' });
    if (!payload.sub || typeof payload.email !== 'string' || typeof payload.role !== 'string') {
      return null;
    }
    return {
      sub: payload.sub,
      email: payload.email,
      role: payload.role as UserRole,
      name: typeof payload.name === 'string' ? payload.name : payload.email,
      ...(typeof payload.tv === 'number' ? { tv: payload.tv } : {}),
    };
  } catch {
    return null;
  }
}

export async function authenticateTokenString(token: string): Promise<UserDTO | null> {
  const payload = await verifyAppToken(token);
  if (!payload) return null;
  const db = getDb();
  const row = db
    .prepare('SELECT * FROM users WHERE id = ?')
    .get(payload.sub) as Record<string, unknown> | undefined;
  if (!row || Number(row.is_active) !== 1) return null;

  const currentTv = Number(row.token_version ?? 1);
  // Reject tokens issued prior to a password change or admin revocation
  if (payload.tv !== undefined ? payload.tv !== currentTv : currentTv > 1) {
    return null;
  }
  return mapUserRow(row);
}

// Short-lived single-use tickets for WebSocket handshake (keeps long-lived JWT out of URLs & logs)
const WS_TICKET_TTL_MS = 30_000;
const wsTickets = new Map<string, { userId: string; createdAt: number }>();

export function issueWsTicket(userId: string): string {
  const now = Date.now();
  for (const [k, v] of wsTickets.entries()) {
    if (now - v.createdAt > WS_TICKET_TTL_MS) wsTickets.delete(k);
  }
  if (wsTickets.size > 1000) {
    const oldest = wsTickets.keys().next().value;
    if (oldest) wsTickets.delete(oldest);
  }
  const ticket = crypto.randomBytes(24).toString('base64url');
  wsTickets.set(ticket, { userId, createdAt: now });
  return ticket;
}

export function consumeWsTicket(ticket: string): UserDTO | null {
  const entry = wsTickets.get(ticket);
  wsTickets.delete(ticket);
  if (!entry || Date.now() - entry.createdAt > WS_TICKET_TTL_MS) {
    return null;
  }
  const user = findUserById(entry.userId);
  if (!user || !user.isActive) return null;
  return user;
}

export function mapUserRow(row: Record<string, unknown>): UserDTO {
  const rawSource = String(row.auth_source ?? 'LOCAL').toUpperCase();
  const authSource: UserAuthSource =
    rawSource === 'LDAP' || rawSource === 'OIDC' ? rawSource : 'LOCAL';
  const roleId = String(row.role || 'MEMBER');
  const roleDef = getRoleById(roleId);
  const permissions = roleDef ? roleDef.permissions : getPermissionsForRole(roleId);
  return {
    id: String(row.id),
    email: String(row.email),
    name: String(row.name),
    role: roleId,
    roleName: roleDef?.name ?? roleId,
    roleColor: roleDef?.color ?? 'slate',
    permissions,
    authSource,
    avatarUrl: row.avatar_url ? String(row.avatar_url) : null,
    department: row.department ? String(row.department) : null,
    isActive: Number(row.is_active) === 1,
    lastLoginAt: row.last_login_at ? String(row.last_login_at) : null,
    createdAt: String(row.created_at),
    updatedAt: String(row.updated_at),
  };
}

export class ExternalAuthError extends Error {
  statusCode: number;
  constructor(message: string, statusCode = 401) {
    super(message);
    this.statusCode = statusCode;
  }
}

function parseGroupTargets(raw: string): string[] {
  return raw
    .split(/[\n,;]+/)
    .map((s) => s.trim().toLowerCase())
    .filter(Boolean);
}

/** Extracts CN from an LDAP DN like `CN=jitsi-admins,OU=Groups,DC=corp,DC=local` while also keeping full lowercased value. */
export function normalizeGroupIdentifiers(groupValue: string): string[] {
  const trimmed = groupValue.trim();
  if (!trimmed) return [];
  const lower = trimmed.toLowerCase();
  const out = [lower];
  const cnMatch = trimmed.match(/(?:^|,)\s*cn=([^,]+)/i);
  if (cnMatch?.[1]) {
    const cn = cnMatch[1].trim().toLowerCase();
    if (cn && cn !== lower) out.push(cn);
  }
  return out;
}

export function groupMatchesAnyTarget(userGroups: string[], targetListRaw: string): boolean {
  const targets = parseGroupTargets(targetListRaw);
  if (targets.length === 0) return false;
  const normalizedUserTokens = new Set<string>();
  for (const g of userGroups) {
    for (const token of normalizeGroupIdentifiers(g)) {
      normalizedUserTokens.add(token);
    }
  }
  return targets.some((t) => normalizedUserTokens.has(t));
}

export function resolveExternalUserRole(
  userGroups: string[],
  opts: {
    groupRoleMappings?: GroupRoleMapping[];
    adminGroup?: string;
    moderatorGroup?: string;
    requiredGroup: string;
    defaultRole: UserRole;
  },
): UserRole {
  // 1. Evaluate custom priority-ordered group -> role rules (first match wins)
  if (Array.isArray(opts.groupRoleMappings)) {
    for (const rule of opts.groupRoleMappings) {
      const grp = rule.group?.trim();
      const roleId = rule.roleId?.trim();
      if (!grp || !roleId) continue;
      if (groupMatchesAnyTarget(userGroups, grp) && roleExists(roleId)) {
        return roleId;
      }
    }
  }

  // 2. Backwards-compatible legacy admin/moderator group fields
  if (opts.adminGroup && groupMatchesAnyTarget(userGroups, opts.adminGroup)) {
    return 'ADMIN';
  }
  if (opts.moderatorGroup && groupMatchesAnyTarget(userGroups, opts.moderatorGroup)) {
    return 'MODERATOR';
  }

  // 3. Optional access-gating required group
  if (opts.requiredGroup.trim() && !groupMatchesAnyTarget(userGroups, opts.requiredGroup)) {
    throw new ExternalAuthError(
      'Access denied: user does not belong to the required group',
      403,
    );
  }

  return roleExists(opts.defaultRole) ? opts.defaultRole : 'MEMBER';
}

export interface UpsertExternalUserInput {
  authSource: 'LDAP' | 'OIDC';
  externalId: string;
  login: string;
  displayName: string;
  role: UserRole;
  avatarUrl?: string | null;
  autoCreateUsers: boolean;
  syncRoleOnLogin: boolean;
}

export function upsertExternalUser(input: UpsertExternalUserInput): UserDTO {
  const db = getDb();
  const normalizedLogin = input.login.trim().toLowerCase();
  const displayName = (input.displayName || normalizedLogin).trim().slice(0, 120);
  const now = new Date().toISOString();

  let row = input.externalId
    ? (db
        .prepare('SELECT * FROM users WHERE auth_source = ? AND external_id = ?')
        .get(input.authSource, input.externalId) as Record<string, unknown> | undefined)
    : undefined;

  if (!row) {
    row = db
      .prepare('SELECT * FROM users WHERE email = ? COLLATE NOCASE')
      .get(normalizedLogin) as Record<string, unknown> | undefined;
  }

  if (row) {
    if (Number(row.is_active) !== 1) {
      throw new ExternalAuthError('Account is deactivated by administrator', 403);
    }
    const existingSource = String(row.auth_source ?? 'LOCAL');
    const existingRole = String(row.role) as UserRole;
    // Never automatically demote a local break-glass ADMIN
    const nextRole =
      input.syncRoleOnLogin && !(existingSource === 'LOCAL' && existingRole === 'ADMIN')
        ? input.role
        : existingRole;
    const nextExternalId = row.external_id ? String(row.external_id) : input.externalId || null;
    const nextAvatar = input.avatarUrl !== undefined ? input.avatarUrl : (row.avatar_url as string | null);

    db.prepare(`
      UPDATE users
      SET name = ?,
          role = ?,
          external_id = ?,
          avatar_url = ?,
          last_login_at = ?,
          updated_at = ?
      WHERE id = ?
    `).run(displayName, nextRole, nextExternalId, nextAvatar, now, now, String(row.id));

    const updated = db
      .prepare('SELECT * FROM users WHERE id = ?')
      .get(String(row.id)) as Record<string, unknown>;
    return mapUserRow(updated);
  }

  if (!input.autoCreateUsers) {
    throw new ExternalAuthError(
      'Account not found in panel. Please contact an administrator.',
      403,
    );
  }

  const id = `usr_${nanoid(10)}`;
  // Non-scrypt sentinel hash so external accounts cannot authenticate with empty/guessed local passwords
  const externalHash = `!external:${input.authSource}:${crypto.randomBytes(24).toString('hex')}`;
  db.prepare(`
    INSERT INTO users
      (id, email, password_hash, name, role, auth_source, external_id, avatar_url, department, is_active, last_login_at, created_at, updated_at)
    VALUES (?, ?, ?, ?, ?, ?, ?, ?, NULL, 1, ?, ?, ?)
  `).run(
    id,
    normalizedLogin,
    externalHash,
    displayName,
    input.role,
    input.authSource,
    input.externalId || null,
    input.avatarUrl ?? null,
    now,
    now,
    now,
  );

  const created = db.prepare('SELECT * FROM users WHERE id = ?').get(id) as Record<string, unknown>;
  return mapUserRow(created);
}

export function findUserById(userId: string): UserDTO | null {
  const db = getDb();
  const row = db
    .prepare('SELECT * FROM users WHERE id = ?')
    .get(userId) as Record<string, unknown> | undefined;
  return row ? mapUserRow(row) : null;
}

export function extractBearerToken(request: FastifyRequest): string | null {
  const authHeader = request.headers.authorization;
  if (authHeader && authHeader.startsWith('Bearer ')) {
    return authHeader.slice(7).trim();
  }
  const query = request.query as Record<string, unknown> | undefined;
  if (query && typeof query.token === 'string' && query.token.length > 10) {
    return query.token;
  }
  return null;
}

export async function requireAuth(request: FastifyRequest, reply: FastifyReply): Promise<void> {
  const token = extractBearerToken(request);
  if (!token) {
    reply.code(401).send({ error: 'Authentication required' });
    return;
  }
  const user = await authenticateTokenString(token);
  if (!user) {
    reply.code(401).send({ error: 'Session expired or revoked' });
    return;
  }
  request.authUser = user;
}

export function requireRoles(roles: UserRole[]) {
  return async (request: FastifyRequest, reply: FastifyReply): Promise<void> => {
    await requireAuth(request, reply);
    if (reply.sent) return;
    if (!request.authUser || !roles.includes(request.authUser.role)) {
      reply.code(403).send({ error: 'Insufficient permissions' });
    }
  };
}

export function requirePermission(permission: keyof RolePermissions) {
  return async (request: FastifyRequest, reply: FastifyReply): Promise<void> => {
    await requireAuth(request, reply);
    if (reply.sent) return;
    const perms = request.authUser?.permissions;
    if (!perms || !perms[permission]) {
      reply.code(403).send({ error: 'Insufficient permissions' });
    }
  };
}
