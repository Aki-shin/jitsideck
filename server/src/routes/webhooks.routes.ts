import crypto from 'node:crypto';
import type { FastifyInstance, FastifyRequest } from 'fastify';
import { nanoid } from 'nanoid';
import type { WebhookEventDTO } from '@jitsideck/shared';
import { getDb } from '../db/client.js';
import { requirePermission } from '../services/auth.service.js';
import { getStoredSettings } from '../services/jitsi-jwt.service.js';
import { realtimeHub } from '../services/realtime.service.js';
import { scheduleTempRoomExpiration } from '../services/room-cleanup.service.js';
import { findRoomByIdOrSlug, safeJsonParse } from '../services/room-mapper.js';

function verifyWebhookRequest(request: FastifyRequest, rawBody: string): boolean {
  const settings = getStoredSettings();
  if (!settings.webhookSecret) return true;

  const directSecret = request.headers['x-jitsideck-secret'];
  if (typeof directSecret === 'string' && directSecret.length > 0) {
    const a = Buffer.from(directSecret);
    const b = Buffer.from(settings.webhookSecret);
    if (a.length === b.length && crypto.timingSafeEqual(a, b)) {
      return true;
    }
  }

  const signature = request.headers['x-jitsideck-signature'];
  if (typeof signature === 'string' && signature.startsWith('sha256=')) {
    const expected =
      'sha256=' +
      crypto.createHmac('sha256', settings.webhookSecret).update(rawBody).digest('hex');
    const a = Buffer.from(signature);
    const b = Buffer.from(expected);
    if (a.length === b.length && crypto.timingSafeEqual(a, b)) {
      return true;
    }
  }

  return false;
}

function mapWebhookRow(row: Record<string, unknown>): WebhookEventDTO {
  return {
    id: String(row.id),
    source: String(row.source) as WebhookEventDTO['source'],
    eventType: String(row.event_type),
    roomSlug: row.room_slug ? String(row.room_slug) : null,
    payload: safeJsonParse<Record<string, unknown>>(row.payload_json, {}),
    verified: Number(row.verified) === 1,
    processedOk: Number(row.processed_ok) === 1,
    errorMessage: row.error_message ? String(row.error_message) : null,
    createdAt: String(row.created_at),
  };
}

function processIncomingEvent(
  source: WebhookEventDTO['source'],
  payload: Record<string, unknown>,
  verified: boolean,
): WebhookEventDTO {
  const db = getDb();
  const nowIso = new Date().toISOString();
  const eventType = String(payload.eventType || payload.event || payload.type || 'unknown');
  const roomSlug = payload.roomSlug
    ? String(payload.roomSlug)
    : payload.room
      ? String(payload.room)
      : null;

  let processedOk = true;
  let errorMessage: string | null = null;

  try {
    if (source === 'PROSODY' && roomSlug) {
      const room = findRoomByIdOrSlug(roomSlug);
      if (eventType === 'room.created' || eventType === 'participant.joined') {
        const activeSession = db
          .prepare("SELECT * FROM call_sessions WHERE room_slug = ? AND status = 'ACTIVE' LIMIT 1")
          .get(roomSlug) as Record<string, unknown> | undefined;

        let sessionId = activeSession ? String(activeSession.id) : null;
        if (!sessionId) {
          sessionId = `ses_${nanoid(10)}`;
          db.prepare(`
            INSERT INTO call_sessions
              (id, room_id, room_name, room_slug, started_at, ended_at, duration_seconds, peak_participants, total_participants, status, source)
            VALUES (?, ?, ?, ?, ?, NULL, 0, 1, 1, 'ACTIVE', 'PROSODY_WEBHOOK')
          `).run(sessionId, room?.id ?? null, room?.name ?? roomSlug, roomSlug, nowIso);
        }

        if (eventType === 'participant.joined') {
          const pName = String(payload.displayName || payload.participantName || 'Participant');
          const pJid = String(payload.participantJid || `${roomSlug}/${nanoid(6)}`);
          const pRole = String(payload.role || 'PARTICIPANT').toUpperCase();
          db.prepare(`
            INSERT INTO session_participants
              (id, session_id, participant_jid, user_id, display_name, role, joined_at, left_at, duration_seconds)
            VALUES (?, ?, ?, NULL, ?, ?, ?, NULL, 0)
          `).run(
            `sp_${nanoid(10)}`,
            sessionId,
            pJid,
            pName,
            pRole === 'MODERATOR' ? 'MODERATOR' : pRole === 'GUEST' ? 'GUEST' : 'PARTICIPANT',
            nowIso,
          );
          const cntRow = db
            .prepare(
              'SELECT COUNT(*) AS cnt FROM session_participants WHERE session_id = ? AND left_at IS NULL',
            )
            .get(sessionId) as { cnt: number };
          db.prepare(
            'UPDATE call_sessions SET peak_participants = MAX(peak_participants, ?), total_participants = total_participants + 1 WHERE id = ?',
          ).run(cntRow.cnt, sessionId);
          if (room) {
            db.prepare(
              "UPDATE rooms SET status = 'LIVE', active_participants_count = ?, last_active_at = ? WHERE id = ?",
            ).run(cntRow.cnt, nowIso, room.id);
          }
        }
      } else if (eventType === 'room.destroyed' || eventType === 'conference.ended') {
        const activeSession = db
          .prepare("SELECT * FROM call_sessions WHERE room_slug = ? AND status = 'ACTIVE' LIMIT 1")
          .get(roomSlug) as Record<string, unknown> | undefined;
        if (activeSession) {
          const dur = Math.max(
            1,
            Math.floor((Date.now() - new Date(String(activeSession.started_at)).getTime()) / 1000),
          );
          db.prepare(
            "UPDATE call_sessions SET status = 'ENDED', ended_at = ?, duration_seconds = ? WHERE id = ?",
          ).run(nowIso, dur, String(activeSession.id));
        }
        if (room) {
          db.prepare(
            "UPDATE rooms SET status = CASE WHEN status = 'LIVE' THEN 'IDLE' ELSE status END, active_participants_count = 0 WHERE id = ?",
          ).run(room.id);
          scheduleTempRoomExpiration(room.id);
        }
      }
    }

    if (source === 'JIBRI' && eventType === 'recording.completed') {
      const slug = roomSlug || 'unknown-room';
      const room = findRoomByIdOrSlug(slug);
      const filename = String(payload.filename || `${slug}_${Date.now()}.mp4`);
      const recId = `rec_${nanoid(10)}`;
      db.prepare(`
        INSERT INTO recordings
          (id, room_id, room_slug, room_name, session_id, title, filename, file_size_bytes,
           duration_seconds, mime_type, status, jibri_session_id, recorded_by, created_at)
        VALUES (?, ?, ?, ?, NULL, ?, ?, ?, ?, ?, 'READY', ?, ?, ?)
      `).run(
        recId,
        room?.id ?? null,
        room?.slug ?? slug,
        room?.name ?? slug,
        String(payload.title || `Jibri Recording — ${room?.name ?? slug}`),
        filename,
        Number(payload.fileSizeBytes || 0),
        Number(payload.durationSeconds || 0),
        filename.endsWith('.webm') ? 'video/webm' : 'video/mp4',
        payload.jibriSessionId ? String(payload.jibriSessionId) : null,
        payload.recordedBy ? String(payload.recordedBy) : 'Jibri',
        nowIso,
      );
      realtimeHub.broadcast({
        type: 'recording.created',
        roomId: room?.id,
        roomSlug: slug,
        payload: { recordingId: recId, filename },
      });
    }
  } catch (err) {
    processedOk = false;
    errorMessage = err instanceof Error ? err.message : 'Webhook processing error';
  }

  const whId = `wh_${nanoid(10)}`;
  db.prepare(`
    INSERT INTO webhook_events
      (id, source, event_type, room_slug, payload_json, verified, processed_ok, error_message, created_at)
    VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?)
  `).run(
    whId,
    source,
    eventType,
    roomSlug,
    JSON.stringify(payload),
    verified ? 1 : 0,
    processedOk ? 1 : 0,
    errorMessage,
    nowIso,
  );

  const row = db.prepare('SELECT * FROM webhook_events WHERE id = ?').get(whId) as Record<
    string,
    unknown
  >;
  const eventDto = mapWebhookRow(row);
  realtimeHub.broadcast({
    type: 'webhook.received',
    roomSlug: roomSlug ?? undefined,
    payload: { event: eventDto },
  });
  return eventDto;
}

export async function webhooksRoutes(app: FastifyInstance): Promise<void> {
  app.get('/api/webhooks', { preHandler: requirePermission('canModerateRooms') }, async () => {
    const db = getDb();
    const rows = db
      .prepare('SELECT * FROM webhook_events ORDER BY created_at DESC LIMIT 100')
      .all() as Record<string, unknown>[];
    return { events: rows.map(mapWebhookRow) };
  });

  app.post('/api/webhooks/prosody', async (request, reply) => {
    const payload = (request.body as Record<string, unknown>) ?? {};
    const verified = verifyWebhookRequest(request, JSON.stringify(payload));
    if (!verified) {
      return reply.code(401).send({ error: 'Invalid signature or X-JitsiDeck-Secret' });
    }
    const event = processIncomingEvent('PROSODY', payload, true);
    return { ok: true, event };
  });

  app.post('/api/webhooks/jibri', async (request, reply) => {
    const payload = (request.body as Record<string, unknown>) ?? {};
    const verified = verifyWebhookRequest(request, JSON.stringify(payload));
    if (!verified) {
      return reply.code(401).send({ error: 'Invalid signature or X-JitsiDeck-Secret' });
    }
    const event = processIncomingEvent('JIBRI', payload, true);
    return { ok: true, event };
  });

  app.post(
    '/api/webhooks/test',
    { preHandler: requirePermission('canModerateRooms') },
    async (request) => {
      const body = (request.body as {
        source?: WebhookEventDTO['source'];
        eventType?: string;
        roomSlug?: string;
      }) ?? {};
      const source = body.source ?? 'PROSODY';
      const roomSlug = body.roomSlug ?? 'daily-standup';
      const eventType =
        body.eventType ?? (source === 'JIBRI' ? 'recording.completed' : 'room.created');

      const samplePayload: Record<string, unknown> =
        source === 'JIBRI'
          ? {
              eventType,
              roomSlug,
              filename: `${roomSlug}_${new Date().toISOString().slice(0, 10)}.mp4`,
              fileSizeBytes: 128_450_560,
              durationSeconds: 1840,
              jibriSessionId: `jibri_test_${nanoid(6)}`,
              recordedBy: request.authUser!.name,
            }
          : {
              eventType,
              roomSlug,
              displayName: request.authUser!.name,
              role: 'MODERATOR',
              simulatedByPanel: true,
            };

      const event = processIncomingEvent(source, samplePayload, true);
      return { ok: true, event };
    },
  );
}
