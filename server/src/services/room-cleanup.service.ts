import { getDb } from '../db/client.js';
import { realtimeHub } from './realtime.service.js';

export const TEMP_ROOM_GRACE_MINUTES = 15;

export function scheduleTempRoomExpiration(roomId: string, graceMinutes = TEMP_ROOM_GRACE_MINUTES): void {
  const db = getDb();
  const expiresAt = new Date(Date.now() + graceMinutes * 60_000).toISOString();
  db.prepare(`
    UPDATE rooms
    SET expires_at = ?
    WHERE id = ? AND room_type = 'TEMPORARY'
  `).run(expiresAt, roomId);
}

export function clearTempRoomExpirationWhileLive(roomId: string): void {
  const db = getDb();
  // While active, push expiration far enough out (24h safety cap) so an ongoing call is never removed
  const safetyCap = new Date(Date.now() + 24 * 3600_000).toISOString();
  db.prepare(`
    UPDATE rooms
    SET expires_at = ?
    WHERE id = ? AND room_type = 'TEMPORARY'
  `).run(safetyCap, roomId);
}

export function purgeExpiredTemporaryRooms(): number {
  const db = getDb();
  const nowIso = new Date().toISOString();
  const expired = db
    .prepare(`
      SELECT id, slug
      FROM rooms
      WHERE room_type = 'TEMPORARY'
        AND status != 'LIVE'
        AND active_participants_count = 0
        AND expires_at IS NOT NULL
        AND expires_at <= ?
    `)
    .all(nowIso) as Array<{ id: string; slug: string }>;

  if (expired.length === 0) return 0;

  const del = db.prepare('DELETE FROM rooms WHERE id = ?');
  for (const room of expired) {
    del.run(room.id);
    realtimeHub.broadcast({
      type: 'room.updated',
      roomId: room.id,
      roomSlug: room.slug,
      payload: { deleted: true, reason: 'temporary_expired' },
    });
  }

  return expired.length;
}

export function startTempRoomCleanupWorker(intervalMs = 30_000): NodeJS.Timeout {
  const timer = setInterval(() => {
    try {
      purgeExpiredTemporaryRooms();
    } catch {
      // ignore transient errors during shutdown
    }
  }, intervalMs);
  timer.unref();
  return timer;
}
