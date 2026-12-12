import { Client, type Entry } from 'ldapts';
import type { UserDTO, UserRole } from '@jitsideck/shared';
import type { StoredLdapSettings } from './auth-settings.service.js';
import {
  ExternalAuthError,
  resolveExternalUserRole,
  upsertExternalUser,
} from './auth.service.js';

/** RFC 4515 LDAP search filter value escaping to prevent LDAP injection. */
export function escapeLdapFilterValue(input: string): string {
  return input
    .replace(/\\/g, '\\5c')
    .replace(/\*/g, '\\2a')
    .replace(/\(/g, '\\28')
    .replace(/\)/g, '\\29')
    .replace(/\0/g, '\\00');
}

/** RFC 4514 LDAP Distinguished Name RDN value escaping. */
export function escapeLdapDnValue(input: string): string {
  let out = input
    .replace(/\\/g, '\\\\')
    .replace(/,/g, '\\,')
    .replace(/\+/g, '\\+')
    .replace(/"/g, '\\"')
    .replace(/</g, '\\<')
    .replace(/>/g, '\\>')
    .replace(/;/g, '\\;')
    .replace(/=/g, '\\=')
    .replace(/\0/g, '\\00');
  if (out.startsWith(' ') || out.startsWith('#')) {
    out = `\\${out}`;
  }
  if (out.endsWith(' ')) {
    out = `${out.slice(0, -1)}\\ `;
  }
  return out;
}

function getEntryAttrCaseInsensitive(entry: Entry, attrName: string): unknown {
  if (attrName in entry) return entry[attrName];
  const target = attrName.toLowerCase();
  for (const key of Object.keys(entry)) {
    if (key.toLowerCase() === target) {
      return entry[key];
    }
  }
  return undefined;
}

function pickFirstStringAttribute(entry: Entry, csvAttrList: string): string {
  const attrs = csvAttrList
    .split(/[\s,;]+/)
    .map((a) => a.trim())
    .filter(Boolean);
  for (const attr of attrs) {
    const val = getEntryAttrCaseInsensitive(entry, attr);
    if (typeof val === 'string' && val.trim()) return val.trim();
    if (Array.isArray(val)) {
      for (const item of val) {
        if (typeof item === 'string' && item.trim()) return item.trim();
      }
    }
  }
  return '';
}

function pickStringArrayAttribute(entry: Entry, attrName: string): string[] {
  if (!attrName.trim()) return [];
  const val = getEntryAttrCaseInsensitive(entry, attrName.trim());
  if (typeof val === 'string' && val.trim()) return [val.trim()];
  if (Array.isArray(val)) {
    return val
      .filter((v): v is string => typeof v === 'string' && v.trim().length > 0)
      .map((v) => v.trim());
  }
  return [];
}

function buildUserSearchFilter(template: string, username: string): string {
  const safe = escapeLdapFilterValue(username);
  const raw =
    template.trim() || '(|(uid={{username}})(sAMAccountName={{username}})(mail={{username}}))';
  return raw.replace(/\{\{username\}\}/gi, safe);
}

function buildDirectBindDn(template: string, username: string): string {
  const trimmed = template.trim();
  // UPN style like `{{username}}@corp.local` vs DN style `uid={{username}},ou=users,dc=corp,dc=local`
  const isDnStyle = trimmed.includes('=');
  const value = isDnStyle ? escapeLdapDnValue(username) : username.trim();
  return trimmed.replace(/\{\{username\}\}/gi, value);
}

function createLdapClient(settings: StoredLdapSettings): Client {
  const timeout = Math.max(1000, Math.min(30_000, Number(settings.timeoutMs) || 5000));
  const isLdaps = settings.url.trim().toLowerCase().startsWith('ldaps://');
  return new Client({
    url: settings.url.trim(),
    timeout,
    connectTimeout: timeout,
    ...(isLdaps
      ? {
          tlsOptions: {
            rejectUnauthorized: settings.tlsRejectUnauthorized,
          },
        }
      : {}),
  });
}

async function prepareConnection(client: Client, settings: StoredLdapSettings): Promise<void> {
  if (settings.startTls && settings.url.trim().toLowerCase().startsWith('ldap://')) {
    await client.startTLS({
      rejectUnauthorized: settings.tlsRejectUnauthorized,
    });
  }
}

async function fetchSecondaryGroups(
  client: Client,
  settings: StoredLdapSettings,
  userDn: string,
  username: string,
): Promise<string[]> {
  if (!settings.groupSearchBaseDn.trim()) return [];
  const rawFilter =
    settings.groupSearchFilter.trim() || '(|(member={{dn}})(memberUid={{username}}))';
  const filter = rawFilter
    .replace(/\{\{dn\}\}/gi, escapeLdapFilterValue(userDn))
    .replace(/\{\{username\}\}/gi, escapeLdapFilterValue(username));

  try {
    const res = await client.search(settings.groupSearchBaseDn.trim(), {
      scope: 'sub',
      filter,
      attributes: ['cn', 'dn'],
      sizeLimit: 200,
    });
    const out: string[] = [];
    for (const entry of res.searchEntries) {
      if (entry.dn) out.push(entry.dn);
      const cn = pickFirstStringAttribute(entry, 'cn');
      if (cn) out.push(cn);
    }
    return out;
  } catch {
    return [];
  }
}

export interface LdapVerifiedProfile {
  dn: string;
  login: string;
  displayName: string;
  email: string;
  groups: string[];
  resolvedRole: UserRole;
}

async function verifyLdapCredentialsInternal(
  username: string,
  password: string,
  settings: StoredLdapSettings,
): Promise<LdapVerifiedProfile> {
  if (!settings.url.trim()) {
    throw new ExternalAuthError('LDAP URL is not configured', 400);
  }
  // Never allow empty password (would trigger LDAP anonymous bind!)
  if (!username.trim() || !password) {
    throw new ExternalAuthError('Invalid username or password', 401);
  }

  const client = createLdapClient(settings);
  try {
    await prepareConnection(client, settings);

    const requestedAttrs = Array.from(
      new Set(
        [
          ...settings.usernameAttribute.split(/[\s,;]+/),
          ...settings.displayNameAttribute.split(/[\s,;]+/),
          ...settings.emailAttribute.split(/[\s,;]+/),
          settings.groupAttribute,
          'cn',
          'uid',
          'sAMAccountName',
          'mail',
          'displayName',
          'entryUUID',
        ]
          .map((s) => s.trim())
          .filter(Boolean),
      ),
    );

    let entry: Entry | undefined;
    let userDn = '';

    const useDirectBind = !settings.bindDn.trim() && Boolean(settings.directBindDnTemplate.trim());

    if (useDirectBind) {
      userDn = buildDirectBindDn(settings.directBindDnTemplate, username);
      try {
        await client.bind(userDn, password);
      } catch {
        throw new ExternalAuthError('Invalid username or password', 401);
      }

      if (settings.baseDn.trim()) {
        try {
          const searchRes = await client.search(settings.baseDn.trim(), {
            scope: 'sub',
            filter: buildUserSearchFilter(settings.userFilter, username),
            attributes: requestedAttrs,
            sizeLimit: 2,
          });
          entry = searchRes.searchEntries[0];
          if (entry?.dn) userDn = entry.dn;
        } catch {
          // Direct bind already succeeded; proceed with minimal attributes
        }
      }
    } else {
      if (!settings.baseDn.trim()) {
        throw new ExternalAuthError('LDAP Base DN is not configured', 400);
      }
      if (settings.bindDn.trim()) {
        try {
          await client.bind(settings.bindDn.trim(), settings.bindPassword);
        } catch (err) {
          throw new ExternalAuthError(
            `LDAP service account bind failed: ${err instanceof Error ? err.message : 'Bind failed'}`,
            502,
          );
        }
      }

      const filter = buildUserSearchFilter(settings.userFilter, username);
      const searchRes = await client.search(settings.baseDn.trim(), {
        scope: 'sub',
        filter,
        attributes: requestedAttrs,
        sizeLimit: 2,
      });

      entry = searchRes.searchEntries[0];
      if (!entry || !entry.dn) {
        throw new ExternalAuthError('Invalid username or password', 401);
      }
      userDn = entry.dn;

      // Verify user's password by re-binding as the user's DN
      const userClient = createLdapClient(settings);
      try {
        await prepareConnection(userClient, settings);
        await userClient.bind(userDn, password);
      } catch {
        throw new ExternalAuthError('Invalid username or password', 401);
      } finally {
        await userClient.unbind().catch(() => {});
      }
    }

    const groupsSet = new Set<string>();
    if (entry) {
      for (const g of pickStringArrayAttribute(entry, settings.groupAttribute)) {
        groupsSet.add(g);
      }
    }
    for (const g of await fetchSecondaryGroups(client, settings, userDn, username)) {
      groupsSet.add(g);
    }
    const groups = Array.from(groupsSet);

    const resolvedRole = resolveExternalUserRole(groups, {
      groupRoleMappings: settings.groupRoleMappings,
      adminGroup: settings.adminGroup,
      moderatorGroup: settings.moderatorGroup,
      requiredGroup: settings.requiredGroup,
      defaultRole: settings.defaultRole,
    });

    const loginAttr = entry ? pickFirstStringAttribute(entry, settings.usernameAttribute) : '';
    const emailAttr = entry ? pickFirstStringAttribute(entry, settings.emailAttribute) : '';
    const displayName =
      (entry ? pickFirstStringAttribute(entry, settings.displayNameAttribute) : '') ||
      loginAttr ||
      username.trim();
    const login = (loginAttr || emailAttr || username.trim()).toLowerCase();

    return {
      dn: userDn,
      login,
      displayName,
      email: emailAttr || login,
      groups,
      resolvedRole,
    };
  } finally {
    await client.unbind().catch(() => {});
  }
}

export async function authenticateWithLdap(
  username: string,
  password: string,
  settings: StoredLdapSettings,
): Promise<UserDTO> {
  const profile = await verifyLdapCredentialsInternal(username, password, settings);
  return upsertExternalUser({
    authSource: 'LDAP',
    externalId: profile.dn,
    login: profile.login,
    displayName: profile.displayName,
    role: profile.resolvedRole,
    autoCreateUsers: settings.autoCreateUsers,
    syncRoleOnLogin: settings.syncRoleOnLogin,
  });
}

export interface LdapTestResult {
  ok: boolean;
  latencyMs: number;
  message: string;
  bindChecked: boolean;
  baseDnAccessible?: boolean;
  sampleEntriesFound?: number;
  userTest?: {
    dn: string;
    login: string;
    displayName: string;
    groups: string[];
    resolvedRole: UserRole;
  };
}

export async function testLdapConnection(
  settings: StoredLdapSettings,
  testUser?: { username?: string; password?: string },
): Promise<LdapTestResult> {
  const started = Date.now();
  if (!settings.url.trim()) {
    return {
      ok: false,
      latencyMs: Date.now() - started,
      message: 'Enter an LDAP server URL (e.g. ldap://dc.corp.local:389 or ldaps://...)',
      bindChecked: false,
    };
  }

  // If test user credentials are provided, run the full user auth flow without writing to DB
  if (testUser?.username?.trim() && testUser?.password) {
    try {
      const profile = await verifyLdapCredentialsInternal(
        testUser.username.trim(),
        testUser.password,
        settings,
      );
      return {
        ok: true,
        latencyMs: Date.now() - started,
        message: `Login verified: ${profile.displayName} (${profile.resolvedRole})`,
        bindChecked: true,
        baseDnAccessible: true,
        userTest: {
          dn: profile.dn,
          login: profile.login,
          displayName: profile.displayName,
          groups: profile.groups,
          resolvedRole: profile.resolvedRole,
        },
      };
    } catch (err) {
      return {
        ok: false,
        latencyMs: Date.now() - started,
        message: err instanceof Error ? err.message : 'LDAP login test failed',
        bindChecked: false,
      };
    }
  }

  // Otherwise test server connectivity, TLS, service bind & baseDn / RootDSE search
  const client = createLdapClient(settings);
  try {
    await prepareConnection(client, settings);
    let bindChecked = false;
    if (settings.bindDn.trim()) {
      await client.bind(settings.bindDn.trim(), settings.bindPassword);
      bindChecked = true;
    }

    let baseDnAccessible: boolean | undefined;
    let sampleEntriesFound: number | undefined;
    if (settings.baseDn.trim()) {
      const res = await client.search(settings.baseDn.trim(), {
        scope: 'sub',
        filter: '(objectClass=*)',
        attributes: ['dn'],
        sizeLimit: 5,
      });
      baseDnAccessible = true;
      sampleEntriesFound = res.searchEntries.length;
    } else {
      // Force real TCP/TLS + LDAP v3 round-trip via RootDSE when bindDn/baseDn are empty
      const rootRes = await client.search('', {
        scope: 'base',
        filter: '(objectClass=*)',
        attributes: ['namingContexts', 'supportedLDAPVersion'],
      });
      sampleEntriesFound = rootRes.searchEntries.length;
    }

    return {
      ok: true,
      latencyMs: Date.now() - started,
      message: bindChecked
        ? `Connection and Bind succeeded${sampleEntriesFound !== undefined ? ` (entries found in Base DN: >=${sampleEntriesFound})` : ''}`
        : 'LDAP server connection verified (RootDSE)',
      bindChecked,
      baseDnAccessible,
      sampleEntriesFound,
    };
  } catch (err) {
    return {
      ok: false,
      latencyMs: Date.now() - started,
      message: err instanceof Error ? err.message : 'Failed to connect to LDAP server',
      bindChecked: false,
    };
  } finally {
    await client.unbind().catch(() => {});
  }
}
