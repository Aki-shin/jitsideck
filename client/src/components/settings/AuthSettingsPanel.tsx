import React, { useEffect, useState } from 'react';
import {
  CheckCircle2,
  AlertTriangle,
  Save,
  ChevronDown,
  ChevronRight,
  KeyRound,
  Server,
  ShieldCheck,
  FlaskConical,
  Plus,
  X,
  ArrowRight,
  ArrowUp,
  ArrowDown,
} from 'lucide-react';
import type { AuthSettingsDTO, GroupRoleMapping, RoleDTO, UserRole } from '@jitsideck/shared';
import { api } from '../../api/client';
import { useToast } from '../../context/ToastContext';
import { localizeRoleName, useI18n } from '../../i18n';
import {
  Badge,
  Button,
  Card,
  CopyButton,
  Input,
  PasswordInput,
  Select,
  Switch,
} from '../ui/Primitives';

interface OidcTestResult {
  ok: boolean;
  latencyMs: number;
  message: string;
  issuer?: string;
  jwksKeysCount?: number;
}

interface LdapTestResult {
  ok: boolean;
  latencyMs: number;
  message: string;
  userTest?: {
    dn: string;
    login: string;
    displayName: string;
    groups: string[];
    resolvedRole: UserRole;
  };
}

const LDAP_PRESETS = [
  {
    id: 'ad',
    label: 'Active Directory',
    userFilter: '(&(objectClass=user)(|(sAMAccountName={{username}})(userPrincipalName={{username}})(mail={{username}})))',
    usernameAttribute: 'sAMAccountName,mail',
    displayNameAttribute: 'displayName,cn',
    emailAttribute: 'mail',
    groupAttribute: 'memberOf',
    groupSearchFilter: '(member={{dn}})',
  },
  {
    id: 'openldap',
    label: 'OpenLDAP',
    userFilter: '(|(uid={{username}})(mail={{username}}))',
    usernameAttribute: 'uid,mail',
    displayNameAttribute: 'displayName,cn',
    emailAttribute: 'mail',
    groupAttribute: 'memberOf',
    groupSearchFilter: '(|(member={{dn}})(memberUid={{username}}))',
  },
  {
    id: 'freeipa',
    label: 'FreeIPA / Authentik',
    userFilter: '(|(uid={{username}})(cn={{username}})(mail={{username}}))',
    usernameAttribute: 'uid,cn,mail',
    displayNameAttribute: 'displayName,cn',
    emailAttribute: 'mail',
    groupAttribute: 'memberOf',
    groupSearchFilter: '(member={{dn}})',
  },
] as const;

function GroupRoleMappingEditor({
  mappings,
  roles,
  onChange,
  placeholder,
}: {
  mappings: GroupRoleMapping[];
  roles: RoleDTO[];
  onChange: (next: GroupRoleMapping[]) => void;
  placeholder: string;
}) {
  const { t } = useI18n();
  const defaultRoleId = roles.find((r) => r.id === 'MODERATOR')?.id ?? roles[0]?.id ?? 'MODERATOR';

  const addRow = () => {
    onChange([...mappings, { group: '', roleId: defaultRoleId }]);
  };

  const updateRow = (index: number, patch: Partial<GroupRoleMapping>) => {
    onChange(mappings.map((item, idx) => (idx === index ? { ...item, ...patch } : item)));
  };

  const removeRow = (index: number) => {
    onChange(mappings.filter((_, idx) => idx !== index));
  };

  const moveRow = (index: number, delta: -1 | 1) => {
    const target = index + delta;
    if (target < 0 || target >= mappings.length) return;
    const copy = [...mappings];
    const [moved] = copy.splice(index, 1);
    copy.splice(target, 0, moved);
    onChange(copy);
  };

  return (
    <div className="space-y-2">
      <div className="flex flex-wrap items-center justify-between gap-2">
        <div>
          <div className="text-xs font-medium text-slate-700">{t('Group → role mapping')}</div>
          <div className="text-[11px] text-slate-400">
            {t('Evaluated top to bottom (first match wins). Supports CN, DN, or comma-separated names.')}
          </div>
        </div>
        <Button type="button" size="xs" variant="secondary" onClick={addRow}>
          <Plus className="h-3.5 w-3.5" />
          <span>{t('Add rule')}</span>
        </Button>
      </div>

      {mappings.length === 0 ? (
        <div className="rounded-xl border border-dashed border-slate-200/90 bg-white/45 px-3 py-2.5 text-xs text-slate-400">
          {t('No rules defined — all users will receive the default role.')}
        </div>
      ) : (
        <div className="space-y-2">
          {mappings.map((rule, idx) => (
            <div
              key={idx}
              className="flex flex-wrap items-center gap-1.5 rounded-xl border border-slate-200/80 bg-white/70 p-2 sm:flex-nowrap"
            >
              <span className="w-5 shrink-0 text-center font-mono text-[11px] text-slate-400">
                {idx + 1}
              </span>
              <Input
                value={rule.group}
                onChange={(e) => updateRow(idx, { group: e.target.value })}
                placeholder={placeholder}
                className="min-w-[160px] flex-1 py-1.5 text-xs"
              />
              <ArrowRight className="hidden h-3.5 w-3.5 shrink-0 text-slate-400 sm:block" />
              <div className="w-full sm:w-44">
                <Select
                  value={rule.roleId}
                  onChange={(e) => updateRow(idx, { roleId: e.target.value })}
                  className="py-1.5 text-xs"
                >
                  {roles.length > 0 ? (
                    roles.map((r) => (
                      <option key={r.id} value={r.id}>
                        {localizeRoleName(r.id, r.name, t)}
                      </option>
                    ))
                  ) : (
                    <>
                      <option value="ADMIN">{t('Administrator')}</option>
                      <option value="MODERATOR">{t('Moderator')}</option>
                      <option value="MEMBER">{t('Member')}</option>
                    </>
                  )}
                </Select>
              </div>
              <div className="flex shrink-0 items-center gap-0.5">
                <button
                  type="button"
                  disabled={idx === 0}
                  onClick={() => moveRow(idx, -1)}
                  title={t('Move up in priority')}
                  className="flex h-7 w-6 cursor-pointer items-center justify-center rounded-lg text-slate-400 hover:bg-slate-900/5 hover:text-slate-700 disabled:pointer-events-none disabled:opacity-30"
                >
                  <ArrowUp className="h-3.5 w-3.5" />
                </button>
                <button
                  type="button"
                  disabled={idx === mappings.length - 1}
                  onClick={() => moveRow(idx, 1)}
                  title={t('Move down in priority')}
                  className="flex h-7 w-6 cursor-pointer items-center justify-center rounded-lg text-slate-400 hover:bg-slate-900/5 hover:text-slate-700 disabled:pointer-events-none disabled:opacity-30"
                >
                  <ArrowDown className="h-3.5 w-3.5" />
                </button>
                <button
                  type="button"
                  onClick={() => removeRow(idx)}
                  title={t('Remove rule')}
                  className="flex h-7 w-7 cursor-pointer items-center justify-center rounded-lg text-slate-400 hover:bg-rose-50 hover:text-rose-600"
                >
                  <X className="h-3.5 w-3.5" />
                </button>
              </div>
            </div>
          ))}
        </div>
      )}
    </div>
  );
}

export function AuthSettingsPanel() {
  const { toast } = useToast();
  const { t } = useI18n();
  const [loading, setLoading] = useState(true);
  const [saving, setSaving] = useState<'oidc' | 'ldap' | 'general' | null>(null);
  const [roles, setRoles] = useState<RoleDTO[]>([]);

  const [localLoginEnabled, setLocalLoginEnabled] = useState(true);

  // OIDC state
  const [oidcEnabled, setOidcEnabled] = useState(false);
  const [oidcDisplayName, setOidcDisplayName] = useState('Sign in with SSO');
  const [oidcIssuerUrl, setOidcIssuerUrl] = useState('');
  const [oidcClientId, setOidcClientId] = useState('');
  const [oidcClientSecret, setOidcClientSecret] = useState('');
  const [oidcSecretMasked, setOidcSecretMasked] = useState('');
  const [oidcHasSecret, setOidcHasSecret] = useState(false);
  const [oidcScopes, setOidcScopes] = useState('openid profile email');
  const [oidcUsernameClaim, setOidcUsernameClaim] = useState('preferred_username');
  const [oidcNameClaim, setOidcNameClaim] = useState('name');
  const [oidcGroupsClaim, setOidcGroupsClaim] = useState('groups');
  const [oidcMappings, setOidcMappings] = useState<GroupRoleMapping[]>([]);
  const [oidcRequiredGroup, setOidcRequiredGroup] = useState('');
  const [oidcDefaultRole, setOidcDefaultRole] = useState<UserRole>('MODERATOR');
  const [oidcAutoCreate, setOidcAutoCreate] = useState(true);
  const [oidcSyncRole, setOidcSyncRole] = useState(true);
  const [oidcCallbackUrl, setOidcCallbackUrl] = useState('');
  const [showOidcAdvanced, setShowOidcAdvanced] = useState(false);
  const [testingOidc, setTestingOidc] = useState(false);
  const [oidcTest, setOidcTest] = useState<OidcTestResult | null>(null);

  // LDAP state
  const [ldapEnabled, setLdapEnabled] = useState(false);
  const [ldapUrl, setLdapUrl] = useState('');
  const [ldapStartTls, setLdapStartTls] = useState(false);
  const [ldapTlsVerify, setLdapTlsVerify] = useState(true);
  const [ldapBindDn, setLdapBindDn] = useState('');
  const [ldapBindPassword, setLdapBindPassword] = useState('');
  const [ldapBindPasswordMasked, setLdapBindPasswordMasked] = useState('');
  const [ldapHasBindPassword, setLdapHasBindPassword] = useState(false);
  const [ldapBaseDn, setLdapBaseDn] = useState('');
  const [ldapUserFilter, setLdapUserFilter] = useState(
    '(|(uid={{username}})(sAMAccountName={{username}})(mail={{username}}))',
  );
  const [ldapDirectBindTemplate, setLdapDirectBindTemplate] = useState('');
  const [ldapUsernameAttr, setLdapUsernameAttr] = useState('sAMAccountName,uid,mail');
  const [ldapDisplayNameAttr, setLdapDisplayNameAttr] = useState('displayName,cn');
  const [ldapEmailAttr, setLdapEmailAttr] = useState('mail');
  const [ldapGroupAttr, setLdapGroupAttr] = useState('memberOf');
  const [ldapGroupBaseDn, setLdapGroupBaseDn] = useState('');
  const [ldapGroupFilter, setLdapGroupFilter] = useState('(|(member={{dn}})(memberUid={{username}}))');
  const [ldapMappings, setLdapMappings] = useState<GroupRoleMapping[]>([]);
  const [ldapRequiredGroup, setLdapRequiredGroup] = useState('');
  const [ldapDefaultRole, setLdapDefaultRole] = useState<UserRole>('MODERATOR');
  const [ldapAutoCreate, setLdapAutoCreate] = useState(true);
  const [ldapSyncRole, setLdapSyncRole] = useState(true);
  const [showLdapAdvanced, setShowLdapAdvanced] = useState(false);

  const [showLdapTestForm, setShowLdapTestForm] = useState(false);
  const [ldapTestUsername, setLdapTestUsername] = useState('');
  const [ldapTestPassword, setLdapTestPassword] = useState('');
  const [testingLdap, setTestingLdap] = useState(false);
  const [ldapTest, setLdapTest] = useState<LdapTestResult | null>(null);

  const hydrate = (auth: AuthSettingsDTO) => {
    setLocalLoginEnabled(auth.localLoginEnabled);

    setOidcEnabled(auth.oidc.enabled);
    setOidcDisplayName(auth.oidc.displayName);
    setOidcIssuerUrl(auth.oidc.issuerUrl);
    setOidcClientId(auth.oidc.clientId);
    setOidcSecretMasked(auth.oidc.clientSecretMasked);
    setOidcHasSecret(auth.oidc.hasClientSecret);
    setOidcClientSecret('');
    setOidcScopes(auth.oidc.scopes);
    setOidcUsernameClaim(auth.oidc.usernameClaim);
    setOidcNameClaim(auth.oidc.nameClaim);
    setOidcGroupsClaim(auth.oidc.groupsClaim);
    setOidcMappings(auth.oidc.groupRoleMappings ?? []);
    setOidcRequiredGroup(auth.oidc.requiredGroup);
    setOidcDefaultRole(auth.oidc.defaultRole);
    setOidcAutoCreate(auth.oidc.autoCreateUsers);
    setOidcSyncRole(auth.oidc.syncRoleOnLogin);
    setOidcCallbackUrl(auth.oidc.callbackUrl);

    setLdapEnabled(auth.ldap.enabled);
    setLdapUrl(auth.ldap.url);
    setLdapStartTls(auth.ldap.startTls);
    setLdapTlsVerify(auth.ldap.tlsRejectUnauthorized);
    setLdapBindDn(auth.ldap.bindDn);
    setLdapBindPasswordMasked(auth.ldap.bindPasswordMasked);
    setLdapHasBindPassword(auth.ldap.hasBindPassword);
    setLdapBindPassword('');
    setLdapBaseDn(auth.ldap.baseDn);
    setLdapUserFilter(auth.ldap.userFilter);
    setLdapDirectBindTemplate(auth.ldap.directBindDnTemplate);
    setLdapUsernameAttr(auth.ldap.usernameAttribute);
    setLdapDisplayNameAttr(auth.ldap.displayNameAttribute);
    setLdapEmailAttr(auth.ldap.emailAttribute);
    setLdapGroupAttr(auth.ldap.groupAttribute);
    setLdapGroupBaseDn(auth.ldap.groupSearchBaseDn);
    setLdapGroupFilter(auth.ldap.groupSearchFilter);
    setLdapMappings(auth.ldap.groupRoleMappings ?? []);
    setLdapRequiredGroup(auth.ldap.requiredGroup);
    setLdapDefaultRole(auth.ldap.defaultRole);
    setLdapAutoCreate(auth.ldap.autoCreateUsers);
    setLdapSyncRole(auth.ldap.syncRoleOnLogin);
  };

  useEffect(() => {
    Promise.all([
      api.get<{ auth: AuthSettingsDTO }>('/api/settings/auth'),
      api.get<{ roles: RoleDTO[] }>('/api/roles').catch(() => ({ roles: [] as RoleDTO[] })),
    ])
      .then(([authRes, rolesRes]) => {
        hydrate(authRes.auth);
        setRoles(rolesRes.roles);
      })
      .catch((err) =>
        toast(err instanceof Error ? err.message : t('Failed to load SSO/LDAP settings'), 'error'),
      )
      .finally(() => setLoading(false));
  }, [toast, t]);

  const buildOidcPayload = () => ({
    enabled: oidcEnabled,
    displayName: oidcDisplayName.trim() || 'Sign in with SSO',
    issuerUrl: oidcIssuerUrl.trim(),
    clientId: oidcClientId.trim(),
    ...(oidcClientSecret ? { clientSecret: oidcClientSecret } : {}),
    scopes: oidcScopes.trim() || 'openid profile email',
    usernameClaim: oidcUsernameClaim.trim() || 'preferred_username',
    nameClaim: oidcNameClaim.trim() || 'name',
    groupsClaim: oidcGroupsClaim.trim() || 'groups',
    groupRoleMappings: oidcMappings
      .map((m) => ({ group: m.group.trim(), roleId: m.roleId }))
      .filter((m) => m.group.length > 0 && m.roleId.length > 0),
    requiredGroup: oidcRequiredGroup.trim(),
    defaultRole: oidcDefaultRole,
    autoCreateUsers: oidcAutoCreate,
    syncRoleOnLogin: oidcSyncRole,
  });

  const buildLdapPayload = () => ({
    enabled: ldapEnabled,
    url: ldapUrl.trim(),
    startTls: ldapStartTls,
    tlsRejectUnauthorized: ldapTlsVerify,
    bindDn: ldapBindDn.trim(),
    ...(ldapBindPassword ? { bindPassword: ldapBindPassword } : {}),
    baseDn: ldapBaseDn.trim(),
    userFilter: ldapUserFilter.trim(),
    directBindDnTemplate: ldapDirectBindTemplate.trim(),
    usernameAttribute: ldapUsernameAttr.trim(),
    displayNameAttribute: ldapDisplayNameAttr.trim(),
    emailAttribute: ldapEmailAttr.trim(),
    groupAttribute: ldapGroupAttr.trim(),
    groupSearchBaseDn: ldapGroupBaseDn.trim(),
    groupSearchFilter: ldapGroupFilter.trim(),
    groupRoleMappings: ldapMappings
      .map((m) => ({ group: m.group.trim(), roleId: m.roleId }))
      .filter((m) => m.group.length > 0 && m.roleId.length > 0),
    requiredGroup: ldapRequiredGroup.trim(),
    defaultRole: ldapDefaultRole,
    autoCreateUsers: ldapAutoCreate,
    syncRoleOnLogin: ldapSyncRole,
  });

  const handleSaveOidc = async (e: React.FormEvent) => {
    e.preventDefault();
    setSaving('oidc');
    try {
      const res = await api.patch<{ auth: AuthSettingsDTO }>('/api/settings/auth', {
        oidc: buildOidcPayload(),
      });
      hydrate(res.auth);
      toast(t('SSO (OIDC) settings saved'), 'success');
    } catch (err) {
      toast(err instanceof Error ? err.message : t('Failed to save SSO settings'), 'error');
    } finally {
      setSaving(null);
    }
  };

  const handleTestOidc = async () => {
    setTestingOidc(true);
    setOidcTest(null);
    try {
      const res = await api.post<OidcTestResult>('/api/settings/auth/test-oidc', {
        oidc: buildOidcPayload(),
      });
      setOidcTest(res);
    } catch (err) {
      setOidcTest({
        ok: false,
        latencyMs: 0,
        message: err instanceof Error ? err.message : t('OIDC check failed'),
      });
    } finally {
      setTestingOidc(false);
    }
  };

  const handleSaveLdap = async (e: React.FormEvent) => {
    e.preventDefault();
    setSaving('ldap');
    try {
      const res = await api.patch<{ auth: AuthSettingsDTO }>('/api/settings/auth', {
        ldap: buildLdapPayload(),
      });
      hydrate(res.auth);
      toast(t('LDAP settings saved'), 'success');
    } catch (err) {
      toast(err instanceof Error ? err.message : t('Failed to save LDAP settings'), 'error');
    } finally {
      setSaving(null);
    }
  };

  const handleTestLdap = async () => {
    setTestingLdap(true);
    setLdapTest(null);
    try {
      const res = await api.post<LdapTestResult>('/api/settings/auth/test-ldap', {
        ldap: buildLdapPayload(),
        ...(ldapTestUsername.trim() && ldapTestPassword
          ? { testUsername: ldapTestUsername.trim(), testPassword: ldapTestPassword }
          : {}),
      });
      setLdapTest(res);
    } catch (err) {
      setLdapTest({
        ok: false,
        latencyMs: 0,
        message: err instanceof Error ? err.message : t('LDAP check failed'),
      });
    } finally {
      setTestingLdap(false);
    }
  };

  const handleToggleLocalLogin = async (next: boolean) => {
    if (!next && !oidcEnabled && !ldapEnabled) {
      toast(t('Enable SSO or LDAP first so you do not lose access'), 'error');
      return;
    }
    setLocalLoginEnabled(next);
    setSaving('general');
    try {
      const res = await api.patch<{ auth: AuthSettingsDTO }>('/api/settings/auth', {
        localLoginEnabled: next,
      });
      hydrate(res.auth);
      toast(t('Sign-in policy updated'), 'success');
    } catch (err) {
      setLocalLoginEnabled(!next);
      toast(err instanceof Error ? err.message : t('Failed to save'), 'error');
    } finally {
      setSaving(null);
    }
  };

  if (loading) {
    return (
      <div className="mx-auto max-w-2xl py-10 text-center text-sm text-slate-400">
        {t('Loading SSO & LDAP settings…')}
      </div>
    );
  }

  return (
    <div className="mx-auto max-w-2xl space-y-4">
      {/* === CARD 1: SSO (OpenID Connect) === */}
      <Card className="p-6">
        <form onSubmit={handleSaveOidc} className="space-y-4">
          <div className="flex items-start justify-between gap-3">
            <div className="flex items-center gap-2.5">
              <div className="flex h-9 w-9 shrink-0 items-center justify-center rounded-xl bg-slate-900/6 text-slate-800">
                <KeyRound className="h-4 w-4" />
              </div>
              <div>
                <div className="flex items-center gap-2">
                  <h2 className="text-sm font-semibold text-slate-900">SSO (OpenID Connect)</h2>
                  <Badge tone={oidcEnabled ? 'emerald' : 'slate'}>
                    {oidcEnabled ? t('Enabled') : t('Disabled')}
                  </Badge>
                </div>
                <p className="text-xs text-slate-500">
                  Keycloak, Authentik, Authelia, Zitadel, Pocket ID, Entra ID, GitLab, Google
                </p>
              </div>
            </div>
            <Switch checked={oidcEnabled} onChange={setOidcEnabled} />
          </div>

          <div className="flex items-center justify-between gap-2 rounded-2xl border border-slate-200/80 bg-white/60 px-3.5 py-2.5">
            <div className="min-w-0">
              <div className="text-[11px] font-medium text-slate-500">
                {t('Redirect / Callback URL (configure in your SSO provider)')}
              </div>
              <div className="truncate font-mono text-xs text-slate-800">{oidcCallbackUrl}</div>
            </div>
            <CopyButton value={oidcCallbackUrl} label={t('Copy')} size="xs" />
          </div>

          <div className="grid gap-3.5 sm:grid-cols-3">
            <div className="sm:col-span-2">
              <label className="mb-1 block text-xs font-medium text-slate-600">Issuer URL *</label>
              <Input
                value={oidcIssuerUrl}
                onChange={(e) => setOidcIssuerUrl(e.target.value)}
                placeholder="https://auth.example.com/realms/main"
                className="font-mono text-xs"
              />
            </div>
            <div>
              <label className="mb-1 block text-xs font-medium text-slate-600">
                {t('Button label')}
              </label>
              <Input
                value={oidcDisplayName}
                onChange={(e) => setOidcDisplayName(e.target.value)}
                placeholder={t('Sign in with SSO')}
              />
            </div>
          </div>

          <div className="grid gap-3.5 sm:grid-cols-2">
            <div>
              <label className="mb-1 block text-xs font-medium text-slate-600">Client ID *</label>
              <Input
                autoComplete="off"
                name="jitsideck_oidc_client_id"
                value={oidcClientId}
                onChange={(e) => setOidcClientId(e.target.value)}
                placeholder="jitsideck"
                className="font-mono text-xs"
              />
            </div>
            <div>
              <label className="mb-1 block text-xs font-medium text-slate-600">
                Client Secret{' '}
                {oidcHasSecret ? `(${oidcSecretMasked})` : t('(optional for PKCE)')}
              </label>
              <PasswordInput
                preventAutofill
                autoComplete="new-password"
                name="jitsideck_oidc_client_secret"
                value={oidcClientSecret}
                onChange={(e) => setOidcClientSecret(e.target.value)}
                placeholder={
                  oidcHasSecret ? t('Leave blank to keep current value') : t('Client secret')
                }
              />
            </div>
          </div>

          <div className="grid gap-3.5 sm:grid-cols-2">
            <div>
              <label className="mb-1 block text-xs font-medium text-slate-600">Scopes</label>
              <Input
                value={oidcScopes}
                onChange={(e) => setOidcScopes(e.target.value)}
                placeholder="openid profile email"
                className="font-mono text-xs"
              />
            </div>
            <div>
              <label className="mb-1 block text-xs font-medium text-slate-600">
                {t('Default role')}
              </label>
              <Select
                value={oidcDefaultRole}
                onChange={(e) => setOidcDefaultRole(e.target.value as UserRole)}
              >
                {roles.length > 0 ? (
                  roles.map((r) => (
                    <option key={r.id} value={r.id}>
                      {localizeRoleName(r.id, r.name, t)}
                    </option>
                  ))
                ) : (
                  <>
                    <option value="MEMBER">{t('Member')}</option>
                    <option value="MODERATOR">{t('Moderator')}</option>
                    <option value="ADMIN">{t('Administrator')}</option>
                  </>
                )}
              </Select>
            </div>
          </div>

          <div className="border-t border-slate-200/70 pt-3">
            <button
              type="button"
              onClick={() => setShowOidcAdvanced((v) => !v)}
              className="flex w-full cursor-pointer items-center justify-between text-xs font-medium text-slate-600 hover:text-slate-950"
            >
              <span>{t('Group mapping, roles, and OIDC claims')}</span>
              {showOidcAdvanced ? (
                <ChevronDown className="h-4 w-4" />
              ) : (
                <ChevronRight className="h-4 w-4" />
              )}
            </button>

            {showOidcAdvanced && (
              <div className="mt-3.5 space-y-3.5">
                <div className="grid gap-3 sm:grid-cols-3">
                  <div>
                    <label className="mb-1 block text-xs font-medium text-slate-600">
                      {t('Username claim')}
                    </label>
                    <Input
                      value={oidcUsernameClaim}
                      onChange={(e) => setOidcUsernameClaim(e.target.value)}
                      placeholder="preferred_username"
                      className="font-mono text-xs"
                    />
                  </div>
                  <div>
                    <label className="mb-1 block text-xs font-medium text-slate-600">
                      {t('Display name claim')}
                    </label>
                    <Input
                      value={oidcNameClaim}
                      onChange={(e) => setOidcNameClaim(e.target.value)}
                      placeholder="name"
                      className="font-mono text-xs"
                    />
                  </div>
                  <div>
                    <label className="mb-1 block text-xs font-medium text-slate-600">
                      {t('Groups claim')}
                    </label>
                    <Input
                      value={oidcGroupsClaim}
                      onChange={(e) => setOidcGroupsClaim(e.target.value)}
                      placeholder={t('groups or realm_access.roles')}
                      className="font-mono text-xs"
                    />
                  </div>
                </div>

                <GroupRoleMappingEditor
                  mappings={oidcMappings}
                  roles={roles}
                  onChange={setOidcMappings}
                  placeholder={t('e.g. jitsi-admins or speakers')}
                />

                <div>
                  <label className="mb-1 block text-xs font-medium text-slate-600">
                    {t('Required access group (optional)')}
                  </label>
                  <Input
                    value={oidcRequiredGroup}
                    onChange={(e) => setOidcRequiredGroup(e.target.value)}
                    placeholder={t('Empty = allow all users from this provider')}
                  />
                </div>

                <div className="glass-subtle space-y-2.5 rounded-2xl p-3.5">
                  <Switch
                    checked={oidcAutoCreate}
                    onChange={setOidcAutoCreate}
                    label={t('Automatically provision user account on first sign-in')}
                  />
                  <Switch
                    checked={oidcSyncRole}
                    onChange={setOidcSyncRole}
                    label={t('Sync role from groups on every sign-in')}
                  />
                </div>
              </div>
            )}
          </div>

          {oidcTest && (
            <div
              className={`flex items-start gap-2 rounded-xl border px-3 py-2.5 text-xs ${
                oidcTest.ok
                  ? 'border-emerald-200/90 bg-emerald-50/85 text-emerald-800'
                  : 'border-rose-200 bg-rose-50/90 text-rose-700'
              }`}
            >
              {oidcTest.ok ? (
                <CheckCircle2 className="mt-0.5 h-4 w-4 shrink-0 text-emerald-600" />
              ) : (
                <AlertTriangle className="mt-0.5 h-4 w-4 shrink-0 text-rose-600" />
              )}
              <div className="min-w-0 flex-1">
                <div>
                  {t(oidcTest.message)}
                  {oidcTest.latencyMs > 0 ? ` (${oidcTest.latencyMs} ${t('ms')})` : ''}
                </div>
                {oidcTest.issuer && (
                  <div className="mt-0.5 truncate font-mono text-[11px] opacity-80">
                    Issuer: {oidcTest.issuer}
                  </div>
                )}
              </div>
            </div>
          )}

          <div className="flex flex-wrap items-center justify-end gap-2 pt-1">
            <Button
              type="button"
              size="sm"
              variant="secondary"
              disabled={testingOidc}
              onClick={() => void handleTestOidc()}
            >
              <FlaskConical className="h-3.5 w-3.5" />
              <span>{testingOidc ? t('Testing…') : t('Test OIDC')}</span>
            </Button>
            <Button type="submit" size="sm" disabled={saving === 'oidc'}>
              <Save className="h-3.5 w-3.5" />
              <span>{saving === 'oidc' ? t('Saving…') : t('Save SSO')}</span>
            </Button>
          </div>
        </form>
      </Card>

      {/* === CARD 2: LDAP / Active Directory === */}
      <Card className="p-6">
        <form onSubmit={handleSaveLdap} className="space-y-4">
          <div className="flex items-start justify-between gap-3">
            <div className="flex items-center gap-2.5">
              <div className="flex h-9 w-9 shrink-0 items-center justify-center rounded-xl bg-slate-900/6 text-slate-800">
                <Server className="h-4 w-4" />
              </div>
              <div>
                <div className="flex items-center gap-2">
                  <h2 className="text-sm font-semibold text-slate-900">LDAP / Active Directory</h2>
                  <Badge tone={ldapEnabled ? 'emerald' : 'slate'}>
                    {ldapEnabled ? t('Enabled') : t('Disabled')}
                  </Badge>
                </div>
                <p className="text-xs text-slate-500">
                  {t('Sign in with directory accounts through the unified login form')}
                </p>
              </div>
            </div>
            <Switch checked={ldapEnabled} onChange={setLdapEnabled} />
          </div>

          <div className="flex flex-wrap items-center gap-1.5">
            <span className="text-[11px] text-slate-500">{t('Filter preset:')}</span>
            {LDAP_PRESETS.map((p) => (
              <button
                key={p.id}
                type="button"
                onClick={() => {
                  setLdapUserFilter(p.userFilter);
                  setLdapUsernameAttr(p.usernameAttribute);
                  setLdapDisplayNameAttr(p.displayNameAttribute);
                  setLdapEmailAttr(p.emailAttribute);
                  setLdapGroupAttr(p.groupAttribute);
                  setLdapGroupFilter(p.groupSearchFilter);
                  toast(t('Applied preset {label}', { label: p.label }), 'info');
                }}
                className="cursor-pointer rounded-lg border border-slate-200/90 bg-white/75 px-2.5 py-1 text-[11px] font-medium text-slate-700 transition hover:bg-white hover:text-slate-950"
              >
                {p.label}
              </button>
            ))}
          </div>

          <div className="grid gap-3.5 sm:grid-cols-2">
            <div>
              <label className="mb-1 block text-xs font-medium text-slate-600">LDAP URL *</label>
              <Input
                value={ldapUrl}
                onChange={(e) => setLdapUrl(e.target.value)}
                placeholder="ldaps://dc.corp.local:636"
                className="font-mono text-xs"
              />
            </div>
            <div>
              <label className="mb-1 block text-xs font-medium text-slate-600">Base DN *</label>
              <Input
                value={ldapBaseDn}
                onChange={(e) => setLdapBaseDn(e.target.value)}
                placeholder="dc=corp,dc=local"
                className="font-mono text-xs"
              />
            </div>
          </div>

          <div className="grid gap-3.5 sm:grid-cols-2">
            <div>
              <label className="mb-1 block text-xs font-medium text-slate-600">
                {t('Bind DN (service account)')}
              </label>
              <Input
                autoComplete="off"
                name="jitsideck_ldap_bind_dn"
                value={ldapBindDn}
                onChange={(e) => setLdapBindDn(e.target.value)}
                placeholder="cn=svc_jitsi,ou=Service,dc=corp,dc=local"
                className="font-mono text-xs"
              />
            </div>
            <div>
              <label className="mb-1 block text-xs font-medium text-slate-600">
                {t('Bind DN password')}{' '}
                {ldapHasBindPassword ? `(${ldapBindPasswordMasked})` : ''}
              </label>
              <PasswordInput
                preventAutofill
                autoComplete="new-password"
                name="jitsideck_ldap_bind_pw"
                value={ldapBindPassword}
                onChange={(e) => setLdapBindPassword(e.target.value)}
                placeholder={
                  ldapHasBindPassword
                    ? t('Leave blank to keep current value')
                    : t('Service account password')
                }
              />
            </div>
          </div>

          <div className="grid gap-3.5 sm:grid-cols-3">
            <div className="sm:col-span-2">
              <label className="mb-1 block text-xs font-medium text-slate-600">
                {t('User search filter')}
              </label>
              <Input
                value={ldapUserFilter}
                onChange={(e) => setLdapUserFilter(e.target.value)}
                className="font-mono text-xs"
              />
            </div>
            <div>
              <label className="mb-1 block text-xs font-medium text-slate-600">
                {t('Default role')}
              </label>
              <Select
                value={ldapDefaultRole}
                onChange={(e) => setLdapDefaultRole(e.target.value as UserRole)}
              >
                {roles.length > 0 ? (
                  roles.map((r) => (
                    <option key={r.id} value={r.id}>
                      {localizeRoleName(r.id, r.name, t)}
                    </option>
                  ))
                ) : (
                  <>
                    <option value="MEMBER">{t('Member')}</option>
                    <option value="MODERATOR">{t('Moderator')}</option>
                    <option value="ADMIN">{t('Administrator')}</option>
                  </>
                )}
              </Select>
            </div>
          </div>

          <div className="glass-subtle grid gap-3 rounded-2xl p-3.5 sm:grid-cols-2">
            <Switch
              checked={ldapStartTls}
              onChange={setLdapStartTls}
              label={t('Use StartTLS')}
              description={t('For ldap:// on port 389')}
            />
            <Switch
              checked={ldapTlsVerify}
              onChange={setLdapTlsVerify}
              label={t('Verify TLS certificate')}
              description={t('Disable for self-signed internal CA')}
            />
          </div>

          <div className="border-t border-slate-200/70 pt-3">
            <button
              type="button"
              onClick={() => setShowLdapAdvanced((v) => !v)}
              className="flex w-full cursor-pointer items-center justify-between text-xs font-medium text-slate-600 hover:text-slate-950"
            >
              <span>{t('Attributes, Direct Bind, and LDAP group mapping')}</span>
              {showLdapAdvanced ? (
                <ChevronDown className="h-4 w-4" />
              ) : (
                <ChevronRight className="h-4 w-4" />
              )}
            </button>

            {showLdapAdvanced && (
              <div className="mt-3.5 space-y-3.5">
                <div>
                  <label className="mb-1 block text-xs font-medium text-slate-600">
                    {t('Direct Bind template (if Bind DN is empty)')}
                  </label>
                  <Input
                    value={ldapDirectBindTemplate}
                    onChange={(e) => setLdapDirectBindTemplate(e.target.value)}
                    placeholder={t('uid={{username}},ou=users,dc=corp,dc=local or {{username}}@corp.local')}
                    className="font-mono text-xs"
                  />
                </div>

                <div className="grid gap-3 sm:grid-cols-3">
                  <div>
                    <label className="mb-1 block text-xs font-medium text-slate-600">
                      {t('Username attribute')}
                    </label>
                    <Input
                      value={ldapUsernameAttr}
                      onChange={(e) => setLdapUsernameAttr(e.target.value)}
                      className="font-mono text-xs"
                    />
                  </div>
                  <div>
                    <label className="mb-1 block text-xs font-medium text-slate-600">
                      {t('Display name attribute')}
                    </label>
                    <Input
                      value={ldapDisplayNameAttr}
                      onChange={(e) => setLdapDisplayNameAttr(e.target.value)}
                      className="font-mono text-xs"
                    />
                  </div>
                  <div>
                    <label className="mb-1 block text-xs font-medium text-slate-600">
                      {t('Groups attribute')}
                    </label>
                    <Input
                      value={ldapGroupAttr}
                      onChange={(e) => setLdapGroupAttr(e.target.value)}
                      placeholder="memberOf"
                      className="font-mono text-xs"
                    />
                  </div>
                </div>

                <div className="grid gap-3 sm:grid-cols-2">
                  <div>
                    <label className="mb-1 block text-xs font-medium text-slate-600">
                      {t('Group search Base DN (optional for OpenLDAP)')}
                    </label>
                    <Input
                      value={ldapGroupBaseDn}
                      onChange={(e) => setLdapGroupBaseDn(e.target.value)}
                      placeholder="ou=groups,dc=corp,dc=local"
                      className="font-mono text-xs"
                    />
                  </div>
                  <div>
                    <label className="mb-1 block text-xs font-medium text-slate-600">
                      {t('Group search filter')}
                    </label>
                    <Input
                      value={ldapGroupFilter}
                      onChange={(e) => setLdapGroupFilter(e.target.value)}
                      className="font-mono text-xs"
                    />
                  </div>
                </div>

                <GroupRoleMappingEditor
                  mappings={ldapMappings}
                  roles={roles}
                  onChange={setLdapMappings}
                  placeholder={t('e.g. jitsi-admins or CN=Speakers,OU=Groups,DC=corp,DC=local')}
                />

                <div>
                  <label className="mb-1 block text-xs font-medium text-slate-600">
                    {t('Required access group (optional)')}
                  </label>
                  <Input
                    value={ldapRequiredGroup}
                    onChange={(e) => setLdapRequiredGroup(e.target.value)}
                    placeholder={t('Empty = allow all LDAP users')}
                  />
                </div>

                <div className="glass-subtle space-y-2.5 rounded-2xl p-3.5">
                  <Switch
                    checked={ldapAutoCreate}
                    onChange={setLdapAutoCreate}
                    label={t('Automatically provision user account on first sign-in')}
                  />
                  <Switch
                    checked={ldapSyncRole}
                    onChange={setLdapSyncRole}
                    label={t('Sync role from groups on every sign-in')}
                  />
                </div>
              </div>
            )}
          </div>

          {/* Optional live test user login inside LDAP card */}
          <div className="border-t border-slate-200/70 pt-3">
            <button
              type="button"
              onClick={() => setShowLdapTestForm((v) => !v)}
              className="flex w-full cursor-pointer items-center justify-between text-xs font-medium text-slate-600 hover:text-slate-950"
            >
              <span>{t('Test login with a specific LDAP user (optional)')}</span>
              {showLdapTestForm ? (
                <ChevronDown className="h-4 w-4" />
              ) : (
                <ChevronRight className="h-4 w-4" />
              )}
            </button>

            {showLdapTestForm && (
              <div className="mt-3 grid gap-2.5 sm:grid-cols-2">
                <Input
                  autoComplete="off"
                  name="jitsideck_ldap_test_user"
                  value={ldapTestUsername}
                  onChange={(e) => setLdapTestUsername(e.target.value)}
                  placeholder={t('Test username (e.g. jdoe)')}
                />
                <PasswordInput
                  preventAutofill
                  autoComplete="new-password"
                  name="jitsideck_ldap_test_pass"
                  value={ldapTestPassword}
                  onChange={(e) => setLdapTestPassword(e.target.value)}
                  placeholder={t('User password')}
                />
              </div>
            )}
          </div>

          {ldapTest && (
            <div
              className={`flex items-start gap-2 rounded-xl border px-3 py-2.5 text-xs ${
                ldapTest.ok
                  ? 'border-emerald-200/90 bg-emerald-50/85 text-emerald-800'
                  : 'border-rose-200 bg-rose-50/90 text-rose-700'
              }`}
            >
              {ldapTest.ok ? (
                <CheckCircle2 className="mt-0.5 h-4 w-4 shrink-0 text-emerald-600" />
              ) : (
                <AlertTriangle className="mt-0.5 h-4 w-4 shrink-0 text-rose-600" />
              )}
              <div className="min-w-0 flex-1">
                <div>
                  {t(ldapTest.message)}
                  {ldapTest.latencyMs > 0 ? ` (${ldapTest.latencyMs} ${t('ms')})` : ''}
                </div>
                {ldapTest.userTest && (
                  <div className="mt-1 space-y-0.5 font-mono text-[11px] opacity-85">
                    <div className="truncate">DN: {ldapTest.userTest.dn}</div>
                    <div>
                      {t('Login: {login} · Role: {role} · Groups: {count}', {
                        login: ldapTest.userTest.login,
                        role: ldapTest.userTest.resolvedRole,
                        count: ldapTest.userTest.groups.length,
                      })}
                    </div>
                  </div>
                )}
              </div>
            </div>
          )}

          <div className="flex flex-wrap items-center justify-end gap-2 pt-1">
            <Button
              type="button"
              size="sm"
              variant="secondary"
              disabled={testingLdap}
              onClick={() => void handleTestLdap()}
            >
              <FlaskConical className="h-3.5 w-3.5" />
              <span>{testingLdap ? t('Testing…') : t('Test LDAP')}</span>
            </Button>
            <Button type="submit" size="sm" disabled={saving === 'ldap'}>
              <Save className="h-3.5 w-3.5" />
              <span>{saving === 'ldap' ? t('Saving…') : t('Save LDAP')}</span>
            </Button>
          </div>
        </form>
      </Card>

      {/* === CARD 3: Local login policy === */}
      <Card className="p-5">
        <div className="flex items-start gap-3">
          <div className="flex h-8 w-8 shrink-0 items-center justify-center rounded-xl bg-slate-900/6 text-slate-700">
            <ShieldCheck className="h-4 w-4" />
          </div>
          <div className="flex-1">
            <Switch
              disabled={saving === 'general'}
              checked={localLoginEnabled}
              onChange={(v) => void handleToggleLocalLogin(v)}
              label={t('Allow local username & password sign-in')}
              description={t('When disabled alongside active SSO, the login page shows only SSO while local admins retain break-glass password access.')}
            />
          </div>
        </div>
      </Card>
    </div>
  );
}
