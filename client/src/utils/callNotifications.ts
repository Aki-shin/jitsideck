import type { DirectCallDTO } from '@jitsideck/shared';

export type BrowserNotificationPermission = NotificationPermission | 'unsupported';

export function isNotificationSupported(): boolean {
  return typeof window !== 'undefined' && 'Notification' in window;
}

export function getNotificationPermission(): BrowserNotificationPermission {
  if (!isNotificationSupported()) return 'unsupported';
  return window.Notification.permission;
}

export async function requestNotificationPermission(): Promise<BrowserNotificationPermission> {
  if (!isNotificationSupported()) return 'unsupported';
  try {
    const result = await window.Notification.requestPermission();
    return result;
  } catch {
    return window.Notification.permission;
  }
}

export function showIncomingCallNotification(
  call: DirectCallDTO,
  t: (text: string, vars?: Record<string, string | number>) => string,
  onFocus?: () => void,
): (() => void) | null {
  if (!isNotificationSupported() || window.Notification.permission !== 'granted') {
    return null;
  }
  try {
    const title =
      call.mode === 'AUDIO' ? t('Incoming audio call') : t('Incoming video call');
    const body = t('{name} is calling you on JitsiDeck', { name: call.caller.name });
    const notification = new window.Notification(title, {
      body,
      icon: '/favicon.svg',
      badge: '/favicon.svg',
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
      icon: '/favicon.svg',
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
