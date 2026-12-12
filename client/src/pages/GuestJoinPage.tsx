import React, { useEffect, useRef, useState } from 'react';
import { useParams } from 'react-router-dom';
import { Video, Shield, KeyRound, Crown, User, ArrowLeft } from 'lucide-react';
import type { JoinTokenResponse } from '@jitsideck/shared';
import { api } from '../api/client';
import { useI18n } from '../i18n';
import { Badge, Button, Card, Input } from '../components/ui/Primitives';
import {
  JitsiMeetingStage,
  preloadExternalApiScript,
} from '../components/meeting/JitsiMeetingStage';
import type { MeetingBridge } from '../components/meeting/jitsiTypes';

interface PublicInviteInfo {
  invite: {
    code: string;
    role: 'MODERATOR' | 'GUEST';
    label: string;
    expiresAt: string | null;
  };
  room: {
    id: string;
    name: string;
    slug: string;
    description: string;
    status: string;
    lobbyEnabled: boolean;
    requiresPassword: boolean;
    presetName: string | null;
    activeParticipantsCount: number;
  };
}

export function GuestJoinPage() {
  const { code } = useParams<{ code: string }>();
  const { t } = useI18n();

  const [info, setInfo] = useState<PublicInviteInfo | null>(null);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState('');

  const [displayName, setDisplayName] = useState('');
  const [password, setPassword] = useState('');
  const [joining, setJoining] = useState(false);

  const [joinData, setJoinData] = useState<JoinTokenResponse | null>(null);
  const bridgeRef = useRef<MeetingBridge | null>(null);

  useEffect(() => {
    if (!code) return;
    api
      .get<PublicInviteInfo>(`/api/invites/public/${encodeURIComponent(code)}`, true)
      .then(setInfo)
      .catch((err) =>
        setError(err instanceof Error ? err.message : t('Invite link is invalid')),
      )
      .finally(() => setLoading(false));
  }, [code, t]);

  const handleJoin = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!code) return;
    setError('');
    setJoining(true);
    try {
      const data = await api.post<JoinTokenResponse>(
        `/api/invites/public/${encodeURIComponent(code)}/join`,
        { displayName: displayName.trim(), password: password || undefined },
        true,
      );
      void preloadExternalApiScript(data.jitsiProtocol, data.jitsiDomain).catch(() => {});
      setJoinData(data);
    } catch (err) {
      setError(err instanceof Error ? err.message : t('Failed to join'));
    } finally {
      setJoining(false);
    }
  };

  if (joinData) {
    return (
      <div className="flex h-screen flex-col overflow-hidden">
        <header className="glass-bar flex h-11 shrink-0 items-center justify-between px-3">
          <div className="flex min-w-0 items-center gap-2">
            <Button
              size="xs"
              variant="ghost"
              onClick={() => {
                bridgeRef.current?.hangup();
                setJoinData(null);
              }}
            >
              <ArrowLeft className="h-4 w-4" />
            </Button>
            <span className="truncate text-sm font-medium text-slate-900">
              {joinData.room.name}
            </span>
            <Badge tone={joinData.isModerator ? 'indigo' : 'cyan'}>
              {joinData.isModerator ? t('Host') : t('Guest')}
            </Badge>
          </div>
        </header>

        <div className="min-h-0 flex-1 overflow-hidden">
          <JitsiMeetingStage
            joinData={joinData}
            callbacks={{
              onBridgeReady: (b) => {
                bridgeRef.current = b;
              },
              onParticipantsChange: () => {},
              onConferenceJoined: () => {},
              onConferenceLeft: () => setJoinData(null),
            }}
          />
        </div>
      </div>
    );
  }

  return (
    <div className="flex min-h-screen items-center justify-center p-4">
      <Card className="glass-elevated w-full max-w-sm p-7">
        <div className="mb-5 flex items-center gap-2.5">
          <div className="flex h-9 w-9 items-center justify-center rounded-xl bg-slate-900 text-white">
            <Video className="h-4 w-4" />
          </div>
          <div>
            <div className="text-sm font-semibold text-slate-900">JitsiDeck</div>
            <div className="text-xs text-slate-500">{t('Join by invite link')}</div>
          </div>
        </div>

        {loading ? (
          <p className="py-8 text-center text-sm text-slate-500">{t('Validating link…')}</p>
        ) : !info ? (
          <div className="rounded-2xl border border-rose-200 bg-rose-50/90 p-4 text-center text-sm text-rose-700">
            {error || t('Invite not found or revoked')}
          </div>
        ) : (
          <>
            <div className="glass-subtle rounded-2xl p-4">
              <div className="flex items-start justify-between gap-2">
                <h1 className="text-base font-semibold text-slate-900">{info.room.name}</h1>
                <Badge tone={info.invite.role === 'MODERATOR' ? 'indigo' : 'cyan'}>
                  {info.invite.role === 'MODERATOR' ? (
                    <>
                      <Crown className="h-3 w-3" /> {t('Host')}
                    </>
                  ) : (
                    <>
                      <User className="h-3 w-3" /> {t('Guest')}
                    </>
                  )}
                </Badge>
              </div>
              {info.room.description && (
                <p className="mt-1.5 text-xs text-slate-500">{info.room.description}</p>
              )}
              {info.room.lobbyEnabled && (
                <div className="mt-2.5 inline-flex items-center gap-1 text-xs text-sky-700">
                  <Shield className="h-3.5 w-3.5" /> {t('Waiting room (Lobby) is enabled')}
                </div>
              )}
            </div>

            <form onSubmit={handleJoin} className="mt-5 space-y-3.5">
              <div>
                <label className="mb-1 block text-xs font-medium text-slate-600">
                  {t('Your name *')}
                </label>
                <Input
                  required
                  minLength={2}
                  value={displayName}
                  onChange={(e) => setDisplayName(e.target.value)}
                  placeholder={t('e.g. Alex Taylor')}
                />
              </div>

              {info.room.requiresPassword && info.invite.role === 'GUEST' && (
                <div>
                  <label className="mb-1 flex items-center gap-1.5 text-xs font-medium text-slate-600">
                    <KeyRound className="h-3.5 w-3.5 text-amber-600" /> {t('Room password *')}
                  </label>
                  <Input
                    type="password"
                    required
                    value={password}
                    onChange={(e) => setPassword(e.target.value)}
                    placeholder={t('Enter password')}
                  />
                </div>
              )}

              {error && (
                <div className="rounded-xl border border-rose-200 bg-rose-50/90 px-3 py-2 text-xs text-rose-700">
                  {error}
                </div>
              )}

              <Button type="submit" size="lg" className="w-full" disabled={joining}>
                <Video className="h-4 w-4" />
                <span>{joining ? t('Joining…') : t('Join')}</span>
              </Button>
            </form>
          </>
        )}
      </Card>
    </div>
  );
}
