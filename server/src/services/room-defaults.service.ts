import {
  DEFAULT_JITSI_CONFIG,
  mergeJitsiConfig,
  type JitsiRoomConfig,
  type RoomDefaultsDTO,
} from '@jitsideck/shared';
import { getDb } from '../db/client.js';

const ROOM_DEFAULTS_KEY = 'room_default_settings';

let cachedDb: ReturnType<typeof getDb> | null = null;
let cachedDefaults: RoomDefaultsDTO | null = null;

export function clearRoomDefaultsCache(): void {
  cachedDb = null;
  cachedDefaults = null;
}

export function getFactoryRoomDefaults(): RoomDefaultsDTO {
  return {
    lobbyEnabled: false,
    allowPublicJoin: false,
    maxParticipants: 0,
    config: {
      ...DEFAULT_JITSI_CONFIG,
      toolbarButtons: [...DEFAULT_JITSI_CONFIG.toolbarButtons],
    },
  };
}

export function getStoredRoomDefaults(): RoomDefaultsDTO {
  const db = getDb();
  if (cachedDefaults && cachedDb === db) {
    return cachedDefaults;
  }

  const factory = getFactoryRoomDefaults();
  const row = db
    .prepare('SELECT value_json FROM settings WHERE key = ?')
    .get(ROOM_DEFAULTS_KEY) as { value_json: string } | undefined;

  if (!row) {
    cachedDb = db;
    cachedDefaults = factory;
    return factory;
  }

  try {
    const parsed = JSON.parse(row.value_json) as Partial<RoomDefaultsDTO>;
    const lobbyEnabled = Boolean(parsed.lobbyEnabled ?? factory.lobbyEnabled);
    const maxParticipants = Math.max(0, Number(parsed.maxParticipants ?? factory.maxParticipants) || 0);
    const config = mergeJitsiConfig(DEFAULT_JITSI_CONFIG, {
      ...(parsed.config ?? {}),
      enableLobby: lobbyEnabled,
      maxParticipants,
    });
    const merged: RoomDefaultsDTO = {
      lobbyEnabled,
      allowPublicJoin: Boolean(parsed.allowPublicJoin ?? factory.allowPublicJoin),
      maxParticipants,
      config,
    };
    cachedDb = db;
    cachedDefaults = merged;
    return merged;
  } catch {
    cachedDb = db;
    cachedDefaults = factory;
    return factory;
  }
}

export function updateStoredRoomDefaults(patch: {
  lobbyEnabled?: boolean;
  allowPublicJoin?: boolean;
  maxParticipants?: number;
  config?: Partial<JitsiRoomConfig>;
}): RoomDefaultsDTO {
  const current = getStoredRoomDefaults();
  const lobbyEnabled = patch.lobbyEnabled ?? current.lobbyEnabled;
  const allowPublicJoin = patch.allowPublicJoin ?? current.allowPublicJoin;
  const maxParticipants =
    patch.maxParticipants !== undefined
      ? Math.max(0, Math.min(1000, Number(patch.maxParticipants) || 0))
      : current.maxParticipants;

  const nextConfig = mergeJitsiConfig(current.config, {
    ...(patch.config ?? {}),
    enableLobby: lobbyEnabled,
    maxParticipants,
  });

  const next: RoomDefaultsDTO = {
    lobbyEnabled,
    allowPublicJoin,
    maxParticipants,
    config: nextConfig,
  };

  const db = getDb();
  db.prepare('INSERT OR REPLACE INTO settings (key, value_json, updated_at) VALUES (?, ?, ?)').run(
    ROOM_DEFAULTS_KEY,
    JSON.stringify(next),
    new Date().toISOString(),
  );
  cachedDb = db;
  cachedDefaults = next;
  return next;
}

export function resetStoredRoomDefaults(): RoomDefaultsDTO {
  const factory = getFactoryRoomDefaults();
  const db = getDb();
  db.prepare('INSERT OR REPLACE INTO settings (key, value_json, updated_at) VALUES (?, ?, ?)').run(
    ROOM_DEFAULTS_KEY,
    JSON.stringify(factory),
    new Date().toISOString(),
  );
  cachedDb = db;
  cachedDefaults = factory;
  return factory;
}
