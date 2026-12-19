import { nanoid } from 'nanoid';
import type {
  ContactDTO,
  DirectCallDTO,
  DirectCallMode,
  DirectCallPeerDTO,
  PresenceStatus,
  UserDTO,
} from '@jitsideck/shared';
import { getDb } from '../db/client.js';
import { realtimeHub } from './realtime.service.js';
import { getRoleById } from './roles.service.js';
import { getStoredRoomDefaults } from './room-defaults.service.js';
import {
  getAllPushSubscribedUserIds,
  hasPushSubscriptions,
  sendWebPushToUser,
} from './web-push.service.js';

const RING_TIMEOUT_MS = 45_000;
const PUSH_WAKE_RING_TIMEOUT_MS = 60_000;
const ACCEPTED_HANDOFF_GRACE_MS = 20_000;

export class DirectCallError extends Error {
  statusCode: number;

  constructor(statusCode: number, message: string) {
    super(message);
    this.statusCode = statusCode;
  }
}

interface ActiveDirectCall {
  dto: DirectCallDTO;
  timer: NodeJS.Timeout;
}

const activeCalls = new Map<string, ActiveDirectCall>();
const handoffTimers = new Set<NodeJS.Timeout>();

function statusRank(status: PresenceStatus): number {
  if (status === 'ONLINE') return 0;
  if (status === 'BUSY') return 1;
  return 2;
}

function toPeer(row: {
  id: string;
  name: string;
  email: string;
  avatarUrl: string | null;
}): DirectCallPeerDTO {
  return {
    id: row.id,
    name: row.name,
    email: row.email,
    avatarUrl: row.avatarUrl,
  };
}

function deleteUnusedDirectRoom(roomId: string): void {
  try {
    const db = getDb();
    db.prepare('DELETE FROM rooms WHERE id = ?').run(roomId);
  } catch {
    // ignore if db already closed during shutdown/tests
  }
}

function findRingingCallForUser(userId: string): ActiveDirectCall | null {
  for (const entry of activeCalls.values()) {
    if (entry.dto.caller.id === userId || entry.dto.callee.id === userId) {
      return entry;
    }
  }
  return null;
}

function finalizeRingingCall(
  callId: string,
  status: 'DECLINED' | 'CANCELLED' | 'MISSED',
  eventType: 'call.declined' | 'call.cancelled' | 'call.missed',
): DirectCallDTO | null {
  const entry = activeCalls.get(callId);
  if (!entry) return null;

  clearTimeout(entry.timer);
  activeCalls.delete(callId);

  const finalized: DirectCallDTO = {
    ...entry.dto,
    status,
  };

  deleteUnusedDirectRoom(finalized.roomId);

  const reasonKey = `ring:${callId}`;
  realtimeHub.setUserBusy(finalized.caller.id, reasonKey, false);
  realtimeHub.setUserBusy(finalized.callee.id, reasonKey, false);

  const eventPayload = {
    type: eventType,
    roomId: finalized.roomId,
    roomSlug: finalized.roomSlug,
    payload: { call: finalized },
  } as const;

  realtimeHub.sendToUser(finalized.caller.id, eventPayload);
  realtimeHub.sendToUser(finalized.callee.id, eventPayload);

  return finalized;
}

realtimeHub.onUserOffline((userId) => {
  for (const entry of Array.from(activeCalls.values())) {
    if (entry.dto.caller.id === userId) {
      finalizeRingingCall(entry.dto.id, 'CANCELLED', 'call.cancelled');
    } else if (entry.dto.callee.id === userId) {
      finalizeRingingCall(entry.dto.id, 'MISSED', 'call.missed');
    }
  }
});

export function listContactsForUser(currentUserId: string): {
  contacts: ContactDTO[];
  counts: { all: number; online: number; busy: number; offline: number };
  incomingCall: DirectCallDTO | null;
  outgoingCall: DirectCallDTO | null;
} {
  const db = getDb();
  const rows = db
    .prepare(
      `SELECT id, name, email, avatar_url, role
       FROM users
       WHERE is_active = 1 AND id != ?
       ORDER BY name COLLATE NOCASE ASC`,
    )
    .all(currentUserId) as Array<{
    id: string;
    name: string;
    email: string;
    avatar_url: string | null;
    role: string;
  }>;

  const pushUserIds = getAllPushSubscribedUserIds();
  let online = 0;
  let busy = 0;
  let offline = 0;

  const contacts: ContactDTO[] = rows.map((row) => {
    const roleMeta = getRoleById(row.role);
    const status = realtimeHub.getUserPresence(row.id);
    if (status === 'ONLINE') online += 1;
    else if (status === 'BUSY') busy += 1;
    else offline += 1;

    return {
      id: row.id,
      name: row.name,
      email: row.email,
      avatarUrl: row.avatar_url ?? null,
      role: row.role,
      roleName: roleMeta?.name ?? row.role,
      roleColor: roleMeta?.color ?? 'slate',
      status,
      hasPush: pushUserIds.has(row.id),
    };
  });

  contacts.sort((a, b) => {
    const rankDiff = statusRank(a.status) - statusRank(b.status);
    if (rankDiff !== 0) return rankDiff;
    if (a.hasPush !== b.hasPush) return a.hasPush ? -1 : 1;
    return a.name.localeCompare(b.name);
  });

  let incomingCall: DirectCallDTO | null = null;
  let outgoingCall: DirectCallDTO | null = null;
  for (const entry of activeCalls.values()) {
    if (entry.dto.callee.id === currentUserId) {
      incomingCall = entry.dto;
    } else if (entry.dto.caller.id === currentUserId) {
      outgoingCall = entry.dto;
    }
  }

  return {
    contacts,
    counts: {
      all: contacts.length,
      online,
      busy,
      offline,
    },
    incomingCall,
    outgoingCall,
  };
}

export function startDirectCall(
  caller: UserDTO,
  calleeId: string,
  mode: DirectCallMode,
): DirectCallDTO {
  if (calleeId === caller.id) {
    throw new DirectCallError(400, 'You cannot call yourself');
  }

  const db = getDb();
  const calleeRow = db
    .prepare(
      'SELECT id, name, email, avatar_url, is_active FROM users WHERE id = ?',
    )
    .get(calleeId) as
    | {
        id: string;
        name: string;
        email: string;
        avatar_url: string | null;
        is_active: number;
      }
    | undefined;

  if (!calleeRow || Number(calleeRow.is_active) !== 1) {
    throw new DirectCallError(404, 'Contact not found');
  }

  const calleeStatus = realtimeHub.getUserPresence(calleeRow.id);
  const calleeHasPush = hasPushSubscriptions(calleeRow.id);
  if (calleeStatus === 'OFFLINE' && !calleeHasPush) {
    throw new DirectCallError(409, 'Contact is offline');
  }
  if (calleeStatus === 'BUSY' || findRingingCallForUser(calleeRow.id)) {
    throw new DirectCallError(409, 'Contact is currently busy');
  }

  if (findRingingCallForUser(caller.id)) {
    throw new DirectCallError(409, 'You already have an active call invitation');
  }

  const now = new Date();
  const nowIso = now.toISOString();
  const roomId = `rm_${nanoid(10)}`;
  const roomSlug = `direct-${nanoid(10).toLowerCase()}`;
  const roomExpiresAt = new Date(now.getTime() + 2 * 3600_000).toISOString();

  const defaults = getStoredRoomDefaults();
  const directConfig = {
    ...defaults.config,
    prejoinPageEnabled: false,
    requireDisplayName: false,
    enableLobby: false,
    enableP2P: true,
    maxParticipants: 2,
    startWithAudioMuted: false,
    startWithVideoMuted: mode === 'AUDIO',
    startAudioOnly: mode === 'AUDIO',
  };

  db.prepare(`
    INSERT INTO rooms
      (id, name, slug, description, room_type, status, preset_id, owner_id, password, lobby_enabled,
       allow_public_join, max_participants, config_override_json, notes, agenda_json, allowed_user_ids_json,
       active_participants_count, last_active_at, expires_at, created_at, updated_at)
    VALUES (?, ?, ?, '', 'TEMPORARY', 'IDLE', NULL, ?, NULL, 0, 0, 2, ?, '', '[]', ?, 0, NULL, ?, ?, ?)
  `).run(
    roomId,
    `${caller.name} — ${calleeRow.name}`,
    roomSlug,
    caller.id,
    JSON.stringify(directConfig),
    JSON.stringify([caller.id, calleeRow.id]),
    roomExpiresAt,
    nowIso,
    nowIso,
  );

  const callId = `call_${nanoid(10)}`;
  const ringTimeoutMs = calleeStatus === 'OFFLINE' ? PUSH_WAKE_RING_TIMEOUT_MS : RING_TIMEOUT_MS;
  const callExpiresAt = new Date(now.getTime() + ringTimeoutMs).toISOString();

  const dto: DirectCallDTO = {
    id: callId,
    roomId,
    roomSlug,
    mode,
    status: 'RINGING',
    caller: toPeer({
      id: caller.id,
      name: caller.name,
      email: caller.email,
      avatarUrl: caller.avatarUrl,
    }),
    callee: toPeer({
      id: calleeRow.id,
      name: calleeRow.name,
      email: calleeRow.email,
      avatarUrl: calleeRow.avatar_url ?? null,
    }),
    createdAt: nowIso,
    expiresAt: callExpiresAt,
  };

  const timer = setTimeout(() => {
    finalizeRingingCall(callId, 'MISSED', 'call.missed');
  }, ringTimeoutMs);
  timer.unref();

  activeCalls.set(callId, { dto, timer });

  const reasonKey = `ring:${callId}`;
  realtimeHub.setUserBusy(caller.id, reasonKey, true);
  realtimeHub.setUserBusy(calleeRow.id, reasonKey, true);

  realtimeHub.sendToUser(calleeRow.id, {
    type: 'call.incoming',
    roomId,
    roomSlug,
    payload: { call: dto },
  });

  if (calleeHasPush) {
    const title = mode === 'AUDIO' ? 'Incoming audio call' : 'Incoming video call';
    void sendWebPushToUser(
      calleeRow.id,
      {
        type: 'call.incoming',
        title,
        body: `${caller.name} is calling you on JitsiDeck`,
        url: `/?incomingCall=${encodeURIComponent(callId)}`,
        tag: `jitsideck-call-${callId}`,
        callId,
        mode,
        requireInteraction: true,
      },
      {
        ttl: Math.ceil(ringTimeoutMs / 1000),
        urgency: 'high',
        topic: `call-${callId}`,
      },
    ).catch(() => {});
  }

  return dto;
}

export function acceptDirectCall(callId: string, userId: string): DirectCallDTO {
  const entry = activeCalls.get(callId);
  if (!entry) {
    throw new DirectCallError(404, 'Call is no longer active');
  }
  if (entry.dto.callee.id !== userId) {
    throw new DirectCallError(403, 'Only the recipient can accept this call');
  }

  clearTimeout(entry.timer);
  activeCalls.delete(callId);

  const accepted: DirectCallDTO = {
    ...entry.dto,
    status: 'ACCEPTED',
  };

  const directKey = `direct:${accepted.roomSlug}`;
  const ringKey = `ring:${callId}`;

  // Hold busy state across the handoff into the Jitsi room without flickering ONLINE
  realtimeHub.setUserBusy(accepted.caller.id, directKey, true);
  realtimeHub.setUserBusy(accepted.callee.id, directKey, true);
  realtimeHub.setUserBusy(accepted.caller.id, ringKey, false);
  realtimeHub.setUserBusy(accepted.callee.id, ringKey, false);

  const handoffTimer = setTimeout(() => {
    handoffTimers.delete(handoffTimer);
    realtimeHub.setUserBusy(accepted.caller.id, directKey, false);
    realtimeHub.setUserBusy(accepted.callee.id, directKey, false);
  }, ACCEPTED_HANDOFF_GRACE_MS);
  handoffTimer.unref();
  handoffTimers.add(handoffTimer);

  const eventPayload = {
    type: 'call.accepted' as const,
    roomId: accepted.roomId,
    roomSlug: accepted.roomSlug,
    payload: { call: accepted },
  };
  realtimeHub.sendToUser(accepted.caller.id, eventPayload);
  realtimeHub.sendToUser(accepted.callee.id, eventPayload);

  return accepted;
}

export function declineDirectCall(callId: string, userId: string): DirectCallDTO {
  const entry = activeCalls.get(callId);
  if (!entry) {
    throw new DirectCallError(404, 'Call is no longer active');
  }
  if (entry.dto.callee.id !== userId) {
    throw new DirectCallError(403, 'Only the recipient can decline this call');
  }
  return finalizeRingingCall(callId, 'DECLINED', 'call.declined')!;
}

export function cancelDirectCall(callId: string, userId: string): DirectCallDTO {
  const entry = activeCalls.get(callId);
  if (!entry) {
    throw new DirectCallError(404, 'Call is no longer active');
  }
  if (entry.dto.caller.id !== userId) {
    throw new DirectCallError(403, 'Only the caller can cancel this call');
  }
  return finalizeRingingCall(callId, 'CANCELLED', 'call.cancelled')!;
}

export function updateUserCallState(userId: string, roomSlug: string, inCall: boolean): void {
  const roomKey = `room:${roomSlug}`;
  const directKey = `direct:${roomSlug}`;
  if (inCall) {
    realtimeHub.setUserBusy(userId, roomKey, true);
    realtimeHub.setUserBusy(userId, directKey, false);
  } else {
    realtimeHub.setUserBusy(userId, roomKey, false);
    realtimeHub.setUserBusy(userId, directKey, false);
  }
}

export function clearDirectCallsForTests(): void {
  for (const entry of activeCalls.values()) {
    clearTimeout(entry.timer);
  }
  activeCalls.clear();
  for (const t of handoffTimers) {
    clearTimeout(t);
  }
  handoffTimers.clear();
}
