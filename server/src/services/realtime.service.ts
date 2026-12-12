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
    | 'webhook.received';
  roomId?: string;
  roomSlug?: string;
  payload: Record<string, unknown>;
  timestamp: string;
}

class RealtimeHub {
  private clients = new Set<RealtimeSocket>();

  addClient(socket: RealtimeSocket): void {
    this.clients.add(socket);
    socket.on('close', () => {
      this.clients.delete(socket);
    });
    socket.on('error', () => {
      this.clients.delete(socket);
    });
  }

  broadcast(event: Omit<RealtimeEvent, 'timestamp'>): void {
    const message = JSON.stringify({
      ...event,
      timestamp: new Date().toISOString(),
    });
    for (const client of this.clients) {
      if (client.readyState === 1) {
        try {
          client.send(message);
        } catch {
          this.clients.delete(client);
        }
      }
    }
  }

  getConnectedCount(): number {
    return this.clients.size;
  }
}

export const realtimeHub = new RealtimeHub();
