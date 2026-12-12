import type { FastifyInstance } from 'fastify';
import { nanoid } from 'nanoid';
import { z } from 'zod';
import { DEFAULT_JITSI_CONFIG, mergeJitsiConfig, slugifyRoomName } from '@jitsideck/shared';
import { getDb } from '../db/client.js';
import { requireAuth, requireRoles } from '../services/auth.service.js';
import { mapPresetRow } from '../services/room-mapper.js';

const jitsiConfigSchema = z
  .object({
    startWithAudioMuted: z.boolean().optional(),
    startWithVideoMuted: z.boolean().optional(),
    prejoinPageEnabled: z.boolean().optional(),
    enableLobby: z.boolean().optional(),
    requireDisplayName: z.boolean().optional(),
    enableRecording: z.boolean().optional(),
    enableLiveStreaming: z.boolean().optional(),
    enableScreenSharing: z.boolean().optional(),
    enableWhiteboard: z.boolean().optional(),
    enablePolls: z.boolean().optional(),
    enableChat: z.boolean().optional(),
    enableReactions: z.boolean().optional(),
    enableRaiseHand: z.boolean().optional(),
    startInTileView: z.boolean().optional(),
    disableRemoteMute: z.boolean().optional(),
    enableNoisyMicDetection: z.boolean().optional(),
    resolution: z.union([z.literal(360), z.literal(480), z.literal(720), z.literal(1080)]).optional(),
    maxParticipants: z.number().int().min(0).max(1000).optional(),
    defaultLanguage: z.string().max(10).optional(),
    toolbarButtons: z.array(z.string()).optional(),
  })
  .partial();

const presetCreateSchema = z.object({
  name: z.string().min(2, 'Enter preset name').max(80),
  slug: z.string().max(60).optional(),
  description: z.string().max(300).default(''),
  icon: z.string().max(40).default('sliders'),
  accentColor: z.string().max(20).default('#6366f1'),
  config: jitsiConfigSchema.default({}),
});

export async function presetsRoutes(app: FastifyInstance): Promise<void> {
  app.get('/api/presets', { preHandler: requireAuth }, async () => {
    const db = getDb();
    const rows = db
      .prepare('SELECT * FROM presets ORDER BY is_system DESC, created_at ASC')
      .all() as Record<string, unknown>[];
    return { presets: rows.map(mapPresetRow) };
  });

  app.post(
    '/api/presets',
    { preHandler: requireRoles(['ADMIN', 'MODERATOR']) },
    async (request, reply) => {
      const parsed = presetCreateSchema.safeParse(request.body);
      if (!parsed.success) {
        return reply.code(400).send({ error: parsed.error.issues[0]?.message ?? 'Validation error' });
      }

      const db = getDb();
      const baseSlug = slugifyRoomName(parsed.data.slug || parsed.data.name) || `preset-${nanoid(6)}`;
      const exists = db.prepare('SELECT id FROM presets WHERE slug = ?').get(baseSlug);
      const slug = exists ? `${baseSlug}-${nanoid(4)}` : baseSlug;

      const id = `preset_${nanoid(10)}`;
      const now = new Date().toISOString();
      const fullConfig = mergeJitsiConfig(DEFAULT_JITSI_CONFIG, parsed.data.config);

      db.prepare(`
        INSERT INTO presets (id, name, slug, description, icon, accent_color, is_system, config_json, created_at, updated_at)
        VALUES (?, ?, ?, ?, ?, ?, 0, ?, ?, ?)
      `).run(
        id,
        parsed.data.name.trim(),
        slug,
        parsed.data.description,
        parsed.data.icon,
        parsed.data.accentColor,
        JSON.stringify(fullConfig),
        now,
        now,
      );

      const row = db.prepare('SELECT * FROM presets WHERE id = ?').get(id) as Record<string, unknown>;
      return reply.code(201).send({ preset: mapPresetRow(row) });
    },
  );

  app.patch(
    '/api/presets/:id',
    { preHandler: requireRoles(['ADMIN', 'MODERATOR']) },
    async (request, reply) => {
      const { id } = request.params as { id: string };
      const parsed = presetCreateSchema.partial().safeParse(request.body);
      if (!parsed.success) {
        return reply.code(400).send({ error: parsed.error.issues[0]?.message ?? 'Validation error' });
      }

      const db = getDb();
      const row = db.prepare('SELECT * FROM presets WHERE id = ?').get(id) as
        | Record<string, unknown>
        | undefined;
      if (!row) {
        return reply.code(404).send({ error: 'Preset not found' });
      }

      const current = mapPresetRow(row);
      const nextConfig = parsed.data.config
        ? mergeJitsiConfig(current.config, parsed.data.config)
        : current.config;

      const now = new Date().toISOString();
      db.prepare(`
        UPDATE presets
        SET name = ?, description = ?, icon = ?, accent_color = ?, config_json = ?, updated_at = ?
        WHERE id = ?
      `).run(
        parsed.data.name?.trim() ?? current.name,
        parsed.data.description ?? current.description,
        parsed.data.icon ?? current.icon,
        parsed.data.accentColor ?? current.accentColor,
        JSON.stringify(nextConfig),
        now,
        id,
      );

      const updated = db.prepare('SELECT * FROM presets WHERE id = ?').get(id) as Record<
        string,
        unknown
      >;
      return { preset: mapPresetRow(updated) };
    },
  );

  app.delete(
    '/api/presets/:id',
    { preHandler: requireRoles(['ADMIN', 'MODERATOR']) },
    async (request, reply) => {
      const { id } = request.params as { id: string };
      const db = getDb();
      const row = db.prepare('SELECT is_system FROM presets WHERE id = ?').get(id) as
        | { is_system: number }
        | undefined;
      if (!row) {
        return reply.code(404).send({ error: 'Preset not found' });
      }
      if (row.is_system === 1 && request.authUser?.role !== 'ADMIN') {
        return reply.code(403).send({ error: 'Only an administrator can delete a system preset' });
      }
      db.prepare('DELETE FROM presets WHERE id = ?').run(id);
      return { ok: true };
    },
  );
}
