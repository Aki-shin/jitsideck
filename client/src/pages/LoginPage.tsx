import React, { useEffect, useRef, useState } from 'react';
import { useNavigate, useSearchParams } from 'react-router-dom';
import { Video, ArrowRight, KeyRound, ShieldCheck } from 'lucide-react';
import type { AuthProvidersPublicDTO } from '@jitsideck/shared';
import { api } from '../api/client';
import { useAuth } from '../context/AuthContext';
import { useToast } from '../context/ToastContext';
import { LOCALE_OPTIONS, useI18n } from '../i18n';
import { Button, Input, PasswordInput } from '../components/ui/Primitives';

export function LoginPage() {
  const { login, completeSsoLogin } = useAuth();
  const { toast } = useToast();
  const { locale, setLocale, t } = useI18n();
  const navigate = useNavigate();
  const [searchParams] = useSearchParams();

  const [providers, setProviders] = useState<AuthProvidersPublicDTO>({
    localEnabled: true,
    ldapEnabled: false,
    oidc: { enabled: false, displayName: 'Sign in with SSO' },
  });
  const [showAdminFallback, setShowAdminFallback] = useState(false);

  const [email, setEmail] = useState('');
  const [password, setPassword] = useState('');
  const [submitting, setSubmitting] = useState(false);
  const [ssoExchanging, setSsoExchanging] = useState(false);
  const [error, setError] = useState('');
  const exchangedCodeRef = useRef<string | null>(null);

  const rawRedirect = searchParams.get('redirect');
  const safeRedirect =
    rawRedirect && rawRedirect.startsWith('/') && !rawRedirect.startsWith('//') ? rawRedirect : '/';

  useEffect(() => {
    api
      .get<AuthProvidersPublicDTO>('/api/auth/providers', true)
      .then((res) => setProviders(res))
      .catch(() => {
        // fallback to default local login
      });
  }, []);

  useEffect(() => {
    const ssoError = searchParams.get('sso_error');
    if (ssoError) {
      setError(t(ssoError));
    }

    const ssoCode = searchParams.get('sso_code');
    if (!ssoCode || exchangedCodeRef.current === ssoCode) return;
    exchangedCodeRef.current = ssoCode;
    setSsoExchanging(true);
    setError('');

    completeSsoLogin(ssoCode)
      .then(() => {
        toast(t('Signed in via SSO'), 'success');
        navigate(safeRedirect, { replace: true });
      })
      .catch((err) => {
        setError(err instanceof Error ? err.message : t('Failed to complete SSO sign-in'));
        setSsoExchanging(false);
      });
  }, [searchParams, completeSsoLogin, navigate, safeRedirect, toast, t]);

  const handleSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    setError('');
    setSubmitting(true);
    try {
      const formData = new FormData(e.currentTarget as HTMLFormElement);
      const rawLogin = String(formData.get('username') ?? email).trim();
      const rawPassword = String(formData.get('password') ?? password);
      await login(rawLogin, rawPassword);
      toast(t('Welcome back'), 'success');
      navigate(safeRedirect, { replace: true });
    } catch (err) {
      setError(err instanceof Error ? err.message : t('Sign-in failed'));
    } finally {
      setSubmitting(false);
    }
  };

  const ssoLoginUrl = `/api/auth/sso/login${
    safeRedirect !== '/' ? `?redirect=${encodeURIComponent(safeRedirect)}` : ''
  }`;

  const passwordFormVisible =
    providers.localEnabled || providers.ldapEnabled || !providers.oidc.enabled || showAdminFallback;

  const ssoButtonLabel =
    providers.oidc.displayName === 'Sign in with SSO'
      ? t('Sign in with SSO')
      : providers.oidc.displayName;

  return (
    <div className="flex min-h-screen flex-col items-center justify-center p-4">
      <div className="glass-elevated w-full max-w-sm rounded-3xl p-8">
        <div className="flex flex-col items-center text-center">
          <div className="flex h-12 w-12 items-center justify-center rounded-2xl bg-slate-900 text-white shadow-md shadow-slate-900/15">
            <Video className="h-5 w-5" />
          </div>
          <h1 className="mt-4 text-xl font-semibold tracking-tight text-slate-900">JitsiDeck</h1>
          <p className="mt-1 text-sm text-slate-500">{t('Sign in to call panel')}</p>
        </div>

        {ssoExchanging ? (
          <div className="mt-6 flex flex-col items-center gap-2 py-6 text-center">
            <ShieldCheck className="h-6 w-6 animate-pulse text-slate-700" />
            <p className="text-sm text-slate-600">{t('Completing SSO sign-in…')}</p>
          </div>
        ) : (
          <div className="mt-6 space-y-4">
            {providers.oidc.enabled && (
              <a
                href={ssoLoginUrl}
                className={`flex w-full items-center justify-center gap-2 rounded-xl px-5 py-2.5 text-sm font-medium transition-all ${
                  !passwordFormVisible
                    ? 'bg-gradient-to-b from-slate-800 to-slate-950 text-white shadow-[inset_0_1px_0_rgba(255,255,255,0.16),0_6px_16px_-6px_rgba(15,23,42,0.45)] hover:from-slate-700 hover:to-slate-900'
                    : 'border border-white/85 bg-white/75 text-slate-800 ring-1 ring-slate-900/[0.07] shadow-[inset_0_1px_0_rgba(255,255,255,0.9),0_2px_8px_-4px_rgba(15,23,42,0.08)] hover:bg-white hover:text-slate-950'
                }`}
              >
                <KeyRound className="h-4 w-4" />
                <span>{ssoButtonLabel}</span>
              </a>
            )}

            {providers.oidc.enabled && passwordFormVisible && (
              <div className="flex items-center gap-3">
                <span className="h-px flex-1 bg-slate-200/80" />
                <span className="text-[11px] font-medium text-slate-400">
                  {providers.ldapEnabled ? t('or username / LDAP') : t('or password')}
                </span>
                <span className="h-px flex-1 bg-slate-200/80" />
              </div>
            )}

            {passwordFormVisible && (
              <form onSubmit={handleSubmit} className="space-y-3.5">
                <div>
                  <label className="mb-1 block text-xs font-medium text-slate-600">
                    {providers.ldapEnabled ? t('Username (local or LDAP)') : t('Username')}
                  </label>
                  <Input
                    type="text"
                    name="username"
                    required
                    autoComplete="username"
                    value={email}
                    onChange={(e) => setEmail(e.target.value)}
                    placeholder="admin"
                  />
                </div>

                <div>
                  <label className="mb-1 block text-xs font-medium text-slate-600">
                    {t('Password')}
                  </label>
                  <PasswordInput
                    name="password"
                    required
                    autoComplete="current-password"
                    value={password}
                    onChange={(e) => setPassword(e.target.value)}
                    placeholder="••••••••"
                  />
                </div>

                {error && (
                  <div className="rounded-xl border border-rose-200 bg-rose-50/90 px-3 py-2 text-xs text-rose-700">
                    {error}
                  </div>
                )}

                <Button type="submit" size="lg" className="mt-2 w-full" disabled={submitting}>
                  <span>{submitting ? t('Signing in…') : t('Sign in')}</span>
                  <ArrowRight className="h-4 w-4" />
                </Button>
              </form>
            )}

            {!passwordFormVisible && error && (
              <div className="rounded-xl border border-rose-200 bg-rose-50/90 px-3 py-2 text-xs text-rose-700">
                {error}
              </div>
            )}

            {providers.oidc.enabled && !passwordFormVisible && (
              <div className="pt-1 text-center">
                <button
                  type="button"
                  onClick={() => setShowAdminFallback(true)}
                  className="cursor-pointer text-xs text-slate-400 transition hover:text-slate-700"
                >
                  {t('Administrator password sign-in')}
                </button>
              </div>
            )}
          </div>
        )}
      </div>

      {/* Subtle language switcher */}
      <div className="mt-4 inline-flex items-center gap-1 rounded-full border border-white/75 bg-white/55 px-1.5 py-1 text-[11px] backdrop-blur-md">
        {LOCALE_OPTIONS.map((opt) => (
          <button
            key={opt.value}
            type="button"
            onClick={() => setLocale(opt.value)}
            className={`cursor-pointer rounded-full px-2.5 py-0.5 font-medium transition ${
              locale === opt.value
                ? 'bg-slate-900 text-white'
                : 'text-slate-500 hover:text-slate-900'
            }`}
          >
            {opt.value.toUpperCase()}
          </button>
        ))}
      </div>
    </div>
  );
}
