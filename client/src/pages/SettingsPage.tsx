import React, { useEffect, useState } from 'react';
import { useSearchParams } from 'react-router-dom';
import {
  Send,
  Save,
  ChevronDown,
  ChevronRight,
  Globe,
  FlaskConical,
} from 'lucide-react';
import type { JitsiJwtAlg, JitsiSettingsDTO, TurnAuthType, WebhookEventDTO } from '@jitsideck/shared';
import { api } from '../api/client';
import { dedupFetch, getCached, invalidateCache } from '../api/cache';
import { useAuth } from '../context/AuthContext';
import { useToast } from '../context/ToastContext';
import { useI18n } from '../i18n';
import { useRealtime } from '../hooks/useRealtime';
import {
  Badge,
  Button,
  Card,
  CopyButton,
  Input,
  PasswordInput,
  Select,
  Switch,
  Textarea,
} from '../components/ui/Primitives';
import { UsersPage } from './UsersPage';
import { AuthSettingsPanel } from '../components/settings/AuthSettingsPanel';
import { DefaultRoomSettingsPanel } from '../components/settings/DefaultRoomSettingsPanel';
import { ProfileSettingsPanel } from '../components/settings/ProfileSettingsPanel';
import { RolesSettingsPanel } from '../components/settings/RolesSettingsPanel';
import { JitsiModulesCard } from '../components/settings/JitsiModulesCard';

type SettingsTab = 'profile' | 'rooms' | 'server' | 'auth' | 'users' | 'roles';

interface Snippets {
  dockerEnv: string;
  prosodyLua: string;
}

interface TestJwtResult {
  jwtEnabled: boolean;
  alg: string;
  token: string | null;
  payload: Record<string, unknown> | null;
  directJitsiUrl: string;
}

interface TurnTestResult {
  ok: boolean;
  message: string;
  results: Array<{
    url: string;
    host: string;
    port: number;
    transport: 'udp' | 'tcp' | 'tls';
    ok: boolean;
    latencyMs: number;
    detail: string;
  }>;
}

export function SettingsPage() {
  const { permissions } = useAuth();
  const { toast } = useToast();
  const { locale, t } = useI18n();
  const [searchParams, setSearchParams] = useSearchParams();

  const canSeeServer = permissions.canManageSettings || permissions.canModerateRooms;

  const tabs: Array<{ key: SettingsTab; label: string }> = [
    { key: 'profile', label: t('Profile') },
    ...(permissions.canManageSettings ? [{ key: 'rooms' as const, label: t('Rooms') }] : []),
    ...(canSeeServer ? [{ key: 'server' as const, label: t('Jitsi Server') }] : []),
    ...(permissions.canManageSettings ? [{ key: 'auth' as const, label: t('SSO & LDAP') }] : []),
    ...(permissions.canManageUsers ? [{ key: 'users' as const, label: t('Users') }] : []),
    ...(permissions.canManageRoles ? [{ key: 'roles' as const, label: t('Roles') }] : []),
  ];

  const paramTab = searchParams.get('tab') as SettingsTab | null;
  const activeTab: SettingsTab =
    paramTab && tabs.some((item) => item.key === paramTab) ? paramTab : 'profile';

  const setSection = (next: SettingsTab) => {
    setSearchParams(next === 'profile' ? {} : { tab: next }, { replace: true });
  };

  const [showDevTools, setShowDevTools] = useState(false);

  const [settings, setSettings] = useState<JitsiSettingsDTO | null>(null);
  const [snippets, setSnippets] = useState<Snippets | null>(null);
  const [webhooks, setWebhooks] = useState<WebhookEventDTO[]>([]);
  const [modulesRefreshNonce, setModulesRefreshNonce] = useState(0);

  const [jitsiDomain, setJitsiDomain] = useState('');
  const [jitsiProtocol, setJitsiProtocol] = useState<'https' | 'http'>('https');
  const [xmppDomain, setXmppDomain] = useState('');
  const [mucDomain, setMucDomain] = useState('');
  const [jwtEnabled, setJwtEnabled] = useState(true);
  const [jwtAlg, setJwtAlg] = useState<JitsiJwtAlg>('HS256');
  const [jwtAppId, setJwtAppId] = useState('');
  const [jwtAppSecret, setJwtAppSecret] = useState('');
  const [jwtKid, setJwtKid] = useState('');
  const [jwtPrivateKey, setJwtPrivateKey] = useState('');
  const [jwtTtlSeconds, setJwtTtlSeconds] = useState(7200);
  const [recordingsDir, setRecordingsDir] = useState('');
  const [webhookSecret, setWebhookSecret] = useState('');
  const [appPublicUrl, setAppPublicUrl] = useState('');
  const [saving, setSaving] = useState(false);

  // TURN / STUN WebRTC relay settings
  const [turnEnabled, setTurnEnabled] = useState(false);
  const [stunUrls, setStunUrls] = useState('');
  const [turnUrls, setTurnUrls] = useState('');
  const [turnAuthType, setTurnAuthType] = useState<TurnAuthType>('SHARED_SECRET');
  const [turnUsername, setTurnUsername] = useState('');
  const [turnCredential, setTurnCredential] = useState('');
  const [turnTtlSeconds, setTurnTtlSeconds] = useState(86400);
  const [useTurnUdp, setUseTurnUdp] = useState(true);
  const [forceTurnRelay, setForceTurnRelay] = useState(false);
  const [savingTurn, setSavingTurn] = useState(false);
  const [testingTurn, setTestingTurn] = useState(false);
  const [turnTest, setTurnTest] = useState<TurnTestResult | null>(null);

  const [snippetTab, setSnippetTab] = useState<'dockerEnv' | 'prosodyLua'>('dockerEnv');
  const [testJwtRoom, setTestJwtRoom] = useState('main-room');
  const [testJwtMod, setTestJwtMod] = useState(true);
  const [testJwtResult, setTestJwtResult] = useState<TestJwtResult | null>(null);

  const hydrateServer = (s: JitsiSettingsDTO, sn: Snippets) => {
    setSettings(s);
    setSnippets(sn);
    setJitsiDomain(s.jitsiDomain);
    setJitsiProtocol(s.jitsiProtocol);
    setXmppDomain(s.xmppDomain);
    setMucDomain(s.mucDomain);
    setJwtEnabled(s.jwtEnabled);
    setJwtAlg(s.jwtAlg);
    setJwtAppId(s.jwtAppId);
    setJwtKid(s.jwtKid);
    setJwtTtlSeconds(s.jwtTtlSeconds);
    setRecordingsDir(s.recordingsDir);
    setAppPublicUrl(s.appPublicUrl);
    setTurnEnabled(s.turnEnabled);
    setStunUrls(s.stunUrls);
    setTurnUrls(s.turnUrls);
    setTurnAuthType(s.turnAuthType);
    setTurnUsername(s.turnUsername);
    setTurnTtlSeconds(s.turnTtlSeconds);
    setUseTurnUdp(s.useTurnUdp);
    setForceTurnRelay(s.forceTurnRelay);
  };

  const loadServerSettings = async () => {
    try {
      const sRes = await dedupFetch('/api/settings', () =>
        api.get<{ settings: JitsiSettingsDTO; snippets: Snippets }>('/api/settings'),
      );
      hydrateServer(sRes.settings, sRes.snippets);
    } catch (err) {
      toast(err instanceof Error ? err.message : t('Failed to load settings'), 'error');
    }
  };

  const loadWebhooks = async () => {
    try {
      const whRes = await api.get<{ events: WebhookEventDTO[] }>('/api/webhooks');
      setWebhooks(whRes.events);
    } catch {
      // ignore
    }
  };

  useEffect(() => {
    if (activeTab !== 'server' || !canSeeServer) return;
    const cached = getCached<{ settings: JitsiSettingsDTO; snippets: Snippets }>('/api/settings');
    if (cached) {
      hydrateServer(cached.settings, cached.snippets);
    }
    void loadServerSettings();
  }, [activeTab, canSeeServer]);

  useEffect(() => {
    if (activeTab === 'server' && showDevTools) {
      void loadWebhooks();
    }
  }, [activeTab, showDevTools]);

  useRealtime((ev) => {
    if (ev.type === 'webhook.received' && activeTab === 'server' && showDevTools) {
      void loadWebhooks();
    }
  }, activeTab === 'server' && showDevTools);

  const handleSave = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!permissions.canManageSettings) return;
    setSaving(true);
    try {
      const res = await api.patch<{ settings: JitsiSettingsDTO; snippets: Snippets }>(
        '/api/settings',
        {
          jitsiDomain: jitsiDomain.trim(),
          jitsiProtocol,
          xmppDomain: xmppDomain.trim(),
          mucDomain: mucDomain.trim(),
          jwtEnabled,
          jwtAlg,
          jwtAppId: jwtAppId.trim(),
          ...(jwtAppSecret ? { jwtAppSecret } : {}),
          jwtKid: jwtKid.trim(),
          ...(jwtPrivateKey ? { jwtPrivateKey } : {}),
          jwtTtlSeconds: Number(jwtTtlSeconds) || 7200,
          recordingsDir: recordingsDir.trim(),
          ...(webhookSecret ? { webhookSecret } : {}),
          appPublicUrl: appPublicUrl.trim(),
        },
      );
      setSettings(res.settings);
      setSnippets(res.snippets);
      invalidateCache('/api/settings');
      setJwtAppSecret('');
      setJwtPrivateKey('');
      setWebhookSecret('');
      toast(t('Saved'), 'success');
      setModulesRefreshNonce((n) => n + 1);
    } catch (err) {
      toast(err instanceof Error ? err.message : t('Failed to save'), 'error');
    } finally {
      setSaving(false);
    }
  };

  const handleSaveTurn = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!permissions.canManageSettings) return;
    setSavingTurn(true);
    try {
      const res = await api.patch<{ settings: JitsiSettingsDTO; snippets: Snippets }>(
        '/api/settings',
        {
          turnEnabled,
          stunUrls: stunUrls.trim(),
          turnUrls: turnUrls.trim(),
          turnAuthType,
          turnUsername: turnUsername.trim(),
          ...(turnCredential ? { turnCredential } : {}),
          turnTtlSeconds: Math.max(60, Number(turnTtlSeconds) || 86400),
          useTurnUdp,
          forceTurnRelay,
        },
      );
      setSettings(res.settings);
      setSnippets(res.snippets);
      invalidateCache('/api/settings');
      setTurnCredential('');
      toast(t('TURN / STUN settings saved'), 'success');
      setModulesRefreshNonce((n) => n + 1);
    } catch (err) {
      toast(err instanceof Error ? err.message : t('Failed to save TURN settings'), 'error');
    } finally {
      setSavingTurn(false);
    }
  };

  const handleTestTurn = async () => {
    setTestingTurn(true);
    setTurnTest(null);
    try {
      const res = await api.post<TurnTestResult>('/api/settings/test-turn', {
        stunUrls: stunUrls.trim(),
        turnUrls: turnUrls.trim(),
      });
      setTurnTest(res);
    } catch (err) {
      setTurnTest({
        ok: false,
        message: err instanceof Error ? err.message : t('TURN / STUN test failed'),
        results: [],
      });
    } finally {
      setTestingTurn(false);
    }
  };

  const handleTestJwt = async () => {
    try {
      const res = await api.post<TestJwtResult>('/api/settings/test-jwt', {
        roomSlug: testJwtRoom,
        isModerator: testJwtMod,
      });
      setTestJwtResult(res);
    } catch (err) {
      toast(err instanceof Error ? err.message : t('JWT error'), 'error');
    }
  };

  const handleTriggerTestWebhook = async () => {
    try {
      await api.post('/api/webhooks/test', {
        source: 'PROSODY',
        eventType: 'participant.joined',
        roomSlug: 'main-room',
      });
      toast(t('Prosody test webhook sent'), 'success');
      const whRes = await api.get<{ events: WebhookEventDTO[] }>('/api/webhooks');
      setWebhooks(whRes.events);
    } catch (err) {
      toast(err instanceof Error ? err.message : t('Error'), 'error');
    }
  };

  return (
    <div className="mx-auto max-w-3xl space-y-6">
      {/* Unified settings section switcher */}
      {tabs.length > 1 && (
        <div className="flex flex-wrap items-center justify-between gap-3">
          <div className="inline-flex flex-wrap gap-1 rounded-2xl border border-white/80 bg-white/60 p-1 backdrop-blur-md">
            {tabs.map((item) => (
              <button
                key={item.key}
                type="button"
                onClick={() => setSection(item.key)}
                className={`cursor-pointer rounded-xl px-3.5 py-1.5 text-xs font-medium transition ${
                  activeTab === item.key
                    ? 'bg-slate-900 text-white shadow-xs'
                    : 'text-slate-600 hover:text-slate-950'
                }`}
              >
                {item.label}
              </button>
            ))}
          </div>
        </div>
      )}

      {activeTab === 'profile' && <ProfileSettingsPanel />}
      {activeTab === 'rooms' && permissions.canManageSettings && <DefaultRoomSettingsPanel />}
      {activeTab === 'auth' && permissions.canManageSettings && <AuthSettingsPanel />}
      {activeTab === 'users' && permissions.canManageUsers && <UsersPage />}
      {activeTab === 'roles' && permissions.canManageRoles && <RolesSettingsPanel />}

      {activeTab === 'server' && canSeeServer && (
        <div className="mx-auto max-w-2xl space-y-4">
          <JitsiModulesCard
            settings={settings}
            canEdit={permissions.canManageSettings}
            refreshNonce={modulesRefreshNonce}
            onSettingsUpdated={(updated) => setSettings(updated)}
          />

          <Card className="p-6">
            <form onSubmit={handleSave} className="space-y-4">
              <div className="grid gap-3.5 sm:grid-cols-3">
                <div>
                  <label className="mb-1 block text-xs font-medium text-slate-600">
                    {t('Protocol')}
                  </label>
                  <Select
                    disabled={!permissions.canManageSettings}
                    value={jitsiProtocol}
                    onChange={(e) => setJitsiProtocol(e.target.value as 'https' | 'http')}
                  >
                    <option value="https">https://</option>
                    <option value="http">http://</option>
                  </Select>
                </div>
                <div className="sm:col-span-2">
                  <label className="mb-1 block text-xs font-medium text-slate-600">
                    {t('Jitsi Meet domain')}
                  </label>
                  <Input
                    disabled={!permissions.canManageSettings}
                    value={jitsiDomain}
                    onChange={(e) => setJitsiDomain(e.target.value)}
                    className="font-mono"
                  />
                </div>
              </div>

              <div>
                <label className="mb-1 block text-xs font-medium text-slate-600">
                  {t('Panel public URL')}
                </label>
                <Input
                  disabled={!permissions.canManageSettings}
                  value={appPublicUrl}
                  onChange={(e) => setAppPublicUrl(e.target.value)}
                  className="font-mono text-xs"
                />
              </div>

              <div className="space-y-3 border-t border-slate-200/70 pt-4">
                <Switch
                  disabled={!permissions.canManageSettings}
                  checked={jwtEnabled}
                  onChange={setJwtEnabled}
                  label={t('Prosody JWT authentication')}
                  description={t('Issues signed Jitsi tokens: restricts unauthorized joins and assigns hosts')}
                />

                {jwtEnabled && (
                  <div className="grid gap-3.5 sm:grid-cols-3">
                    <div>
                      <label className="mb-1 block text-xs font-medium text-slate-600">
                        {t('Algorithm')}
                      </label>
                      <Select
                        disabled={!permissions.canManageSettings}
                        value={jwtAlg}
                        onChange={(e) => setJwtAlg(e.target.value as JitsiJwtAlg)}
                      >
                        <option value="HS256">HS256</option>
                        <option value="RS256">RS256</option>
                      </Select>
                    </div>
                    <div>
                      <label className="mb-1 block text-xs font-medium text-slate-600">App ID</label>
                      <Input
                        autoComplete="off"
                        name="jitsi_jwt_app_id"
                        disabled={!permissions.canManageSettings}
                        value={jwtAppId}
                        onChange={(e) => setJwtAppId(e.target.value)}
                        className="font-mono"
                      />
                    </div>
                    <div>
                      <label className="mb-1 block text-xs font-medium text-slate-600">
                        {t('TTL (sec)')}
                      </label>
                      <Input
                        type="number"
                        disabled={!permissions.canManageSettings}
                        value={jwtTtlSeconds}
                        onChange={(e) => setJwtTtlSeconds(Number(e.target.value))}
                      />
                    </div>
                  </div>
                )}

                {jwtEnabled && jwtAlg === 'HS256' && (
                  <div>
                    <label className="mb-1 block text-xs font-medium text-slate-600">
                      App Secret {settings?.jwtHasSecret ? `(${settings.jwtAppSecretMasked})` : ''}
                    </label>
                    <PasswordInput
                      preventAutofill
                      autoComplete="new-password"
                      name="jitsi_jwt_app_secret"
                      disabled={!permissions.canManageSettings}
                      value={jwtAppSecret}
                      onChange={(e) => setJwtAppSecret(e.target.value)}
                      placeholder={t('Leave blank to keep current value')}
                    />
                  </div>
                )}

                {jwtEnabled && jwtAlg === 'RS256' && (
                  <div className="space-y-2.5">
                    <Input
                      disabled={!permissions.canManageSettings}
                      value={jwtKid}
                      onChange={(e) => setJwtKid(e.target.value)}
                      placeholder="Key ID (kid)"
                      className="font-mono"
                    />
                    <Textarea
                      rows={3}
                      disabled={!permissions.canManageSettings}
                      value={jwtPrivateKey}
                      onChange={(e) => setJwtPrivateKey(e.target.value)}
                      placeholder="-----BEGIN PRIVATE KEY-----"
                      className="font-mono text-xs"
                    />
                  </div>
                )}
              </div>

              {permissions.canManageSettings && (
                <div className="flex justify-end pt-2">
                  <Button type="submit" disabled={saving}>
                    <Save className="h-4 w-4" />
                    <span>{saving ? '…' : t('Save')}</span>
                  </Button>
                </div>
              )}
            </form>
          </Card>

          {/* TURN / STUN WebRTC Relay Card */}
          <Card className="p-6">
            <form onSubmit={handleSaveTurn} className="space-y-4">
              <div className="flex items-start justify-between gap-3">
                <div className="flex items-center gap-2.5">
                  <div className="flex h-9 w-9 shrink-0 items-center justify-center rounded-xl bg-slate-900/6 text-slate-800">
                    <Globe className="h-4 w-4" />
                  </div>
                  <div>
                    <div className="flex items-center gap-2">
                      <h2 className="text-sm font-semibold text-slate-900">
                        {t('TURN / STUN Server (WebRTC)')}
                      </h2>
                      <Badge tone={turnEnabled ? 'emerald' : 'slate'}>
                        {turnEnabled ? t('Enabled') : t('Disabled')}
                      </Badge>
                    </div>
                    <p className="text-xs text-slate-500">
                      {t('Relay media traffic across strict corporate NATs and firewalls (coturn / TLS 443)')}
                    </p>
                  </div>
                </div>
                <Switch
                  disabled={!permissions.canManageSettings}
                  checked={turnEnabled}
                  onChange={setTurnEnabled}
                />
              </div>

              <div>
                <label className="mb-1 block text-xs font-medium text-slate-600">
                  {t('STUN servers (comma or newline separated)')}
                </label>
                <Input
                  disabled={!permissions.canManageSettings}
                  value={stunUrls}
                  onChange={(e) => setStunUrls(e.target.value)}
                  placeholder="stun:turn.example.com:3478"
                  className="font-mono text-xs"
                />
              </div>

              <div>
                <label className="mb-1 block text-xs font-medium text-slate-600">
                  {t('TURN / TURNS servers (one per line or comma separated)')}
                </label>
                <Textarea
                  rows={2}
                  disabled={!permissions.canManageSettings}
                  value={turnUrls}
                  onChange={(e) => setTurnUrls(e.target.value)}
                  placeholder={'turn:turn.example.com:3478?transport=udp\nturns:turn.example.com:5349?transport=tcp'}
                  className="font-mono text-xs"
                />
              </div>

              <div className="grid gap-3.5 sm:grid-cols-2">
                <div>
                  <label className="mb-1 block text-xs font-medium text-slate-600">
                    {t('TURN authentication')}
                  </label>
                  <Select
                    disabled={!permissions.canManageSettings}
                    value={turnAuthType}
                    onChange={(e) => setTurnAuthType(e.target.value as TurnAuthType)}
                  >
                    <option value="SHARED_SECRET">{t('coturn secret (HMAC-SHA1 REST)')}</option>
                    <option value="STATIC">{t('Static username / password')}</option>
                  </Select>
                </div>

                {turnAuthType === 'SHARED_SECRET' ? (
                  <div>
                    <label className="mb-1 block text-xs font-medium text-slate-600">
                      {t('Temporary key TTL (sec)')}
                    </label>
                    <Input
                      type="number"
                      min={60}
                      max={604800}
                      disabled={!permissions.canManageSettings}
                      value={turnTtlSeconds}
                      onChange={(e) => setTurnTtlSeconds(Number(e.target.value))}
                    />
                  </div>
                ) : (
                  <div>
                    <label className="mb-1 block text-xs font-medium text-slate-600">
                      {t('TURN username')}
                    </label>
                    <Input
                      autoComplete="off"
                      name="jitsideck_turn_user"
                      disabled={!permissions.canManageSettings}
                      value={turnUsername}
                      onChange={(e) => setTurnUsername(e.target.value)}
                      placeholder="jitsi-turn"
                      className="font-mono text-xs"
                    />
                  </div>
                )}
              </div>

              <div>
                <label className="mb-1 block text-xs font-medium text-slate-600">
                  {turnAuthType === 'SHARED_SECRET'
                    ? t('coturn secret (static-auth-secret)')
                    : t('TURN password')}{' '}
                  {settings?.turnHasCredential ? `(${settings.turnCredentialMasked})` : ''}
                </label>
                <PasswordInput
                  preventAutofill
                  autoComplete="new-password"
                  name="jitsideck_turn_credential"
                  disabled={!permissions.canManageSettings}
                  value={turnCredential}
                  onChange={(e) => setTurnCredential(e.target.value)}
                  placeholder={
                    settings?.turnHasCredential
                      ? t('Leave blank to keep current value')
                      : t('Enter TURN secret or password')
                  }
                />
              </div>

              <div className="glass-subtle grid gap-3 rounded-2xl p-3.5 sm:grid-cols-2">
                <Switch
                  disabled={!permissions.canManageSettings}
                  checked={useTurnUdp}
                  onChange={setUseTurnUdp}
                  label={t('Allow TURN over UDP')}
                  description={t('Lower latency when UDP is open')}
                />
                <Switch
                  disabled={!permissions.canManageSettings}
                  checked={forceTurnRelay}
                  onChange={setForceTurnRelay}
                  label={t('Force TURN relay only')}
                  description={t('Route all media traffic strictly via TURN')}
                />
              </div>

              {turnTest && (
                <div
                  className={`space-y-1.5 rounded-xl border px-3 py-2.5 text-xs ${
                    turnTest.ok
                      ? 'border-emerald-200/90 bg-emerald-50/85 text-emerald-800'
                      : 'border-amber-200 bg-amber-50/90 text-amber-800'
                  }`}
                >
                  <div className="font-medium">{t(turnTest.message)}</div>
                  {turnTest.results.map((r, i) => (
                    <div
                      key={`${r.url}-${i}`}
                      className="flex flex-wrap items-center justify-between gap-2 font-mono text-[11px]"
                    >
                      <span className="truncate">
                        {r.ok ? '✓' : '✕'} {r.url}
                      </span>
                      <span className="opacity-80">
                        {t(r.detail)} ({r.latencyMs} {t('ms')})
                      </span>
                    </div>
                  ))}
                </div>
              )}

              {permissions.canManageSettings && (
                <div className="flex flex-wrap items-center justify-end gap-2 pt-1">
                  <Button
                    type="button"
                    size="sm"
                    variant="secondary"
                    disabled={testingTurn}
                    onClick={() => void handleTestTurn()}
                  >
                    <FlaskConical className="h-3.5 w-3.5" />
                    <span>{testingTurn ? t('Testing…') : t('Test TURN / STUN')}</span>
                  </Button>
                  <Button type="submit" size="sm" disabled={savingTurn}>
                    <Save className="h-3.5 w-3.5" />
                    <span>{savingTurn ? t('Saving…') : t('Save TURN')}</span>
                  </Button>
                </div>
              )}
            </form>
          </Card>

          {/* Collapsible DevOps Tools (JWT Debugger, Snippets, Webhooks) */}
          <Card className="p-5">
            <button
              type="button"
              onClick={() => setShowDevTools((v) => !v)}
              className="flex w-full cursor-pointer items-center justify-between text-sm font-medium text-slate-700 hover:text-slate-950"
            >
              <span>{t('Integration tools (JWT test, configs, webhooks)')}</span>
              {showDevTools ? (
                <ChevronDown className="h-4 w-4" />
              ) : (
                <ChevronRight className="h-4 w-4" />
              )}
            </button>

            {showDevTools && (
              <div className="mt-5 space-y-5 border-t border-slate-200/70 pt-5">
                <div className="space-y-2.5">
                  <div className="text-xs font-semibold text-slate-800">
                    {t('Prosody JWT tester')}
                  </div>
                  <div className="flex gap-2">
                    <Input
                      value={testJwtRoom}
                      onChange={(e) => setTestJwtRoom(e.target.value)}
                      className="font-mono text-xs"
                    />
                    <Button size="sm" variant="secondary" onClick={() => void handleTestJwt()}>
                      {t('Issue')}
                    </Button>
                  </div>
                  <Switch checked={testJwtMod} onChange={setTestJwtMod} label={t('Moderator')} />
                  {testJwtResult && (
                    <pre className="max-h-40 overflow-auto rounded-2xl bg-slate-900/5 p-3 font-mono text-[10px] text-slate-700">
                      {JSON.stringify(testJwtResult.payload, null, 2)}
                    </pre>
                  )}
                </div>

                <div className="space-y-2 border-t border-slate-200/70 pt-4">
                  <div className="flex items-center justify-between">
                    <div className="flex gap-1">
                      {[
                        { key: 'dockerEnv', label: '.env' },
                        { key: 'prosodyLua', label: 'Prosody' },
                      ].map((item) => (
                        <button
                          key={item.key}
                          type="button"
                          onClick={() => setSnippetTab(item.key as typeof snippetTab)}
                          className={`cursor-pointer rounded-xl px-2.5 py-1 text-xs font-medium ${
                            snippetTab === item.key
                              ? 'bg-slate-900 text-white'
                              : 'bg-white/60 text-slate-600'
                          }`}
                        >
                          {item.label}
                        </button>
                      ))}
                    </div>
                    {snippets && (
                      <CopyButton value={snippets[snippetTab]} label={t('Copy')} size="xs" />
                    )}
                  </div>
                  <pre className="max-h-48 overflow-auto rounded-2xl bg-slate-900/5 p-3 font-mono text-[10px] text-slate-700">
                    {snippets?.[snippetTab] ?? ''}
                  </pre>
                </div>

                <div className="space-y-2 border-t border-slate-200/70 pt-4">
                  <div className="flex items-center justify-between">
                    <span className="text-xs font-semibold text-slate-800">
                      Webhooks ({webhooks.length})
                    </span>
                    <div className="flex gap-1.5">
                      <Button
                        size="xs"
                        variant="secondary"
                        onClick={() => void handleTriggerTestWebhook()}
                      >
                        <Send className="h-3 w-3" /> {t('Test Prosody')}
                      </Button>
                    </div>
                  </div>
                  <div className="max-h-40 space-y-1.5 overflow-y-auto">
                    {webhooks.slice(0, 10).map((ev) => (
                      <div
                        key={ev.id}
                        className="flex items-center justify-between rounded-xl bg-white/70 px-3 py-1.5 text-xs"
                      >
                        <span className="font-mono text-slate-700">
                          {ev.source} · {ev.eventType}
                        </span>
                        <span className="font-mono text-[10px] text-slate-400">
                          {new Date(ev.createdAt).toLocaleTimeString(
                            locale === 'ru' ? 'ru-RU' : 'en-US',
                            { hour12: false },
                          )}
                        </span>
                      </div>
                    ))}
                  </div>
                </div>
              </div>
            )}
          </Card>
        </div>
      )}
    </div>
  );
}
