import type { DirectCallDTO, PushConfigDTO } from '@jitsideck/shared';
import { api } from '../api/client';

export type BrowserNotificationPermission = NotificationPermission | 'unsupported';

export function isNotificationSupported(): boolean {
  return typeof window !== 'undefined' && 'Notification' in window;
}

export function isIosDevice(): boolean {
  if (typeof navigator === 'undefined') return false;
  const ua = navigator.userAgent || '';
  return (
    /iPad|iPhone|iPod/i.test(ua) ||
    (navigator.platform === 'MacIntel' && navigator.maxTouchPoints > 1)
  );
}

export function isStandalonePwa(): boolean {
  if (typeof window === 'undefined') return false;
  const nav = navigator as Navigator & { standalone?: boolean };
  return Boolean(
    nav.standalone === true ||
      window.matchMedia?.('(display-mode: standalone)').matches,
  );
}

export function isIosNeedsHomeScreen(): boolean {
  return isIosDevice() && !isStandalonePwa();
}

export function isWebPushSupported(): boolean {
  return (
    typeof window !== 'undefined' &&
    window.isSecureContext &&
    'serviceWorker' in navigator &&
    'PushManager' in window &&
    'Notification' in window
  );
}

export function getNotificationPermission(): BrowserNotificationPermission {
  if (!isNotificationSupported()) return 'unsupported';
  return window.Notification.permission;
}

export async function requestNotificationPermission(): Promise<BrowserNotificationPermission> {
  if (!isNotificationSupported()) return 'unsupported';
  try {
    return await window.Notification.requestPermission();
  } catch {
    return window.Notification.permission;
  }
}

function urlBase64ToUint8Array(base64Url: string): Uint8Array<ArrayBuffer> {
  const padding = '='.repeat((4 - (base64Url.length % 4)) % 4);
  const base64 = (base64Url + padding).replace(/-/g, '+').replace(/_/g, '/');
  const raw = window.atob(base64);
  const buffer = new ArrayBuffer(raw.length);
  const output = new Uint8Array(buffer);
  for (let i = 0; i < raw.length; i += 1) {
    output[i] = raw.charCodeAt(i);
  }
  return output;
}

let swRegistrationPromise: Promise<ServiceWorkerRegistration | null> | null = null;

export function registerServiceWorker(): Promise<ServiceWorkerRegistration | null> {
  if (typeof window === 'undefined' || !('serviceWorker' in navigator) || !window.isSecureContext) {
    return Promise.resolve(null);
  }
  if (!swRegistrationPromise) {
    swRegistrationPromise = navigator.serviceWorker
      .register('/sw.js', { scope: '/' })
      .then((reg) => reg)
      .catch(() => null);
  }
  return swRegistrationPromise;
}

async function getReadyRegistration(): Promise<ServiceWorkerRegistration | null> {
  const reg = await registerServiceWorker();
  if (!reg) return null;
  try {
    return await navigator.serviceWorker.ready;
  } catch {
    return reg;
  }
}

function extractSubscriptionKeys(
  sub: PushSubscription,
): { endpoint: string; keys: { p256dh: string; auth: string } } | null {
  const json = sub.toJSON();
  if (!json.endpoint || !json.keys?.p256dh || !json.keys?.auth) {
    return null;
  }
  return {
    endpoint: json.endpoint,
    keys: {
      p256dh: json.keys.p256dh,
      auth: json.keys.auth,
    },
  };
}

let activeDevicePushSubscribed = false;

export function isDevicePushSubscribed(): boolean {
  return activeDevicePushSubscribed;
}

export async function getDevicePushStatus(): Promise<{
  permission: BrowserNotificationPermission;
  pushSupported: boolean;
  iosNeedsHomeScreen: boolean;
  deviceSubscribed: boolean;
  serverSubscriptionCount: number;
}> {
  const permission = getNotificationPermission();
  const pushSupported = isWebPushSupported();
  const iosNeedsHomeScreen = isIosNeedsHomeScreen();

  let deviceSubscribed = false;
  if (pushSupported) {
    try {
      const reg = await getReadyRegistration();
      const sub = reg ? await reg.pushManager.getSubscription() : null;
      deviceSubscribed = Boolean(sub);
      activeDevicePushSubscribed = deviceSubscribed;
    } catch {
      deviceSubscribed = false;
    }
  }

  let serverSubscriptionCount = 0;
  try {
    const cfg = await api.get<PushConfigDTO>('/api/push/config');
    serverSubscriptionCount = cfg.subscriptionCount;
  } catch {
    // ignore if unauthenticated
  }

  return {
    permission,
    pushSupported,
    iosNeedsHomeScreen,
    deviceSubscribed,
    serverSubscriptionCount,
  };
}

export async function enableNotificationsAndPush(): Promise<{
  permission: BrowserNotificationPermission;
  pushSubscribed: boolean;
  subscriptionCount: number;
  error?: string;
}> {
  const permission = await requestNotificationPermission();
  if (permission !== 'granted') {
    return { permission, pushSubscribed: false, subscriptionCount: 0 };
  }

  if (!isWebPushSupported()) {
    return { permission, pushSubscribed: false, subscriptionCount: 0 };
  }

  try {
    const reg = await getReadyRegistration();
    if (!reg) {
      return { permission, pushSubscribed: false, subscriptionCount: 0 };
    }

    const cfg = await api.get<PushConfigDTO>('/api/push/config');
    let sub = await reg.pushManager.getSubscription();
    if (!sub) {
      sub = await reg.pushManager.subscribe({
        userVisibleOnly: true,
        applicationServerKey: urlBase64ToUint8Array(cfg.publicKey),
      });
    }

    const payload = extractSubscriptionKeys(sub);
    if (!payload) {
      return {
        permission,
        pushSubscribed: false,
        subscriptionCount: cfg.subscriptionCount,
        error: 'Push keys unavailable',
      };
    }

    const res = await api.post<{ ok: boolean; subscriptionCount: number }>(
      '/api/push/subscribe',
      payload,
    );
    activeDevicePushSubscribed = true;
    return {
      permission,
      pushSubscribed: true,
      subscriptionCount: res.subscriptionCount,
    };
  } catch (err) {
    return {
      permission,
      pushSubscribed: false,
      subscriptionCount: 0,
      error: err instanceof Error ? err.message : 'Push subscription failed',
    };
  }
}

export async function syncExistingPushSubscription(): Promise<void> {
  if (!isWebPushSupported() || getNotificationPermission() !== 'granted') {
    return;
  }
  try {
    const reg = await getReadyRegistration();
    if (!reg) return;
    const sub = await reg.pushManager.getSubscription();
    if (!sub) {
      activeDevicePushSubscribed = false;
      return;
    }
    const payload = extractSubscriptionKeys(sub);
    if (!payload) return;
    await api.post('/api/push/subscribe', payload);
    activeDevicePushSubscribed = true;
  } catch {
    // ignore transient sync failure
  }
}

export async function disableDevicePush(): Promise<{ subscriptionCount: number }> {
  let subscriptionCount = 0;
  try {
    const reg = await getReadyRegistration();
    const sub = reg ? await reg.pushManager.getSubscription() : null;
    if (sub) {
      const endpoint = sub.endpoint;
      try {
        await sub.unsubscribe();
      } catch {
        // ignore local unsubscribe failure
      }
      const res = await api.post<{ ok: boolean; subscriptionCount: number }>(
        '/api/push/unsubscribe',
        { endpoint },
      );
      subscriptionCount = res.subscriptionCount;
    }
  } finally {
    activeDevicePushSubscribed = false;
  }
  return { subscriptionCount };
}

export async function closeServiceWorkerCallNotification(callId: string): Promise<void> {
  if (typeof window === 'undefined' || !('serviceWorker' in navigator)) return;
  try {
    const reg = await navigator.serviceWorker.getRegistration();
    if (!reg || !reg.getNotifications) return;
    const list = await reg.getNotifications({ tag: `jitsideck-call-${callId}` });
    for (const n of list) {
      n.close();
    }
  } catch {
    // ignore
  }
}

export function showIncomingCallNotification(
  call: DirectCallDTO,
  t: (text: string, vars?: Record<string, string | number>) => string,
  onFocus?: () => void,
): (() => void) | null {
  // If Web Push is active on this device, the Service Worker already delivers the OS notification
  // (using the same tag) — skip creating a duplicate window.Notification.
  if (activeDevicePushSubscribed) {
    return () => {
      void closeServiceWorkerCallNotification(call.id);
    };
  }

  if (!isNotificationSupported() || window.Notification.permission !== 'granted') {
    return null;
  }
  try {
    const title =
      call.mode === 'AUDIO' ? t('Incoming audio call') : t('Incoming video call');
    const body = t('{name} is calling you on JitsiDeck', { name: call.caller.name });
    const notification = new window.Notification(title, {
      body,
      icon: '/icon-192.png',
      badge: '/apple-touch-icon.png',
      tag: `jitsideck-call-${call.id}`,
      requireInteraction: true,
    });
    notification.onclick = () => {
      try {
        window.focus();
      } catch {
        // ignore focus restriction
      }
      onFocus?.();
      notification.close();
    };
    return () => {
      try {
        notification.close();
      } catch {
        // ignore
      }
    };
  } catch {
    return null;
  }
}

export function showTestNotification(
  t: (text: string, vars?: Record<string, string | number>) => string,
): boolean {
  if (!isNotificationSupported() || window.Notification.permission !== 'granted') {
    return false;
  }
  try {
    const n = new window.Notification(t('JitsiDeck notifications are active'), {
      body: t('Incoming calls will appear here even when the tab is in the background.'),
      icon: '/icon-192.png',
      tag: 'jitsideck-notification-test',
    });
    window.setTimeout(() => n.close(), 5000);
    return true;
  } catch {
    return false;
  }
}

// Soft Apple-inspired dual-tone chime synthesized with Web Audio API (zero external audio files)
let ringtoneInterval: number | null = null;
let ringtoneAudioCtx: AudioContext | null = null;

function playRingtonePulse(): void {
  if (typeof window === 'undefined') return;
  const AudioCtx =
    window.AudioContext ||
    (window as unknown as { webkitAudioContext?: typeof AudioContext }).webkitAudioContext;
  if (!AudioCtx) return;

  try {
    if (!ringtoneAudioCtx || ringtoneAudioCtx.state === 'closed') {
      ringtoneAudioCtx = new AudioCtx();
    }
    const ctx = ringtoneAudioCtx;
    if (ctx.state === 'suspended') {
      void ctx.resume().catch(() => {});
    }

    const now = ctx.currentTime;
    const notes: Array<{ freq: number; start: number; duration: number; gain: number }> = [
      { freq: 523.25, start: 0, duration: 0.24, gain: 0.055 }, // C5
      { freq: 659.25, start: 0.09, duration: 0.34, gain: 0.05 }, // E5
      { freq: 783.99, start: 0.22, duration: 0.45, gain: 0.045 }, // G5
    ];

    for (const note of notes) {
      const osc = ctx.createOscillator();
      const amp = ctx.createGain();
      osc.type = 'sine';
      osc.frequency.setValueAtTime(note.freq, now + note.start);

      amp.gain.setValueAtTime(0.0001, now + note.start);
      amp.gain.exponentialRampToValueAtTime(note.gain, now + note.start + 0.03);
      amp.gain.exponentialRampToValueAtTime(0.0001, now + note.start + note.duration);

      osc.connect(amp);
      amp.connect(ctx.destination);
      osc.start(now + note.start);
      osc.stop(now + note.start + note.duration + 0.02);
    }
  } catch {
    // Ignore autoplay / audio device restrictions silently
  }
}

export function startIncomingRingtone(): void {
  if (typeof window === 'undefined') return;
  stopIncomingRingtone();
  playRingtonePulse();
  ringtoneInterval = window.setInterval(playRingtonePulse, 2400);
}

export function stopIncomingRingtone(): void {
  if (ringtoneInterval !== null) {
    window.clearInterval(ringtoneInterval);
    ringtoneInterval = null;
  }
}
