import fs from 'node:fs';
import path from 'node:path';
import { DatabaseSync } from 'node:sqlite';
import { env } from '../config/env.js';

let dbInstance: DatabaseSync | null = null;

export function getDb(customPath?: string): DatabaseSync {
  if (dbInstance) return dbInstance;
  const targetPath = customPath ?? env.databasePath;
  if (targetPath !== ':memory:') {
    fs.mkdirSync(path.dirname(targetPath), { recursive: true });
  }
  const db = new DatabaseSync(targetPath);
  db.exec('PRAGMA journal_mode = WAL;');
  db.exec('PRAGMA synchronous = NORMAL;');
  db.exec('PRAGMA foreign_keys = ON;');
  db.exec('PRAGMA busy_timeout = 5000;');
  db.exec('PRAGMA cache_size = -16000;');
  db.exec('PRAGMA temp_store = MEMORY;');
  db.exec('PRAGMA mmap_size = 67108864;');
  dbInstance = db;
  return db;
}

export function resetDbInstanceForTests(newDb?: DatabaseSync): void {
  if (dbInstance) {
    try {
      dbInstance.close();
    } catch {
      // ignore close errors during test teardown
    }
  }
  dbInstance = newDb ?? null;
}

export function initSchema(db: DatabaseSync): void {
  db.exec(`
    CREATE TABLE IF NOT EXISTS roles (
      id TEXT PRIMARY KEY,
      name TEXT NOT NULL,
      description TEXT NOT NULL DEFAULT '',
      color TEXT NOT NULL DEFAULT 'slate',
      is_system INTEGER NOT NULL DEFAULT 0,
      permissions_json TEXT NOT NULL,
      created_at TEXT NOT NULL,
      updated_at TEXT NOT NULL
    );

    CREATE TABLE IF NOT EXISTS users (
      id TEXT PRIMARY KEY,
      email TEXT NOT NULL UNIQUE COLLATE NOCASE,
      password_hash TEXT NOT NULL,
      name TEXT NOT NULL,
      role TEXT NOT NULL DEFAULT 'MEMBER',
      auth_source TEXT NOT NULL DEFAULT 'LOCAL',
      external_id TEXT,
      avatar_url TEXT,
      department TEXT,
      is_active INTEGER NOT NULL DEFAULT 1,
      token_version INTEGER NOT NULL DEFAULT 1,
      last_login_at TEXT,
      created_at TEXT NOT NULL,
      updated_at TEXT NOT NULL
    );

    CREATE TABLE IF NOT EXISTS presets (
      id TEXT PRIMARY KEY,
      name TEXT NOT NULL,
      slug TEXT NOT NULL UNIQUE,
      description TEXT NOT NULL DEFAULT '',
      icon TEXT NOT NULL DEFAULT 'sliders',
      accent_color TEXT NOT NULL DEFAULT '#6366f1',
      is_system INTEGER NOT NULL DEFAULT 0,
      config_json TEXT NOT NULL,
      created_at TEXT NOT NULL,
      updated_at TEXT NOT NULL
    );

    CREATE TABLE IF NOT EXISTS rooms (
      id TEXT PRIMARY KEY,
      name TEXT NOT NULL,
      slug TEXT NOT NULL UNIQUE,
      description TEXT NOT NULL DEFAULT '',
      room_type TEXT NOT NULL CHECK(room_type IN ('PERMANENT', 'TEMPORARY')),
      status TEXT NOT NULL DEFAULT 'IDLE' CHECK(status IN ('IDLE', 'LIVE', 'LOCKED', 'ARCHIVED')),
      preset_id TEXT REFERENCES presets(id) ON DELETE SET NULL,
      owner_id TEXT NOT NULL REFERENCES users(id) ON DELETE CASCADE,
      password TEXT,
      lobby_enabled INTEGER NOT NULL DEFAULT 0,
      allow_public_join INTEGER NOT NULL DEFAULT 0,
      max_participants INTEGER NOT NULL DEFAULT 0,
      config_override_json TEXT NOT NULL DEFAULT '{}',
      notes TEXT NOT NULL DEFAULT '',
      agenda_json TEXT NOT NULL DEFAULT '[]',
      allowed_user_ids_json TEXT NOT NULL DEFAULT '[]',
      active_participants_count INTEGER NOT NULL DEFAULT 0,
      last_active_at TEXT,
      expires_at TEXT,
      created_at TEXT NOT NULL,
      updated_at TEXT NOT NULL
    );

    CREATE TABLE IF NOT EXISTS room_invites (
      id TEXT PRIMARY KEY,
      room_id TEXT NOT NULL REFERENCES rooms(id) ON DELETE CASCADE,
      code TEXT NOT NULL UNIQUE,
      role TEXT NOT NULL CHECK(role IN ('MODERATOR', 'GUEST')),
      label TEXT NOT NULL DEFAULT '',
      max_uses INTEGER,
      uses_count INTEGER NOT NULL DEFAULT 0,
      expires_at TEXT,
      is_revoked INTEGER NOT NULL DEFAULT 0,
      created_by_id TEXT NOT NULL REFERENCES users(id) ON DELETE CASCADE,
      created_at TEXT NOT NULL
    );

    CREATE TABLE IF NOT EXISTS scheduled_meetings (
      id TEXT PRIMARY KEY,
      title TEXT NOT NULL,
      description TEXT NOT NULL DEFAULT '',
      room_id TEXT NOT NULL REFERENCES rooms(id) ON DELETE CASCADE,
      organizer_id TEXT NOT NULL REFERENCES users(id) ON DELETE CASCADE,
      starts_at TEXT NOT NULL,
      ends_at TEXT NOT NULL,
      timezone TEXT NOT NULL DEFAULT 'Europe/Moscow',
      recurrence TEXT NOT NULL DEFAULT 'NONE' CHECK(recurrence IN ('NONE', 'DAILY', 'WEEKLY', 'MONTHLY')),
      status TEXT NOT NULL DEFAULT 'SCHEDULED' CHECK(status IN ('SCHEDULED', 'LIVE', 'COMPLETED', 'CANCELLED')),
      invitees_json TEXT NOT NULL DEFAULT '[]',
      guest_invite_code TEXT,
      moderator_invite_code TEXT,
      created_at TEXT NOT NULL,
      updated_at TEXT NOT NULL
    );

    CREATE TABLE IF NOT EXISTS call_sessions (
      id TEXT PRIMARY KEY,
      room_id TEXT REFERENCES rooms(id) ON DELETE SET NULL,
      room_name TEXT NOT NULL,
      room_slug TEXT NOT NULL,
      started_at TEXT NOT NULL,
      ended_at TEXT,
      duration_seconds INTEGER NOT NULL DEFAULT 0,
      peak_participants INTEGER NOT NULL DEFAULT 0,
      total_participants INTEGER NOT NULL DEFAULT 0,
      status TEXT NOT NULL DEFAULT 'ACTIVE' CHECK(status IN ('ACTIVE', 'ENDED')),
      source TEXT NOT NULL DEFAULT 'PANEL' CHECK(source IN ('PANEL', 'PROSODY_WEBHOOK', 'DEMO'))
    );

    CREATE TABLE IF NOT EXISTS session_participants (
      id TEXT PRIMARY KEY,
      session_id TEXT NOT NULL REFERENCES call_sessions(id) ON DELETE CASCADE,
      participant_jid TEXT NOT NULL,
      user_id TEXT,
      display_name TEXT NOT NULL,
      role TEXT NOT NULL DEFAULT 'PARTICIPANT' CHECK(role IN ('MODERATOR', 'PARTICIPANT', 'GUEST')),
      joined_at TEXT NOT NULL,
      left_at TEXT,
      duration_seconds INTEGER NOT NULL DEFAULT 0
    );

    CREATE TABLE IF NOT EXISTS recordings (
      id TEXT PRIMARY KEY,
      room_id TEXT REFERENCES rooms(id) ON DELETE SET NULL,
      room_slug TEXT NOT NULL,
      room_name TEXT NOT NULL,
      session_id TEXT REFERENCES call_sessions(id) ON DELETE SET NULL,
      title TEXT NOT NULL,
      filename TEXT NOT NULL,
      file_size_bytes INTEGER NOT NULL DEFAULT 0,
      duration_seconds INTEGER NOT NULL DEFAULT 0,
      mime_type TEXT NOT NULL DEFAULT 'video/mp4',
      status TEXT NOT NULL DEFAULT 'READY' CHECK(status IN ('RECORDING', 'PROCESSING', 'READY', 'FAILED')),
      jibri_session_id TEXT,
      recorded_by TEXT,
      created_at TEXT NOT NULL
    );

    CREATE TABLE IF NOT EXISTS webhook_events (
      id TEXT PRIMARY KEY,
      source TEXT NOT NULL CHECK(source IN ('PROSODY', 'JIBRI', 'JICOFO', 'CUSTOM')),
      event_type TEXT NOT NULL,
      room_slug TEXT,
      payload_json TEXT NOT NULL,
      verified INTEGER NOT NULL DEFAULT 0,
      processed_ok INTEGER NOT NULL DEFAULT 1,
      error_message TEXT,
      created_at TEXT NOT NULL
    );

    CREATE TABLE IF NOT EXISTS settings (
      key TEXT PRIMARY KEY,
      value_json TEXT NOT NULL,
      updated_at TEXT NOT NULL
    );

    CREATE TABLE IF NOT EXISTS push_subscriptions (
      id TEXT PRIMARY KEY,
      user_id TEXT NOT NULL REFERENCES users(id) ON DELETE CASCADE,
      endpoint TEXT NOT NULL UNIQUE,
      p256dh TEXT NOT NULL,
      auth TEXT NOT NULL,
      user_agent TEXT,
      created_at TEXT NOT NULL,
      updated_at TEXT NOT NULL
    );

    CREATE INDEX IF NOT EXISTS idx_push_subscriptions_user ON push_subscriptions(user_id);

    CREATE INDEX IF NOT EXISTS idx_rooms_slug ON rooms(slug);
    CREATE INDEX IF NOT EXISTS idx_rooms_status ON rooms(status);
    CREATE INDEX IF NOT EXISTS idx_rooms_type_expires ON rooms(room_type, expires_at);
    CREATE INDEX IF NOT EXISTS idx_invites_code ON room_invites(code);
    CREATE INDEX IF NOT EXISTS idx_invites_room ON room_invites(room_id);
    CREATE INDEX IF NOT EXISTS idx_schedules_starts ON scheduled_meetings(starts_at);
    CREATE INDEX IF NOT EXISTS idx_sessions_room ON call_sessions(room_slug);
    CREATE INDEX IF NOT EXISTS idx_sessions_slug_status ON call_sessions(room_slug, status);
    CREATE INDEX IF NOT EXISTS idx_sessions_started ON call_sessions(started_at);
    CREATE INDEX IF NOT EXISTS idx_session_participants_session ON session_participants(session_id);
    CREATE INDEX IF NOT EXISTS idx_recordings_room ON recordings(room_slug);
    CREATE INDEX IF NOT EXISTS idx_recordings_created ON recordings(created_at);
    CREATE INDEX IF NOT EXISTS idx_webhooks_created ON webhook_events(created_at);
  `);

  // Safe schema migrations for existing SQLite databases
  const roomCols = db.prepare('PRAGMA table_info(rooms)').all() as Array<{ name: string }>;
  if (!roomCols.some((c) => c.name === 'allow_public_join')) {
    db.exec('ALTER TABLE rooms ADD COLUMN allow_public_join INTEGER NOT NULL DEFAULT 0;');
  }

  const userCols = db.prepare('PRAGMA table_info(users)').all() as Array<{ name: string }>;
  if (!userCols.some((c) => c.name === 'auth_source')) {
    db.exec("ALTER TABLE users ADD COLUMN auth_source TEXT NOT NULL DEFAULT 'LOCAL';");
  }
  if (!userCols.some((c) => c.name === 'external_id')) {
    db.exec('ALTER TABLE users ADD COLUMN external_id TEXT;');
  }
  if (!userCols.some((c) => c.name === 'token_version')) {
    db.exec('ALTER TABLE users ADD COLUMN token_version INTEGER NOT NULL DEFAULT 1;');
  }

  // Safely migrate legacy users table that had CHECK(role IN ('ADMIN', 'MODERATOR', 'MEMBER'))
  const usersTableMeta = db
    .prepare("SELECT sql FROM sqlite_master WHERE type = 'table' AND name = 'users'")
    .get() as { sql?: string } | undefined;
  if (usersTableMeta?.sql && /CHECK\s*\(\s*role\s+IN/i.test(usersTableMeta.sql)) {
    db.exec('PRAGMA foreign_keys = OFF;');
    try {
      db.exec(`
        BEGIN IMMEDIATE;
        CREATE TABLE users_migrated (
          id TEXT PRIMARY KEY,
          email TEXT NOT NULL UNIQUE COLLATE NOCASE,
          password_hash TEXT NOT NULL,
          name TEXT NOT NULL,
          role TEXT NOT NULL DEFAULT 'MEMBER',
          auth_source TEXT NOT NULL DEFAULT 'LOCAL',
          external_id TEXT,
          avatar_url TEXT,
          department TEXT,
          is_active INTEGER NOT NULL DEFAULT 1,
          token_version INTEGER NOT NULL DEFAULT 1,
          last_login_at TEXT,
          created_at TEXT NOT NULL,
          updated_at TEXT NOT NULL
        );
        INSERT INTO users_migrated
          (id, email, password_hash, name, role, auth_source, external_id, avatar_url, department, is_active, token_version, last_login_at, created_at, updated_at)
        SELECT
          id, email, password_hash, name, role, auth_source, external_id, avatar_url, department, is_active, token_version, last_login_at, created_at, updated_at
        FROM users;
        DROP TABLE users;
        ALTER TABLE users_migrated RENAME TO users;
        COMMIT;
      `);
    } catch (err) {
      try {
        db.exec('ROLLBACK;');
      } catch {
        // ignore rollback error
      }
      throw err;
    } finally {
      db.exec('PRAGMA foreign_keys = ON;');
    }
  }

  db.exec('CREATE INDEX IF NOT EXISTS idx_users_external ON users(auth_source, external_id);');
}
