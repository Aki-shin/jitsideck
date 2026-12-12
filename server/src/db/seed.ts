import { nanoid } from 'nanoid';
import { BUILTIN_PRESETS } from '@jitsideck/shared';
import { env } from '../config/env.js';
import { getDb } from './client.js';
import { hashPassword } from '../services/auth.service.js';
import { getStoredSettings } from '../services/jitsi-jwt.service.js';

export function seedDatabase(): void {
  const db = getDb();
  const now = new Date();
  const nowIso = now.toISOString();

  // Ensure settings row is initialized
  getStoredSettings();

  // Seed built-in presets if missing
  const insertPreset = db.prepare(`
    INSERT OR IGNORE INTO presets
      (id, name, slug, description, icon, accent_color, is_system, config_json, created_at, updated_at)
    VALUES (?, ?, ?, ?, ?, ?, 1, ?, ?, ?)
  `);

  const presetIds: Record<string, string> = {};
  for (const preset of BUILTIN_PRESETS) {
    const existing = db
      .prepare('SELECT id FROM presets WHERE slug = ?')
      .get(preset.slug) as { id: string } | undefined;
    if (existing) {
      presetIds[preset.slug] = existing.id;
    } else {
      const id = `preset_${nanoid(10)}`;
      insertPreset.run(
        id,
        preset.name,
        preset.slug,
        preset.description,
        preset.icon,
        preset.accentColor,
        JSON.stringify(preset.config),
        nowIso,
        nowIso,
      );
      presetIds[preset.slug] = id;
    }
  }

  // Check if users already exist
  const userCountRow = db.prepare('SELECT COUNT(*) as cnt FROM users').get() as { cnt: number };
  if (userCountRow.cnt > 0) {
    return;
  }

  // Create default Admin, Moderator, and Member accounts
  const adminId = `usr_${nanoid(10)}`;
  const modId = `usr_${nanoid(10)}`;
  const memberId = `usr_${nanoid(10)}`;

  const insertUser = db.prepare(`
    INSERT INTO users
      (id, email, password_hash, name, role, avatar_url, department, is_active, last_login_at, created_at, updated_at)
    VALUES (?, ?, ?, ?, ?, ?, ?, 1, ?, ?, ?)
  `);

  insertUser.run(
    adminId,
    env.seedAdminEmail,
    hashPassword(env.seedAdminPassword),
    'Administrator',
    'ADMIN',
    null,
    null,
    nowIso,
    nowIso,
    nowIso,
  );

  if (!env.seedDemoData) {
    // Production clean start: create one ready-to-use permanent room and a default guest link
    const mainRoomId = `rm_${nanoid(10)}`;
    db.prepare(`
      INSERT INTO rooms
        (id, name, slug, description, room_type, status, preset_id, owner_id, password, lobby_enabled,
         max_participants, config_override_json, notes, agenda_json, allowed_user_ids_json,
         active_participants_count, last_active_at, expires_at, created_at, updated_at)
      VALUES (?, 'Main Meeting Room', 'main-room', '', 'PERMANENT', 'IDLE', NULL, ?, NULL, 0,
              0, ?, '', '[]', '[]', 0, NULL, NULL, ?, ?)
    `).run(
      mainRoomId,
      adminId,
      JSON.stringify({
        startWithAudioMuted: true,
        startWithVideoMuted: false,
        enableRecording: true,
        resolution: 720,
      }),
      nowIso,
      nowIso,
    );
    db.prepare(`
      INSERT INTO room_invites
        (id, room_id, code, role, label, max_uses, uses_count, expires_at, is_revoked, created_by_id, created_at)
      VALUES (?, ?, ?, 'GUEST', 'Guest link', NULL, 0, NULL, 0, ?, ?)
    `).run(`inv_${nanoid(10)}`, mainRoomId, `g-${nanoid(8)}`, adminId, nowIso);
    return;
  }

  insertUser.run(
    modId,
    'mod@jitsideck.local',
    hashPassword('mod12345'),
    'Elena Rivera',
    'MODERATOR',
    null,
    'Product Management',
    new Date(now.getTime() - 3600_000 * 3).toISOString(),
    nowIso,
    nowIso,
  );

  insertUser.run(
    memberId,
    'user@jitsideck.local',
    hashPassword('user12345'),
    'Daniel Park',
    'MEMBER',
    null,
    'Backend Engineering',
    new Date(now.getTime() - 3600_000 * 18).toISOString(),
    nowIso,
    nowIso,
  );

  // Seed initial rooms
  const insertRoom = db.prepare(`
    INSERT INTO rooms
      (id, name, slug, description, room_type, status, preset_id, owner_id, password, lobby_enabled,
       max_participants, config_override_json, notes, agenda_json, allowed_user_ids_json,
       active_participants_count, last_active_at, expires_at, created_at, updated_at)
    VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
  `);

  const standupRoomId = `rm_${nanoid(10)}`;
  const archRoomId = `rm_${nanoid(10)}`;
  const webinarRoomId = `rm_${nanoid(10)}`;
  const hrRoomId = `rm_${nanoid(10)}`;

  insertRoom.run(
    standupRoomId,
    'Daily Team Standup',
    'daily-standup',
    'Permanent room for morning engineering and product syncs.',
    'PERMANENT',
    'IDLE',
    presetIds['team-meeting'] ?? null,
    adminId,
    null,
    0,
    25,
    JSON.stringify({}),
    '## Standup guidelines\n- 2 minutes per participant\n- Move blockers to a separate breakout\n- Track action items in the issue tracker',
    JSON.stringify([
      { id: 'ag1', text: 'Review sprint progress and release blockers', done: true, durationMin: 5 },
      { id: 'ag2', text: 'Prosody JWT migration status', done: false, durationMin: 5 },
      { id: 'ag3', text: 'Verify TURN and media routing metrics', done: false, durationMin: 5 },
    ]),
    JSON.stringify([]),
    0,
    new Date(now.getTime() - 3600_000 * 2).toISOString(),
    null,
    nowIso,
    nowIso,
  );

  insertRoom.run(
    archRoomId,
    'Architecture Review',
    'arch-review',
    'Workshops, system design reviews, and interactive whiteboard sessions.',
    'PERMANENT',
    'IDLE',
    presetIds['workshop'] ?? null,
    modId,
    'arch2026',
    1,
    40,
    JSON.stringify({ enableWhiteboard: true }),
    '### Topic of the week\nScaling JVB streams and configuring Octo cascading for 200+ participants.',
    JSON.stringify([
      { id: 'ag4', text: 'JVB scaling architecture', done: false, durationMin: 20 },
      { id: 'ag5', text: 'High-availability discussion', done: false, durationMin: 25 },
    ]),
    JSON.stringify([]),
    0,
    new Date(now.getTime() - 3600_000 * 26).toISOString(),
    null,
    nowIso,
    nowIso,
  );

  insertRoom.run(
    webinarRoomId,
    'Q4 Release Demo Day',
    'release-demo-q4',
    'Presentation room with strict moderation, lobby, and Full HD video.',
    'TEMPORARY',
    'IDLE',
    presetIds['webinar'] ?? null,
    adminId,
    null,
    1,
    150,
    JSON.stringify({ resolution: 1080 }),
    '## Webinar outline\n1. Welcome remarks\n2. Live demo of JitsiDeck panel\n3. Q&A session (raise hand)',
    JSON.stringify([
      { id: 'ag6', text: 'Feature presentation', done: false, durationMin: 20 },
      { id: 'ag7', text: 'Audience Q&A session', done: false, durationMin: 15 },
    ]),
    JSON.stringify([]),
    0,
    null,
    new Date(now.getTime() + 86400_000 * 14).toISOString(),
    nowIso,
    nowIso,
  );

  insertRoom.run(
    hrRoomId,
    'Tech Hiring Interviews',
    'tech-interview',
    'Private room with waiting lobby for candidate interviews.',
    'PERMANENT',
    'LOCKED',
    presetIds['interview'] ?? null,
    modId,
    'hr-safe',
    1,
    6,
    JSON.stringify({ enableLobby: true }),
    'Candidate waits in lobby until admitted by the interviewer.',
    JSON.stringify([
      { id: 'ag8', text: 'Introduction & background', done: false, durationMin: 15 },
      { id: 'ag9', text: 'Live coding exercise with screen sharing', done: false, durationMin: 30 },
    ]),
    JSON.stringify([adminId, modId]),
    0,
    new Date(now.getTime() - 86400_000 * 2).toISOString(),
    null,
    nowIso,
    nowIso,
  );

  // Seed invite links for rooms
  const insertInvite = db.prepare(`
    INSERT INTO room_invites
      (id, room_id, code, role, label, max_uses, uses_count, expires_at, is_revoked, created_by_id, created_at)
    VALUES (?, ?, ?, ?, ?, ?, ?, ?, 0, ?, ?)
  `);

  const standupGuestCode = 'std-guest-' + nanoid(6);
  const standupModCode = 'std-mod-' + nanoid(6);
  const webinarGuestCode = 'web-guest-' + nanoid(6);
  const webinarModCode = 'web-mod-' + nanoid(6);

  insertInvite.run(
    `inv_${nanoid(10)}`,
    standupRoomId,
    standupGuestCode,
    'GUEST',
    'Permanent team link',
    null,
    14,
    null,
    adminId,
    nowIso,
  );
  insertInvite.run(
    `inv_${nanoid(10)}`,
    standupRoomId,
    standupModCode,
    'MODERATOR',
    'Standup host access',
    null,
    6,
    null,
    adminId,
    nowIso,
  );
  insertInvite.run(
    `inv_${nanoid(10)}`,
    webinarRoomId,
    webinarGuestCode,
    'GUEST',
    'Q4 webinar guests',
    150,
    3,
    new Date(now.getTime() + 86400_000 * 14).toISOString(),
    adminId,
    nowIso,
  );
  insertInvite.run(
    `inv_${nanoid(10)}`,
    webinarRoomId,
    webinarModCode,
    'MODERATOR',
    'Webinar speakers',
    5,
    1,
    new Date(now.getTime() + 86400_000 * 14).toISOString(),
    adminId,
    nowIso,
  );

  // Seed scheduled meetings
  const insertSchedule = db.prepare(`
    INSERT INTO scheduled_meetings
      (id, title, description, room_id, organizer_id, starts_at, ends_at, timezone, recurrence, status,
       invitees_json, guest_invite_code, moderator_invite_code, created_at, updated_at)
    VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, 'SCHEDULED', ?, ?, ?, ?, ?)
  `);

  const addHours = (h: number) => new Date(now.getTime() + h * 3600_000).toISOString();

  insertSchedule.run(
    `sch_${nanoid(10)}`,
    'Release Sync & Standup',
    'Self-hosted Jitsi cluster readiness check and sprint statuses.',
    standupRoomId,
    adminId,
    addHours(1.5),
    addHours(2.25),
    'Europe/Moscow',
    'DAILY',
    JSON.stringify(['mod@jitsideck.local', 'user@jitsideck.local']),
    standupGuestCode,
    standupModCode,
    nowIso,
    nowIso,
  );

  insertSchedule.run(
    `sch_${nanoid(10)}`,
    'WebRTC & JVB Architecture Review',
    'Discussing JVB high availability and TURN failover.',
    archRoomId,
    modId,
    addHours(22),
    addHours(23.5),
    'Europe/Moscow',
    'WEEKLY',
    JSON.stringify(['admin@jitsideck.local', 'user@jitsideck.local', 'devops@company.local']),
    null,
    null,
    nowIso,
    nowIso,
  );

  insertSchedule.run(
    `sch_${nanoid(10)}`,
    'Q4 Platform Demo Day',
    'Company-wide presentation with live audience Q&A.',
    webinarRoomId,
    adminId,
    addHours(48),
    addHours(49.5),
    'Europe/Moscow',
    'NONE',
    JSON.stringify(['all-team@company.local']),
    webinarGuestCode,
    webinarModCode,
    nowIso,
    nowIso,
  );

  // Seed historical call sessions over the last 7 days for rich Analytics
  const insertSession = db.prepare(`
    INSERT INTO call_sessions
      (id, room_id, room_name, room_slug, started_at, ended_at, duration_seconds, peak_participants, total_participants, status, source)
    VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, 'ENDED', ?)
  `);
  const insertPart = db.prepare(`
    INSERT INTO session_participants
      (id, session_id, participant_jid, user_id, display_name, role, joined_at, left_at, duration_seconds)
    VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?)
  `);

  const sampleSessions = [
    { daysAgo: 6, roomId: standupRoomId, roomName: 'Daily Team Standup', roomSlug: 'daily-standup', duration: 1320, peak: 8, total: 9, source: 'PROSODY_WEBHOOK' },
    { daysAgo: 5, roomId: archRoomId, roomName: 'Architecture Review', roomSlug: 'arch-review', duration: 3780, peak: 14, total: 16, source: 'PROSODY_WEBHOOK' },
    { daysAgo: 4, roomId: standupRoomId, roomName: 'Daily Team Standup', roomSlug: 'daily-standup', duration: 1080, peak: 7, total: 8, source: 'PANEL' },
    { daysAgo: 4, roomId: hrRoomId, roomName: 'Tech Hiring Interviews', roomSlug: 'tech-interview', duration: 3120, peak: 3, total: 3, source: 'PANEL' },
    { daysAgo: 3, roomId: webinarRoomId, roomName: 'Q4 Release Demo Day', roomSlug: 'release-demo-q4', duration: 4920, peak: 42, total: 51, source: 'PROSODY_WEBHOOK' },
    { daysAgo: 2, roomId: standupRoomId, roomName: 'Daily Team Standup', roomSlug: 'daily-standup', duration: 1500, peak: 9, total: 10, source: 'PANEL' },
    { daysAgo: 2, roomId: hrRoomId, roomName: 'Tech Hiring Interviews', roomSlug: 'tech-interview', duration: 2880, peak: 4, total: 4, source: 'PANEL' },
    { daysAgo: 1, roomId: archRoomId, roomName: 'Architecture Review', roomSlug: 'arch-review', duration: 4200, peak: 16, total: 19, source: 'PROSODY_WEBHOOK' },
    { daysAgo: 0, roomId: standupRoomId, roomName: 'Daily Team Standup', roomSlug: 'daily-standup', duration: 1260, peak: 10, total: 11, source: 'PANEL' },
  ] as const;

  let firstSessionId = '';
  let webinarSessionId = '';

  for (const s of sampleSessions) {
    const sid = `ses_${nanoid(10)}`;
    if (!firstSessionId) firstSessionId = sid;
    if (s.roomSlug === 'release-demo-q4') webinarSessionId = sid;

    const start = new Date(now.getTime() - s.daysAgo * 86400_000 - 3600_000 * 3);
    const end = new Date(start.getTime() + s.duration * 1000);
    insertSession.run(
      sid,
      s.roomId,
      s.roomName,
      s.roomSlug,
      start.toISOString(),
      end.toISOString(),
      s.duration,
      s.peak,
      s.total,
      s.source,
    );

    const names = [
      { name: 'Alex Mercer', role: 'MODERATOR', uid: adminId },
      { name: 'Elena Rivera', role: 'MODERATOR', uid: modId },
      { name: 'Daniel Park', role: 'PARTICIPANT', uid: memberId },
      { name: 'Sophia Chen', role: 'GUEST', uid: null },
    ];
    for (let i = 0; i < Math.min(names.length, s.peak); i++) {
      const p = names[i];
      const pStart = new Date(start.getTime() + i * 45_000);
      const pDur = Math.max(120, s.duration - i * 90);
      const pEnd = new Date(pStart.getTime() + pDur * 1000);
      insertPart.run(
        `sp_${nanoid(10)}`,
        sid,
        `${s.roomSlug}@muc.meet.jitsi/${nanoid(8)}`,
        p.uid,
        p.name,
        p.role,
        pStart.toISOString(),
        pEnd.toISOString(),
        pDur,
      );
    }
  }

  // Seed sample Jibri recording records
  const insertRec = db.prepare(`
    INSERT INTO recordings
      (id, room_id, room_slug, room_name, session_id, title, filename, file_size_bytes,
       duration_seconds, mime_type, status, jibri_session_id, recorded_by, created_at)
    VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, 'READY', ?, ?, ?)
  `);

  insertRec.run(
    `rec_${nanoid(10)}`,
    webinarRoomId,
    'release-demo-q4',
    'Q4 Release Demo Day',
    webinarSessionId || null,
    'Q4 Demo Day — Main Presentation (1080p)',
    'release-demo-q4_2026-12-03.mp4',
    486_539_264,
    4920,
    'video/mp4',
    'jibri_session_8821a',
    'Alex Mercer',
    new Date(now.getTime() - 86400_000 * 3).toISOString(),
  );

  insertRec.run(
    `rec_${nanoid(10)}`,
    archRoomId,
    'arch-review',
    'Architecture Review',
    firstSessionId || null,
    'Architecture Review — JVB Scaling',
    'arch-review_2026-12-05.mp4',
    312_475_648,
    4200,
    'video/mp4',
    'jibri_session_9044c',
    'Elena Rivera',
    new Date(now.getTime() - 86400_000).toISOString(),
  );

  // Seed initial webhook logs so Webhook Monitor looks alive
  const insertWh = db.prepare(`
    INSERT INTO webhook_events
      (id, source, event_type, room_slug, payload_json, verified, processed_ok, error_message, created_at)
    VALUES (?, ?, ?, ?, ?, 1, 1, NULL, ?)
  `);

  insertWh.run(
    `wh_${nanoid(10)}`,
    'PROSODY',
    'room.created',
    'daily-standup',
    JSON.stringify({ room: 'daily-standup', muc: 'muc.meet.jitsi', initiator: 'admin@jitsideck.local' }),
    new Date(now.getTime() - 3600_000 * 3).toISOString(),
  );
  insertWh.run(
    `wh_${nanoid(10)}`,
    'JIBRI',
    'recording.completed',
    'arch-review',
    JSON.stringify({ roomSlug: 'arch-review', filename: 'arch-review_2026-12-05.mp4', durationSeconds: 4200 }),
    new Date(now.getTime() - 86400_000).toISOString(),
  );
}
