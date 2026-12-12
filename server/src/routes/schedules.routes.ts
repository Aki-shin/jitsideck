import type { FastifyInstance } from 'fastify';
import { nanoid } from 'nanoid';
import { z } from 'zod';
import type { RecurrenceRule, ScheduledMeetingDTO } from '@jitsideck/shared';
import { getDb } from '../db/client.js';
import { requireAuth, requireRoles } from '../services/auth.service.js';
import { buildMeetingIcs } from '../services/ics.service.js';
import { getStoredSettings } from '../services/jitsi-jwt.service.js';
import { findRoomByIdOrSlug, safeJsonParse } from '../services/room-mapper.js';

const createScheduleSchema = z.object({
  title: z.string().min(2, 'Enter meeting title').max(140),
  description: z.string().max(1000).default(''),
  roomId: z.string().min(1, 'Select a room'),
  startsAt: z.string().datetime({ offset: true }),
  endsAt: z.string().datetime({ offset: true }),
  timezone: z.string().default('Europe/Moscow'),
  recurrence: z.enum(['NONE', 'DAILY', 'WEEKLY', 'MONTHLY']).default('NONE'),
  invitees: z.array(z.string()).default([]),
});

const updateScheduleSchema = createScheduleSchema.partial().extend({
  status: z.enum(['SCHEDULED', 'LIVE', 'COMPLETED', 'CANCELLED']).optional(),
});

function mapScheduleRow(row: Record<string, unknown>): ScheduledMeetingDTO {
  return {
    id: String(row.id),
    title: String(row.title),
    description: String(row.description ?? ''),
    roomId: String(row.room_id),
    roomName: row.room_name ? String(row.room_name) : undefined,
    roomSlug: row.room_slug ? String(row.room_slug) : undefined,
    organizerId: String(row.organizer_id),
    organizerName: row.organizer_name ? String(row.organizer_name) : undefined,
    startsAt: String(row.starts_at),
    endsAt: String(row.ends_at),
    timezone: String(row.timezone ?? 'Europe/Moscow'),
    recurrence: String(row.recurrence ?? 'NONE') as RecurrenceRule,
    status: String(row.status) as ScheduledMeetingDTO['status'],
    invitees: safeJsonParse<string[]>(row.invitees_json, []),
    guestInviteCode: row.guest_invite_code ? String(row.guest_invite_code) : null,
    moderatorInviteCode: row.moderator_invite_code ? String(row.moderator_invite_code) : null,
    createdAt: String(row.created_at),
    updatedAt: String(row.updated_at),
  };
}

const SCHEDULE_SELECT = `
  SELECT s.*, r.name AS room_name, r.slug AS room_slug, u.name AS organizer_name
  FROM scheduled_meetings s
  JOIN rooms r ON s.room_id = r.id
  LEFT JOIN users u ON s.organizer_id = u.id
`;

export async function schedulesRoutes(app: FastifyInstance): Promise<void> {
  app.get('/api/schedules', { preHandler: requireAuth }, async () => {
    const db = getDb();
    const rows = db
      .prepare(`${SCHEDULE_SELECT} ORDER BY s.starts_at ASC`)
      .all() as Record<string, unknown>[];
    return { schedules: rows.map(mapScheduleRow) };
  });

  app.post(
    '/api/schedules',
    { preHandler: requireRoles(['ADMIN', 'MODERATOR']) },
    async (request, reply) => {
      const parsed = createScheduleSchema.safeParse(request.body);
      if (!parsed.success) {
        return reply.code(400).send({ error: parsed.error.issues[0]?.message ?? 'Validation error' });
      }

      if (new Date(parsed.data.endsAt) <= new Date(parsed.data.startsAt)) {
        return reply.code(400).send({ error: 'End time must be after start time' });
      }

      const room = findRoomByIdOrSlug(parsed.data.roomId);
      if (!room) {
        return reply.code(404).send({ error: 'Selected room not found' });
      }

      const db = getDb();
      const id = `sch_${nanoid(10)}`;
      const nowIso = new Date().toISOString();

      // Auto-create dedicated Guest & Moderator invite links for this scheduled meeting
      const guestCode = `mtg-g-${nanoid(7)}`;
      const modCode = `mtg-m-${nanoid(7)}`;
      const expiresAt =
        parsed.data.recurrence === 'NONE'
          ? new Date(new Date(parsed.data.endsAt).getTime() + 86400_000).toISOString()
          : null;

      db.prepare(`
        INSERT INTO room_invites
          (id, room_id, code, role, label, max_uses, uses_count, expires_at, is_revoked, created_by_id, created_at)
        VALUES (?, ?, ?, 'GUEST', ?, NULL, 0, ?, 0, ?, ?)
      `).run(
        `inv_${nanoid(10)}`,
        room.id,
        guestCode,
        `Guest: ${parsed.data.title.slice(0, 60)}`,
        expiresAt,
        request.authUser!.id,
        nowIso,
      );

      db.prepare(`
        INSERT INTO room_invites
          (id, room_id, code, role, label, max_uses, uses_count, expires_at, is_revoked, created_by_id, created_at)
        VALUES (?, ?, ?, 'MODERATOR', ?, NULL, 0, ?, 0, ?, ?)
      `).run(
        `inv_${nanoid(10)}`,
        room.id,
        modCode,
        `Host: ${parsed.data.title.slice(0, 60)}`,
        expiresAt,
        request.authUser!.id,
        nowIso,
      );

      db.prepare(`
        INSERT INTO scheduled_meetings
          (id, title, description, room_id, organizer_id, starts_at, ends_at, timezone, recurrence, status,
           invitees_json, guest_invite_code, moderator_invite_code, created_at, updated_at)
        VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, 'SCHEDULED', ?, ?, ?, ?, ?)
      `).run(
        id,
        parsed.data.title.trim(),
        parsed.data.description,
        room.id,
        request.authUser!.id,
        parsed.data.startsAt,
        parsed.data.endsAt,
        parsed.data.timezone,
        parsed.data.recurrence,
        JSON.stringify(parsed.data.invitees.filter((x) => x.trim().length > 0)),
        guestCode,
        modCode,
        nowIso,
        nowIso,
      );

      const row = db.prepare(`${SCHEDULE_SELECT} WHERE s.id = ?`).get(id) as Record<
        string,
        unknown
      >;
      return reply.code(201).send({ schedule: mapScheduleRow(row) });
    },
  );

  app.patch(
    '/api/schedules/:id',
    { preHandler: requireRoles(['ADMIN', 'MODERATOR']) },
    async (request, reply) => {
      const { id } = request.params as { id: string };
      const parsed = updateScheduleSchema.safeParse(request.body);
      if (!parsed.success) {
        return reply.code(400).send({ error: parsed.error.issues[0]?.message ?? 'Validation error' });
      }

      const db = getDb();
      const row = db.prepare(`${SCHEDULE_SELECT} WHERE s.id = ?`).get(id) as
        | Record<string, unknown>
        | undefined;
      if (!row) {
        return reply.code(404).send({ error: 'Meeting not found' });
      }

      const current = mapScheduleRow(row);
      db.prepare(`
        UPDATE scheduled_meetings
        SET title = ?, description = ?, room_id = ?, starts_at = ?, ends_at = ?,
            timezone = ?, recurrence = ?, status = ?, invitees_json = ?, updated_at = ?
        WHERE id = ?
      `).run(
        parsed.data.title?.trim() ?? current.title,
        parsed.data.description ?? current.description,
        parsed.data.roomId ?? current.roomId,
        parsed.data.startsAt ?? current.startsAt,
        parsed.data.endsAt ?? current.endsAt,
        parsed.data.timezone ?? current.timezone,
        parsed.data.recurrence ?? current.recurrence,
        parsed.data.status ?? current.status,
        JSON.stringify(parsed.data.invitees ?? current.invitees),
        new Date().toISOString(),
        id,
      );

      const updated = db.prepare(`${SCHEDULE_SELECT} WHERE s.id = ?`).get(id) as Record<
        string,
        unknown
      >;
      return { schedule: mapScheduleRow(updated) };
    },
  );

  app.delete(
    '/api/schedules/:id',
    { preHandler: requireRoles(['ADMIN', 'MODERATOR']) },
    async (request, reply) => {
      const { id } = request.params as { id: string };
      const db = getDb();
      const res = db.prepare('DELETE FROM scheduled_meetings WHERE id = ?').run(id);
      if (res.changes === 0) {
        return reply.code(404).send({ error: 'Meeting not found' });
      }
      return { ok: true };
    },
  );

  // Download RFC 5545 .ics calendar file
  app.get('/api/schedules/:id/ics', { preHandler: requireAuth }, async (request, reply) => {
    const { id } = request.params as { id: string };
    const db = getDb();
    const row = db.prepare(`${SCHEDULE_SELECT} WHERE s.id = ?`).get(id) as
      | Record<string, unknown>
      | undefined;
    if (!row) {
      return reply.code(404).send({ error: 'Meeting not found' });
    }

    const meeting = mapScheduleRow(row);
    const settings = getStoredSettings();
    const baseUrl = settings.appPublicUrl.replace(/\/$/, '');
    const joinUrl = meeting.guestInviteCode
      ? `${baseUrl}/join/${meeting.guestInviteCode}`
      : `${baseUrl}/meeting/${meeting.roomSlug}`;

    const ics = buildMeetingIcs(meeting, joinUrl);
    reply
      .header('Content-Type', 'text/calendar; charset=utf-8')
      .header('Content-Disposition', `attachment; filename="meeting-${meeting.roomSlug || meeting.id}.ics"`)
      .send(ics);
  });
}
