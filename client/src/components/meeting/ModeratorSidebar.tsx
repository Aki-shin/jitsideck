import React, { useState } from 'react';
import { Link2, X, ChevronDown, ChevronRight } from 'lucide-react';
import type { JoinTokenResponse, RoomInviteDTO } from '@jitsideck/shared';
import { api } from '../../api/client';
import { useToast } from '../../context/ToastContext';
import { useI18n } from '../../i18n';
import { Button, CopyButton } from '../ui/Primitives';

interface ModeratorSidebarProps {
  joinData: JoinTokenResponse;
  invites: RoomInviteDTO[];
  onRefreshInvites: () => void;
  onClose?: () => void;
}

export function ModeratorSidebar({
  joinData,
  invites,
  onRefreshInvites,
  onClose,
}: ModeratorSidebarProps) {
  const { toast } = useToast();
  const { t } = useI18n();
  const [showTech, setShowTech] = useState(false);
  const [creatingInvite, setCreatingInvite] = useState(false);

  const isMod = joinData.isModerator;

  const handleQuickInvite = async (role: 'GUEST' | 'MODERATOR') => {
    setCreatingInvite(true);
    try {
      const res = await api.post<{ invite: RoomInviteDTO }>(
        `/api/rooms/${joinData.room.id}/invites`,
        {
          role,
          label: role === 'MODERATOR' ? 'Host' : 'Guest',
          expiresInHours: 12,
        },
      );
      const url = `${window.location.origin}/join/${res.invite.code}`;
      await navigator.clipboard.writeText(url).catch(() => {});
      toast(t('Link copied'), 'success');
      onRefreshInvites();
    } catch (err) {
      toast(err instanceof Error ? err.message : t('Error'), 'error');
    } finally {
      setCreatingInvite(false);
    }
  };

  return (
    <aside className="glass-elevated fixed inset-y-0 right-0 z-40 flex h-full w-[320px] max-w-[92vw] flex-col border-l border-white/80 md:static md:z-auto md:w-[320px] md:shrink-0 md:shadow-none">
      <div className="flex items-center justify-between gap-2 border-b border-slate-200/70 px-4 py-3">
        <div className="flex items-center gap-2 text-xs font-semibold text-slate-800">
          <Link2 className="h-3.5 w-3.5 text-slate-600" />
          <span>{t('Invite links')}</span>
        </div>
        {onClose && (
          <button
            onClick={onClose}
            title={t('Close')}
            className="flex h-7 w-7 cursor-pointer items-center justify-center rounded-xl text-slate-400 hover:bg-white/70 hover:text-slate-800"
          >
            <X className="h-4 w-4" />
          </button>
        )}
      </div>

      <div className="flex-1 space-y-4 overflow-y-auto p-4">
        <div className="space-y-2.5 rounded-2xl border border-slate-200/75 bg-white/75 p-3.5">
          <div className="text-xs font-medium text-slate-800">{t('Room invitations')}</div>
          {isMod && (
            <div className="grid grid-cols-2 gap-1.5">
              <Button
                size="xs"
                variant="secondary"
                disabled={creatingInvite}
                onClick={() => void handleQuickInvite('GUEST')}
              >
                {t('+ Guest')}
              </Button>
              <Button
                size="xs"
                variant="primary"
                disabled={creatingInvite}
                onClick={() => void handleQuickInvite('MODERATOR')}
              >
                {t('+ Host')}
              </Button>
            </div>
          )}
          <div className="space-y-1.5">
            {invites
              .filter((i) => !i.isRevoked)
              .slice(0, 8)
              .map((inv) => {
                const url = `${window.location.origin}/join/${inv.code}`;
                return (
                  <div
                    key={inv.id}
                    className="flex items-center justify-between gap-2 rounded-xl bg-white/85 px-2.5 py-1.5"
                  >
                    <span className="truncate text-[11px] text-slate-600">
                      {inv.role === 'MODERATOR' ? t('Host') : t('Guest')} · {inv.label || inv.code}
                    </span>
                    <CopyButton value={url} label="" size="xs" variant="ghost" />
                  </div>
                );
              })}
            {invites.filter((i) => !i.isRevoked).length === 0 && (
              <p className="text-[11px] text-slate-400">{t('No active links yet')}</p>
            )}
          </div>
        </div>

        {isMod && (
          <div className="border-t border-slate-200/70 pt-3">
            <button
              onClick={() => setShowTech((v) => !v)}
              className="flex w-full cursor-pointer items-center justify-between text-xs text-slate-400 hover:text-slate-700"
            >
              <span>{t('Access token (JWT)')}</span>
              {showTech ? (
                <ChevronDown className="h-3.5 w-3.5" />
              ) : (
                <ChevronRight className="h-3.5 w-3.5" />
              )}
            </button>
            {showTech && (
              <div className="mt-2.5 space-y-2">
                {joinData.jwt && (
                  <CopyButton value={joinData.jwt} label={t('Copy JWT')} size="xs" />
                )}
                <pre className="max-h-40 overflow-auto rounded-xl bg-slate-900/5 p-2 font-mono text-[10px] text-slate-600">
                  {JSON.stringify(joinData.jwtPayload ?? { jwtEnabled: false }, null, 2)}
                </pre>
              </div>
            )}
          </div>
        )}
      </div>
    </aside>
  );
}
