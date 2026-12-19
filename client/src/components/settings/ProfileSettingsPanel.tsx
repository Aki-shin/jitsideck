import React, { useCallback, useEffect, useState } from 'react';
import { Save, KeyRound, User as UserIcon, Languages, Bell, Smartphone } from 'lucide-react';
import { api, setStoredToken } from '../../api/client';
import { useAuth } from '../../context/AuthContext';
import { useToast } from '../../context/ToastContext';
import { LOCALE_OPTIONS, localizeRoleName, translate, useI18n } from '../../i18n';
import { resetRealtimeConnection } from '../../hooks/useRealtime';
import {
  disableDevicePush,
  enableNotificationsAndPush,
  getDevicePushStatus,
  getNotificationPermission,
  isIosNeedsHomeScreen,
  isWebPushSupported,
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
  const [pushSupported, setPushSupported] = useState(() => isWebPushSupported());
  const [iosNeedsHomeScreen, setIosNeedsHomeScreen] = useState(() => isIosNeedsHomeScreen());
  const [deviceSubscribed, setDeviceSubscribed] = useState(false);
  const [serverPushCount, setServerPushCount] = useState(0);
  const [requestingNotif, setRequestingNotif] = useState(false);
  const [testingPush, setTestingPush] = useState(false);

  const refreshPushState = useCallback(async () => {
    const st = await getDevicePushStatus();
    setNotifPerm(st.permission);
    setPushSupported(st.pushSupported);
    setIosNeedsHomeScreen(st.iosNeedsHomeScreen);
    setDeviceSubscribed(st.deviceSubscribed);
    setServerPushCount(st.serverSubscriptionCount);
  }, []);

  useEffect(() => {
    void refreshPushState();
  }, [refreshPushState]);

  const handleEnableNotifications = async () => {
    setRequestingNotif(true);
    try {
      const res = await enableNotificationsAndPush();
      setNotifPerm(res.permission);
      if (res.pushSubscribed) {
        setDeviceSubscribed(true);
        setServerPushCount(res.subscriptionCount);
        toast(t('Push notifications enabled for this device'), 'success');
      } else if (res.permission === 'granted') {
        toast(t('Browser notifications enabled'), 'success');
      } else if (res.permission === 'denied') {
        toast(t('Notifications are blocked in your browser settings'), 'info');
      }
      if (res.error) {
        toast(res.error, 'info');
      }
    } finally {
      setRequestingNotif(false);
    }
  };

  const handleDisablePush = async () => {
    setRequestingNotif(true);
    try {
      const res = await disableDevicePush();
      setDeviceSubscribed(false);
      setServerPushCount(res.subscriptionCount);
      toast(t('Push notifications disabled on this device'), 'info');
    } finally {
      setRequestingNotif(false);
    }
  };

  const handleTestNotification = async () => {
    if (deviceSubscribed) {
      setTestingPush(true);
      try {
        const res = await api.post<{ ok: boolean; sent: number }>('/api/push/test', {});
        if (res.ok) {
          toast(t('Test push sent to your device'), 'success');
        } else {
          toast(t('Push delivery failed — try re-enabling notifications'), 'error');
        }
      } catch (err) {
        toast(err instanceof Error ? err.message : t('Failed to send test push'), 'error');
      } finally {
        setTestingPush(false);
      }
      return;
    }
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

      {/* Push & browser notifications card (iPhone Home Screen PWA + Desktop) */}
      <Card className="p-6">
        <div className="flex flex-wrap items-start justify-between gap-3">
          <div className="flex min-w-0 flex-1 items-start gap-2.5">
            <div className="flex h-8 w-8 shrink-0 items-center justify-center rounded-xl bg-slate-900/5 text-slate-700">
              <Bell className="h-4 w-4" />
            </div>
            <div className="min-w-0">
              <div className="flex flex-wrap items-center gap-2">
                <h3 className="text-sm font-semibold text-slate-900">
                  {t('Push & browser notifications')}
                </h3>
                {deviceSubscribed ? (
                  <Badge tone="emerald">{t('Push active')}</Badge>
                ) : notifPerm === 'granted' ? (
                  <Badge tone="cyan">{t('Allowed')}</Badge>
                ) : notifPerm === 'denied' ? (
                  <Badge tone="rose">{t('Blocked')}</Badge>
                ) : iosNeedsHomeScreen ? (
                  <Badge tone="amber">{t('Home Screen required')}</Badge>
                ) : notifPerm === 'default' ? (
                  <Badge tone="slate">{t('Not enabled')}</Badge>
                ) : (
                  <Badge tone="slate">{t('Unavailable')}</Badge>
                )}
              </div>
              <p className="mt-1 text-xs leading-relaxed text-slate-500">
                {deviceSubscribed
                  ? t(
                      'Web Push is active on this device ({count} subscribed). Incoming calls will wake this device even when locked or closed.',
                      { count: Math.max(1, serverPushCount) },
                    )
                  : iosNeedsHomeScreen
                    ? t(
                        'On iPhone, tap Share → Add to Home Screen, then open JitsiDeck from the Home Screen icon to enable Push notifications.',
                      )
                    : notifPerm === 'denied'
                      ? t(
                          'Notifications are blocked in your browser site settings. Allow them via the address bar lock icon.',
                        )
                      : notifPerm === 'granted' && pushSupported
                        ? t(
                            'Browser permission is granted. Enable Web Push to receive calls even when the app or tab is closed.',
                          )
                        : notifPerm === 'granted'
                          ? t('Desktop alerts are enabled for incoming direct calls.')
                          : notifPerm === 'default'
                            ? t(
                                'Receive native Web Push alerts for incoming calls on desktop and iPhone Home Screen even when closed.',
                              )
                            : t('This browser does not support desktop or push notifications.')}
              </p>
              {iosNeedsHomeScreen && (
                <div className="mt-2 inline-flex items-center gap-1.5 rounded-lg bg-amber-500/10 px-2.5 py-1 text-[11px] font-medium text-amber-800">
                  <Smartphone className="h-3.5 w-3.5 shrink-0" />
                  <span>{t('Requires iOS 16.4+ opened from Home Screen')}</span>
                </div>
              )}
            </div>
          </div>

          <div className="flex shrink-0 flex-wrap items-center gap-2">
            {!iosNeedsHomeScreen &&
              (notifPerm === 'default' || (notifPerm === 'granted' && pushSupported && !deviceSubscribed)) && (
                <Button
                  size="sm"
                  disabled={requestingNotif}
                  onClick={() => void handleEnableNotifications()}
                >
                  <Bell className="h-3.5 w-3.5" />
                  <span>{deviceSubscribed ? t('Reconnect') : t('Enable push')}</span>
                </Button>
              )}
            {(deviceSubscribed || notifPerm === 'granted') && (
              <Button
                size="sm"
                variant="secondary"
                disabled={testingPush}
                onClick={() => void handleTestNotification()}
              >
                <span>{testingPush ? t('Sending…') : t('Test')}</span>
              </Button>
            )}
            {deviceSubscribed && (
              <Button
                size="sm"
                variant="ghost"
                disabled={requestingNotif}
                onClick={() => void handleDisablePush()}
              >
                <span>{t('Disable')}</span>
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
