import type {
  AuthProvidersPublicDTO,
  AuthSettingsDTO,
  GroupRoleMapping,
  UserRole,
} from '@jitsideck/shared';
import { getDb } from '../db/client.js';
import { decryptSecret, encryptSecret, isEncryptedSecret } from './crypto.service.js';
import { getStoredSettings } from './jitsi-jwt.service.js';

export interface StoredOidcSettings {
  enabled: boolean;
  displayName: string;
  issuerUrl: string;
  clientId: string;
  clientSecret: string;
  scopes: string;
  usernameClaim: string;
  nameClaim: string;
  groupsClaim: string;
  groupRoleMappings: GroupRoleMapping[];
  adminGroup: string;
  moderatorGroup: string;
  requiredGroup: string;
  defaultRole: UserRole;
  autoCreateUsers: boolean;
  syncRoleOnLogin: boolean;
}

export interface StoredLdapSettings {
  enabled: boolean;
  url: string;
  startTls: boolean;
  tlsRejectUnauthorized: boolean;
  bindDn: string;
  bindPassword: string;
  baseDn: string;
  userFilter: string;
  directBindDnTemplate: string;
  usernameAttribute: string;
  displayNameAttribute: string;
  emailAttribute: string;
  groupAttribute: string;
  groupSearchBaseDn: string;
  groupSearchFilter: string;
  groupRoleMappings: GroupRoleMapping[];
  adminGroup: string;
  moderatorGroup: string;
  requiredGroup: string;
  defaultRole: UserRole;
  autoCreateUsers: boolean;
  syncRoleOnLogin: boolean;
  timeoutMs: number;
}

export interface StoredAuthSettings {
  localLoginEnabled: boolean;
  oidc: StoredOidcSettings;
  ldap: StoredLdapSettings;
}

export interface UpdateAuthSettingsPatch {
  localLoginEnabled?: boolean;
  oidc?: Partial<StoredOidcSettings> & { clearClientSecret?: boolean };
  ldap?: Partial<StoredLdapSettings> & { clearBindPassword?: boolean };
}

const AUTH_SETTINGS_KEY = 'auth_provider_settings';
let cachedDb: ReturnType<typeof getDb> | null = null;
let cachedAuthSettings: StoredAuthSettings | null = null;

export function clearAuthSettingsCache(): void {
  cachedDb = null;
  cachedAuthSettings = null;
}

export function getDefaultAuthSettings(): StoredAuthSettings {
  return {
    localLoginEnabled: true,
    oidc: {
      enabled: false,
      displayName: 'Sign in with SSO',
      issuerUrl: '',
      clientId: '',
      clientSecret: '',
      scopes: 'openid profile email',
      usernameClaim: 'preferred_username',
      nameClaim: 'name',
      groupsClaim: 'groups',
      groupRoleMappings: [],
      adminGroup: '',
      moderatorGroup: '',
      requiredGroup: '',
      defaultRole: 'MODERATOR',
      autoCreateUsers: true,
      syncRoleOnLogin: true,
    },
    ldap: {
      enabled: false,
      url: '',
      startTls: false,
      tlsRejectUnauthorized: true,
      bindDn: '',
      bindPassword: '',
      baseDn: '',
      userFilter: '(|(uid={{username}})(sAMAccountName={{username}})(mail={{username}}))',
      directBindDnTemplate: '',
      usernameAttribute: 'sAMAccountName,uid,mail',
      displayNameAttribute: 'displayName,cn',
      emailAttribute: 'mail',
      groupAttribute: 'memberOf',
      groupSearchBaseDn: '',
      groupSearchFilter: '(|(member={{dn}})(memberUid={{username}}))',
      groupRoleMappings: [],
      adminGroup: '',
      moderatorGroup: '',
      requiredGroup: '',
      defaultRole: 'MODERATOR',
      autoCreateUsers: true,
      syncRoleOnLogin: true,
      timeoutMs: 5000,
    },
  };
}

function serializeAuthSettingsForDb(s: StoredAuthSettings): string {
  return JSON.stringify({
    ...s,
    oidc: {
      ...s.oidc,
      clientSecret: encryptSecret(s.oidc.clientSecret),
    },
    ldap: {
      ...s.ldap,
      bindPassword: encryptSecret(s.ldap.bindPassword),
    },
  });
}

export function getStoredAuthSettings(): StoredAuthSettings {
  const db = getDb();
  if (cachedAuthSettings && cachedDb === db) {
    return cachedAuthSettings;
  }

  const defaults = getDefaultAuthSettings();
  const row = db
    .prepare('SELECT value_json FROM settings WHERE key = ?')
    .get(AUTH_SETTINGS_KEY) as { value_json: string } | undefined;

  if (!row) {
    cachedDb = db;
    cachedAuthSettings = defaults;
    return defaults;
  }

  try {
    const parsed = JSON.parse(row.value_json) as Partial<StoredAuthSettings>;
    const needsMigration = Boolean(
      (parsed.oidc?.clientSecret && !isEncryptedSecret(parsed.oidc.clientSecret)) ||
        (parsed.ldap?.bindPassword && !isEncryptedSecret(parsed.ldap.bindPassword)),
    );
    const merged: StoredAuthSettings = {
      localLoginEnabled: parsed.localLoginEnabled ?? defaults.localLoginEnabled,
      oidc: {
        ...defaults.oidc,
        ...(parsed.oidc ?? {}),
        clientSecret: decryptSecret(parsed.oidc?.clientSecret),
      },
      ldap: {
        ...defaults.ldap,
        ...(parsed.ldap ?? {}),
        bindPassword: decryptSecret(parsed.ldap?.bindPassword),
      },
    };
    if (needsMigration) {
      db.prepare('UPDATE settings SET value_json = ?, updated_at = ? WHERE key = ?').run(
        serializeAuthSettingsForDb(merged),
        new Date().toISOString(),
        AUTH_SETTINGS_KEY,
      );
    }
    cachedDb = db;
    cachedAuthSettings = merged;
    return merged;
  } catch {
    cachedDb = db;
    cachedAuthSettings = defaults;
    return defaults;
  }
}

function sanitizeGroupMappings(
  raw: GroupRoleMapping[] | undefined,
  fallback: GroupRoleMapping[],
): GroupRoleMapping[] {
  if (raw === undefined) return fallback;
  return raw
    .map((m) => ({
      group: String(m.group ?? '').trim(),
      roleId: String(m.roleId ?? '').trim(),
    }))
    .filter((m) => m.group.length > 0 && m.roleId.length > 0)
    .slice(0, 50);
}

function hydrateEffectiveMappings(
  mappings: GroupRoleMapping[],
  adminGroup: string,
  moderatorGroup: string,
): GroupRoleMapping[] {
  if (mappings.length > 0) return mappings;
  const legacy: GroupRoleMapping[] = [];
  if (adminGroup.trim()) legacy.push({ group: adminGroup.trim(), roleId: 'ADMIN' });
  if (moderatorGroup.trim()) legacy.push({ group: moderatorGroup.trim(), roleId: 'MODERATOR' });
  return legacy;
}

export function updateStoredAuthSettings(patch: UpdateAuthSettingsPatch): StoredAuthSettings {
  const current = getStoredAuthSettings();

  const nextOidcSecret = patch.oidc?.clearClientSecret
    ? ''
    : patch.oidc?.clientSecret !== undefined && patch.oidc.clientSecret !== ''
      ? patch.oidc.clientSecret
      : current.oidc.clientSecret;

  const nextLdapPassword = patch.ldap?.clearBindPassword
    ? ''
    : patch.ldap?.bindPassword !== undefined && patch.ldap.bindPassword !== ''
      ? patch.ldap.bindPassword
      : current.ldap.bindPassword;

  const { clearClientSecret: _c1, ...oidcRest } = patch.oidc ?? {};
  const { clearBindPassword: _c2, ...ldapRest } = patch.ldap ?? {};

  const nextOidcMappings = sanitizeGroupMappings(
    oidcRest.groupRoleMappings,
    current.oidc.groupRoleMappings,
  );
  const nextLdapMappings = sanitizeGroupMappings(
    ldapRest.groupRoleMappings,
    current.ldap.groupRoleMappings,
  );

  const merged: StoredAuthSettings = {
    localLoginEnabled: patch.localLoginEnabled ?? current.localLoginEnabled,
    oidc: {
      ...current.oidc,
      ...oidcRest,
      groupRoleMappings: nextOidcMappings,
      // When explicit mappings are supplied, clear legacy fields unless explicitly passed
      ...(oidcRest.groupRoleMappings !== undefined && oidcRest.adminGroup === undefined
        ? { adminGroup: '' }
        : {}),
      ...(oidcRest.groupRoleMappings !== undefined && oidcRest.moderatorGroup === undefined
        ? { moderatorGroup: '' }
        : {}),
      clientSecret: nextOidcSecret,
    },
    ldap: {
      ...current.ldap,
      ...ldapRest,
      groupRoleMappings: nextLdapMappings,
      ...(ldapRest.groupRoleMappings !== undefined && ldapRest.adminGroup === undefined
        ? { adminGroup: '' }
        : {}),
      ...(ldapRest.groupRoleMappings !== undefined && ldapRest.moderatorGroup === undefined
        ? { moderatorGroup: '' }
        : {}),
      bindPassword: nextLdapPassword,
    },
  };

  // Safety guard: never allow disabling all authentication providers at once
  if (!merged.localLoginEnabled && !merged.oidc.enabled && !merged.ldap.enabled) {
    merged.localLoginEnabled = true;
  }

  const db = getDb();
  db.prepare('INSERT OR REPLACE INTO settings (key, value_json, updated_at) VALUES (?, ?, ?)').run(
    AUTH_SETTINGS_KEY,
    serializeAuthSettingsForDb(merged),
    new Date().toISOString(),
  );
  cachedDb = db;
  cachedAuthSettings = merged;
  return merged;
}

function maskSecret(secret: string): string {
  if (!secret) return '';
  if (secret.length <= 6) return '••••••';
  return `${secret.slice(0, 3)}${'•'.repeat(Math.min(14, secret.length - 6))}${secret.slice(-3)}`;
}

export function getOidcCallbackUrl(fallbackOrigin?: string): string {
  const jitsi = getStoredSettings();
  const base = (jitsi.appPublicUrl || fallbackOrigin || 'http://localhost:4000').replace(/\/+$/, '');
  return `${base}/api/auth/sso/callback`;
}

export function toPublicAuthSettingsDTO(
  s: StoredAuthSettings,
  fallbackOrigin?: string,
): AuthSettingsDTO {
  return {
    localLoginEnabled: s.localLoginEnabled,
    oidc: {
      enabled: s.oidc.enabled,
      displayName: s.oidc.displayName,
      issuerUrl: s.oidc.issuerUrl,
      clientId: s.oidc.clientId,
      clientSecretMasked: maskSecret(s.oidc.clientSecret),
      hasClientSecret: Boolean(s.oidc.clientSecret),
      scopes: s.oidc.scopes,
      usernameClaim: s.oidc.usernameClaim,
      nameClaim: s.oidc.nameClaim,
      groupsClaim: s.oidc.groupsClaim,
      groupRoleMappings: hydrateEffectiveMappings(
        s.oidc.groupRoleMappings,
        s.oidc.adminGroup,
        s.oidc.moderatorGroup,
      ),
      adminGroup: s.oidc.adminGroup,
      moderatorGroup: s.oidc.moderatorGroup,
      requiredGroup: s.oidc.requiredGroup,
      defaultRole: s.oidc.defaultRole,
      autoCreateUsers: s.oidc.autoCreateUsers,
      syncRoleOnLogin: s.oidc.syncRoleOnLogin,
      callbackUrl: getOidcCallbackUrl(fallbackOrigin),
    },
    ldap: {
      enabled: s.ldap.enabled,
      url: s.ldap.url,
      startTls: s.ldap.startTls,
      tlsRejectUnauthorized: s.ldap.tlsRejectUnauthorized,
      bindDn: s.ldap.bindDn,
      bindPasswordMasked: maskSecret(s.ldap.bindPassword),
      hasBindPassword: Boolean(s.ldap.bindPassword),
      baseDn: s.ldap.baseDn,
      userFilter: s.ldap.userFilter,
      directBindDnTemplate: s.ldap.directBindDnTemplate,
      usernameAttribute: s.ldap.usernameAttribute,
      displayNameAttribute: s.ldap.displayNameAttribute,
      emailAttribute: s.ldap.emailAttribute,
      groupAttribute: s.ldap.groupAttribute,
      groupSearchBaseDn: s.ldap.groupSearchBaseDn,
      groupSearchFilter: s.ldap.groupSearchFilter,
      groupRoleMappings: hydrateEffectiveMappings(
        s.ldap.groupRoleMappings,
        s.ldap.adminGroup,
        s.ldap.moderatorGroup,
      ),
      adminGroup: s.ldap.adminGroup,
      moderatorGroup: s.ldap.moderatorGroup,
      requiredGroup: s.ldap.requiredGroup,
      defaultRole: s.ldap.defaultRole,
      autoCreateUsers: s.ldap.autoCreateUsers,
      syncRoleOnLogin: s.ldap.syncRoleOnLogin,
      timeoutMs: s.ldap.timeoutMs,
    },
  };
}

export function toPublicAuthProvidersDTO(s: StoredAuthSettings): AuthProvidersPublicDTO {
  return {
    localEnabled: s.localLoginEnabled,
    ldapEnabled: Boolean(s.ldap.enabled && s.ldap.url.trim()),
    oidc: {
      enabled: Boolean(s.oidc.enabled && s.oidc.issuerUrl.trim() && s.oidc.clientId.trim()),
      displayName: s.oidc.displayName.trim() || 'Sign in with SSO',
    },
  };
}
