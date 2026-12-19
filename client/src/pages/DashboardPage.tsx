import React, { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { useNavigate, useSearchParams } from 'react-router-dom';
import {
  Video,
  Zap,
  Plus,
  Link2,
  MoreHorizontal,
  Shield,
  Lock,
  Globe,
  Clock,
  Pencil,
  Trash2,
  Ban,
  Search,
  ArrowRight,
  Users,
  Phone,
  Bell,
  X,
} from 'lucide-react';
import type {
  ContactDTO,
  DirectCallDTO,
  DirectCallMode,
  PresenceStatus,
  RoomDefaultsDTO,
  RoomDTO,
  RoomInviteDTO,
  UserDTO,
} from '@jitsideck/shared';
import { api } from '../api/client';
import { dedupFetch, getCached, invalidateCache, setCached } from '../api/cache';
import { useAuth } from '../context/AuthContext';
import { useToast } from '../context/ToastContext';
import { localizeRoleName, useI18n } from '../i18n';
import { useRealtime } from '../hooks/useRealtime';
import { prefetchRoute } from '../App';
import {
  getNotificationPermission,
  requestNotificationPermission,
  type BrowserNotificationPermission,
} from '../utils/callNotifications';
import { dispatchOutgoingCall } from '../components/calls/DirectCallOverlay';
import {
  Badge,
  Button,
  CopyButton,
  EmptyState,
  Input,
  Modal,
  Select,
  cn,
} from '../components/ui/Primitives';
import {
  RoomSettingsModal,
  type RoomSavePayload,
} from '../components/rooms/RoomSettingsModal';

type DashboardTab = 'rooms' | 'contacts';
type ContactFilter = 'ALL' | PresenceStatus;

const NOTIF_BANNER_DISMISSED_KEY = 'jitsideck_notif_banner_dismissed';

function presenceRank(status: PresenceStatus): number {
  if (status === 'ONLINE') return 0;
  if (status === 'BUSY') return 1;
  return 2;
}

function getContactInitials(name: string): string {
  const parts = name.trim().split(/\s+/).filter(Boolean);
  if (parts.length === 0) return '?';
  if (parts.length === 1) return parts[0].slice(0, 2).toUpperCase();
  return `${parts[0][0] ?? ''}${parts[1][0] ?? ''}`.toUpperCase();
}

export function DashboardPage() {
  const { user, permissions } = useAuth();
  const { toast } = useToast();
  const { locale, t } = useI18n();
  const navigate = useNavigate();
  const [searchParams, setSearchParams] = useSearchParams();

  const activeTab: DashboardTab =
    searchParams.get('tab') === 'contacts' ? 'contacts' : 'rooms';

  const setActiveTab = (next: DashboardTab) => {
    if (next === 'contacts') {
      setSearchParams({ tab: 'contacts' }, { replace: true });
    } else {
      setSearchParams({}, { replace: true });
    }
  };

  const initialRooms = getCached<{ rooms: RoomDTO[] }>('/api/rooms')?.rooms;
  const initialContacts = getCached<{ contacts: ContactDTO[] }>('/api/contacts')?.contacts;

  const [rooms, setRooms] = useState<RoomDTO[]>(() => initialRooms ?? []);
  const [contacts, setContacts] = useState<ContactDTO[]>(() => initialContacts ?? []);
  const [contactsLoading, setContactsLoading] = useState(() => !initialContacts);
  const [contactFilter, setContactFilter] = useState<ContactFilter>('ALL');
  const [contactSearch, setContactSearch] = useState('');
  const [callingId, setCallingId] = useState<string | null>(null);
  const [notifPerm, setNotifPerm] = useState<BrowserNotificationPermission>(() =>
    getNotificationPermission(),
  );
  const [notifBannerDismissed, setNotifBannerDismissed] = useState(() => {
    try {
      return localStorage.getItem(NOTIF_BANNER_DISMISSED_KEY) === '1';
    } catch {
      return false;
    }
  });

  const [users, setUsers] = useState<UserDTO[]>(
    () => getCached<{ users: UserDTO[] }>('/api/users')?.users ?? [],
  );
  const [loading, setLoading] = useState(() => !initialRooms);
  const wsTimerRef = useRef<ReturnType<typeof setTimeout> | null>(null);

  const [quickTitle, setQuickTitle] = useState('');
  const [creatingQuick, setCreatingQuick] = useState(false);
  const [search, setSearch] = useState('');
  const [openMenuId, setOpenMenuId] = useState<string | null>(null);

  const [modalOpen, setModalOpen] = useState(false);
  const [editingRoom, setEditingRoom] = useState<RoomDTO | null>(null);
  const [roomDefaults, setRoomDefaults] = useState<RoomDefaultsDTO | null>(
    () => getCached<{ defaults: RoomDefaultsDTO }>('/api/settings/room-defaults')?.defaults ?? null,
  );
  const [saving, setSaving] = useState(false);

  const [invitesRoom, setInvitesRoom] = useState<RoomDTO | null>(null);
  const [invites, setInvites] = useState<RoomInviteDTO[]>([]);
  const [invRole, setInvRole] = useState<'GUEST' | 'MODERATOR'>('GUEST');
  const [invLabel, setInvLabel] = useState('');

  const loadRoomsOnly = useCallback(async () => {
    try {
      const rRes = await dedupFetch('/api/rooms', () => api.get<{ rooms: RoomDTO[] }>('/api/rooms'));
      setRooms(rRes.rooms);
    } catch {
      // ignore transient refresh errors
    }
  }, []);

  const loadContactsOnly = useCallback(async () => {
    try {
      const cRes = await dedupFetch('/api/contacts', () =>
        api.get<{ contacts: ContactDTO[] }>('/api/contacts'),
      );
      setContacts(cRes.contacts);
    } catch {
      // ignore transient refresh errors
    } finally {
      setContactsLoading(false);
    }
  }, []);

  const loadUsersLazy = useCallback(async () => {
    const cached = getCached<{ users: UserDTO[] }>('/api/users', 60_000);
    if (cached) {
      setUsers(cached.users);
      return;
    }
    try {
      const uRes = await dedupFetch('/api/users', () => api.get<{ users: UserDTO[] }>('/api/users'));
      setUsers(uRes.users);
    } catch {
      // non-admin or unavailable
    }
  }, []);

  const loadAll = useCallback(async () => {
    try {
      const [rRes] = await Promise.all([
        dedupFetch('/api/rooms', () => api.get<{ rooms: RoomDTO[] }>('/api/rooms')),
        loadContactsOnly(),
      ]);
      setRooms(rRes.rooms);
    } catch (err) {
      toast(err instanceof Error ? err.message : t('Failed to load rooms'), 'error');
    } finally {
      setLoading(false);
    }
  }, [loadContactsOnly, toast, t]);

  useEffect(() => {
    void loadAll();
    return () => {
      if (wsTimerRef.current) clearTimeout(wsTimerRef.current);
    };
  }, [loadAll]);

  useRealtime((ev) => {
    if (
      ev.type === 'room.presence' ||
      ev.type === 'room.updated' ||
      ev.type === 'session.started' ||
      ev.type === 'session.ended'
    ) {
      if (wsTimerRef.current) clearTimeout(wsTimerRef.current);
      wsTimerRef.current = setTimeout(() => {
        void loadRoomsOnly();
      }, 250);
    } else if (ev.type === 'presence.updated') {
      const targetUserId = String(ev.payload?.userId ?? '');
      const nextStatus = ev.payload?.status as PresenceStatus | undefined;
      if (!targetUserId || !nextStatus) return;
      let found = false;
      setContacts((prev) => {
        const updated = prev.map((c) => {
          if (c.id === targetUserId) {
            found = true;
            return { ...c, status: nextStatus };
          }
          return c;
        });
        if (!found) return prev;
        updated.sort((a, b) => {
          const rankDiff = presenceRank(a.status) - presenceRank(b.status);
          if (rankDiff !== 0) return rankDiff;
          return a.name.localeCompare(b.name);
        });
        setCached('/api/contacts', { contacts: updated });
        return updated;
      });
      if (!found && targetUserId !== user?.id) {
        invalidateCache('/api/contacts');
        void loadContactsOnly();
      }
    }
  });

  const handleQuickStart = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!permissions.canCreateRooms) {
      toast(t('Room creation is limited to moderators'), 'error');
      return;
    }
    setCreatingQuick(true);
    try {
      const timeStr = new Date().toLocaleTimeString(locale === 'ru' ? 'ru-RU' : 'en-US', {
        hour: '2-digit',
        minute: '2-digit',
        hour12: false,
      });
      const name = quickTitle.trim() || t('Call {time}', { time: timeStr });
      const res = await api.post<{ room: RoomDTO }>('/api/rooms', {
        name,
        roomType: 'TEMPORARY',
        presetId: null,
        expiresInHours: 12,
      });
      invalidateCache('/api/rooms');
      navigate(`/meeting/${res.room.slug}`);
    } catch (err) {
      toast(err instanceof Error ? err.message : t('Failed to start call'), 'error');
    } finally {
      setCreatingQuick(false);
    }
  };

  const loadRoomDefaultsLazy = useCallback(async () => {
    const cached = getCached<{ defaults: RoomDefaultsDTO }>('/api/settings/room-defaults', 30_000);
    if (cached) {
      setRoomDefaults(cached.defaults);
      return;
    }
    try {
      const res = await dedupFetch('/api/settings/room-defaults', () =>
        api.get<{ defaults: RoomDefaultsDTO }>('/api/settings/room-defaults'),
      );
      setRoomDefaults(res.defaults);
    } catch {
      // ignore fallback
    }
  }, []);

  const openCreate = () => {
    setEditingRoom(null);
    setModalOpen(true);
    void loadUsersLazy();
    void loadRoomDefaultsLazy();
  };

  const openEdit = (room: RoomDTO) => {
    setOpenMenuId(null);
    setEditingRoom(room);
    setModalOpen(true);
    void loadUsersLazy();
  };

  const handleSaveRoom = async (payload: RoomSavePayload) => {
    setSaving(true);
    try {
      if (editingRoom) {
        await api.patch(`/api/rooms/${editingRoom.id}`, payload);
        toast(t('Room settings saved'), 'success');
      } else {
        await api.post('/api/rooms', payload);
        toast(t('Room created'), 'success');
      }
      invalidateCache('/api/rooms');
      setModalOpen(false);
      await loadRoomsOnly();
    } catch (err) {
      toast(err instanceof Error ? err.message : t('Failed to save'), 'error');
    } finally {
      setSaving(false);
    }
  };

  const handleDeleteRoom = async (room: RoomDTO) => {
    setOpenMenuId(null);
    if (!window.confirm(t('Delete room "{name}"?', { name: room.name }))) return;
    const prevRooms = rooms;
    const nextRooms = rooms.filter((r) => r.id !== room.id);
    setRooms(nextRooms);
    setCached('/api/rooms', { rooms: nextRooms });
    try {
      await api.delete(`/api/rooms/${room.id}`);
      toast(t('Room deleted'), 'success');
    } catch (err) {
      setRooms(prevRooms);
      setCached('/api/rooms', { rooms: prevRooms });
      toast(err instanceof Error ? err.message : t('Failed to delete'), 'error');
    }
  };

  const openInvites = async (room: RoomDTO) => {
    setOpenMenuId(null);
    setInvitesRoom(room);
    try {
      const res = await api.get<{ invites: RoomInviteDTO[] }>(`/api/rooms/${room.id}/invites`);
      setInvites(res.invites);
    } catch (err) {
      toast(err instanceof Error ? err.message : t('Failed to load invite links'), 'error');
    }
  };

  const handleQuickCopyGuestLink = async (room: RoomDTO) => {
    try {
      if (room.allowPublicJoin) {
        const directUrl = `${window.location.origin}/meeting/${room.slug}`;
        await navigator.clipboard.writeText(directUrl);
        toast(t('Direct link copied'), 'success');
        return;
      }
      const res = await api.get<{ invites: RoomInviteDTO[] }>(`/api/rooms/${room.id}/invites`);
      let inv = res.invites.find((i) => !i.isRevoked && i.role === 'GUEST');
      if (!inv && permissions.canCreateModeratorInvites) {
        const created = await api.post<{ invite: RoomInviteDTO }>(`/api/rooms/${room.id}/invites`, {
          role: 'GUEST',
          label: 'Guest link',
        });
        inv = created.invite;
      }
      const url = inv
        ? `${window.location.origin}/join/${inv.code}`
        : `${window.location.origin}/meeting/${room.slug}`;
      await navigator.clipboard.writeText(url);
      toast(t('Link copied'), 'success');
    } catch {
      toast(t('Failed to copy link'), 'error');
    }
  };

  const handleCreateInvite = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!invitesRoom) return;
    try {
      await api.post(`/api/rooms/${invitesRoom.id}/invites`, {
        role: invRole,
        label: invLabel.trim() || undefined,
      });
      setInvLabel('');
      toast(t('Invite link created'), 'success');
      await openInvites(invitesRoom);
    } catch (err) {
      toast(err instanceof Error ? err.message : t('Error'), 'error');
    }
  };

  const handleRevokeInvite = async (inviteId: string) => {
    if (!invitesRoom) return;
    try {
      await api.delete(`/api/invites/${inviteId}`);
      await openInvites(invitesRoom);
    } catch (err) {
      toast(err instanceof Error ? err.message : t('Error'), 'error');
    }
  };

  const handleStartDirectCall = async (contact: ContactDTO, mode: DirectCallMode) => {
    if (callingId) return;
    setCallingId(contact.id);
    try {
      const res = await api.post<{ call: DirectCallDTO }>('/api/contacts/call', {
        calleeId: contact.id,
        mode,
      });
      dispatchOutgoingCall(res.call);
    } catch (err) {
      toast(err instanceof Error ? err.message : t('Failed to start direct call'), 'error');
    } finally {
      setCallingId(null);
    }
  };

  const handleEnableBrowserNotif = async () => {
    const next = await requestNotificationPermission();
    setNotifPerm(next);
    if (next === 'granted') {
      toast(t('Browser notifications enabled'), 'success');
    } else if (next === 'denied') {
      toast(t('Notifications are blocked in your browser settings'), 'info');
    }
  };

  const handleDismissNotifBanner = () => {
    setNotifBannerDismissed(true);
    try {
      localStorage.setItem(NOTIF_BANNER_DISMISSED_KEY, '1');
    } catch {
      // ignore storage errors
    }
  };

  const filteredRooms = useMemo(() => {
    if (!search.trim()) return rooms;
    const q = search.toLowerCase();
    return rooms.filter(
      (r) => r.name.toLowerCase().includes(q) || r.slug.toLowerCase().includes(q),
    );
  }, [rooms, search]);

  const contactCounts = useMemo(() => {
    let online = 0;
    let busy = 0;
    let offline = 0;
    for (const c of contacts) {
      if (c.status === 'ONLINE') online += 1;
      else if (c.status === 'BUSY') busy += 1;
      else offline += 1;
    }
    return { all: contacts.length, online, busy, offline };
  }, [contacts]);

  const filteredContacts = useMemo(() => {
    const q = contactSearch.trim().toLowerCase();
    return contacts.filter((c) => {
      if (contactFilter !== 'ALL' && c.status !== contactFilter) return false;
      if (!q) return true;
      return (
        c.name.toLowerCase().includes(q) ||
        c.email.toLowerCase().includes(q) ||
        c.roleName.toLowerCase().includes(q)
      );
    });
  }, [contacts, contactFilter, contactSearch]);

  return (
    <div className="space-y-9" onClick={() => openMenuId && setOpenMenuId(null)}>
      {/* Hero Spotlight Quick-Call Capsule (single primary black CTA on screen) */}
      {permissions.canCreateRooms && (
        <div className="glass-spotlight rounded-[20px] p-2">
          <form onSubmit={handleQuickStart} className="flex flex-col gap-2 sm:flex-row sm:items-center">
            <div className="relative flex flex-1 items-center">
              <Zap className="pointer-events-none ml-3 h-4 w-4 shrink-0 text-slate-400" />
              <input
                type="text"
                value={quickTitle}
                onChange={(e) => setQuickTitle(e.target.value)}
                placeholder={t('Quick call — optional topic')}
                className="w-full bg-transparent px-3 py-2.5 text-sm text-slate-900 placeholder-slate-400 focus:outline-none"
              />
              {quickTitle.trim().length > 0 && (
                <kbd className="mr-2 hidden rounded-md border border-slate-200/80 bg-white/70 px-1.5 py-0.5 font-mono text-[10px] text-slate-400 sm:inline-block">
                  ↵
                </kbd>
              )}
            </div>
            <Button
              type="submit"
              size="lg"
              disabled={creatingQuick}
              className="shrink-0 rounded-[12px] px-5 py-2.5"
            >
              <span>{creatingQuick ? t('Starting…') : t('Start call')}</span>
              <ArrowRight className="h-4 w-4 opacity-80" />
            </Button>
          </form>
        </div>
      )}

      {/* Rooms & Contacts Section */}
      <section className="space-y-3">
        <div className="flex flex-wrap items-center justify-between gap-3 px-0.5">
          {/* Sleek Frosted Glass segmented switcher: Rooms | Contacts */}
          <div className="inline-flex items-center gap-1 rounded-[14px] border border-white/85 bg-white/55 p-1 ring-1 ring-slate-900/[0.05] backdrop-blur-md">
            <button
              type="button"
              onClick={() => setActiveTab('rooms')}
              className={cn(
                'inline-flex cursor-pointer items-center gap-2 rounded-[10px] px-3 py-1.5 text-xs font-medium transition',
                activeTab === 'rooms'
                  ? 'bg-slate-900 text-white shadow-xs'
                  : 'text-slate-600 hover:bg-white/70 hover:text-slate-950',
              )}
            >
              <Video className="h-3.5 w-3.5" />
              <span>{t('Rooms')}</span>
              {!loading && (
                <span
                  className={cn(
                    'rounded-full px-1.5 py-0.2 text-[10px] font-medium tabular-nums',
                    activeTab === 'rooms'
                      ? 'bg-white/18 text-white'
                      : 'bg-slate-900/[0.06] text-slate-500',
                  )}
                >
                  {rooms.length}
                </span>
              )}
            </button>

            <button
              type="button"
              onClick={() => setActiveTab('contacts')}
              className={cn(
                'inline-flex cursor-pointer items-center gap-2 rounded-[10px] px-3 py-1.5 text-xs font-medium transition',
                activeTab === 'contacts'
                  ? 'bg-slate-900 text-white shadow-xs'
                  : 'text-slate-600 hover:bg-white/70 hover:text-slate-950',
              )}
            >
              <Users className="h-3.5 w-3.5" />
              <span>{t('Contacts')}</span>
              {!contactsLoading && (
                <span
                  className={cn(
                    'inline-flex items-center gap-1 rounded-full px-1.5 py-0.2 text-[10px] font-medium tabular-nums',
                    activeTab === 'contacts'
                      ? 'bg-white/18 text-white'
                      : contactCounts.online > 0
                        ? 'bg-emerald-500/15 text-emerald-700'
                        : 'bg-slate-900/[0.06] text-slate-500',
                  )}
                >
                  {contactCounts.online > 0 && (
                    <span className="h-1.5 w-1.5 rounded-full bg-emerald-400" />
                  )}
                  {contactCounts.online > 0 ? contactCounts.online : contactCounts.all}
                </span>
              )}
            </button>
          </div>

          <div className="flex items-center gap-2">
            {activeTab === 'rooms' ? (
              <>
                {rooms.length > 4 && (
                  <div className="relative w-44">
                    <Search className="pointer-events-none absolute left-2.5 top-2 h-3.5 w-3.5 text-slate-400" />
                    <Input
                      value={search}
                      onChange={(e) => setSearch(e.target.value)}
                      placeholder={t('Search…')}
                      className="h-8 rounded-[10px] py-1 pl-8 text-xs"
                    />
                  </div>
                )}
                {permissions.canCreateRooms && (
                  <Button
                    size="sm"
                    variant="secondary"
                    onClick={openCreate}
                    className="h-8 rounded-[10px] px-3"
                  >
                    <Plus className="h-3.5 w-3.5" />
                    <span>{t('Room')}</span>
                  </Button>
                )}
              </>
            ) : (
              contacts.length > 3 && (
                <div className="relative w-48">
                  <Search className="pointer-events-none absolute left-2.5 top-2 h-3.5 w-3.5 text-slate-400" />
                  <Input
                    value={contactSearch}
                    onChange={(e) => setContactSearch(e.target.value)}
                    placeholder={t('Search contacts…')}
                    className="h-8 rounded-[10px] py-1 pl-8 text-xs"
                  />
                </div>
              )
            )}
          </div>
        </div>

        {activeTab === 'rooms' ? (
          loading ? (
            <div className="space-y-2.5">
              {[1, 2].map((i) => (
                <div key={i} className="glass-subtle h-[68px] animate-pulse rounded-[20px]" />
              ))}
            </div>
          ) : filteredRooms.length === 0 ? (
            <EmptyState
              icon={Video}
              title={t('No rooms yet')}
              description={t(
                'Create a permanent room once, configure it to your needs, and reuse it anytime.',
              )}
              action={
                permissions.canCreateRooms && (
                  <Button onClick={openCreate}>
                    <Plus className="h-4 w-4" /> {t('Create room')}
                  </Button>
                )
              }
            />
          ) : (
            <div className="space-y-2.5">
              {filteredRooms.map((room) => {
                const canEdit = permissions.canDeleteAnyRoom || room.ownerId === user?.id;
                const isLive = room.status === 'LIVE';
                const isMenuOpen = openMenuId === room.id;

                return (
                  <div
                    key={room.id}
                    onClick={() => navigate(`/meeting/${room.slug}`)}
                    onMouseEnter={() => prefetchRoute('/meeting')}
                    className={cn(
                      'glass-panel group relative flex cursor-pointer items-center justify-between gap-3 rounded-[20px] px-3.5 py-3 transition-all duration-150 hover:bg-white/75',
                      isMenuOpen ? 'z-30' : 'z-0',
                    )}
                  >
                    <div className="flex min-w-0 items-center gap-3.5">
                      <div
                        className={cn(
                          'relative flex h-9 w-9 shrink-0 items-center justify-center rounded-[12px] transition',
                          isLive
                            ? 'bg-emerald-500/15 text-emerald-700 ring-1 ring-emerald-500/25'
                            : 'bg-white/75 text-slate-500 ring-1 ring-slate-900/[0.06] group-hover:bg-white group-hover:text-slate-800',
                        )}
                      >
                        <Video className="h-4 w-4" />
                        {isLive && (
                          <span className="absolute -right-0.5 -top-0.5 h-2.5 w-2.5 rounded-full bg-emerald-500 ring-2 ring-white animate-pulse-live" />
                        )}
                      </div>

                      <div className="min-w-0">
                        <div className="flex items-center gap-2">
                          <span className="truncate text-[15px] font-semibold tracking-tight text-slate-900">
                            {room.name}
                          </span>
                          {isLive && (
                            <span className="inline-flex items-center gap-1 rounded-full bg-emerald-500/12 px-2 py-0.5 text-[11px] font-medium text-emerald-700">
                              {t('{count} in call', { count: room.activeParticipantsCount })}
                            </span>
                          )}
                        </div>

                        {(room.allowPublicJoin ||
                          room.lobbyEnabled ||
                          room.password ||
                          room.roomType === 'TEMPORARY') && (
                          <div className="mt-1 flex flex-wrap items-center gap-1.5">
                            {room.allowPublicJoin && (
                              <span className="inline-flex items-center gap-1 rounded-full bg-sky-500/10 px-2 py-0.5 text-[11px] font-medium text-sky-800">
                                <Globe className="h-3 w-3 shrink-0 text-sky-600" />
                                <span>{t('Public link')}</span>
                              </span>
                            )}
                            {room.lobbyEnabled && (
                              <span className="inline-flex items-center gap-1 rounded-full bg-slate-900/[0.055] px-2 py-0.5 text-[11px] font-medium text-slate-600">
                                <Shield className="h-3 w-3 shrink-0 text-slate-500" />
                                <span>{t('Lobby')}</span>
                              </span>
                            )}
                            {room.password && (
                              <span className="inline-flex items-center gap-1 rounded-full bg-amber-500/10 px-2 py-0.5 text-[11px] font-medium text-amber-800">
                                <Lock className="h-3 w-3 shrink-0 text-amber-600" />
                                <span>{t('Password')}</span>
                              </span>
                            )}
                            {room.roomType === 'TEMPORARY' && (
                              <span className="inline-flex items-center gap-1 rounded-full bg-slate-900/[0.05] px-2 py-0.5 text-[11px] font-medium text-slate-500">
                                <Clock className="h-3 w-3 shrink-0 text-slate-400" />
                                <span>{t('Temporary')}</span>
                              </span>
                            )}
                          </div>
                        )}
                      </div>
                    </div>

                    {/* Uniform h-8 action cluster */}
                    <div
                      className="flex shrink-0 items-center gap-1.5"
                      onClick={(e) => e.stopPropagation()}
                    >
                      <button
                        type="button"
                        title={
                          room.allowPublicJoin
                            ? t('Copy direct link (no sign-in required)')
                            : t('Copy guest invite link')
                        }
                        onClick={() => void handleQuickCopyGuestLink(room)}
                        className="flex h-8 w-8 cursor-pointer items-center justify-center rounded-[10px] text-slate-400 transition hover:bg-white/85 hover:text-slate-900"
                      >
                        <Link2 className="h-4 w-4" />
                      </button>

                      <div className="relative">
                        <button
                          type="button"
                          title={t('Actions')}
                          onClick={() => setOpenMenuId(isMenuOpen ? null : room.id)}
                          className={cn(
                            'flex h-8 w-8 cursor-pointer items-center justify-center rounded-[10px] transition',
                            isMenuOpen
                              ? 'bg-slate-900/8 text-slate-900'
                              : 'text-slate-400 hover:bg-white/85 hover:text-slate-900',
                          )}
                        >
                          <MoreHorizontal className="h-4 w-4" />
                        </button>

                        {isMenuOpen && (
                          <div className="glass-elevated absolute right-0 top-9 z-40 w-44 rounded-2xl p-1.5 text-xs">
                            <button
                              type="button"
                              onClick={() => void openInvites(room)}
                              className="flex w-full cursor-pointer items-center gap-2 rounded-xl px-3 py-2 text-left text-slate-700 hover:bg-slate-900/[0.06]"
                            >
                              <Link2 className="h-3.5 w-3.5" /> {t('All links')}
                            </button>
                            {canEdit && (
                              <>
                                <button
                                  type="button"
                                  onClick={() => openEdit(room)}
                                  className="flex w-full cursor-pointer items-center gap-2 rounded-xl px-3 py-2 text-left text-slate-700 hover:bg-slate-900/[0.06]"
                                >
                                  <Pencil className="h-3.5 w-3.5" /> {t('Configure')}
                                </button>
                                <button
                                  type="button"
                                  onClick={() => void handleDeleteRoom(room)}
                                  className="flex w-full cursor-pointer items-center gap-2 rounded-xl px-3 py-2 text-left text-rose-600 hover:bg-rose-50"
                                >
                                  <Trash2 className="h-3.5 w-3.5" /> {t('Delete')}
                                </button>
                              </>
                            )}
                          </div>
                        )}
                      </div>

                      <button
                        type="button"
                        onFocus={() => prefetchRoute('/meeting')}
                        onClick={() => navigate(`/meeting/${room.slug}`)}
                        className={cn(
                          'inline-flex h-8 cursor-pointer items-center justify-center rounded-[10px] px-3.5 text-xs font-medium transition-all active:scale-[0.98]',
                          isLive
                            ? 'bg-emerald-600 text-white shadow-xs hover:bg-emerald-700'
                            : 'bg-white/80 text-slate-800 ring-1 ring-slate-900/[0.08] shadow-2xs group-hover:bg-slate-900 group-hover:text-white group-hover:ring-slate-900',
                        )}
                      >
                        {t('Join')}
                      </button>
                    </div>
                  </div>
                );
              })}
            </div>
          )
        ) : (
          <div className="space-y-3">
            {/* Presence status filter pills */}
            <div className="flex flex-wrap items-center gap-1.5 px-0.5">
              {(
                [
                  { id: 'ALL', label: t('All'), count: contactCounts.all, dot: null },
                  {
                    id: 'ONLINE',
                    label: t('Online'),
                    count: contactCounts.online,
                    dot: 'bg-emerald-500',
                  },
                  {
                    id: 'BUSY',
                    label: t('Busy'),
                    count: contactCounts.busy,
                    dot: 'bg-amber-500',
                  },
                  {
                    id: 'OFFLINE',
                    label: t('Offline'),
                    count: contactCounts.offline,
                    dot: 'bg-slate-400/70',
                  },
                ] as const
              ).map((pill) => {
                const active = contactFilter === pill.id;
                return (
                  <button
                    key={pill.id}
                    type="button"
                    onClick={() => setContactFilter(pill.id)}
                    className={cn(
                      'inline-flex cursor-pointer items-center gap-1.5 rounded-full px-3 py-1 text-xs font-medium transition',
                      active
                        ? 'bg-slate-900 text-white shadow-xs'
                        : 'border border-white/80 bg-white/55 text-slate-600 ring-1 ring-slate-900/[0.05] hover:bg-white/85 hover:text-slate-950',
                    )}
                  >
                    {pill.dot && <span className={cn('h-1.5 w-1.5 rounded-full', pill.dot)} />}
                    <span>{pill.label}</span>
                    <span
                      className={cn(
                        'tabular-nums text-[11px]',
                        active ? 'text-white/75' : 'text-slate-400',
                      )}
                    >
                      {pill.count}
                    </span>
                  </button>
                );
              })}
            </div>

            {/* One-click Browser Notifications opt-in prompt */}
            {notifPerm === 'default' && !notifBannerDismissed && (
              <div className="glass-subtle flex flex-wrap items-center justify-between gap-2.5 rounded-[18px] px-4 py-2.5">
                <div className="flex min-w-0 flex-1 items-center gap-2.5">
                  <div className="flex h-7 w-7 shrink-0 items-center justify-center rounded-xl bg-slate-900/6 text-slate-700">
                    <Bell className="h-3.5 w-3.5" />
                  </div>
                  <p className="text-xs text-slate-600">
                    {t(
                      'Enable browser notifications for incoming calls even when this tab is in the background.',
                    )}
                  </p>
                </div>
                <div className="flex shrink-0 items-center gap-1.5">
                  <Button
                    size="xs"
                    variant="secondary"
                    onClick={() => void handleEnableBrowserNotif()}
                  >
                    {t('Enable')}
                  </Button>
                  <button
                    type="button"
                    title={t('Dismiss')}
                    onClick={handleDismissNotifBanner}
                    className="flex h-7 w-7 cursor-pointer items-center justify-center rounded-lg text-slate-400 transition hover:bg-white/75 hover:text-slate-700"
                  >
                    <X className="h-3.5 w-3.5" />
                  </button>
                </div>
              </div>
            )}

            {contactsLoading ? (
              <div className="space-y-2.5">
                {[1, 2].map((i) => (
                  <div key={i} className="glass-subtle h-[68px] animate-pulse rounded-[20px]" />
                ))}
              </div>
            ) : contacts.length === 0 ? (
              <EmptyState
                icon={Users}
                title={t('No other contacts yet')}
                description={t('Add team members in Settings → Users to call them directly.')}
              />
            ) : filteredContacts.length === 0 ? (
              <EmptyState
                icon={Users}
                title={t('No contacts match this filter')}
                description={t('Try switching the status filter or clearing the search query.')}
                action={
                  <Button
                    size="sm"
                    variant="secondary"
                    onClick={() => {
                      setContactFilter('ALL');
                      setContactSearch('');
                    }}
                  >
                    {t('Show all')}
                  </Button>
                }
              />
            ) : (
              <div className="space-y-2.5">
                {filteredContacts.map((contact) => {
                  const isOnline = contact.status === 'ONLINE';
                  const isBusy = contact.status === 'BUSY';
                  const isCallingThis = callingId === contact.id;
                  const roleLabel = localizeRoleName(contact.role, contact.roleName, t);

                  return (
                    <div
                      key={contact.id}
                      className="glass-panel group flex items-center justify-between gap-3 rounded-[20px] px-3.5 py-3 transition-all duration-150 hover:bg-white/75"
                    >
                      <div className="flex min-w-0 items-center gap-3.5">
                        <div className="relative flex h-9 w-9 shrink-0 items-center justify-center rounded-[12px] bg-white/80 text-xs font-semibold text-slate-700 ring-1 ring-slate-900/[0.07]">
                          {contact.avatarUrl ? (
                            <img
                              src={contact.avatarUrl}
                              alt=""
                              className="h-full w-full rounded-[12px] object-cover"
                            />
                          ) : (
                            getContactInitials(contact.name)
                          )}
                          <span
                            className={cn(
                              'absolute -right-0.5 -bottom-0.5 h-2.5 w-2.5 rounded-full ring-2 ring-white',
                              isOnline
                                ? 'bg-emerald-500'
                                : isBusy
                                  ? 'bg-amber-500'
                                  : 'bg-slate-300',
                            )}
                          />
                        </div>

                        <div className="min-w-0">
                          <div className="flex flex-wrap items-center gap-2">
                            <span className="truncate text-[15px] font-semibold tracking-tight text-slate-900">
                              {contact.name}
                            </span>
                            <Badge tone={contact.roleColor} className="px-2 py-0 text-[11px]">
                              {roleLabel}
                            </Badge>
                          </div>

                          <div className="mt-0.5 flex items-center gap-1.5 text-xs">
                            <span className="truncate font-mono text-[11px] text-slate-400">
                              {contact.email}
                            </span>
                            <span className="text-slate-300">·</span>
                            <span
                              className={cn(
                                'font-medium',
                                isOnline
                                  ? 'text-emerald-700'
                                  : isBusy
                                    ? 'text-amber-700'
                                    : 'text-slate-400',
                              )}
                            >
                              {isOnline ? t('Online') : isBusy ? t('Busy') : t('Offline')}
                            </span>
                          </div>
                        </div>
                      </div>

                      <div className="flex shrink-0 items-center gap-1.5">
                        {isOnline ? (
                          <>
                            <button
                              type="button"
                              disabled={Boolean(callingId)}
                              title={t('Audio call')}
                              onClick={() => void handleStartDirectCall(contact, 'AUDIO')}
                              className="flex h-8 w-8 cursor-pointer items-center justify-center rounded-[10px] border border-white/85 bg-white/75 text-slate-600 ring-1 ring-slate-900/[0.06] transition hover:bg-white hover:text-slate-950 disabled:pointer-events-none disabled:opacity-45"
                            >
                              <Phone className="h-3.5 w-3.5" />
                            </button>
                            <button
                              type="button"
                              disabled={Boolean(callingId)}
                              title={t('Video call')}
                              onClick={() => void handleStartDirectCall(contact, 'VIDEO')}
                              className="inline-flex h-8 cursor-pointer items-center justify-center gap-1.5 rounded-[10px] bg-white/80 px-3 text-xs font-medium text-slate-800 ring-1 ring-slate-900/[0.08] shadow-2xs transition-all hover:bg-slate-900 hover:text-white hover:ring-slate-900 active:scale-[0.98] disabled:pointer-events-none disabled:opacity-45"
                            >
                              <Video className="h-3.5 w-3.5" />
                              <span>{isCallingThis ? t('Calling…') : t('Call')}</span>
                            </button>
                          </>
                        ) : isBusy ? (
                          <Badge tone="amber">{t('In a call')}</Badge>
                        ) : (
                          <span className="px-2 text-xs text-slate-400">{t('Offline')}</span>
                        )}
                      </div>
                    </div>
                  );
                })}
              </div>
            )}
          </div>
        )}
      </section>

      {/* Full Jitsi Room Settings Modal */}
      <RoomSettingsModal
        open={modalOpen}
        editingRoom={editingRoom}
        roomDefaults={roomDefaults}
        users={users}
        saving={saving}
        onClose={() => setModalOpen(false)}
        onSubmit={handleSaveRoom}
      />

      {/* Invites Modal */}
      <Modal
        open={Boolean(invitesRoom)}
        onClose={() => setInvitesRoom(null)}
        title={t('Links: {name}', { name: invitesRoom?.name ?? '' })}
        maxWidth="max-w-lg"
      >
        <div className="space-y-4">
          {invitesRoom?.allowPublicJoin && (
            <div className="flex items-center justify-between gap-2 rounded-2xl border border-sky-200/80 bg-sky-50/75 px-3.5 py-2.5">
              <div className="min-w-0">
                <div className="flex items-center gap-1.5 text-xs font-medium text-sky-900">
                  <Globe className="h-3.5 w-3.5 text-sky-600" />
                  <span>{t('Direct link (no sign-in required)')}</span>
                </div>
                <div className="mt-0.5 truncate font-mono text-[11px] text-sky-700/80">
                  {`${window.location.origin}/meeting/${invitesRoom.slug}`}
                </div>
              </div>
              <CopyButton
                value={`${window.location.origin}/meeting/${invitesRoom.slug}`}
                label=""
                size="xs"
              />
            </div>
          )}

          {permissions.canCreateModeratorInvites && (
            <form onSubmit={handleCreateInvite} className="flex gap-2">
              <Select
                value={invRole}
                onChange={(e) => setInvRole(e.target.value as 'GUEST' | 'MODERATOR')}
                className="w-36"
              >
                <option value="GUEST">{t('Guest')}</option>
                <option value="MODERATOR">{t('Host')}</option>
              </Select>
              <Input
                value={invLabel}
                onChange={(e) => setInvLabel(e.target.value)}
                placeholder={t('Label…')}
              />
              <Button type="submit" size="sm">
                <Plus className="h-4 w-4" />
              </Button>
            </form>
          )}

          <div className="space-y-2">
            {invites
              .filter((i) => !i.isRevoked)
              .map((inv) => {
                const url = `${window.location.origin}/join/${inv.code}`;
                return (
                  <div
                    key={inv.id}
                    className="flex items-center justify-between gap-2 rounded-2xl border border-slate-200/80 bg-white/75 px-3.5 py-2.5"
                  >
                    <div className="min-w-0">
                      <div className="flex items-center gap-2">
                        <Badge tone={inv.role === 'MODERATOR' ? 'indigo' : 'cyan'}>
                          {inv.role === 'MODERATOR' ? t('Host') : t('Guest')}
                        </Badge>
                        <span className="truncate text-xs font-medium text-slate-800">
                          {inv.label || inv.code}
                        </span>
                      </div>
                      <div className="mt-0.5 truncate font-mono text-[11px] text-slate-400">
                        {url}
                      </div>
                    </div>
                    <div className="flex shrink-0 items-center gap-1">
                      <CopyButton value={url} label="" size="xs" />
                      {permissions.canCreateModeratorInvites && (
                        <Button
                          size="xs"
                          variant="ghost"
                          className="hover:text-rose-600"
                          onClick={() => void handleRevokeInvite(inv.id)}
                        >
                          <Ban className="h-3.5 w-3.5" />
                        </Button>
                      )}
                    </div>
                  </div>
                );
              })}
          </div>
        </div>
      </Modal>
    </div>
  );
}
