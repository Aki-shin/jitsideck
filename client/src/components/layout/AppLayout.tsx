import React, { useCallback, useEffect, useRef, useState } from 'react';
import { NavLink, Outlet, useLocation, useNavigate } from 'react-router-dom';
import { Video, Settings, LogOut, AlertTriangle } from 'lucide-react';
import type { JitsiModulesReportDTO, RoomDTO } from '@jitsideck/shared';
import { api } from '../../api/client';
import { dedupFetch, getCached } from '../../api/cache';
import { useAuth } from '../../context/AuthContext';
import { formatPluralCalls, useI18n } from '../../i18n';
import { useRealtime } from '../../hooks/useRealtime';
import { prefetchRoute } from '../../App';
import { cn } from '../ui/Primitives';

function computeLiveStats(rooms: RoomDTO[] | undefined): { rooms: number; people: number } {
  if (!rooms) return { rooms: 0, people: 0 };
  let liveRooms = 0;
  let livePeople = 0;
  for (const r of rooms) {
    if (r.status === 'LIVE') {
      liveRooms += 1;
      livePeople += Math.max(0, r.activeParticipantsCount || 0);
    }
  }
  return { rooms: liveRooms, people: livePeople };
}

export function AppLayout() {
  const { user, permissions, logout } = useAuth();
  const { locale, t } = useI18n();
  const navigate = useNavigate();
  const location = useLocation();
  const canSeeModules = permissions.canManageSettings || permissions.canModerateRooms;

  const [live, setLive] = useState(() =>
    computeLiveStats(getCached<{ rooms: RoomDTO[] }>('/api/rooms')?.rooms),
  );
  const [modulesReport, setModulesReport] = useState<JitsiModulesReportDTO | null>(null);
  const refreshTimerRef = useRef<ReturnType<typeof setTimeout> | null>(null);

  const loadLive = useCallback(() => {
    void dedupFetch('/api/rooms', () => api.get<{ rooms: RoomDTO[] }>('/api/rooms'))
      .then((r) => setLive(computeLiveStats(r.rooms)))
      .catch(() => {});
  }, []);

  const loadModulesSummary = useCallback(() => {
    if (!canSeeModules) return;
    void api
      .get<JitsiModulesReportDTO>('/api/settings/modules')
      .then((r) => setModulesReport(r))
      .catch(() => {});
  }, [canSeeModules]);

  useEffect(() => {
    loadLive();
    return () => {
      if (refreshTimerRef.current) clearTimeout(refreshTimerRef.current);
    };
  }, [loadLive]);

  useEffect(() => {
    if (!canSeeModules) {
      setModulesReport(null);
      return;
    }
    loadModulesSummary();
    const timer = setInterval(() => {
      if (document.visibilityState === 'visible') {
        loadModulesSummary();
      }
    }, 30_000);
    const onModulesUpdated = (e: Event) => {
      const detail = (e as CustomEvent<JitsiModulesReportDTO>).detail;
      if (detail) setModulesReport(detail);
    };
    window.addEventListener('jitsideck:modules-updated', onModulesUpdated);
    return () => {
      clearInterval(timer);
      window.removeEventListener('jitsideck:modules-updated', onModulesUpdated);
    };
  }, [canSeeModules, loadModulesSummary]);

  useRealtime((ev) => {
    if (
      ev.type === 'room.presence' ||
      ev.type === 'room.updated' ||
      ev.type === 'session.started' ||
      ev.type === 'session.ended'
    ) {
      if (refreshTimerRef.current) clearTimeout(refreshTimerRef.current);
      refreshTimerRef.current = setTimeout(loadLive, 250);
    }
  });

  const isSettings = location.pathname === '/settings';

  return (
    <div className="flex min-h-screen flex-col">
      {/* Unified max-w-5xl rail with true geometric centering */}
      <header className="sticky top-0 z-40 px-4 pt-5 pb-2 sm:px-6">
        <div className="glass-header mx-auto grid max-w-5xl grid-cols-[1fr_auto_1fr] items-center gap-2 rounded-[20px] p-2">
          {/* Left: Brand */}
          <NavLink
            to="/"
            onMouseEnter={() => prefetchRoute('/')}
            className="flex w-fit items-center gap-2.5 rounded-[12px] py-0.5 pl-1 pr-2 transition hover:bg-white/50"
          >
            <div className="flex h-7 w-7 items-center justify-center rounded-[10px] bg-gradient-to-b from-slate-800 to-slate-950 text-white shadow-[inset_0_1px_0_rgba(255,255,255,0.2)]">
              <Video className="h-3.5 w-3.5" />
            </div>
            <span className="hidden text-sm font-semibold tracking-tight text-slate-900 sm:inline">
              JitsiDeck
            </span>
          </NavLink>

          {/* Center: Human-readable live status pill */}
          <NavLink
            to="/"
            onMouseEnter={() => prefetchRoute('/')}
            title={t('Active rooms: {rooms} · Active participants: {people}', {
              rooms: live.rooms,
              people: live.people,
            })}
            className={cn(
              'inline-flex items-center gap-2 rounded-full px-3 py-1 text-xs font-medium transition',
              live.rooms > 0
                ? 'bg-emerald-500/12 text-emerald-800 ring-1 ring-emerald-500/20 hover:bg-emerald-500/18'
                : 'bg-slate-900/[0.045] text-slate-500 hover:bg-slate-900/[0.07] hover:text-slate-700',
            )}
          >
            <span
              className={cn(
                'h-1.5 w-1.5 shrink-0 rounded-full',
                live.rooms > 0 ? 'bg-emerald-500 animate-pulse-live' : 'bg-slate-400/70',
              )}
            />
            {live.rooms > 0 ? (
              <span className="tabular-nums">
                {t('{calls} · {people} online', {
                  calls: formatPluralCalls(live.rooms, locale),
                  people: live.people,
                })}
              </span>
            ) : (
              <span>{t('No active calls')}</span>
            )}
          </NavLink>

          {/* Right: Jitsi module alert (only on issue) | Settings | Logout */}
          <div className="flex items-center justify-self-end gap-1">
            {modulesReport && modulesReport.overallStatus !== 'ok' && (() => {
              const failing = modulesReport.modules.filter(
                (m) => m.status === 'down' || m.status === 'degraded',
              );
              const isDown = modulesReport.overallStatus === 'down';
              const tooltip = failing.map((m) => `${m.name}: ${t(m.detail)}`).join(' · ');
              return (
                <button
                  type="button"
                  title={tooltip || t('Jitsi module issue')}
                  onClick={() => navigate('/settings?tab=server')}
                  className={cn(
                    'mr-0.5 inline-flex h-7 cursor-pointer items-center gap-1.5 rounded-full px-2.5 text-[11px] font-medium transition',
                    isDown
                      ? 'bg-rose-500/12 text-rose-700 ring-1 ring-rose-500/25 hover:bg-rose-500/18'
                      : 'bg-amber-500/14 text-amber-800 ring-1 ring-amber-500/25 hover:bg-amber-500/20',
                  )}
                >
                  <AlertTriangle className="h-3 w-3 shrink-0" />
                  <span className="hidden tabular-nums sm:inline">
                    Jitsi: {failing.length}
                  </span>
                </button>
              );
            })()}

            <button
              type="button"
              title={t('Settings & profile')}
              onMouseEnter={() => prefetchRoute('/settings')}
              onFocus={() => prefetchRoute('/settings')}
              onClick={() => navigate(isSettings ? '/' : '/settings')}
              className={cn(
                'flex h-8 w-8 cursor-pointer items-center justify-center rounded-[10px] transition',
                isSettings
                  ? 'bg-slate-900 text-white shadow-xs'
                  : 'text-slate-500 hover:bg-white/75 hover:text-slate-900',
              )}
            >
              <Settings className="h-4 w-4" />
            </button>

            <span className="mx-1 h-4 w-px bg-slate-900/10" aria-hidden="true" />

            <button
              type="button"
              title={t('Sign out ({name})', { name: user?.name ?? '' })}
              onClick={() => {
                logout();
                navigate('/login');
              }}
              className="flex h-8 w-8 cursor-pointer items-center justify-center rounded-[10px] text-slate-500 transition hover:bg-rose-500/10 hover:text-rose-600"
            >
              <LogOut className="h-4 w-4" />
            </button>
          </div>
        </div>
      </header>

      <main className="flex-1 px-4 pt-6 pb-12 sm:px-6">
        <div className="mx-auto max-w-5xl">
          <Outlet />
        </div>
      </main>
    </div>
  );
}
