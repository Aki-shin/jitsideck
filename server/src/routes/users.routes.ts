import type { FastifyInstance } from 'fastify';
import { nanoid } from 'nanoid';
import { z } from 'zod';
import { getDb } from '../db/client.js';
import {
  hashPassword,
  mapUserRow,
  requireAuth,
  requirePermission,
} from '../services/auth.service.js';
import { roleExists } from '../services/roles.service.js';

const createUserSchema = z.object({
  email: z
    .string()
    .trim()
    .min(2, 'Username must be at least 2 characters')
    .max(64, 'Username is too long')
    .regex(/^[a-zA-Z0-9._@-]+$/, 'Username: Latin letters, digits, and . _ - only'),
  name: z.string().min(2, 'Enter display name'),
  password: z.string().min(6, 'Password must be at least 6 characters'),
  role: z.string().trim().min(2).max(40).default('MEMBER'),
  department: z.string().max(120).optional().nullable(),
});

const updateUserSchema = z.object({
  name: z.string().min(2).optional(),
  role: z.string().trim().min(2).max(40).optional(),
  department: z.string().max(120).optional().nullable(),
  isActive: z.boolean().optional(),
  password: z.string().min(6).optional(),
});

export async function usersRoutes(app: FastifyInstance): Promise<void> {
  app.get('/api/users', { preHandler: requireAuth }, async (request) => {
    const db = getDb();
    const rows = db
      .prepare('SELECT * FROM users ORDER BY created_at ASC')
      .all() as Record<string, unknown>[];

    // Non-user-managers only receive basic directory fields for room access pickers
    const users = rows.map(mapUserRow);
    if (!request.authUser?.permissions?.canManageUsers) {
      return {
        users: users.filter((u) => u.isActive),
      };
    }
    return { users };
  });

  app.post('/api/users', { preHandler: requirePermission('canManageUsers') }, async (request, reply) => {
    const parsed = createUserSchema.safeParse(request.body);
    if (!parsed.success) {
      return reply.code(400).send({ error: parsed.error.issues[0]?.message ?? 'Validation error' });
    }
    if (!roleExists(parsed.data.role)) {
      return reply.code(400).send({ error: `Role "${parsed.data.role}" does not exist` });
    }

    const db = getDb();
    const existing = db
      .prepare('SELECT id FROM users WHERE email = ? COLLATE NOCASE')
      .get(parsed.data.email.trim());
    if (existing) {
      return reply.code(409).send({ error: 'A user with this username already exists' });
    }

    const id = `usr_${nanoid(10)}`;
    const now = new Date().toISOString();
    db.prepare(`
      INSERT INTO users (id, email, password_hash, name, role, avatar_url, department, is_active, created_at, updated_at)
      VALUES (?, ?, ?, ?, ?, NULL, ?, 1, ?, ?)
    `).run(
      id,
      parsed.data.email.trim().toLowerCase(),
      hashPassword(parsed.data.password),
      parsed.data.name.trim(),
      parsed.data.role,
      parsed.data.department ?? null,
      now,
      now,
    );

    const row = db.prepare('SELECT * FROM users WHERE id = ?').get(id) as Record<string, unknown>;
    return reply.code(201).send({ user: mapUserRow(row) });
  });

  app.patch('/api/users/:id', { preHandler: requirePermission('canManageUsers') }, async (request, reply) => {
    const { id } = request.params as { id: string };
    const parsed = updateUserSchema.safeParse(request.body);
    if (!parsed.success) {
      return reply.code(400).send({ error: parsed.error.issues[0]?.message ?? 'Validation error' });
    }
    if (parsed.data.role && !roleExists(parsed.data.role)) {
      return reply.code(400).send({ error: `Role "${parsed.data.role}" does not exist` });
    }

    const db = getDb();
    const current = db.prepare('SELECT * FROM users WHERE id = ?').get(id) as
      | Record<string, unknown>
      | undefined;
    if (!current) {
      return reply.code(404).send({ error: 'User not found' });
    }

    if (id === request.authUser!.id && parsed.data.isActive === false) {
      return reply.code(400).send({ error: 'You cannot deactivate your own account' });
    }

    const now = new Date().toISOString();
    const shouldUpdatePassword = Boolean(
      parsed.data.password && String(current.auth_source ?? 'LOCAL') === 'LOCAL',
    );
    const shouldRevokeSessions = shouldUpdatePassword || parsed.data.isActive === false;
    db.prepare(`
      UPDATE users
      SET name = ?,
          role = ?,
          department = ?,
          is_active = ?,
          password_hash = ?,
          token_version = token_version + ?,
          updated_at = ?
      WHERE id = ?
    `).run(
      parsed.data.name?.trim() ?? String(current.name),
      parsed.data.role ?? String(current.role),
      parsed.data.department !== undefined ? parsed.data.department : (current.department as string | null),
      parsed.data.isActive !== undefined ? (parsed.data.isActive ? 1 : 0) : Number(current.is_active),
      shouldUpdatePassword ? hashPassword(parsed.data.password!) : String(current.password_hash),
      shouldRevokeSessions ? 1 : 0,
      now,
      id,
    );

    const updated = db.prepare('SELECT * FROM users WHERE id = ?').get(id) as Record<string, unknown>;
    return { user: mapUserRow(updated) };
  });

  app.delete('/api/users/:id', { preHandler: requirePermission('canManageUsers') }, async (request, reply) => {
    const { id } = request.params as { id: string };
    if (id === request.authUser!.id) {
      return reply.code(400).send({ error: 'You cannot delete your own account' });
    }
    const db = getDb();
    const res = db.prepare('DELETE FROM users WHERE id = ?').run(id);
    if (res.changes === 0) {
      return reply.code(404).send({ error: 'User not found' });
    }
    return { ok: true };
  });
}
