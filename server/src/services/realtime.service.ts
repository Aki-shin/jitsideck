import type { PresenceStatus } from '@jitsideck/shared';

export interface RealtimeSocket {
  readyState: number;
  send(data: string): void;
  on(event: 'close' | 'error', listener: () => void): unknown;
}

export interface RealtimeEvent {
  type:
    | 'room.updated'
    | 'room.presence'
    | 'session.started'
    | 'session.ended'
    | 'recording.created'
    | 'webhook.received'
    | 'presence.updated'
    | 'call.incoming'
    | 'call.accepted'
    | 'call.declined'
    | 'call.cancelled'
    | 'call.missed';
  roomId?: string;
  roomSlug?: string;
  payload: Record<string, unknown>;
  timestamp: string;
}

type OfflineListener = (userId: string) => void;

class RealtimeHub {
  private clients = new Set<RealtimeSocket>();
  private userSockets = new Map<string, Set<RealtimeSocket>>();
  private socketToUser = new Map<RealtimeSocket, string>();
  private busyUsers = new Map<string, Set<string>>();
  private offlineListeners = new Set<OfflineListener>();

  onUserOffline(listener: OfflineListener): () => void {
    this.offlineListeners.add(listener);
    return () => this.offlineListeners.delete(listener);
  }

  addClient(socket: RealtimeSocket, userId?: string): void {
    this.clients.add(socket);

    let becameOnline = false;
    if (userId) {
      let set = this.userSockets.get(userId);
      if (!set) {
        set = new Set<RealtimeSocket>();
        this.userSockets.set(userId, set);
        becameOnline = true;
      }
      set.add(socket);
      this.socketToUser.set(socket, userId);
    }

    const cleanup = () => {
      this.removeClient(socket);
    };
    socket.on('close', cleanup);
    socket.on('error', cleanup);

    if (userId && becameOnline) {
      this.broadcastPresence(userId);
    }
  }

  private removeClient(socket: RealtimeSocket): void {
    if (!this.clients.has(socket)) return;
    this.clients.delete(socket);

    const userId = this.socketToUser.get(socket);
    if (!userId) return;
    this.socketToUser.delete(socket);

    const set = this.userSockets.get(userId);
    if (set) {
      set.delete(socket);
      if (set.size === 0) {
        this.userSockets.delete(userId);
        this.busyUsers.delete(userId);
        for (const listener of this.offlineListeners) {
          try {
            listener(userId);
          } catch {
            // ignore listener errors
          }
        }
        this.broadcastPresence(userId);
      }
    }
  }

  isUserOnline(userId: string): boolean {
    const set = this.userSockets.get(userId);
    if (!set || set.size === 0) return false;
    for (const sock of set) {
      if (sock.readyState === 1) return true;
    }
    return false;
  }

  setUserBusy(userId: string, reasonKey: string, busy: boolean): void {
    const prevStatus = this.getUserPresence(userId);
    if (busy) {
      let reasons = this.busyUsers.get(userId);
      if (!reasons) {
        reasons = new Set<string>();
        this.busyUsers.set(userId, reasons);
      }
      reasons.add(reasonKey);
    } else {
      const reasons = this.busyUsers.get(userId);
      if (reasons) {
        reasons.delete(reasonKey);
        if (reasons.size === 0) {
          this.busyUsers.delete(userId);
        }
      }
    }
    const nextStatus = this.getUserPresence(userId);
    if (nextStatus !== prevStatus) {
      this.broadcastPresence(userId);
    }
  }

  getUserPresence(userId: string): PresenceStatus {
    if (!this.isUserOnline(userId)) return 'OFFLINE';
    const reasons = this.busyUsers.get(userId);
    if (reasons && reasons.size > 0) return 'BUSY';
    return 'ONLINE';
  }

  broadcastPresence(userId: string): void {
    this.broadcast({
      type: 'presence.updated',
      payload: {
        userId,
        status: this.getUserPresence(userId),
      },
    });
  }

  sendToUser(userId: string, event: Omit<RealtimeEvent, 'timestamp'>): boolean {
    const set = this.userSockets.get(userId);
    if (!set || set.size === 0) return false;
    const message = JSON.stringify({
      ...event,
      timestamp: new Date().toISOString(),
    });
    let delivered = false;
    for (const client of Array.from(set)) {
      if (client.readyState === 1) {
        try {
          client.send(message);
          delivered = true;
        } catch {
          this.removeClient(client);
        }
      }
    }
    return delivered;
  }

  broadcast(event: Omit<RealtimeEvent, 'timestamp'>): void {
    const message = JSON.stringify({
      ...event,
      timestamp: new Date().toISOString(),
    });
    for (const client of Array.from(this.clients)) {
      if (client.readyState === 1) {
        try {
          client.send(message);
        } catch {
          this.removeClient(client);
        }
      }
    }
  }

  getConnectedCount(): number {
    return this.clients.size;
  }

  resetForTests(): void {
    this.clients.clear();
    this.userSockets.clear();
    this.socketToUser.clear();
    this.busyUsers.clear();
  }
}

export const realtimeHub = new RealtimeHub();
