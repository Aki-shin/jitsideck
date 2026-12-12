import React, { useEffect, useRef, useState } from 'react';
import { Video, AlertTriangle, RefreshCw } from 'lucide-react';
import type { JoinTokenResponse, LiveParticipantState } from '@jitsideck/shared';
import { useI18n } from '../../i18n';
import { Button } from '../ui/Primitives';
import type {
  JitsiExternalAPIInstance,
  MeetingBridge,
  MeetingLiveCallbacks,
} from './jitsiTypes';

const scriptPromises = new Map<string, Promise<void>>();

export function preconnectJitsi(protocol: 'https' | 'http', domain: string): void {
  if (!domain || typeof document === 'undefined') return;
  const origin = `${protocol}://${domain}`;
  if (document.querySelector(`link[rel="preconnect"][href="${origin}"]`)) return;
  const link = document.createElement('link');
  link.rel = 'preconnect';
  link.href = origin;
  link.crossOrigin = 'anonymous';
  document.head.appendChild(link);
}

export function preloadExternalApiScript(protocol: 'https' | 'http', domain: string): Promise<void> {
  if (window.JitsiMeetExternalAPI) {
    return Promise.resolve();
  }
  const src = `${protocol}://${domain}/external_api.js`;
  const existingPromise = scriptPromises.get(src);
  if (existingPromise) return existingPromise;

  preconnectJitsi(protocol, domain);

  const promise = new Promise<void>((resolve, reject) => {
    const existingTag = document.querySelector(`script[data-jitsi-src="${src}"]`);
    if (existingTag) existingTag.remove();

    const script = document.createElement('script');
    script.src = src;
    script.async = true;
    script.dataset.jitsiSrc = src;

    const timer = window.setTimeout(() => {
      script.remove();
      scriptPromises.delete(src);
      reject(new Error(`Timeout loading ${src}`));
    }, 6000);

    script.onload = () => {
      window.clearTimeout(timer);
      if (window.JitsiMeetExternalAPI) {
        resolve();
      } else {
        scriptPromises.delete(src);
        reject(new Error('JitsiMeetExternalAPI not found'));
      }
    };
    script.onerror = () => {
      window.clearTimeout(timer);
      script.remove();
      scriptPromises.delete(src);
      reject(new Error(`No response from ${src}`));
    };

    document.head.appendChild(script);
  });

  scriptPromises.set(src, promise);
  return promise;
}

interface JitsiMeetingStageProps {
  joinData: JoinTokenResponse;
  callbacks: MeetingLiveCallbacks;
}

export function JitsiMeetingStage({ joinData, callbacks }: JitsiMeetingStageProps) {
  const { locale, t } = useI18n();
  const containerRef = useRef<HTMLDivElement | null>(null);
  const apiRef = useRef<JitsiExternalAPIInstance | null>(null);
  const cbRef = useRef(callbacks);
  cbRef.current = callbacks;

  const [stageState, setStageState] = useState<'connecting' | 'jitsi' | 'unreachable'>('connecting');
  const [connectError, setConnectError] = useState('');
  const [retrySeq, setRetrySeq] = useState(0);

  useEffect(() => {
    let cancelled = false;
    setStageState('connecting');
    setConnectError('');

    const participantsMap = new Map<string, LiveParticipantState>();
    const syncParticipants = () => {
      cbRef.current.onParticipantsChange(Array.from(participantsMap.values()));
    };

    preloadExternalApiScript(joinData.jitsiProtocol, joinData.jitsiDomain)
      .then(() => {
        if (cancelled || !containerRef.current || !window.JitsiMeetExternalAPI) return;
        containerRef.current.innerHTML = '';

        const api = new window.JitsiMeetExternalAPI(joinData.jitsiDomain, {
          roomName: joinData.roomName,
          jwt: joinData.jwt ?? undefined,
          parentNode: containerRef.current,
          width: '100%',
          height: '100%',
          lang: joinData.effectiveConfig.defaultLanguage || locale || 'en',
          configOverwrite: joinData.configOverwrite,
          interfaceConfigOverwrite: joinData.interfaceConfigOverwrite,
          userInfo: {
            displayName: joinData.displayName,
            email: joinData.email,
          },
        });

        apiRef.current = api;
        setStageState('jitsi');

        const bridge: MeetingBridge = {
          mode: 'jitsi',
          hangup: () => api.executeCommand('hangup'),
        };
        cbRef.current.onBridgeReady(bridge);

        api.addListener('videoConferenceJoined', (ev: unknown) => {
          const data = (ev ?? {}) as { id?: string; displayName?: string };
          const selfId = data.id || 'local';
          participantsMap.set(selfId, {
            id: selfId,
            displayName: data.displayName || joinData.displayName,
            role: joinData.isModerator ? 'moderator' : 'participant',
            audioMuted: Boolean(joinData.configOverwrite.startWithAudioMuted),
            videoMuted: Boolean(joinData.configOverwrite.startWithVideoMuted),
            handRaised: false,
            isLocal: true,
            joinedAt: new Date().toISOString(),
          });
          syncParticipants();
          cbRef.current.onConferenceJoined('jitsi');
          if (joinData.isModerator && joinData.room.lobbyEnabled) {
            api.executeCommand('toggleLobby', true);
          }
          if (joinData.isModerator && joinData.room.password) {
            api.executeCommand('password', joinData.room.password);
          }
        });

        api.addListener('participantJoined', (ev: unknown) => {
          const data = (ev ?? {}) as { id: string; displayName?: string };
          participantsMap.set(data.id, {
            id: data.id,
            displayName: data.displayName || t('Participant'),
            role: 'participant',
            audioMuted: true,
            videoMuted: false,
            handRaised: false,
            joinedAt: new Date().toISOString(),
          });
          syncParticipants();
        });

        api.addListener('participantLeft', (ev: unknown) => {
          const data = (ev ?? {}) as { id: string };
          participantsMap.delete(data.id);
          syncParticipants();
        });

        api.addListener('participantRoleChanged', (ev: unknown) => {
          const data = (ev ?? {}) as { id: string; role: 'moderator' | 'participant' };
          const p = participantsMap.get(data.id);
          if (p) {
            p.role = data.role === 'moderator' ? 'moderator' : 'participant';
            syncParticipants();
          }
        });

        api.addListener('videoConferenceLeft', () => {
          cbRef.current.onConferenceLeft();
        });
      })
      .catch((err) => {
        if (cancelled) return;
        const msg = err instanceof Error ? err.message : t('Jitsi server is unreachable');
        setConnectError(msg);
        setStageState('unreachable');
      });

    return () => {
      cancelled = true;
      cbRef.current.onBridgeReady(null);
      if (apiRef.current) {
        apiRef.current.dispose();
        apiRef.current = null;
      }
    };
  }, [joinData.jitsiDomain, joinData.jitsiProtocol, joinData.roomName, retrySeq, locale, t]);

  return (
    <div className="relative flex h-full w-full flex-col overflow-hidden bg-[#0b1120]">
      <div
        ref={containerRef}
        className={`h-full w-full ${stageState === 'jitsi' ? 'block' : 'hidden'}`}
      />

      {stageState === 'connecting' && (
        <div className="flex flex-1 flex-col items-center justify-center p-6 text-center">
          <div className="glass-panel rounded-3xl px-8 py-6">
            <div className="mx-auto mb-3 flex h-10 w-10 items-center justify-center rounded-2xl bg-slate-900 text-white">
              <Video className="h-5 w-5 animate-pulse" />
            </div>
            <h3 className="text-sm font-semibold text-slate-900">{t('Connecting to call…')}</h3>
            <p className="mt-1 font-mono text-xs text-slate-500">{joinData.roomName}</p>
          </div>
        </div>
      )}

      {stageState === 'unreachable' && (
        <div className="flex flex-1 items-center justify-center p-6">
          <div className="glass-elevated w-full max-w-md rounded-3xl p-7">
            <div className="flex items-start gap-3.5">
              <div className="flex h-10 w-10 shrink-0 items-center justify-center rounded-2xl border border-amber-200 bg-amber-50 text-amber-600">
                <AlertTriangle className="h-5 w-5" />
              </div>
              <div className="min-w-0">
                <h3 className="text-base font-semibold text-slate-900">
                  {t('Jitsi server is not responding')}
                </h3>
                <p className="mt-1 text-xs leading-relaxed text-slate-500">
                  {t('Failed to load')}{' '}
                  <code className="font-mono text-slate-700">external_api.js</code>{' '}
                  {t('from')}{' '}
                  <code className="font-mono text-slate-700">{joinData.jitsiDomain}</code>.
                </p>
                <p className="mt-1 font-mono text-[11px] text-rose-600">{connectError}</p>
              </div>
            </div>

            <div className="mt-5 flex flex-wrap gap-2">
              <Button onClick={() => setRetrySeq((s) => s + 1)}>
                <RefreshCw className="h-4 w-4" />
                <span>{t('Retry')}</span>
              </Button>
            </div>
          </div>
        </div>
      )}
    </div>
  );
}
