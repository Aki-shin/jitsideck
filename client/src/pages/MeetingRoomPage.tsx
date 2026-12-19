import React, { useCallback, useEffect, useRef, useState } from 'react';
import { Link, useNavigate, useParams } from 'react-router-dom';
import {
  ArrowLeft,
  Link2,
  PanelRightClose,
  Video,
  Shield,
  KeyRound,
  Lock,
  LogIn,
} from 'lucide-react';
import type {
  JoinTokenResponse,
  LiveParticipantState,
  RoomInviteDTO,
} from '@jitsideck/shared';
import { api, ApiError, getStoredToken } from '../api/client';
import { useAuth } from '../context/AuthContext';
import { useI18n } from '../i18n';
import { Badge, Button, Card, CopyButton, Input } from '../components/ui/Primitives';
import {
  JitsiMeetingStage,
  preloadExternalApiScript,
} from '../components/meeting/JitsiMeetingStage';
import { ModeratorSidebar } from '../components/meeting/ModeratorSidebar';
import type { MeetingBridge } from '../components/meeting/jitsiTypes';

const GUEST_NAME_KEY = 'jitsideck_guest_name';

interface PublicRoomInfo {
  id: string;
  name: string;
  slug: string;
  description: string;
  status: string;
  lobbyEnabled: boolean;
  requiresPassword: boolean;
  activeParticipantsCount: number;
}

export function MeetingRoomPage() {
  const { slug } = useParams<{ slug: string }>();
  const navigate = useNavigate();
  const { user, loading: authLoading } = useAuth();
  const { t } = useI18n();

  const [joinData, setJoinData] = useState<JoinTokenResponse | null>(null);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState('');
  const [requiresAuth, setRequiresAuth] = useState(false);

  // Public direct-link guest join state (when user is not logged in and allowPublicJoin = true)
  const [publicRoom, setPublicRoom] = useState<PublicRoomInfo | null>(null);
  const [guestName, setGuestName] = useState(() => {
    try {
      return localStorage.getItem(GUEST_NAME_KEY) ?? '';
    } catch {
      return '';
    }
  });
  const [guestPassword, setGuestPassword] = useState('');
  const [guestJoining, setGuestJoining] = useState(false);
  const [guestJoinError, setGuestJoinError] = useState('');

  const bridgeRef = useRef<MeetingBridge | null>(null);
  const [sidebarOpen, setSidebarOpen] = useState(false);
  const [invites, setInvites] = useState<RoomInviteDTO[]>([]);
  const [joined, setJoined] = useState(false);

  const sessionIdRef = useRef<string | null>(null);
  const activeCallSlugRef = useRef<string | null>(null);
  const participantsRef = useRef<LiveParticipantState[]>([]);

  const reportCallState = useCallback((roomSlug: string, inCall: boolean, keepalive = false) => {
    if (keepalive) {
      const token = getStoredToken();
      if (!token) return;
      void fetch('/api/contacts/call-state', {
        method: 'POST',
        headers: {
          'Content-Type': 'application/json',
          Authorization: `Bearer ${token}`,
        },
        body: JSON.stringify({ roomSlug, inCall }),
        keepalive: true,
      }).catch(() => {});
      return;
    }
    void api.post('/api/contacts/call-state', { roomSlug, inCall }).catch(() => {});
  }, []);

  const loadInvites = useCallback(async (roomId: string) => {
    try {
      const res = await api.get<{ invites: RoomInviteDTO[] }>(`/api/rooms/${roomId}/invites`);
      setInvites(res.invites);
    } catch {
      // ignore
    }
  }, []);

  useEffect(() => {
    if (!slug || authLoading) return;
    let cancelled = false;
    setLoading(true);
    setError('');
    setRequiresAuth(false);
    setPublicRoom(null);

    if (user) {
      api
        .post<JoinTokenResponse>(`/api/rooms/${encodeURIComponent(slug)}/join-token`, {})
        .then((data) => {
          if (cancelled) return;
          void preloadExternalApiScript(data.jitsiProtocol, data.jitsiDomain).catch(() => {});
          setJoinData(data);
          void loadInvites(data.room.id);
        })
        .catch((err) => {
          if (!cancelled) {
            setError(err instanceof Error ? err.message : t('Failed to connect to room'));
          }
        })
        .finally(() => {
          if (!cancelled) setLoading(false);
        });
    } else {
      // Unauthenticated visitor: check if this room allows direct public join
      api
        .get<{ room: PublicRoomInfo }>(`/api/rooms/public/${encodeURIComponent(slug)}`, true)
        .then((res) => {
          if (cancelled) return;
          setPublicRoom(res.room);
        })
        .catch((err) => {
          if (cancelled) return;
          if (err instanceof ApiError && err.status === 403) {
            setRequiresAuth(true);
            setError(err.message);
          } else {
            setError(err instanceof Error ? err.message : t('Room not found'));
          }
        })
        .finally(() => {
          if (!cancelled) setLoading(false);
        });
    }

    return () => {
      cancelled = true;
    };
  }, [slug, user, authLoading, loadInvites, t]);

  const handlePublicJoin = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!slug) return;
    const trimmedName = guestName.trim();
    if (trimmedName.length < 2) {
      setGuestJoinError(t('Enter your name (at least 2 characters)'));
      return;
    }
    setGuestJoinError('');
    setGuestJoining(true);
    try {
      const data = await api.post<JoinTokenResponse>(
        `/api/rooms/public/${encodeURIComponent(slug)}/join`,
        {
          displayName: trimmedName,
          password: guestPassword || undefined,
        },
        true,
      );
      try {
        localStorage.setItem(GUEST_NAME_KEY, trimmedName);
      } catch {
        // ignore storage errors
      }
      void preloadExternalApiScript(data.jitsiProtocol, data.jitsiDomain).catch(() => {});
      setJoinData(data);
    } catch (err) {
      setGuestJoinError(err instanceof Error ? err.message : t('Failed to join'));
    } finally {
      setGuestJoining(false);
    }
  };

  useEffect(() => {
    if (!joined || !joinData || !user) return;
    const interval = window.setInterval(() => {
      const ps = participantsRef.current;
      void api
        .post(`/api/rooms/${joinData.room.id}/presence`, {
          activeParticipantsCount: Math.max(1, ps.length),
          status: 'LIVE',
        })
        .catch(() => {});
      if (sessionIdRef.current) {
        void api
          .post(`/api/sessions/${sessionIdRef.current}/heartbeat`, {
            participants: ps.map((p) => ({
              id: p.id,
              displayName: p.displayName,
              role: p.role === 'moderator' ? 'MODERATOR' : 'PARTICIPANT',
            })),
          })
          .catch(() => {});
      }
    }, 15_000);
    return () => window.clearInterval(interval);
  }, [joined, joinData, user]);

  useEffect(() => {
    if (!joinData || !user) return;
    const activeSlug = joinData.room.slug;
    activeCallSlugRef.current = activeSlug;
    reportCallState(activeSlug, true);
    const onBeforeUnload = () => {
      if (activeCallSlugRef.current === activeSlug) {
        activeCallSlugRef.current = null;
        reportCallState(activeSlug, false, true);
      }
    };
    window.addEventListener('beforeunload', onBeforeUnload);
    return () => {
      window.removeEventListener('beforeunload', onBeforeUnload);
      if (activeCallSlugRef.current === activeSlug) {
        activeCallSlugRef.current = null;
        reportCallState(activeSlug, false);
      }
    };
  }, [joinData, user, reportCallState]);

  useEffect(() => {
    return () => {
      if (sessionIdRef.current) {
        const sid = sessionIdRef.current;
        sessionIdRef.current = null;
        void api.post(`/api/sessions/${sid}/end`, {}).catch(() => {});
      }
      if (activeCallSlugRef.current) {
        const activeSlug = activeCallSlugRef.current;
        activeCallSlugRef.current = null;
        reportCallState(activeSlug, false);
      }
    };
  }, [reportCallState]);

  const handleConferenceJoined = useCallback(
    (mode: 'jitsi' | 'demo') => {
      setJoined(true);
      if (!joinData || !user) return;
      void api
        .post<{ session: { id: string } }>('/api/sessions/start', {
          roomId: joinData.room.id,
          source: mode === 'demo' ? 'DEMO' : 'PANEL',
          participantName: joinData.displayName,
        })
        .then((res) => {
          sessionIdRef.current = res.session.id;
        })
        .catch(() => {});
    },
    [joinData, user],
  );

  const handleConferenceLeft = useCallback(() => {
    const isDirect = Boolean(joinData?.room.slug.startsWith('direct-'));
    if (activeCallSlugRef.current) {
      const activeSlug = activeCallSlugRef.current;
      activeCallSlugRef.current = null;
      reportCallState(activeSlug, false);
    }
    if (sessionIdRef.current) {
      const sid = sessionIdRef.current;
      sessionIdRef.current = null;
      void api.post(`/api/sessions/${sid}/end`, {}).catch(() => {});
    }
    if (user) {
      navigate(isDirect ? '/?tab=contacts' : '/');
    } else {
      setJoinData(null);
      setJoined(false);
    }
  }, [joinData, navigate, reportCallState, user]);

  const defaultGuestInvite = invites.find((i) => !i.isRevoked && i.role === 'GUEST');
  const shareUrl = joinData?.room.allowPublicJoin
    ? `${window.location.origin}/meeting/${joinData.room.slug}`
    : defaultGuestInvite
      ? `${window.location.origin}/join/${defaultGuestInvite.code}`
      : `${window.location.origin}/meeting/${joinData?.room.slug ?? ''}`;

  if (authLoading || loading) {
    return (
      <div className="flex h-screen items-center justify-center text-sm text-slate-500">
        {t('Connecting to room…')}
      </div>
    );
  }

  // Unauthenticated public direct-link guest join screen
  if (!user && publicRoom && !joinData) {
    const loginRedirect = `/login?redirect=${encodeURIComponent(`/meeting/${publicRoom.slug}`)}`;
    return (
      <div className="flex min-h-screen items-center justify-center p-4">
        <Card className="glass-elevated w-full max-w-sm p-7">
          <div className="mb-5 flex items-center gap-2.5">
            <div className="flex h-9 w-9 items-center justify-center rounded-xl bg-slate-900 text-white">
              <Video className="h-4 w-4" />
            </div>
            <div>
              <div className="text-sm font-semibold text-slate-900">JitsiDeck</div>
              <div className="text-xs text-slate-500">{t('Direct join without sign-in')}</div>
            </div>
          </div>

          <div className="glass-subtle rounded-2xl p-4">
            <div className="flex items-start justify-between gap-2">
              <h1 className="text-base font-semibold text-slate-900">{publicRoom.name}</h1>
              <Badge tone="cyan">{t('Guest')}</Badge>
            </div>
            {publicRoom.description && (
              <p className="mt-1.5 text-xs text-slate-500">{publicRoom.description}</p>
            )}
            {publicRoom.lobbyEnabled && (
              <div className="mt-2.5 inline-flex items-center gap-1 text-xs text-sky-700">
                <Shield className="h-3.5 w-3.5" /> {t('Waiting room (Lobby) is enabled')}
              </div>
            )}
          </div>

          <form onSubmit={handlePublicJoin} className="mt-5 space-y-3.5">
            <div>
              <label className="mb-1 block text-xs font-medium text-slate-600">
                {t('Your name *')}
              </label>
              <Input
                required
                minLength={2}
                autoFocus
                value={guestName}
                onChange={(e) => setGuestName(e.target.value)}
                placeholder={t('e.g. Alex Taylor')}
              />
            </div>

            {publicRoom.requiresPassword && (
              <div>
                <label className="mb-1 flex items-center gap-1.5 text-xs font-medium text-slate-600">
                  <KeyRound className="h-3.5 w-3.5 text-amber-600" /> {t('Room password *')}
                </label>
                <Input
                  type="password"
                  required
                  value={guestPassword}
                  onChange={(e) => setGuestPassword(e.target.value)}
                  placeholder={t('Enter password')}
                />
              </div>
            )}

            {guestJoinError && (
              <div className="rounded-xl border border-rose-200 bg-rose-50/90 px-3 py-2 text-xs text-rose-700">
                {guestJoinError}
              </div>
            )}

            <Button type="submit" size="lg" className="w-full" disabled={guestJoining}>
              <Video className="h-4 w-4" />
              <span>{guestJoining ? t('Joining…') : t('Join')}</span>
            </Button>
          </form>

          <div className="mt-4 text-center">
            <Link
              to={loginRedirect}
              className="inline-flex items-center gap-1 text-xs text-slate-400 hover:text-slate-800"
            >
              <LogIn className="h-3.5 w-3.5" /> {t('Sign in as host')}
            </Link>
          </div>
        </Card>
      </div>
    );
  }

  // Private room or not found
  if (error || !joinData) {
    const loginRedirect = `/login?redirect=${encodeURIComponent(`/meeting/${slug ?? ''}`)}`;
    return (
      <div className="flex min-h-screen items-center justify-center p-4">
        <Card className="glass-elevated w-full max-w-sm p-7 text-center">
          <div className="mx-auto mb-3 flex h-11 w-11 items-center justify-center rounded-2xl bg-slate-900/5 text-slate-700">
            <Lock className="h-5 w-5" />
          </div>
          <h1 className="text-base font-semibold text-slate-900">
            {requiresAuth ? t('Sign-in required') : t('Room unavailable')}
          </h1>
          <p className="mt-1.5 text-xs leading-relaxed text-slate-500">
            {error || t('Room not found')}
          </p>
          <div className="mt-5 flex justify-center gap-2">
            {!user ? (
              <Button onClick={() => navigate(loginRedirect)}>
                <LogIn className="h-4 w-4" /> {t('Sign in to panel')}
              </Button>
            ) : (
              <Button variant="secondary" onClick={() => navigate('/')}>
                <ArrowLeft className="h-4 w-4" /> {t('Back to rooms')}
              </Button>
            )}
          </div>
        </Card>
      </div>
    );
  }

  const isDirectCall = Boolean(joinData?.room.slug.startsWith('direct-'));

  return (
    <div className="flex h-screen flex-col overflow-hidden">
      {/* Slim minimal bar — zero duplicated Jitsi controls */}
      <header className="glass-bar flex h-11 shrink-0 items-center justify-between gap-2 px-3">
        <div className="flex min-w-0 items-center gap-2">
          <Button
            size="xs"
            variant="ghost"
            title={
              user
                ? isDirectCall
                  ? t('Back to contacts')
                  : t('Back to rooms')
                : t('Leave call')
            }
            onClick={() => {
              if (activeCallSlugRef.current) {
                const activeSlug = activeCallSlugRef.current;
                activeCallSlugRef.current = null;
                reportCallState(activeSlug, false);
              }
              if (sessionIdRef.current) {
                void api.post(`/api/sessions/${sessionIdRef.current}/end`, {}).catch(() => {});
                sessionIdRef.current = null;
              }
              bridgeRef.current?.hangup();
              if (user) {
                navigate(isDirectCall ? '/?tab=contacts' : '/');
              } else {
                setJoinData(null);
                setJoined(false);
              }
            }}
          >
            <ArrowLeft className="h-4 w-4" />
            <span className="hidden sm:inline">
              {user ? (isDirectCall ? t('Contacts') : t('Rooms')) : t('Leave')}
            </span>
          </Button>
          <span className="h-3.5 w-px bg-slate-300/70" />
          <h1 className="truncate text-sm font-medium text-slate-900">{joinData.room.name}</h1>
          {isDirectCall && <Badge tone="emerald">{t('Direct call')}</Badge>}
          {!user && <Badge tone="cyan">{t('Guest')}</Badge>}
        </div>

        <div className="flex shrink-0 items-center gap-1.5">
          {!isDirectCall && <CopyButton value={shareUrl} label={t('Link')} size="xs" />}
          {user && !isDirectCall && (
            <Button
              size="xs"
              variant={sidebarOpen ? 'primary' : 'secondary'}
              onClick={() => setSidebarOpen((o) => !o)}
              title={t('Invite links')}
            >
              {sidebarOpen ? (
                <PanelRightClose className="h-3.5 w-3.5" />
              ) : (
                <Link2 className="h-3.5 w-3.5" />
              )}
              <span className="hidden sm:inline">{t('Links')}</span>
            </Button>
          )}
        </div>
      </header>

      <div className="flex min-h-0 flex-1 overflow-hidden">
        <div className="min-w-0 flex-1">
          <JitsiMeetingStage
            joinData={joinData}
            callbacks={{
              onBridgeReady: (b) => {
                bridgeRef.current = b;
              },
              onParticipantsChange: (ps) => {
                participantsRef.current = ps;
              },
              onConferenceJoined: handleConferenceJoined,
              onConferenceLeft: handleConferenceLeft,
            }}
          />
        </div>

        {user && sidebarOpen && (
          <ModeratorSidebar
            joinData={joinData}
            invites={invites}
            onRefreshInvites={() => void loadInvites(joinData.room.id)}
            onClose={() => setSidebarOpen(false)}
          />
        )}
      </div>
    </div>
  );
}
