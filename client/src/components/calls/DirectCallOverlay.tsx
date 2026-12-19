import React, { useCallback, useEffect, useRef, useState } from 'react';
import { useLocation, useNavigate } from 'react-router-dom';
import { Phone, PhoneOff, Video } from 'lucide-react';
import type { DirectCallDTO } from '@jitsideck/shared';
import { api } from '../../api/client';
import { useAuth } from '../../context/AuthContext';
import { useToast } from '../../context/ToastContext';
import { useI18n } from '../../i18n';
import { useRealtime } from '../../hooks/useRealtime';
import {
  closeServiceWorkerCallNotification,
  registerServiceWorker,
  showIncomingCallNotification,
  startIncomingRingtone,
  stopIncomingRingtone,
  syncExistingPushSubscription,
} from '../../utils/callNotifications';
import { Button } from '../ui/Primitives';

export const OUTGOING_CALL_EVENT = 'jitsideck:outgoing-call';

export function dispatchOutgoingCall(call: DirectCallDTO): void {
  window.dispatchEvent(new CustomEvent<DirectCallDTO>(OUTGOING_CALL_EVENT, { detail: call }));
}

function getInitials(name: string): string {
  const parts = name.trim().split(/\s+/).filter(Boolean);
  if (parts.length === 0) return '?';
  if (parts.length === 1) return parts[0].slice(0, 2).toUpperCase();
  return `${parts[0][0] ?? ''}${parts[1][0] ?? ''}`.toUpperCase();
}

export function DirectCallOverlay() {
  const { user } = useAuth();
  const { toast } = useToast();
  const { t } = useI18n();
  const navigate = useNavigate();
  const location = useLocation();

  const [incomingCall, setIncomingCall] = useState<DirectCallDTO | null>(null);
  const [outgoingCall, setOutgoingCall] = useState<DirectCallDTO | null>(null);
  const [actionBusy, setActionBusy] = useState(false);

  const initiatedCallIdRef = useRef<string | null>(null);
  const closeNotificationRef = useRef<(() => void) | null>(null);

  const stopAlerts = useCallback(() => {
    stopIncomingRingtone();
    if (closeNotificationRef.current) {
      closeNotificationRef.current();
      closeNotificationRef.current = null;
    }
  }, []);

  // Trigger ringtone & browser desktop notification whenever an incoming call is active
  useEffect(() => {
    if (!incomingCall) {
      stopAlerts();
      return;
    }
    startIncomingRingtone();
    closeNotificationRef.current = showIncomingCallNotification(incomingCall, t);
    return () => {
      stopAlerts();
    };
  }, [incomingCall, stopAlerts, t]);

  // Listen for outgoing calls started from Contacts view
  useEffect(() => {
    const onOutgoing = (e: Event) => {
      const call = (e as CustomEvent<DirectCallDTO>).detail;
      if (!call) return;
      initiatedCallIdRef.current = call.id;
      setOutgoingCall(call);
    };
    window.addEventListener(OUTGOING_CALL_EVENT, onOutgoing);
    return () => window.removeEventListener(OUTGOING_CALL_EVENT, onOutgoing);
  }, []);

  const syncActiveCalls = useCallback(() => {
    void api
      .get<{ incomingCall: DirectCallDTO | null; outgoingCall: DirectCallDTO | null }>(
        '/api/contacts',
      )
      .then((res) => {
        setIncomingCall(res.incomingCall ?? null);
        setOutgoingCall(res.outgoingCall ?? null);
      })
      .catch(() => {});
  }, []);

  // Sync active ringing calls & Web Push subscription on login, page focus, or Push notification tap
  useEffect(() => {
    if (!user) {
      setIncomingCall(null);
      setOutgoingCall(null);
      initiatedCallIdRef.current = null;
      stopAlerts();
      return;
    }
    void registerServiceWorker();
    void syncExistingPushSubscription();
    syncActiveCalls();

    const onVisibility = () => {
      if (document.visibilityState === 'visible') {
        syncActiveCalls();
      }
    };
    const onSwMessage = (ev: MessageEvent) => {
      if (ev.data?.type === 'jitsideck:push-click') {
        syncActiveCalls();
      }
    };
    document.addEventListener('visibilitychange', onVisibility);
    navigator.serviceWorker?.addEventListener('message', onSwMessage);

    return () => {
      document.removeEventListener('visibilitychange', onVisibility);
      navigator.serviceWorker?.removeEventListener('message', onSwMessage);
    };
  }, [user, stopAlerts, syncActiveCalls]);

  useRealtime((ev) => {
    if (!user) return;
    const call = ev.payload?.call as DirectCallDTO | undefined;
    if (!call) return;

    if (ev.type === 'call.incoming') {
      if (call.callee.id === user.id) {
        setIncomingCall(call);
      }
      return;
    }

    if (ev.type === 'call.accepted') {
      void closeServiceWorkerCallNotification(call.id);
      if (call.callee.id === user.id) {
        // Dismiss ringing on any other tabs of the callee; the accepting tab navigates directly
        setIncomingCall((prev) => (prev?.id === call.id ? null : prev));
      }
      if (call.caller.id === user.id) {
        setOutgoingCall((prev) => (prev?.id === call.id ? null : prev));
        const shouldNavigate =
          initiatedCallIdRef.current === call.id ||
          (initiatedCallIdRef.current === null && document.visibilityState === 'visible');
        if (initiatedCallIdRef.current === call.id) {
          initiatedCallIdRef.current = null;
        }
        const targetPath = `/meeting/${call.roomSlug}`;
        if (shouldNavigate && location.pathname !== targetPath) {
          navigate(targetPath);
        }
      }
      return;
    }

    if (ev.type === 'call.declined') {
      void closeServiceWorkerCallNotification(call.id);
      if (call.callee.id === user.id) {
        setIncomingCall((prev) => (prev?.id === call.id ? null : prev));
      }
      if (call.caller.id === user.id) {
        setOutgoingCall((prev) => (prev?.id === call.id ? null : prev));
        if (initiatedCallIdRef.current === call.id) initiatedCallIdRef.current = null;
        toast(t('{name} declined the call', { name: call.callee.name }), 'info');
      }
      return;
    }

    if (ev.type === 'call.cancelled') {
      void closeServiceWorkerCallNotification(call.id);
      if (call.callee.id === user.id) {
        setIncomingCall((prev) => (prev?.id === call.id ? null : prev));
        toast(t('{name} cancelled the call', { name: call.caller.name }), 'info');
      }
      if (call.caller.id === user.id) {
        setOutgoingCall((prev) => (prev?.id === call.id ? null : prev));
        if (initiatedCallIdRef.current === call.id) initiatedCallIdRef.current = null;
      }
      return;
    }

    if (ev.type === 'call.missed') {
      void closeServiceWorkerCallNotification(call.id);
      if (call.callee.id === user.id) {
        setIncomingCall((prev) => (prev?.id === call.id ? null : prev));
        toast(t('Missed call from {name}', { name: call.caller.name }), 'info');
      }
      if (call.caller.id === user.id) {
        setOutgoingCall((prev) => (prev?.id === call.id ? null : prev));
        if (initiatedCallIdRef.current === call.id) initiatedCallIdRef.current = null;
        toast(t('{name} did not answer', { name: call.callee.name }), 'info');
      }
    }
  }, Boolean(user));

  if (!user || (!incomingCall && !outgoingCall)) {
    return null;
  }

  const handleAccept = async () => {
    if (!incomingCall || actionBusy) return;
    setActionBusy(true);
    try {
      const res = await api.post<{ call: DirectCallDTO }>(
        `/api/calls/${encodeURIComponent(incomingCall.id)}/accept`,
        {},
      );
      stopAlerts();
      setIncomingCall(null);
      navigate(`/meeting/${res.call.roomSlug}`);
    } catch (err) {
      setIncomingCall(null);
      toast(err instanceof Error ? err.message : t('Call is no longer active'), 'info');
    } finally {
      setActionBusy(false);
    }
  };

  const handleDecline = async () => {
    if (!incomingCall || actionBusy) return;
    setActionBusy(true);
    try {
      await api.post(`/api/calls/${encodeURIComponent(incomingCall.id)}/decline`, {});
    } catch {
      // ignore if already ended
    } finally {
      stopAlerts();
      setIncomingCall(null);
      setActionBusy(false);
    }
  };

  const handleCancel = async () => {
    if (!outgoingCall || actionBusy) return;
    setActionBusy(true);
    try {
      await api.post(`/api/calls/${encodeURIComponent(outgoingCall.id)}/cancel`, {});
    } catch {
      // ignore if already ended
    } finally {
      if (initiatedCallIdRef.current === outgoingCall.id) {
        initiatedCallIdRef.current = null;
      }
      setOutgoingCall(null);
      setActionBusy(false);
    }
  };

  return (
    <div className="pointer-events-none fixed top-20 right-4 left-4 z-[90] flex flex-col items-end gap-3 sm:left-auto sm:right-5 sm:w-[344px]">
      {incomingCall && (
        <div
          role="alertdialog"
          aria-label={t('Incoming call')}
          className="glass-elevated pointer-events-auto w-full rounded-[24px] p-4 ring-1 ring-emerald-500/25"
        >
          <div className="flex items-center gap-3.5">
            <div className="relative flex h-12 w-12 shrink-0 items-center justify-center rounded-2xl bg-gradient-to-b from-slate-800 to-slate-950 text-sm font-semibold text-white shadow-sm">
              {incomingCall.caller.avatarUrl ? (
                <img
                  src={incomingCall.caller.avatarUrl}
                  alt=""
                  className="h-full w-full rounded-2xl object-cover"
                />
              ) : (
                getInitials(incomingCall.caller.name)
              )}
              <span className="absolute -right-1 -bottom-1 flex h-5 w-5 items-center justify-center rounded-full bg-emerald-500 text-white ring-2 ring-white">
                {incomingCall.mode === 'AUDIO' ? (
                  <Phone className="h-2.5 w-2.5" />
                ) : (
                  <Video className="h-2.5 w-2.5" />
                )}
              </span>
            </div>

            <div className="min-w-0 flex-1">
              <div className="flex items-center gap-1.5 text-[11px] font-medium text-emerald-700">
                <span className="h-1.5 w-1.5 rounded-full bg-emerald-500 animate-pulse-live" />
                <span>
                  {incomingCall.mode === 'AUDIO'
                    ? t('Incoming audio call')
                    : t('Incoming video call')}
                </span>
              </div>
              <div className="mt-0.5 truncate text-sm font-semibold text-slate-900">
                {incomingCall.caller.name}
              </div>
              <div className="truncate text-xs text-slate-500">{incomingCall.caller.email}</div>
            </div>
          </div>

          <div className="mt-4 grid grid-cols-2 gap-2">
            <Button
              variant="danger"
              size="sm"
              disabled={actionBusy}
              onClick={() => void handleDecline()}
              className="w-full"
            >
              <PhoneOff className="h-3.5 w-3.5" />
              <span>{t('Decline')}</span>
            </Button>
            <Button
              variant="success"
              size="sm"
              disabled={actionBusy}
              onClick={() => void handleAccept()}
              className="w-full"
            >
              {incomingCall.mode === 'AUDIO' ? (
                <Phone className="h-3.5 w-3.5" />
              ) : (
                <Video className="h-3.5 w-3.5" />
              )}
              <span>{t('Accept')}</span>
            </Button>
          </div>
        </div>
      )}

      {outgoingCall && (
        <div
          role="status"
          aria-live="polite"
          className="glass-elevated pointer-events-auto w-full rounded-[24px] p-4"
        >
          <div className="flex items-center gap-3.5">
            <div className="relative flex h-12 w-12 shrink-0 items-center justify-center rounded-2xl bg-gradient-to-b from-slate-800 to-slate-950 text-sm font-semibold text-white shadow-sm">
              {outgoingCall.callee.avatarUrl ? (
                <img
                  src={outgoingCall.callee.avatarUrl}
                  alt=""
                  className="h-full w-full rounded-2xl object-cover"
                />
              ) : (
                getInitials(outgoingCall.callee.name)
              )}
              <span className="absolute -right-1 -bottom-1 flex h-5 w-5 items-center justify-center rounded-full bg-slate-900 text-white ring-2 ring-white">
                {outgoingCall.mode === 'AUDIO' ? (
                  <Phone className="h-2.5 w-2.5" />
                ) : (
                  <Video className="h-2.5 w-2.5" />
                )}
              </span>
            </div>

            <div className="min-w-0 flex-1">
              <div className="flex items-center gap-1.5 text-[11px] font-medium text-slate-500">
                <span className="h-1.5 w-1.5 rounded-full bg-amber-500 animate-pulse-live" />
                <span>
                  {outgoingCall.mode === 'AUDIO'
                    ? t('Calling (audio)…')
                    : t('Calling (video)…')}
                </span>
              </div>
              <div className="mt-0.5 truncate text-sm font-semibold text-slate-900">
                {outgoingCall.callee.name}
              </div>
              <div className="truncate text-xs text-slate-500">{outgoingCall.callee.email}</div>
            </div>
          </div>

          <div className="mt-4">
            <Button
              variant="danger"
              size="sm"
              disabled={actionBusy}
              onClick={() => void handleCancel()}
              className="w-full"
            >
              <PhoneOff className="h-3.5 w-3.5" />
              <span>{t('Cancel call')}</span>
            </Button>
          </div>
        </div>
      )}
    </div>
  );
}
