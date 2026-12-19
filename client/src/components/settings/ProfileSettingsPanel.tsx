import React, { useEffect, useState } from 'react';
import { Save, KeyRound, User as UserIcon, Languages, Bell } from 'lucide-react';
import { api, setStoredToken } from '../../api/client';
import { useAuth } from '../../context/AuthContext';
import { useToast } from '../../context/ToastContext';
import { LOCALE_OPTIONS, localizeRoleName, translate, useI18n } from '../../i18n';
import { resetRealtimeConnection } from '../../hooks/useRealtime';
import {
  getNotificationPermission,
  requestNotificationPermission,
  showTestNotification,
  type BrowserNotificationPermission,
} from '../../utils/callNotifications';
import { Badge, Button, Card, Input, PasswordInput, cn } from '../ui/Primitives';

export function ProfileSettingsPanel() {
  const { user, updateProfile } = useAuth();
  const { toast } = useToast();
  const { locale, setLocale, t } = useI18n();

  const [name, setName] = useState(user?.name ?? '');
  const [avatarUrl, setAvatarUrl] = useState(user?.avatarUrl ?? '');
  const [savingProfile, setSavingProfile] = useState(false);
  const [avatarBroken, setAvatarBroken] = useState(false);

  const [curPw, setCurPw] = useState('');
  const [newPw, setNewPw] = useState('');
  const [confirmPw, setConfirmPw] = useState('');
  const [changingPw, setChangingPw] = useState(false);
  const [pwFeedback, setPwFeedback] = useState<{ tone: 'success' | 'error'; text: string } | null>(
    null,
  );
  const [notifPerm, setNotifPerm] = useState<BrowserNotificationPermission>(() =>
    getNotificationPermission(),
  );
  const [requestingNotif, setRequestingNotif] = useState(false);

  const handleEnableNotifications = async () => {
    setRequestingNotif(true);
    try {
      const next = await requestNotificationPermission();
      setNotifPerm(next);
      if (next === 'granted') {
        toast(t('Browser notifications enabled'), 'success');
      } else if (next === 'denied') {
        toast(t('Notifications are blocked in your browser settings'), 'info');
      }
    } finally {
      setRequestingNotif(false);
    }
  };

  const handleTestNotification = () => {
    if (showTestNotification(t)) {
      toast(t('Test notification sent'), 'success');
    }
  };

  useEffect(() => {
    setName(user?.name ?? '');
    setAvatarUrl(user?.avatarUrl ?? '');
    setAvatarBroken(false);
  }, [user?.name, user?.avatarUrl]);

  const handleSaveProfile = async (e: React.FormEvent) => {
    e.preventDefault();
    const trimmedName = name.trim();
    if (trimmedName.length < 2) {
      toast(t('Display name must be at least 2 characters'), 'error');
      return;
    }
    setSavingProfile(true);
    try {
      await updateProfile({
        name: trimmedName,
        avatarUrl: avatarUrl.trim() || null,
      });
      toast(t('Profile updated'), 'success');
    } catch (err) {
      toast(err instanceof Error ? err.message : t('Failed to save profile'), 'error');
    } finally {
      setSavingProfile(false);
    }
  };

  const handleChangePassword = async (e: React.FormEvent) => {
    e.preventDefault();
    setPwFeedback(null);

    const formData = new FormData(e.currentTarget as HTMLFormElement);
    const currentPassword = String(formData.get('current-password') ?? curPw);
    const nextPassword = String(formData.get('new-password') ?? newPw);
    const confirmPassword = String(formData.get('confirm-password') ?? confirmPw);

    if (nextPassword.length < 6) {
      const msg = t('New password must be at least 6 characters');
      setPwFeedback({ tone: 'error', text: msg });
      toast(msg, 'error');
      return;
    }
    if (nextPassword !== confirmPassword) {
      const msg = t('New passwords do not match');
      setPwFeedback({ tone: 'error', text: msg });
      toast(msg, 'error');
      return;
    }
    if (nextPassword === currentPassword) {
      const msg = t('New password matches the current password');
      setPwFeedback({ tone: 'error', text: msg });
      toast(msg, 'error');
      return;
    }

    setChangingPw(true);
    try {
      const res = await api.post<{ ok: boolean; token?: string }>('/api/auth/change-password', {
        currentPassword,
        newPassword: nextPassword,
      });
      if (res.token) {
        setStoredToken(res.token);
        resetRealtimeConnection();
      }
      setCurPw('');
      setNewPw('');
      setConfirmPw('');
      const okMsg = user?.email
        ? t('Password for "{login}" updated (previous sessions revoked)', { login: user.email })
        : t('Password updated successfully');
      setPwFeedback({ tone: 'success', text: okMsg });
      toast(okMsg, 'success');
    } catch (err) {
      const msg = err instanceof Error ? err.message : t('Failed to change password');
      setPwFeedback({ tone: 'error', text: msg });
      toast(msg, 'error');
    } finally {
      setChangingPw(false);
    }
  };

  const initials = (name.trim() || user?.email || '?').slice(0, 1).toUpperCase();
  const previewAvatar = avatarUrl.trim() && !avatarBroken ? avatarUrl.trim() : null;
  const authSourceLabel =
    user?.authSource === 'OIDC'
      ? 'SSO (OIDC)'
      : user?.authSource === 'LDAP'
        ? 'LDAP'
        : t('Local');
  const displayRole = localizeRoleName(user?.role, user?.roleName, t);

  return (
    <div className="mx-auto max-w-2xl space-y-4">
      {/* Personal info card */}
      <Card className="p-6">
        <form onSubmit={handleSaveProfile} className="space-y-5">
          <div className="flex flex-wrap items-center gap-4">
            <div className="flex h-14 w-14 shrink-0 items-center justify-center overflow-hidden rounded-2xl bg-gradient-to-b from-slate-800 to-slate-950 text-lg font-semibold text-white shadow-sm">
              {previewAvatar ? (
                <img
                  src={previewAvatar}
                  alt={name || t('Avatar')}
                  onError={() => setAvatarBroken(true)}
                  className="h-full w-full object-cover"
                />
              ) : (
                <span>{initials}</span>
              )}
            </div>
            <div className="min-w-0 flex-1">
              <div className="flex flex-wrap items-center gap-2">
                <h2 className="truncate text-base font-semibold text-slate-900">
                  {user?.name ?? t('Profile')}
                </h2>
                <Badge tone={user?.roleColor ?? 'slate'}>{displayRole}</Badge>
                {user?.authSource !== 'LOCAL' && (
                  <Badge tone={user?.authSource === 'OIDC' ? 'cyan' : 'amber'}>
                    {authSourceLabel}
                  </Badge>
                )}
              </div>
              <div className="mt-0.5 flex flex-wrap items-center gap-2 text-xs text-slate-500">
                <span className="font-mono text-slate-600">{user?.email}</span>
                <span>·</span>
                <span>{t('{source} account', { source: authSourceLabel })}</span>
              </div>
            </div>
          </div>

          <div className="grid gap-3.5 border-t border-slate-200/70 pt-4 sm:grid-cols-2">
            <div>
              <label className="mb-1 flex items-center gap-1.5 text-xs font-medium text-slate-600">
                <UserIcon className="h-3.5 w-3.5 text-slate-400" /> {t('Display name *')}
              </label>
              <Input
                required
                minLength={2}
                maxLength={80}
                value={name}
                onChange={(e) => setName(e.target.value)}
                placeholder={t('How others see you in Jitsi calls')}
              />
            </div>

            <div>
              <label className="mb-1 block text-xs font-medium text-slate-600">
                {t('Username (read-only)')}
              </label>
              <Input
                disabled
                value={user?.email ?? ''}
                className="font-mono text-xs"
              />
            </div>
          </div>

          <div>
            <label className="mb-1 block text-xs font-medium text-slate-600">
              {t('Avatar URL (optional)')}
            </label>
            <Input
              type="url"
              value={avatarUrl}
              onChange={(e) => {
                setAvatarUrl(e.target.value);
                setAvatarBroken(false);
              }}
              placeholder="https://example.com/avatar.png"
              className="font-mono text-xs"
            />
            <p className="mt-1 text-[11px] text-slate-400">
              {t('Passed to Jitsi along with your name when joining a call.')}
            </p>
          </div>

          <div className="flex justify-end">
            <Button type="submit" size="sm" disabled={savingProfile}>
              <Save className="h-3.5 w-3.5" />
              <span>{savingProfile ? t('Saving…') : t('Save profile')}</span>
            </Button>
          </div>
        </form>
      </Card>

      {/* Interface language selector */}
      <Card className="p-6">
        <div className="flex flex-wrap items-center justify-between gap-3">
          <div className="flex items-start gap-2.5">
            <div className="flex h-8 w-8 shrink-0 items-center justify-center rounded-xl bg-slate-900/5 text-slate-700">
              <Languages className="h-4 w-4" />
            </div>
            <div>
              <h3 className="text-sm font-semibold text-slate-900">{t('Interface language')}</h3>
              <p className="mt-0.5 text-xs text-slate-500">
                {t('Choose your preferred UI language')}
              </p>
            </div>
          </div>

          <div className="inline-flex gap-1 rounded-xl border border-slate-200/80 bg-white/70 p-1">
            {LOCALE_OPTIONS.map((opt) => (
              <button
                key={opt.value}
                type="button"
                onClick={() => {
                  if (locale !== opt.value) {
                    setLocale(opt.value);
                    toast(translate(opt.value, 'Language updated'), 'success');
                  }
                }}
                className={cn(
                  'cursor-pointer rounded-lg px-3 py-1.5 text-xs font-medium transition',
                  locale === opt.value
                    ? 'bg-slate-900 text-white shadow-xs'
                    : 'text-slate-600 hover:text-slate-950',
                )}
              >
                {t(opt.labelKey)}
              </button>
            ))}
          </div>
        </div>
      </Card>

      {/* Browser notifications card */}
      <Card className="p-6">
        <div className="flex flex-wrap items-center justify-between gap-3">
          <div className="flex min-w-0 flex-1 items-start gap-2.5">
            <div className="flex h-8 w-8 shrink-0 items-center justify-center rounded-xl bg-slate-900/5 text-slate-700">
              <Bell className="h-4 w-4" />
            </div>
            <div className="min-w-0">
              <div className="flex flex-wrap items-center gap-2">
                <h3 className="text-sm font-semibold text-slate-900">
                  {t('Browser notifications')}
                </h3>
                {notifPerm === 'granted' && <Badge tone="emerald">{t('Allowed')}</Badge>}
                {notifPerm === 'default' && <Badge tone="slate">{t('Not enabled')}</Badge>}
                {notifPerm === 'denied' && <Badge tone="rose">{t('Blocked')}</Badge>}
                {notifPerm === 'unsupported' && <Badge tone="slate">{t('Unavailable')}</Badge>}
              </div>
              <p className="mt-0.5 text-xs text-slate-500">
                {notifPerm === 'granted' &&
                  t('Desktop alerts are enabled for incoming direct calls.')}
                {notifPerm === 'default' &&
                  t(
                    'Receive desktop alerts for incoming calls even when this tab is in the background.',
                  )}
                {notifPerm === 'denied' &&
                  t(
                    'Notifications are blocked in your browser site settings. Allow them via the address bar lock icon.',
                  )}
                {notifPerm === 'unsupported' &&
                  t('This browser does not support desktop notifications.')}
              </p>
            </div>
          </div>

          <div className="flex shrink-0 items-center gap-2">
            {notifPerm === 'default' && (
              <Button
                size="sm"
                disabled={requestingNotif}
                onClick={() => void handleEnableNotifications()}
              >
                <Bell className="h-3.5 w-3.5" />
                <span>{t('Enable')}</span>
              </Button>
            )}
            {notifPerm === 'granted' && (
              <Button size="sm" variant="secondary" onClick={handleTestNotification}>
                <span>{t('Test')}</span>
              </Button>
            )}
          </div>
        </div>
      </Card>

      {/* Password card */}
      {user?.authSource === 'LOCAL' ? (
        <Card className="p-6">
          <form onSubmit={handleChangePassword} className="space-y-3.5">
            <div className="flex flex-wrap items-center justify-between gap-2">
              <div className="flex items-center gap-2 text-sm font-semibold text-slate-900">
                <KeyRound className="h-4 w-4 text-slate-600" />
                <span>{t('Change password')}</span>
              </div>
              {user?.email && (
                <span className="rounded-lg bg-slate-900/[0.05] px-2 py-0.5 font-mono text-xs text-slate-600">
                  {t('Login: {login}', { login: user.email })}
                </span>
              )}
            </div>

            <input
              type="text"
              name="username"
              autoComplete="username"
              value={user?.email ?? ''}
              readOnly
              tabIndex={-1}
              aria-hidden="true"
              className="sr-only"
            />

            <div>
              <label className="mb-1 block text-xs font-medium text-slate-600">
                {t('Current password')}
              </label>
              <PasswordInput
                required
                name="current-password"
                autoComplete="current-password"
                value={curPw}
                onChange={(e) => {
                  setCurPw(e.target.value);
                  if (pwFeedback) setPwFeedback(null);
                }}
                placeholder={t('Enter current password')}
              />
            </div>

            <div className="grid gap-3 sm:grid-cols-2">
              <div>
                <label className="mb-1 block text-xs font-medium text-slate-600">
                  {t('New password')}
                </label>
                <PasswordInput
                  required
                  minLength={6}
                  name="new-password"
                  autoComplete="new-password"
                  value={newPw}
                  onChange={(e) => {
                    setNewPw(e.target.value);
                    if (pwFeedback) setPwFeedback(null);
                  }}
                  placeholder={t('At least 6 characters')}
                />
              </div>
              <div>
                <label className="mb-1 block text-xs font-medium text-slate-600">
                  {t('Confirm new password')}
                </label>
                <PasswordInput
                  required
                  minLength={6}
                  name="confirm-password"
                  autoComplete="new-password"
                  value={confirmPw}
                  onChange={(e) => {
                    setConfirmPw(e.target.value);
                    if (pwFeedback) setPwFeedback(null);
                  }}
                  placeholder={t('Repeat new password')}
                />
              </div>
            </div>

            {pwFeedback && (
              <div
                className={
                  pwFeedback.tone === 'success'
                    ? 'rounded-xl border border-emerald-200/90 bg-emerald-50/85 px-3 py-2 text-xs text-emerald-800'
                    : 'rounded-xl border border-rose-200 bg-rose-50/90 px-3 py-2 text-xs text-rose-700'
                }
              >
                {pwFeedback.text}
              </div>
            )}

            <div className="flex justify-end">
              <Button type="submit" size="sm" variant="secondary" disabled={changingPw}>
                {changingPw ? t('Saving…') : t('Update password')}
              </Button>
            </div>
          </form>
        </Card>
      ) : (
        <Card className="px-5 py-4 text-xs text-slate-500">
          {t('Password for account')}{' '}
          <span className="font-mono text-slate-700">{user?.email}</span>{' '}
          {t('is managed by an external provider')} (
          <span className="font-medium text-slate-800">{authSourceLabel}</span>).
        </Card>
      )}
    </div>
  );
}
