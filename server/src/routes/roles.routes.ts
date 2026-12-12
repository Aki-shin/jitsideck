import type { FastifyInstance } from 'fastify';
import { z } from 'zod';
import { requireAuth, requirePermission } from '../services/auth.service.js';
import {
  createRole,
  deleteRole,
  listRolesWithCounts,
  updateRole,
} from '../services/roles.service.js';

const roleColorSchema = z.enum(['indigo', 'cyan', 'emerald', 'amber', 'rose', 'slate']);

const permissionsSchema = z.object({
  canCreateRooms: z.boolean().default(false),
  canModerateRooms: z.boolean().default(false),
  canDeleteAnyRoom: z.boolean().default(false),
  canCreateModeratorInvites: z.boolean().default(false),
  canManageUsers: z.boolean().default(false),
  canManageRoles: z.boolean().default(false),
  canManageSettings: z.boolean().default(false),
});

const createRoleSchema = z.object({
  id: z
    .string()
    .trim()
    .max(32)
    .regex(/^[a-zA-Z0-9_-]*$/, 'Role code: Latin letters, digits, _ and - only')
    .optional(),
  name: z.string().trim().min(2, 'Enter role name (at least 2 characters)').max(60),
  description: z.string().max(240).default(''),
  color: roleColorSchema.default('slate'),
  permissions: permissionsSchema.partial().default({}),
});

const updateRoleSchema = z.object({
  name: z.string().trim().min(2, 'Minimum 2 characters').max(60).optional(),
  description: z.string().max(240).optional(),
  color: roleColorSchema.optional(),
  permissions: permissionsSchema.partial().optional(),
});

export async function rolesRoutes(app: FastifyInstance): Promise<void> {
  app.get('/api/roles', { preHandler: requireAuth }, async () => {
    return { roles: listRolesWithCounts() };
  });

  app.post(
    '/api/roles',
    { preHandler: requirePermission('canManageRoles') },
    async (request, reply) => {
      const parsed = createRoleSchema.safeParse(request.body);
      if (!parsed.success) {
        return reply
          .code(400)
          .send({ error: parsed.error.issues[0]?.message ?? 'Role validation error' });
      }
      try {
        const role = createRole(parsed.data);
        return reply.code(201).send({ role });
      } catch (err) {
        return reply
          .code(409)
          .send({ error: err instanceof Error ? err.message : 'Failed to create role' });
      }
    },
  );

  app.patch(
    '/api/roles/:id',
    { preHandler: requirePermission('canManageRoles') },
    async (request, reply) => {
      const { id } = request.params as { id: string };
      const parsed = updateRoleSchema.safeParse(request.body);
      if (!parsed.success) {
        return reply
          .code(400)
          .send({ error: parsed.error.issues[0]?.message ?? 'Role validation error' });
      }
      const updated = updateRole(id, parsed.data);
      if (!updated) {
        return reply.code(404).send({ error: 'Role not found' });
      }
      return { role: updated };
    },
  );

  app.delete(
    '/api/roles/:id',
    { preHandler: requirePermission('canManageRoles') },
    async (request, reply) => {
      const { id } = request.params as { id: string };
      const result = deleteRole(id);
      if (!result.ok) {
        return reply.code(result.status).send({ error: result.error });
      }
      return { ok: true };
    },
  );
}
