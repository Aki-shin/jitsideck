import {
  DEFAULT_JITSI_CONFIG,
  mergeJitsiConfig,
  type JitsiRoomConfig,
  type PresetDTO,
  type RoomDTO,
  type RoomStatus,
  type RoomType,
} from '@jitsideck/shared';
import { getDb } from '../db/client.js';

export function safeJsonParse<T>(raw: unknown, fallback: T): T {
  if (typeof raw !== 'string') return fallback;
  try {
    return JSON.parse(raw) as T;
  } catch {
    return fallback;
  }
}

export function mapPresetRow(row: Record<string, unknown>): PresetDTO {
  return {
    id: String(row.id),
    name: String(row.name),
    slug: String(row.slug),
    description: String(row.description ?? ''),
    icon: String(row.icon ?? 'sliders'),
    accentColor: String(row.accent_color ?? '#6366f1'),
    isSystem: Number(row.is_system) === 1,
    config: mergeJitsiConfig(
      DEFAULT_JITSI_CONFIG,
      safeJsonParse<Partial<JitsiRoomConfig>>(row.config_json, {}),
    ),
    createdAt: String(row.created_at),
    updatedAt: String(row.updated_at),
  };
}

export function mapRoomRow(row: Record<string, unknown>): RoomDTO {
  const presetConfig = row.preset_config_json
    ? mergeJitsiConfig(
        DEFAULT_JITSI_CONFIG,
        safeJsonParse<Partial<JitsiRoomConfig>>(row.preset_config_json, {}),
      )
    : DEFAULT_JITSI_CONFIG;

  const configOverride = safeJsonParse<Partial<JitsiRoomConfig>>(row.config_override_json, {});
  const lobbyEnabled = Number(row.lobby_enabled) === 1;
  const maxParticipants = Number(row.max_participants ?? 0);

  const effectiveConfig = mergeJitsiConfig(presetConfig, {
    ...configOverride,
    enableLobby: lobbyEnabled,
    maxParticipants: maxParticipants || configOverride.maxParticipants || presetConfig.maxParticipants,
  });

  return {
    id: String(row.id),
    name: String(row.name),
    slug: String(row.slug),
    description: String(row.description ?? ''),
    roomType: String(row.room_type) as RoomType,
    status: String(row.status) as RoomStatus,
    presetId: row.preset_id ? String(row.preset_id) : null,
    presetName: row.preset_name ? String(row.preset_name) : null,
    ownerId: String(row.owner_id),
    ownerName: row.owner_name ? String(row.owner_name) : undefined,
    password: row.password ? String(row.password) : null,
    lobbyEnabled,
    allowPublicJoin: Number(row.allow_public_join ?? 0) === 1,
    maxParticipants,
    configOverride,
    effectiveConfig,
    allowedUserIds: safeJsonParse<string[]>(row.allowed_user_ids_json, []),
    activeParticipantsCount: Number(row.active_participants_count ?? 0),
    lastActiveAt: row.last_active_at ? String(row.last_active_at) : null,
    expiresAt: row.expires_at ? String(row.expires_at) : null,
    createdAt: String(row.created_at),
    updatedAt: String(row.updated_at),
  };
}

export const ROOM_SELECT_SQL = `
  SELECT r.*,
         p.name AS preset_name,
         p.config_json AS preset_config_json,
         u.name AS owner_name
  FROM rooms r
  LEFT JOIN presets p ON r.preset_id = p.id
  LEFT JOIN users u ON r.owner_id = u.id
`;

export function findRoomByIdOrSlug(idOrSlug: string): RoomDTO | null {
  const db = getDb();
  const row = db
    .prepare(`${ROOM_SELECT_SQL} WHERE r.id = ? OR r.slug = ? LIMIT 1`)
    .get(idOrSlug, idOrSlug) as Record<string, unknown> | undefined;
  return row ? mapRoomRow(row) : null;
}
