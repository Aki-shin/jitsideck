import { nanoid } from 'nanoid';
import {
  DEFAULT_MEMBER_PERMISSIONS,
  ROLE_PERMISSIONS,
  slugifyRoomName,
  type RoleColor,
  type RoleDTO,
  type RolePermissions,
} from '@jitsideck/shared';
import { getDb } from '../db/client.js';

const VALID_COLORS: RoleColor[] = ['indigo', 'cyan', 'emerald', 'amber', 'rose', 'slate'];

let cachedDb: ReturnType<typeof getDb> | null = null;
let cachedRolesMap: Map<string, RoleDTO> | null = null;

export function clearRolesCache(): void {
  cachedDb = null;
  cachedRolesMap = null;
}

function normalizePermissions(raw: unknown): RolePermissions {
  const obj = raw && typeof raw === 'object' ? (raw as Record<string, unknown>) : {};
  return {
    canCreateRooms: Boolean(obj.canCreateRooms),
    canModerateRooms: Boolean(obj.canModerateRooms),
    canDeleteAnyRoom: Boolean(obj.canDeleteAnyRoom),
    canCreateModeratorInvites: Boolean(obj.canCreateModeratorInvites),
    canManageUsers: Boolean(obj.canManageUsers),
    canManageRoles: Boolean(obj.canManageRoles),
    canManageSettings: Boolean(obj.canManageSettings),
  };
}

function normalizeColor(raw: unknown): RoleColor {
  const str = String(raw || 'slate') as RoleColor;
  return VALID_COLORS.includes(str) ? str : 'slate';
}

function mapRoleRow(row: Record<string, unknown>): RoleDTO {
  let perms: RolePermissions = { ...DEFAULT_MEMBER_PERMISSIONS };
  try {
    perms = normalizePermissions(JSON.parse(String(row.permissions_json || '{}')));
  } catch {
    // keep default
  }
  return {
    id: String(row.id),
    name: String(row.name),
    description: String(row.description ?? ''),
    color: normalizeColor(row.color),
    isSystem: Number(row.is_system) === 1,
    permissions: perms,
    ...(row.users_count !== undefined ? { usersCount: Number(row.users_count) } : {}),
    createdAt: String(row.created_at),
    updatedAt: String(row.updated_at),
  };
}

export function ensureSystemRoles(): void {
  const db = getDb();
  const now = new Date().toISOString();
  const insert = db.prepare(`
    INSERT OR IGNORE INTO roles
      (id, name, description, color, is_system, permissions_json, created_at, updated_at)
    VALUES (?, ?, ?, ?, 1, ?, ?, ?)
  `);

  insert.run(
    'ADMIN',
    'Administrator',
    'Full access to server, users, roles, SSO/LDAP, and all rooms',
    'indigo',
    JSON.stringify(ROLE_PERMISSIONS.ADMIN),
    now,
    now,
  );
  insert.run(
    'MODERATOR',
    'Moderator',
    'Create rooms, moderate calls, and generate invite links',
    'cyan',
    JSON.stringify(ROLE_PERMISSIONS.MODERATOR),
    now,
    now,
  );
  insert.run(
    'MEMBER',
    'Member',
    'Join accessible rooms without admin or moderator privileges',
    'slate',
    JSON.stringify(ROLE_PERMISSIONS.MEMBER),
    now,
    now,
  );
}

function getRolesMap(): Map<string, RoleDTO> {
  const db = getDb();
  if (cachedRolesMap && cachedDb === db) {
    return cachedRolesMap;
  }

  ensureSystemRoles();
  const rows = db
    .prepare('SELECT * FROM roles ORDER BY is_system DESC, created_at ASC')
    .all() as Record<string, unknown>[];

  const map = new Map<string, RoleDTO>();
  for (const row of rows) {
    const role = mapRoleRow(row);
    map.set(role.id, role);
  }
  cachedDb = db;
  cachedRolesMap = map;
  return map;
}

export function listRolesWithCounts(): RoleDTO[] {
  const db = getDb();
  ensureSystemRoles();
  const rows = db
    .prepare(`
      SELECT r.*, COUNT(u.id) AS users_count
      FROM roles r
      LEFT JOIN users u ON u.role = r.id
      GROUP BY r.id
      ORDER BY r.is_system DESC,
               CASE r.id WHEN 'ADMIN' THEN 1 WHEN 'MODERATOR' THEN 2 WHEN 'MEMBER' THEN 3 ELSE 4 END,
               r.created_at ASC
    `)
    .all() as Record<string, unknown>[];
  return rows.map(mapRoleRow);
}

export function getRoleById(roleId: string): RoleDTO | null {
  return getRolesMap().get(roleId) ?? null;
}

export function roleExists(roleId: string): boolean {
  return getRolesMap().has(roleId);
}

export function getPermissionsForRole(roleId: string): RolePermissions {
  const role = getRolesMap().get(roleId);
  if (role) return role.permissions;
  return { ...DEFAULT_MEMBER_PERMISSIONS };
}

export function generateRoleCode(name: string, preferredCode?: string): string {
  const source = preferredCode?.trim() || slugifyRoomName(name) || `role_${nanoid(5)}`;
  const normalized = source
    .toUpperCase()
    .replace(/[^A-Z0-9_]+/g, '_')
    .replace(/^_+|_+$/g, '')
    .slice(0, 32);
  return normalized.length >= 2 ? normalized : `ROLE_${nanoid(5).toUpperCase()}`;
}

export function createRole(input: {
  id?: string;
  name: string;
  description?: string;
  color?: RoleColor;
  permissions: Partial<RolePermissions>;
}): RoleDTO {
  const db = getDb();
  ensureSystemRoles();

  let code = generateRoleCode(input.name, input.id);
  const existing = db.prepare('SELECT id FROM roles WHERE id = ?').get(code);
  if (existing) {
    if (input.id?.trim()) {
      throw new Error(`Role with code "${code}" already exists`);
    }
    code = `${code.slice(0, 26)}_${nanoid(4).toUpperCase()}`;
  }

  const now = new Date().toISOString();
  const perms = normalizePermissions(input.permissions);
  const color = normalizeColor(input.color);

  db.prepare(`
    INSERT INTO roles
      (id, name, description, color, is_system, permissions_json, created_at, updated_at)
    VALUES (?, ?, ?, ?, 0, ?, ?, ?)
  `).run(code, input.name.trim(), (input.description ?? '').trim(), color, JSON.stringify(perms), now, now);

  clearRolesCache();
  const row = db
    .prepare('SELECT *, 0 AS users_count FROM roles WHERE id = ?')
    .get(code) as Record<string, unknown>;
  return mapRoleRow(row);
}

export function updateRole(
  id: string,
  patch: {
    name?: string;
    description?: string;
    color?: RoleColor;
    permissions?: Partial<RolePermissions>;
  },
): RoleDTO | null {
  const db = getDb();
  ensureSystemRoles();

  const currentRow = db.prepare('SELECT * FROM roles WHERE id = ?').get(id) as
    | Record<string, unknown>
    | undefined;
  if (!currentRow) return null;

  const current = mapRoleRow(currentRow);
  const nextPermissions: RolePermissions = {
    ...current.permissions,
    ...(patch.permissions ? normalizePermissions({ ...current.permissions, ...patch.permissions }) : {}),
  };

  // Prevent locking admins out of administration on the built-in ADMIN role
  if (id === 'ADMIN') {
    nextPermissions.canManageUsers = true;
    nextPermissions.canManageRoles = true;
    nextPermissions.canManageSettings = true;
  }

  const now = new Date().toISOString();
  db.prepare(`
    UPDATE roles
    SET name = ?,
        description = ?,
        color = ?,
        permissions_json = ?,
        updated_at = ?
    WHERE id = ?
  `).run(
    patch.name?.trim() || current.name,
    patch.description !== undefined ? patch.description.trim() : current.description,
    patch.color ? normalizeColor(patch.color) : current.color,
    JSON.stringify(nextPermissions),
    now,
    id,
  );

  clearRolesCache();
  const updated = db
    .prepare(`
      SELECT r.*, (SELECT COUNT(*) FROM users u WHERE u.role = r.id) AS users_count
      FROM roles r WHERE r.id = ?
    `)
    .get(id) as Record<string, unknown>;
  return mapRoleRow(updated);
}

export function deleteRole(id: string): { ok: true } | { ok: false; status: number; error: string } {
  const db = getDb();
  ensureSystemRoles();

  const current = db.prepare('SELECT id, is_system FROM roles WHERE id = ?').get(id) as
    | { id: string; is_system: number }
    | undefined;
  if (!current) {
    return { ok: false, status: 404, error: 'Role not found' };
  }
  if (Number(current.is_system) === 1) {
    return { ok: false, status: 400, error: 'System roles cannot be deleted' };
  }

  const usage = db
    .prepare('SELECT COUNT(*) AS cnt FROM users WHERE role = ?')
    .get(id) as { cnt: number };
  if (usage.cnt > 0) {
    return {
      ok: false,
      status: 409,
      error: `Cannot delete role: assigned to ${usage.cnt} user(s). Reassign them first.`,
    };
  }

  db.prepare('DELETE FROM roles WHERE id = ?').run(id);
  clearRolesCache();
  return { ok: true };
}
