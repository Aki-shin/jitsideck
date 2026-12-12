import { useEffect, useRef } from 'react';
import { api, getStoredToken } from '../api/client';

export interface RealtimeMessage {
  type: string;
  roomId?: string;
  roomSlug?: string;
  payload: Record<string, unknown>;
  timestamp: string;
}

type Listener = (event: RealtimeMessage) => void;

// Shared singleton multiplexed WebSocket manager (1 connection per tab using short-lived WS tickets)
const listeners = new Set<Listener>();
let sharedWs: WebSocket | null = null;
let reconnectTimer: ReturnType<typeof setTimeout> | null = null;
let reconnectAttempt = 0;
let activeToken: string | null = null;
let connectingToken: string | null = null;
let visibilityBound = false;

function scheduleReconnect(): void {
  if (reconnectTimer || listeners.size === 0 || !getStoredToken()) return;
  const delay = Math.min(12_000, 1200 * Math.pow(1.6, reconnectAttempt));
  reconnectAttempt = Math.min(reconnectAttempt + 1, 6);
  reconnectTimer = setTimeout(() => {
    reconnectTimer = null;
    void ensureConnected();
  }, delay);
}

function closeShared(): void {
  if (reconnectTimer) {
    clearTimeout(reconnectTimer);
    reconnectTimer = null;
  }
  if (sharedWs) {
    const ws = sharedWs;
    sharedWs = null;
    ws.onclose = null;
    ws.onerror = null;
    ws.onmessage = null;
    ws.close();
  }
  activeToken = null;
  connectingToken = null;
  reconnectAttempt = 0;
}

async function ensureConnected(): Promise<void> {
  if (listeners.size === 0) return;
  const token = getStoredToken();
  if (!token) {
    closeShared();
    return;
  }

  if (
    sharedWs &&
    activeToken === token &&
    (sharedWs.readyState === WebSocket.OPEN || sharedWs.readyState === WebSocket.CONNECTING)
  ) {
    return;
  }
  if (connectingToken === token) {
    return;
  }

  if (sharedWs) {
    closeShared();
  }

  connectingToken = token;
  let ticket: string;
  try {
    const res = await api.post<{ ticket: string }>('/api/auth/ws-ticket', {});
    ticket = res.ticket;
  } catch {
    if (connectingToken === token) connectingToken = null;
    scheduleReconnect();
    return;
  }

  // Bail if user logged out or all listeners unmounted while awaiting ticket
  if (connectingToken !== token || listeners.size === 0 || getStoredToken() !== token) {
    if (connectingToken === token) connectingToken = null;
    return;
  }

  const proto = window.location.protocol === 'https:' ? 'wss:' : 'ws:';
  const url = `${proto}//${window.location.host}/ws?ticket=${encodeURIComponent(ticket)}`;
  activeToken = token;
  connectingToken = null;

  try {
    const ws = new WebSocket(url);
    sharedWs = ws;

    ws.onopen = () => {
      reconnectAttempt = 0;
    };

    ws.onmessage = (ev) => {
      try {
        const parsed = JSON.parse(String(ev.data)) as RealtimeMessage;
        for (const fn of listeners) {
          fn(parsed);
        }
      } catch {
        // ignore non-json message
      }
    };

    ws.onclose = (ev) => {
      if (sharedWs === ws) {
        sharedWs = null;
        // Stop reconnecting on explicit auth rejection until token refreshes
        if (ev.code !== 4401) {
          scheduleReconnect();
        }
      }
    };

    ws.onerror = () => {
      // onclose will trigger reconnect
    };
  } catch {
    scheduleReconnect();
  }
}

function bindVisibility(): void {
  if (visibilityBound || typeof document === 'undefined') return;
  visibilityBound = true;
  document.addEventListener('visibilitychange', () => {
    if (document.visibilityState === 'visible' && listeners.size > 0) {
      reconnectAttempt = 0;
      void ensureConnected();
    }
  });
}

export function resetRealtimeConnection(): void {
  closeShared();
  if (listeners.size > 0) {
    void ensureConnected();
  }
}

export function useRealtime(onEvent: (event: RealtimeMessage) => void, enabled = true): void {
  const handlerRef = useRef(onEvent);
  handlerRef.current = onEvent;

  useEffect(() => {
    if (!enabled) return;
    bindVisibility();

    const listener: Listener = (ev) => handlerRef.current(ev);
    listeners.add(listener);
    void ensureConnected();

    return () => {
      listeners.delete(listener);
      if (listeners.size === 0) {
        closeShared();
      }
    };
  }, [enabled]);
}
