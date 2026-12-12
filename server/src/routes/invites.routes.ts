import type { FastifyInstance } from 'fastify';
import { nanoid } from 'nanoid';
import { z } from 'zod';
import {
  buildJitsiConfigOverwrite,
  buildJitsiInterfaceConfig,
  DEFAULT_JITSI_CONFIG,
  type InviteRole,
  type JoinTokenResponse,
  type RoomInviteDTO,
} from '@jitsideck/shared';
import { getDb } from '../db/client.js';
import { requireAuth, requirePermission } from '../services/auth.service.js';
import { getStoredSettings, mintJitsiJwt } from '../services/jitsi-jwt.service.js';
import { createRateLimiter } from '../services/rate-limit.service.js';
import { findRoomByIdOrSlug } from '../services/room-mapper.js';
import { applyTurnToJitsiConfigOverwrite } from '../services/turn.service.js';

const publicJoinLimiter = createRateLimiter({
  windowMs: 5 * 60_000,
  max: 30,
  message: 'Too many join attempts. Please try again shortly.',
});

const createInviteSchema = z.object({
  role: z.enum(['MODERATOR', 'GUEST']).default('GUEST'),
  label: z.string().max(100).default(''),
  maxUses: z.number().int().min(1).max(10000).nullable().optional(),
  expiresInHours: z.number().int().min(1).max(8760).nullable().optional(),
});

const publicJoinSchema = z.object({
  displayName: z.string().min(2, 'Enter your name (at least 2 characters)').max(80),
  email: z.string().email().optional().or(z.literal('')),
  password: z.string().max(64).optional(),
});

function mapInviteRow(row: Record<string, unknown>): RoomInviteDTO {
  return {
    id: String(row.id),
    roomId: String(row.room_id),
    roomName: row.room_name ? String(row.room_name) : undefined,
    roomSlug: row.room_slug ? String(row.room_slug) : undefined,
    code: String(row.code),
    role: String(row.role) as InviteRole,
    label: String(row.label ?? ''),
    maxUses: row.max_uses != null ? Number(row.max_uses) : null,
    usesCount: Number(row.uses_count ?? 0),
    expiresAt: row.expires_at ? String(row.expires_at) : null,
    isRevoked: Number(row.is_revoked) === 1,
    createdById: String(row.created_by_id),
    createdByName: row.created_by_name ? String(row.created_by_name) : undefined,
    createdAt: String(row.created_at),
  };
}

export async function invitesRoutes(app: FastifyInstance): Promise<void> {
  app.get('/api/rooms/:roomId/invites', { preHandler: requireAuth }, async (request, reply) => {
    const { roomId } = request.params as { roomId: string };
    const room = findRoomByIdOrSlug(roomId);
    if (!room) {
      return reply.code(404).send({ error: 'Room not found' });
    }

    const db = getDb();
    const rows = db
      .prepare(`
        SELECT i.*, r.name AS room_name, r.slug AS room_slug, u.name AS created_by_name
        FROM room_invites i
        JOIN rooms r ON i.room_id = r.id
        LEFT JOIN users u ON i.created_by_id = u.id
        WHERE i.room_id = ?
        ORDER BY i.created_at DESC
      `)
      .all(room.id) as Record<string, unknown>[];

    return { invites: rows.map(mapInviteRow) };
  });

  app.post(
    '/api/rooms/:roomId/invites',
    { preHandler: requirePermission('canModerateRooms') },
    async (request, reply) => {
      const { roomId } = request.params as { roomId: string };
      const parsed = createInviteSchema.safeParse(request.body);
      if (!parsed.success) {
        return reply.code(400).send({ error: parsed.error.issues[0]?.message ?? 'Validation error' });
      }
      if (
        parsed.data.role === 'MODERATOR' &&
        !request.authUser!.permissions?.canCreateModeratorInvites
      ) {
        return reply.code(403).send({ error: 'Insufficient permissions to create host invite links' });
      }

      const room = findRoomByIdOrSlug(roomId);
      if (!room) {
        return reply.code(404).send({ error: 'Room not found' });
      }

      const id = `inv_${nanoid(10)}`;
      const prefix = parsed.data.role === 'MODERATOR' ? 'mod' : 'gst';
      const code = `${prefix}-${nanoid(9)}`;
      const now = new Date();
      const expiresAt = parsed.data.expiresInHours
        ? new Date(now.getTime() + parsed.data.expiresInHours * 3600_000).toISOString()
        : null;

      const db = getDb();
      db.prepare(`
        INSERT INTO room_invites
          (id, room_id, code, role, label, max_uses, uses_count, expires_at, is_revoked, created_by_id, created_at)
        VALUES (?, ?, ?, ?, ?, ?, 0, ?, 0, ?, ?)
      `).run(
        id,
        room.id,
        code,
        parsed.data.role,
        parsed.data.label ||
          (parsed.data.role === 'MODERATOR' ? 'Moderator invite' : 'Guest invite'),
        parsed.data.maxUses ?? null,
        expiresAt,
        request.authUser!.id,
        now.toISOString(),
      );

      const row = db
        .prepare(`
          SELECT i.*, r.name AS room_name, r.slug AS room_slug, u.name AS created_by_name
          FROM room_invites i
          JOIN rooms r ON i.room_id = r.id
          LEFT JOIN users u ON i.created_by_id = u.id
          WHERE i.id = ?
        `)
        .get(id) as Record<string, unknown>;

      return reply.code(201).send({ invite: mapInviteRow(row) });
    },
  );

  app.delete(
    '/api/invites/:id',
    { preHandler: requirePermission('canModerateRooms') },
    async (request, reply) => {
      const { id } = request.params as { id: string };
      const db = getDb();
      const res = db.prepare('UPDATE room_invites SET is_revoked = 1 WHERE id = ?').run(id);
      if (res.changes === 0) {
        return reply.code(404).send({ error: 'Invite not found' });
      }
      return { ok: true };
    },
  );

  // Public invite metadata lookup (no auth required)
  app.get('/api/invites/public/:code', async (request, reply) => {
    const { code } = request.params as { code: string };
    const db = getDb();
    const row = db
      .prepare('SELECT * FROM room_invites WHERE code = ?')
      .get(code) as Record<string, unknown> | undefined;

    if (!row) {
      return reply.code(404).send({ error: 'Invite link not found' });
    }
    const invite = mapInviteRow(row);
    if (invite.isRevoked) {
      return reply.code(410).send({ error: 'This invite link has been revoked' });
    }
    if (invite.expiresAt && new Date(invite.expiresAt).getTime() < Date.now()) {
      return reply.code(410).send({ error: 'Invite link has expired' });
    }
    if (invite.maxUses !== null && invite.usesCount >= invite.maxUses) {
      return reply.code(410).send({ error: 'Usage limit for this invite link reached' });
    }

    const room = findRoomByIdOrSlug(invite.roomId);
    if (!room) {
      return reply.code(404).send({ error: 'Room not found' });
    }

    return {
      invite: {
        code: invite.code,
        role: invite.role,
        label: invite.label,
        expiresAt: invite.expiresAt,
      },
      room: {
        id: room.id,
        name: room.name,
        slug: room.slug,
        description: room.description,
        status: room.status,
        lobbyEnabled: room.lobbyEnabled,
        requiresPassword: Boolean(room.password),
        presetName: room.presetName,
        activeParticipantsCount: room.activeParticipantsCount,
      },
    };
  });

  // Redeem public invite link -> mint Jitsi JWT (Guest or Moderator depending on invite role)
  app.post('/api/invites/public/:code/join', { preHandler: publicJoinLimiter }, async (request, reply) => {
    const { code } = request.params as { code: string };
    const parsed = publicJoinSchema.safeParse(request.body);
    if (!parsed.success) {
      return reply.code(400).send({ error: parsed.error.issues[0]?.message ?? 'Validation error' });
    }

    const db = getDb();
    const row = db
      .prepare('SELECT * FROM room_invites WHERE code = ?')
      .get(code) as Record<string, unknown> | undefined;
    if (!row) {
      return reply.code(404).send({ error: 'Invite not found' });
    }
    const invite = mapInviteRow(row);
    if (invite.isRevoked) {
      return reply.code(410).send({ error: 'Invite revoked' });
    }
    if (invite.expiresAt && new Date(invite.expiresAt).getTime() < Date.now()) {
      return reply.code(410).send({ error: 'Invite link has expired' });
    }
    if (invite.maxUses !== null && invite.usesCount >= invite.maxUses) {
      return reply.code(410).send({ error: 'Usage limit reached' });
    }

    const room = findRoomByIdOrSlug(invite.roomId);
    if (!room) {
      return reply.code(404).send({ error: 'Room not found' });
    }

    // Check room password for guests if room has a password set
    if (room.password && invite.role === 'GUEST' && parsed.data.password !== room.password) {
      return reply.code(403).send({ error: 'Invalid room password' });
    }

    db.prepare('UPDATE room_invites SET uses_count = uses_count + 1 WHERE id = ?').run(invite.id);

    const settings = getStoredSettings();
    const effectiveConfig = room.effectiveConfig ?? DEFAULT_JITSI_CONFIG;
    const isModerator = invite.role === 'MODERATOR';
    const guestId = `ext_${nanoid(8)}`;
    const email = parsed.data.email || `${guestId}@guest.jitsideck`;

    const { token, payload } = await mintJitsiJwt({
      roomSlug: room.slug,
      userId: guestId,
      displayName: parsed.data.displayName.trim(),
      email,
      isModerator,
      config: effectiveConfig,
    });

    const sanitizedRoom = {
      ...room,
      password: null,
    };

    const response: JoinTokenResponse = {
      room: sanitizedRoom,
      jitsiDomain: settings.jitsiDomain,
      jitsiProtocol: settings.jitsiProtocol,
      roomName: room.slug,
      jwt: token,
      jwtPayload: payload,
      isModerator,
      displayName: parsed.data.displayName.trim(),
      email,
      configOverwrite: applyTurnToJitsiConfigOverwrite(
        buildJitsiConfigOverwrite(effectiveConfig, isModerator),
        settings,
        guestId,
      ),
      interfaceConfigOverwrite: buildJitsiInterfaceConfig(effectiveConfig),
      effectiveConfig,
      defaultSimulationFallback: settings.defaultSimulationFallback,
    };

    return response;
  });
}
