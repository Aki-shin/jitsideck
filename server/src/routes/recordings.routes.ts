import fs from 'node:fs';
import path from 'node:path';
import type { FastifyInstance } from 'fastify';
import { nanoid } from 'nanoid';
import { z } from 'zod';
import type { RecordingDTO, RecordingStatus } from '@jitsideck/shared';
import { getDb } from '../db/client.js';
import { requireAuth, requireRoles } from '../services/auth.service.js';
import { getStoredSettings } from '../services/jitsi-jwt.service.js';
import { realtimeHub } from '../services/realtime.service.js';
import { findRoomByIdOrSlug } from '../services/room-mapper.js';

const registerRecordingSchema = z.object({
  roomSlug: z.string().min(1),
  title: z.string().min(2).max(160).optional(),
  filename: z.string().min(1).max(255),
  fileSizeBytes: z.number().int().min(0).default(0),
  durationSeconds: z.number().int().min(0).default(0),
  mimeType: z.string().default('video/mp4'),
  jibriSessionId: z.string().optional(),
});

interface CachedRecFile {
  fullPath: string;
  size: number;
}

let recIndexCache: {
  baseDir: string;
  builtAt: number;
  files: Map<string, CachedRecFile>;
} | null = null;

function invalidateRecordingIndex(): void {
  recIndexCache = null;
}

function getRecordingFileIndex(forceRefresh = false): Map<string, CachedRecFile> {
  const settings = getStoredSettings();
  const baseDir = path.resolve(settings.recordingsDir);
  const now = Date.now();
  if (
    !forceRefresh &&
    recIndexCache &&
    recIndexCache.baseDir === baseDir &&
    now - recIndexCache.builtAt < 5_000
  ) {
    return recIndexCache.files;
  }

  const files = new Map<string, CachedRecFile>();
  if (fs.existsSync(baseDir)) {
    try {
      for (const entry of fs.readdirSync(baseDir, { withFileTypes: true })) {
        const full = path.join(baseDir, entry.name);
        if (entry.isFile()) {
          files.set(entry.name, { fullPath: full, size: fs.statSync(full).size });
        } else if (entry.isDirectory()) {
          for (const nested of fs.readdirSync(full, { withFileTypes: true })) {
            if (nested.isFile() && !files.has(nested.name)) {
              const nestedPath = path.join(full, nested.name);
              files.set(nested.name, { fullPath: nestedPath, size: fs.statSync(nestedPath).size });
            }
          }
        }
      }
    } catch {
      // ignore unreadable directory entries
    }
  }

  recIndexCache = { baseDir, builtAt: now, files };
  return files;
}

function resolveRecordingFilePath(filename: string): string | null {
  const safeName = path.basename(filename);
  const hit = getRecordingFileIndex().get(safeName);
  if (hit && fs.existsSync(hit.fullPath)) return hit.fullPath;
  const fresh = getRecordingFileIndex(true).get(safeName);
  return fresh ? fresh.fullPath : null;
}

function mapRecordingRow(
  row: Record<string, unknown>,
  fileIndex: Map<string, CachedRecFile> = getRecordingFileIndex(),
): RecordingDTO {
  const filename = String(row.filename);
  const hit = fileIndex.get(path.basename(filename));
  return {
    id: String(row.id),
    roomId: row.room_id ? String(row.room_id) : null,
    roomSlug: String(row.room_slug),
    roomName: String(row.room_name),
    sessionId: row.session_id ? String(row.session_id) : null,
    title: String(row.title),
    filename,
    fileSizeBytes: hit ? hit.size : Number(row.file_size_bytes ?? 0),
    durationSeconds: Number(row.duration_seconds ?? 0),
    mimeType: String(row.mime_type ?? 'video/mp4'),
    status: String(row.status) as RecordingStatus,
    jibriSessionId: row.jibri_session_id ? String(row.jibri_session_id) : null,
    recordedBy: row.recorded_by ? String(row.recorded_by) : null,
    hasFile: Boolean(hit),
    createdAt: String(row.created_at),
  };
}

export async function recordingsRoutes(app: FastifyInstance): Promise<void> {
  app.get('/api/recordings', { preHandler: requireAuth }, async (request) => {
    const query = request.query as { roomSlug?: string };
    const db = getDb();
    const rows = query.roomSlug
      ? (db
          .prepare('SELECT * FROM recordings WHERE room_slug = ? ORDER BY created_at DESC')
          .all(query.roomSlug) as Record<string, unknown>[])
      : (db
          .prepare('SELECT * FROM recordings ORDER BY created_at DESC')
          .all() as Record<string, unknown>[]);

    const fileIndex = getRecordingFileIndex();
    return { recordings: rows.map((row) => mapRecordingRow(row, fileIndex)) };
  });

  // Scan RECORDINGS_DIR for new Jibri files not yet in DB
  app.post(
    '/api/recordings/scan',
    { preHandler: requireRoles(['ADMIN', 'MODERATOR']) },
    async () => {
      const settings = getStoredSettings();
      const baseDir = path.resolve(settings.recordingsDir);
      fs.mkdirSync(baseDir, { recursive: true });

      const found: Array<{ filename: string; size: number; jibriSessionId: string | null }> = [];
      const visit = (dir: string, sessionDir: string | null) => {
        for (const entry of fs.readdirSync(dir, { withFileTypes: true })) {
          const full = path.join(dir, entry.name);
          if (entry.isDirectory()) {
            visit(full, entry.name);
          } else if (/\.(mp4|webm|mkv)$/i.test(entry.name)) {
            found.push({
              filename: entry.name,
              size: fs.statSync(full).size,
              jibriSessionId: sessionDir,
            });
          }
        }
      };
      visit(baseDir, null);

      const db = getDb();
      let imported = 0;
      for (const f of found) {
        const exists = db.prepare('SELECT id FROM recordings WHERE filename = ?').get(f.filename);
        if (!exists) {
          const guessedSlug = f.filename.split('_')[0] || 'unknown-room';
          const room = findRoomByIdOrSlug(guessedSlug);
          const id = `rec_${nanoid(10)}`;
          db.prepare(`
            INSERT INTO recordings
              (id, room_id, room_slug, room_name, session_id, title, filename, file_size_bytes,
               duration_seconds, mime_type, status, jibri_session_id, recorded_by, created_at)
            VALUES (?, ?, ?, ?, NULL, ?, ?, ?, 0, ?, 'READY', ?, 'Jibri Scanner', ?)
          `).run(
            id,
            room?.id ?? null,
            room?.slug ?? guessedSlug,
            room?.name ?? guessedSlug,
            `Jibri Recording — ${room?.name ?? guessedSlug}`,
            f.filename,
            f.size,
            f.filename.endsWith('.webm') ? 'video/webm' : 'video/mp4',
            f.jibriSessionId,
            new Date().toISOString(),
          );
          imported += 1;
        }
      }

      invalidateRecordingIndex();
      return { ok: true, scannedFiles: found.length, imported };
    },
  );

  // Manually register a recording (e.g. from demo or external Jibri sync)
  app.post(
    '/api/recordings',
    { preHandler: requireRoles(['ADMIN', 'MODERATOR']) },
    async (request, reply) => {
      const parsed = registerRecordingSchema.safeParse(request.body);
      if (!parsed.success) {
        return reply.code(400).send({ error: parsed.error.issues[0]?.message ?? 'Validation error' });
      }
      const room = findRoomByIdOrSlug(parsed.data.roomSlug);
      const id = `rec_${nanoid(10)}`;
      const nowIso = new Date().toISOString();
      const db = getDb();

      db.prepare(`
        INSERT INTO recordings
          (id, room_id, room_slug, room_name, session_id, title, filename, file_size_bytes,
           duration_seconds, mime_type, status, jibri_session_id, recorded_by, created_at)
        VALUES (?, ?, ?, ?, NULL, ?, ?, ?, ?, ?, 'READY', ?, ?, ?)
      `).run(
        id,
        room?.id ?? null,
        room?.slug ?? parsed.data.roomSlug,
        room?.name ?? parsed.data.roomSlug,
        parsed.data.title || `Recording — ${room?.name ?? parsed.data.roomSlug}`,
        path.basename(parsed.data.filename),
        parsed.data.fileSizeBytes,
        parsed.data.durationSeconds,
        parsed.data.mimeType,
        parsed.data.jibriSessionId ?? `jibri_${nanoid(8)}`,
        request.authUser!.name,
        nowIso,
      );

      const row = db.prepare('SELECT * FROM recordings WHERE id = ?').get(id) as Record<
        string,
        unknown
      >;
      const recording = mapRecordingRow(row);
      realtimeHub.broadcast({
        type: 'recording.created',
        roomId: recording.roomId ?? undefined,
        roomSlug: recording.roomSlug,
        payload: { recording },
      });
      return reply.code(201).send({ recording });
    },
  );

  // HTTP Range streaming for video playback
  app.get('/api/recordings/:id/stream', { preHandler: requireAuth }, async (request, reply) => {
    const { id } = request.params as { id: string };
    const db = getDb();
    const row = db.prepare('SELECT * FROM recordings WHERE id = ?').get(id) as
      | Record<string, unknown>
      | undefined;
    if (!row) {
      return reply.code(404).send({ error: 'Recording not found' });
    }

    const filePath = resolveRecordingFilePath(String(row.filename));
    if (!filePath) {
      return reply
        .code(404)
        .send({ error: 'Video file has not been uploaded to RECORDINGS_DIR yet (demo metadata)' });
    }

    const stat = fs.statSync(filePath);
    const totalSize = stat.size;
    const mimeType = String(row.mime_type || 'video/mp4');
    const range = request.headers.range;

    if (range) {
      const match = /bytes=(\d+)-(\d*)/.exec(range);
      if (match) {
        const start = Number(match[1]);
        const end = match[2] ? Math.min(Number(match[2]), totalSize - 1) : totalSize - 1;
        if (start >= totalSize || start > end) {
          return reply.code(416).header('Content-Range', `bytes */${totalSize}`).send();
        }
        const chunkSize = end - start + 1;
        reply
          .code(206)
          .header('Content-Range', `bytes ${start}-${end}/${totalSize}`)
          .header('Accept-Ranges', 'bytes')
          .header('Content-Length', chunkSize)
          .header('Content-Type', mimeType);
        return reply.send(fs.createReadStream(filePath, { start, end }));
      }
    }

    reply
      .header('Content-Length', totalSize)
      .header('Accept-Ranges', 'bytes')
      .header('Content-Type', mimeType);
    return reply.send(fs.createReadStream(filePath));
  });

  app.delete(
    '/api/recordings/:id',
    { preHandler: requireRoles(['ADMIN', 'MODERATOR']) },
    async (request, reply) => {
      const { id } = request.params as { id: string };
      const db = getDb();
      const row = db.prepare('SELECT * FROM recordings WHERE id = ?').get(id) as
        | Record<string, unknown>
        | undefined;
      if (!row) {
        return reply.code(404).send({ error: 'Recording not found' });
      }

      const filePath = resolveRecordingFilePath(String(row.filename));
      if (filePath) {
        try {
          fs.unlinkSync(filePath);
        } catch {
          // ignore filesystem delete error
        }
      }

      invalidateRecordingIndex();
      db.prepare('DELETE FROM recordings WHERE id = ?').run(id);
      return { ok: true };
    },
  );
}
