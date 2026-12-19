import type { FastifyInstance } from 'fastify';
import { nanoid } from 'nanoid';
import { z } from 'zod';
import type { CallSessionDTO } from '@jitsideck/shared';
import { getDb } from '../db/client.js';
import { requireAuth } from '../services/auth.service.js';
import { updateUserCallState } from '../services/direct-calls.service.js';
import { realtimeHub } from '../services/realtime.service.js';
import {
  clearTempRoomExpirationWhileLive,
  scheduleTempRoomExpiration,
} from '../services/room-cleanup.service.js';
import { findRoomByIdOrSlug } from '../services/room-mapper.js';

const startSessionSchema = z.object({
  roomId: z.string(),
  source: z.enum(['PANEL', 'DEMO']).default('PANEL'),
  participantName: z.string().optional(),
});

const heartbeatSessionSchema = z.object({
  participants: z.array(
    z.object({
      id: z.string(),
      displayName: z.string(),
      role: z.enum(['MODERATOR', 'PARTICIPANT', 'GUEST']).default('PARTICIPANT'),
    }),
  ),
});

function mapSessionRow(row: Record<string, unknown>): CallSessionDTO {
  return {
    id: String(row.id),
    roomId: row.room_id ? String(row.room_id) : null,
    roomName: String(row.room_name),
    roomSlug: String(row.room_slug),
    startedAt: String(row.started_at),
    endedAt: row.ended_at ? String(row.ended_at) : null,
    durationSeconds: Number(row.duration_seconds ?? 0),
    peakParticipants: Number(row.peak_participants ?? 0),
    totalParticipants: Number(row.total_participants ?? 0),
    status: String(row.status) as 'ACTIVE' | 'ENDED',
    source: String(row.source) as CallSessionDTO['source'],
  };
}

export async function sessionsRoutes(app: FastifyInstance): Promise<void> {
  app.post('/api/sessions/start', { preHandler: requireAuth }, async (request, reply) => {
    const parsed = startSessionSchema.safeParse(request.body);
    if (!parsed.success) {
      return reply.code(400).send({ error: 'Invalid session start payload' });
    }

    const room = findRoomByIdOrSlug(parsed.data.roomId);
    if (!room) {
      return reply.code(404).send({ error: 'Room not found' });
    }

    const db = getDb();
    updateUserCallState(request.authUser!.id, room.slug, true);

    // Reuse active session if already open for this room
    const existing = db
      .prepare("SELECT * FROM call_sessions WHERE room_slug = ? AND status = 'ACTIVE' LIMIT 1")
      .get(room.slug) as Record<string, unknown> | undefined;

    if (existing) {
      return { session: mapSessionRow(existing) };
    }

    const id = `ses_${nanoid(10)}`;
    const nowIso = new Date().toISOString();
    db.prepare(`
      INSERT INTO call_sessions
        (id, room_id, room_name, room_slug, started_at, ended_at, duration_seconds, peak_participants, total_participants, status, source)
      VALUES (?, ?, ?, ?, ?, NULL, 0, 1, 1, 'ACTIVE', ?)
    `).run(id, room.id, room.name, room.slug, nowIso, parsed.data.source);

    db.prepare(`
      INSERT INTO session_participants
        (id, session_id, participant_jid, user_id, display_name, role, joined_at, left_at, duration_seconds)
      VALUES (?, ?, ?, ?, ?, ?, ?, NULL, 0)
    `).run(
      `sp_${nanoid(10)}`,
      id,
      `local-${request.authUser!.id}`,
      request.authUser!.id,
      parsed.data.participantName || request.authUser!.name,
      request.authUser!.role === 'MEMBER' ? 'PARTICIPANT' : 'MODERATOR',
      nowIso,
    );

    db.prepare(
      "UPDATE rooms SET status = 'LIVE', active_participants_count = MAX(1, active_participants_count), last_active_at = ?, updated_at = ? WHERE id = ?",
    ).run(nowIso, nowIso, room.id);
    clearTempRoomExpirationWhileLive(room.id);

    const row = db.prepare('SELECT * FROM call_sessions WHERE id = ?').get(id) as Record<
      string,
      unknown
    >;
    const session = mapSessionRow(row);
    realtimeHub.broadcast({
      type: 'session.started',
      roomId: room.id,
      roomSlug: room.slug,
      payload: { session },
    });
    return reply.code(201).send({ session });
  });

  app.post('/api/sessions/:id/heartbeat', { preHandler: requireAuth }, async (request, reply) => {
    const { id } = request.params as { id: string };
    const parsed = heartbeatSessionSchema.safeParse(request.body);
    if (!parsed.success) {
      return reply.code(400).send({ error: 'Invalid participants payload' });
    }

    const db = getDb();
    const row = db.prepare('SELECT * FROM call_sessions WHERE id = ?').get(id) as
      | Record<string, unknown>
      | undefined;
    if (!row) {
      return reply.code(404).send({ error: 'Session not found' });
    }

    const now = new Date();
    const nowIso = now.toISOString();
    const startedMs = new Date(String(row.started_at)).getTime();
    const durationSec = Math.max(0, Math.floor((now.getTime() - startedMs) / 1000));
    const currentCount = parsed.data.participants.length;
    const peak = Math.max(Number(row.peak_participants ?? 0), currentCount);

    const existingJids = new Set(
      (
        db
          .prepare('SELECT participant_jid FROM session_participants WHERE session_id = ?')
          .all(id) as Array<{ participant_jid: string }>
      ).map((r) => r.participant_jid),
    );

    const insertPart = db.prepare(`
      INSERT INTO session_participants
        (id, session_id, participant_jid, user_id, display_name, role, joined_at, left_at, duration_seconds)
      VALUES (?, ?, ?, NULL, ?, ?, ?, NULL, 0)
    `);

    for (const p of parsed.data.participants) {
      if (!existingJids.has(p.id)) {
        insertPart.run(`sp_${nanoid(10)}`, id, p.id, p.displayName, p.role, nowIso);
        existingJids.add(p.id);
      }
    }

    db.prepare(`
      UPDATE call_sessions
      SET duration_seconds = ?,
          peak_participants = ?,
          total_participants = ?
      WHERE id = ?
    `).run(durationSec, peak, existingJids.size, id);

    if (row.room_id) {
      db.prepare(
        "UPDATE rooms SET active_participants_count = ?, status = CASE WHEN ? > 0 THEN 'LIVE' ELSE status END, last_active_at = ? WHERE id = ?",
      ).run(currentCount, currentCount, nowIso, String(row.room_id));
    }

    return { ok: true, durationSeconds: durationSec, peakParticipants: peak };
  });

  app.post('/api/sessions/:id/end', { preHandler: requireAuth }, async (request, reply) => {
    const { id } = request.params as { id: string };
    const db = getDb();
    const row = db.prepare('SELECT * FROM call_sessions WHERE id = ?').get(id) as
      | Record<string, unknown>
      | undefined;
    if (!row) {
      return reply.code(404).send({ error: 'Session not found' });
    }

    const now = new Date();
    const nowIso = now.toISOString();
    const durationSec = Math.max(
      1,
      Math.floor((now.getTime() - new Date(String(row.started_at)).getTime()) / 1000),
    );

    db.prepare(`
      UPDATE call_sessions
      SET status = 'ENDED', ended_at = ?, duration_seconds = ?
      WHERE id = ?
    `).run(nowIso, durationSec, id);

    db.prepare(`
      UPDATE session_participants
      SET left_at = COALESCE(left_at, ?),
          duration_seconds = CASE
            WHEN duration_seconds = 0 THEN MAX(1, CAST((julianday(?) - julianday(joined_at)) * 86400 AS INTEGER))
            ELSE duration_seconds
          END
      WHERE session_id = ?
    `).run(nowIso, nowIso, id);

    if (row.room_id) {
      db.prepare(`
        UPDATE rooms
        SET active_participants_count = 0,
            status = CASE WHEN status = 'LIVE' THEN 'IDLE' ELSE status END,
            updated_at = ?
        WHERE id = ?
      `).run(nowIso, String(row.room_id));
      scheduleTempRoomExpiration(String(row.room_id));
    }

    updateUserCallState(request.authUser!.id, String(row.room_slug), false);

    realtimeHub.broadcast({
      type: 'session.ended',
      roomId: row.room_id ? String(row.room_id) : undefined,
      roomSlug: String(row.room_slug),
      payload: { sessionId: id, durationSeconds: durationSec },
    });

    return { ok: true, durationSeconds: durationSec };
  });
}
