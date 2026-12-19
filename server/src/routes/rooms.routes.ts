import type { FastifyInstance } from 'fastify';
import { nanoid } from 'nanoid';
import { z } from 'zod';
import {
  buildJitsiConfigOverwrite,
  buildJitsiInterfaceConfig,
  DEFAULT_JITSI_CONFIG,
  slugifyRoomName,
  type JoinTokenResponse,
} from '@jitsideck/shared';
import { getDb } from '../db/client.js';
import { requireAuth, requirePermission } from '../services/auth.service.js';
import { getStoredSettings, mintJitsiJwt } from '../services/jitsi-jwt.service.js';
import { createRateLimiter } from '../services/rate-limit.service.js';
import { realtimeHub } from '../services/realtime.service.js';
import {
  clearTempRoomExpirationWhileLive,
  scheduleTempRoomExpiration,
} from '../services/room-cleanup.service.js';
import { getStoredRoomDefaults } from '../services/room-defaults.service.js';
import { findRoomByIdOrSlug, mapRoomRow, ROOM_SELECT_SQL } from '../services/room-mapper.js';
import { applyTurnToJitsiConfigOverwrite } from '../services/turn.service.js';

const createRoomSchema = z.object({
  name: z.string().min(2, 'Enter room name').max(100),
  slug: z.string().max(60).optional(),
  description: z.string().max(500).default(''),
  roomType: z.enum(['PERMANENT', 'TEMPORARY']).default('PERMANENT'),
  presetId: z.string().nullable().optional(),
  password: z.string().max(64).nullable().optional(),
  lobbyEnabled: z.boolean().optional(),
  allowPublicJoin: z.boolean().optional(),
  maxParticipants: z.number().int().min(0).max(1000).optional(),
  configOverride: z.record(z.unknown()).optional(),
  allowedUserIds: z.array(z.string()).default([]),
  expiresInHours: z.number().int().min(1).max(720).optional(),
});

const updateRoomSchema = createRoomSchema.partial().extend({
  status: z.enum(['IDLE', 'LIVE', 'LOCKED', 'ARCHIVED']).optional(),
});

const presenceSchema = z.object({
  activeParticipantsCount: z.number().int().min(0).max(2000),
  status: z.enum(['IDLE', 'LIVE', 'LOCKED']).optional(),
});

const publicDirectJoinSchema = z.object({
  displayName: z.string().trim().min(2, 'Enter your name (at least 2 characters)').max(60),
  password: z.string().max(64).optional(),
});

const publicJoinRateLimiter = createRateLimiter({
  windowMs: 5 * 60_000,
  max: 30,
});

export async function roomsRoutes(app: FastifyInstance): Promise<void> {
  // Public metadata for direct /meeting/:slug links when allowPublicJoin is enabled
  app.get('/api/rooms/public/:slug', async (request, reply) => {
    const { slug } = request.params as { slug: string };
    const room = findRoomByIdOrSlug(slug);
    if (!room || room.status === 'ARCHIVED') {
      return reply.code(404).send({ error: 'Room not found' });
    }
    if (!room.allowPublicJoin) {
      return reply.code(403).send({
        error: 'This room requires sign-in or an invite link',
        requiresAuth: true,
      });
    }
    if (room.status === 'LOCKED') {
      return reply.code(403).send({ error: 'Room is temporarily closed by the host' });
    }
    return {
      room: {
        id: room.id,
        name: room.name,
        slug: room.slug,
        description: room.description,
        status: room.status,
        lobbyEnabled: room.lobbyEnabled,
        requiresPassword: Boolean(room.password),
        activeParticipantsCount: room.activeParticipantsCount,
      },
    };
  });

  // Public guest join via direct /meeting/:slug link (no panel login required)
  app.post(
    '/api/rooms/public/:slug/join',
    { preHandler: publicJoinRateLimiter },
    async (request, reply) => {
      const { slug } = request.params as { slug: string };
      const parsed = publicDirectJoinSchema.safeParse(request.body);
      if (!parsed.success) {
        return reply.code(400).send({ error: parsed.error.issues[0]?.message ?? 'Enter your name' });
      }

      const room = findRoomByIdOrSlug(slug);
      if (!room || room.status === 'ARCHIVED') {
        return reply.code(404).send({ error: 'Room not found' });
      }
      if (!room.allowPublicJoin) {
        return reply.code(403).send({
          error: 'Anonymous access is disabled for this room',
          requiresAuth: true,
        });
      }
      if (room.status === 'LOCKED') {
        return reply.code(403).send({ error: 'Room is temporarily closed by the host' });
      }
      if (room.password && parsed.data.password !== room.password) {
        return reply.code(403).send({ error: 'Invalid room password' });
      }

      const settings = getStoredSettings();
      const effectiveConfig = room.effectiveConfig ?? DEFAULT_JITSI_CONFIG;
      const guestId = `guest_${nanoid(8)}`;
      const guestEmail = `${guestId}@guest.jitsideck.local`;

      const { token, payload } = await mintJitsiJwt({
        roomSlug: room.slug,
        userId: guestId,
        displayName: parsed.data.displayName,
        email: guestEmail,
        isModerator: false,
        config: effectiveConfig,
      });

      const response: JoinTokenResponse = {
        room: { ...room, password: null },
        jitsiDomain: settings.jitsiDomain,
        jitsiProtocol: settings.jitsiProtocol,
        roomName: room.slug,
        jwt: token,
        jwtPayload: payload,
        isModerator: false,
        displayName: parsed.data.displayName,
        email: guestEmail,
        configOverwrite: applyTurnToJitsiConfigOverwrite(
          buildJitsiConfigOverwrite(effectiveConfig, false),
          settings,
          guestId,
        ),
        interfaceConfigOverwrite: buildJitsiInterfaceConfig(effectiveConfig),
        effectiveConfig,
        defaultSimulationFallback: settings.defaultSimulationFallback,
      };

      return response;
    },
  );
  app.get('/api/rooms', { preHandler: requireAuth }, async (request) => {
    const db = getDb();
    const rows = db
      .prepare(`${ROOM_SELECT_SQL} ORDER BY CASE WHEN r.status = 'LIVE' THEN 0 ELSE 1 END, r.updated_at DESC`)
      .all() as Record<string, unknown>[];

    const user = request.authUser!;
    const rooms = rows.map(mapRoomRow).filter((room) => {
      if (room.slug.startsWith('direct-')) return false;
      if (user.permissions?.canDeleteAnyRoom || room.ownerId === user.id) return true;
      if (room.allowedUserIds.length === 0) return true;
      return room.allowedUserIds.includes(user.id);
    });

    return { rooms };
  });

  app.get('/api/rooms/:idOrSlug', { preHandler: requireAuth }, async (request, reply) => {
    const { idOrSlug } = request.params as { idOrSlug: string };
    const room = findRoomByIdOrSlug(idOrSlug);
    if (!room) {
      return reply.code(404).send({ error: 'Room not found' });
    }

    const user = request.authUser!;
    if (
      !user.permissions?.canDeleteAnyRoom &&
      room.ownerId !== user.id &&
      room.allowedUserIds.length > 0 &&
      !room.allowedUserIds.includes(user.id)
    ) {
      return reply.code(403).send({ error: 'Access denied to this private room' });
    }

    return { room };
  });

  app.post(
    '/api/rooms',
    { preHandler: requirePermission('canCreateRooms') },
    async (request, reply) => {
      const parsed = createRoomSchema.safeParse(request.body);
      if (!parsed.success) {
        return reply.code(400).send({ error: parsed.error.issues[0]?.message ?? 'Validation error' });
      }

      const db = getDb();
      const baseSlug =
        slugifyRoomName(parsed.data.slug || parsed.data.name) || `room-${nanoid(6).toLowerCase()}`;
      const slugTaken = db.prepare('SELECT id FROM rooms WHERE slug = ?').get(baseSlug);
      const slug = slugTaken ? `${baseSlug}-${nanoid(4).toLowerCase()}` : baseSlug;

      const id = `rm_${nanoid(10)}`;
      const now = new Date();
      const nowIso = now.toISOString();
      const expiresAt =
        parsed.data.roomType === 'TEMPORARY'
          ? new Date(now.getTime() + (parsed.data.expiresInHours ?? 24) * 3600_000).toISOString()
          : null;

      const defaults = getStoredRoomDefaults();
      const effectiveLobby = parsed.data.lobbyEnabled ?? defaults.lobbyEnabled;
      const effectivePublicJoin = parsed.data.allowPublicJoin ?? defaults.allowPublicJoin;
      const effectiveMaxParticipants = parsed.data.maxParticipants ?? defaults.maxParticipants;
      const effectiveConfigOverride =
        parsed.data.configOverride && Object.keys(parsed.data.configOverride).length > 0
          ? { ...defaults.config, ...parsed.data.configOverride }
          : defaults.config;

      db.prepare(`
        INSERT INTO rooms
          (id, name, slug, description, room_type, status, preset_id, owner_id, password, lobby_enabled,
           allow_public_join, max_participants, config_override_json, notes, agenda_json, allowed_user_ids_json,
           active_participants_count, last_active_at, expires_at, created_at, updated_at)
        VALUES (?, ?, ?, ?, ?, 'IDLE', ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, 0, NULL, ?, ?, ?)
      `).run(
        id,
        parsed.data.name.trim(),
        slug,
        parsed.data.description,
        parsed.data.roomType,
        parsed.data.presetId ?? null,
        request.authUser!.id,
        parsed.data.password ? parsed.data.password.trim() : null,
        effectiveLobby ? 1 : 0,
        effectivePublicJoin ? 1 : 0,
        effectiveMaxParticipants,
        JSON.stringify(effectiveConfigOverride),
        '',
        '[]',
        JSON.stringify(parsed.data.allowedUserIds),
        expiresAt,
        nowIso,
        nowIso,
      );

      // Automatically generate one default Guest invite link for instant sharing
      db.prepare(`
        INSERT INTO room_invites
          (id, room_id, code, role, label, max_uses, uses_count, expires_at, is_revoked, created_by_id, created_at)
        VALUES (?, ?, ?, 'GUEST', 'Guest link', NULL, 0, ?, 0, ?, ?)
      `).run(`inv_${nanoid(10)}`, id, `g-${nanoid(8)}`, expiresAt, request.authUser!.id, nowIso);

      const room = findRoomByIdOrSlug(id)!;
      realtimeHub.broadcast({
        type: 'room.updated',
        roomId: room.id,
        roomSlug: room.slug,
        payload: { roomId: room.id, slug: room.slug, status: room.status },
      });
      return reply.code(201).send({ room });
    },
  );

  app.patch(
    '/api/rooms/:id',
    { preHandler: requireAuth },
    async (request, reply) => {
      const { id } = request.params as { id: string };
      const parsed = updateRoomSchema.safeParse(request.body);
      if (!parsed.success) {
        return reply.code(400).send({ error: parsed.error.issues[0]?.message ?? 'Validation error' });
      }

      const current = findRoomByIdOrSlug(id);
      if (!current) {
        return reply.code(404).send({ error: 'Room not found' });
      }

      const perms = request.authUser!.permissions;
      const canEdit =
        Boolean(perms?.canDeleteAnyRoom) ||
        (Boolean(perms?.canCreateRooms) && current.ownerId === request.authUser!.id);
      if (!canEdit) {
        return reply.code(403).send({ error: 'Only the room owner or an administrator can edit this room' });
      }

      const db = getDb();
      const nowIso = new Date().toISOString();
      db.prepare(`
        UPDATE rooms
        SET name = ?,
            description = ?,
            room_type = ?,
            status = ?,
            preset_id = ?,
            password = ?,
            lobby_enabled = ?,
            allow_public_join = ?,
            max_participants = ?,
            config_override_json = ?,
            allowed_user_ids_json = ?,
            updated_at = ?
        WHERE id = ?
      `).run(
        parsed.data.name?.trim() ?? current.name,
        parsed.data.description ?? current.description,
        parsed.data.roomType ?? current.roomType,
        parsed.data.status ?? current.status,
        parsed.data.presetId !== undefined ? parsed.data.presetId : current.presetId,
        parsed.data.password !== undefined
          ? parsed.data.password?.trim() || null
          : current.password,
        parsed.data.lobbyEnabled !== undefined
          ? parsed.data.lobbyEnabled
            ? 1
            : 0
          : current.lobbyEnabled
            ? 1
            : 0,
        parsed.data.allowPublicJoin !== undefined
          ? parsed.data.allowPublicJoin
            ? 1
            : 0
          : current.allowPublicJoin
            ? 1
            : 0,
        parsed.data.maxParticipants ?? current.maxParticipants,
        JSON.stringify(parsed.data.configOverride ?? current.configOverride),
        JSON.stringify(parsed.data.allowedUserIds ?? current.allowedUserIds),
        nowIso,
        current.id,
      );

      const updated = findRoomByIdOrSlug(current.id)!;
      realtimeHub.broadcast({
        type: 'room.updated',
        roomId: updated.id,
        roomSlug: updated.slug,
        payload: { roomId: updated.id, slug: updated.slug, status: updated.status },
      });
      return { room: updated };
    },
  );

  app.delete(
    '/api/rooms/:id',
    { preHandler: requireAuth },
    async (request, reply) => {
      const { id } = request.params as { id: string };
      const current = findRoomByIdOrSlug(id);
      if (!current) {
        return reply.code(404).send({ error: 'Room not found' });
      }
      const perms = request.authUser!.permissions;
      const canDelete =
        Boolean(perms?.canDeleteAnyRoom) ||
        (Boolean(perms?.canCreateRooms) && current.ownerId === request.authUser!.id);
      if (!canDelete) {
        return reply.code(403).send({ error: 'Only the room owner or an administrator can delete this room' });
      }
      const db = getDb();
      db.prepare('DELETE FROM rooms WHERE id = ?').run(current.id);
      realtimeHub.broadcast({
        type: 'room.updated',
        roomId: current.id,
        roomSlug: current.slug,
        payload: { deleted: true },
      });
      return { ok: true };
    },
  );

  // Update active participants presence from live panel
  app.post('/api/rooms/:id/presence', { preHandler: requireAuth }, async (request, reply) => {
    const { id } = request.params as { id: string };
    const parsed = presenceSchema.safeParse(request.body);
    if (!parsed.success) {
      return reply.code(400).send({ error: 'Invalid room status payload' });
    }
    const current = findRoomByIdOrSlug(id);
    if (!current) {
      return reply.code(404).send({ error: 'Room not found' });
    }
    const count = parsed.data.activeParticipantsCount;
    const nextStatus =
      parsed.data.status ?? (count > 0 ? 'LIVE' : current.status === 'LOCKED' ? 'LOCKED' : 'IDLE');
    const nowIso = new Date().toISOString();
    const db = getDb();
    db.prepare(`
      UPDATE rooms
      SET active_participants_count = ?,
          status = ?,
          last_active_at = CASE WHEN ? > 0 THEN ? ELSE last_active_at END,
          updated_at = ?
      WHERE id = ?
    `).run(count, nextStatus, count, nowIso, nowIso, current.id);

    if (count > 0) {
      clearTempRoomExpirationWhileLive(current.id);
    } else {
      scheduleTempRoomExpiration(current.id);
    }

    realtimeHub.broadcast({
      type: 'room.presence',
      roomId: current.id,
      roomSlug: current.slug,
      payload: { activeParticipantsCount: count, status: nextStatus },
    });

    return { ok: true, status: nextStatus, activeParticipantsCount: count };
  });

  // Mint Jitsi Prosody JWT + effective config to join room
  app.post('/api/rooms/:idOrSlug/join-token', { preHandler: requireAuth }, async (request, reply) => {
    const { idOrSlug } = request.params as { idOrSlug: string };
    const room = findRoomByIdOrSlug(idOrSlug);
    if (!room) {
      return reply.code(404).send({ error: 'Room not found' });
    }

    const user = request.authUser!;
    if (
      !user.permissions?.canDeleteAnyRoom &&
      room.ownerId !== user.id &&
      room.allowedUserIds.length > 0 &&
      !room.allowedUserIds.includes(user.id)
    ) {
      return reply.code(403).send({ error: 'You do not have access to this room' });
    }

    const body = (request.body as { asGuest?: boolean; displayName?: string } | undefined) ?? {};
    const isDirectCallParticipant =
      room.slug.startsWith('direct-') && room.allowedUserIds.includes(user.id);
    const canModerate =
      Boolean(user.permissions?.canModerateRooms) ||
      room.ownerId === user.id ||
      isDirectCallParticipant;
    const isModerator = canModerate && !body.asGuest;

    const settings = getStoredSettings();
    const effectiveConfig = room.effectiveConfig ?? DEFAULT_JITSI_CONFIG;
    const displayName = body.displayName?.trim() || user.name;

    const { token, payload } = await mintJitsiJwt({
      roomSlug: room.slug,
      userId: user.id,
      displayName,
      email: user.email,
      avatarUrl: user.avatarUrl,
      isModerator,
      config: effectiveConfig,
    });

    const response: JoinTokenResponse = {
      room,
      jitsiDomain: settings.jitsiDomain,
      jitsiProtocol: settings.jitsiProtocol,
      roomName: room.slug,
      jwt: token,
      jwtPayload: payload,
      isModerator,
      displayName,
      email: user.email,
      configOverwrite: applyTurnToJitsiConfigOverwrite(
        buildJitsiConfigOverwrite(effectiveConfig, isModerator),
        settings,
        user.id,
      ),
      interfaceConfigOverwrite: buildJitsiInterfaceConfig(effectiveConfig),
      effectiveConfig,
      defaultSimulationFallback: settings.defaultSimulationFallback,
    };

    return response;
  });
}
