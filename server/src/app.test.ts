import { describe, it, before, after } from 'node:test';
import assert from 'node:assert/strict';
import crypto from 'node:crypto';
import http from 'node:http';
import net from 'node:net';
import type { AddressInfo } from 'node:net';
import { exportJWK, generateKeyPair, jwtVerify, SignJWT } from 'jose';
import type { FastifyInstance } from 'fastify';
import { buildApp } from './app.js';
import { getDb, initSchema, resetDbInstanceForTests } from './db/client.js';
import { DatabaseSync } from 'node:sqlite';
import { clearAuthSettingsCache } from './services/auth-settings.service.js';
import { consumeWsTicket, resolveExternalUserRole } from './services/auth.service.js';
import { isEncryptedSecret } from './services/crypto.service.js';
import { clearDirectCallsForTests } from './services/direct-calls.service.js';
import { clearSettingsCache, getStoredSettings } from './services/jitsi-jwt.service.js';
import {
  clearModulesHealthCache,
  parsePrometheusMetrics,
} from './services/jitsi-modules.service.js';
import { escapeLdapDnValue, escapeLdapFilterValue } from './services/ldap.service.js';
import { clearOidcDiscoveryCache } from './services/oidc.service.js';
import { realtimeHub, type RealtimeSocket } from './services/realtime.service.js';
import { clearRolesCache } from './services/roles.service.js';
import { clearRoomDefaultsCache } from './services/room-defaults.service.js';
import { purgeExpiredTemporaryRooms } from './services/room-cleanup.service.js';
import { clearWebPushCache } from './services/web-push.service.js';

describe('JitsiDeck Backend API', () => {
  let app: FastifyInstance;
  let adminToken = '';
  let memberToken = '';
  let createdRoomId = '';
  let guestInviteCode = '';
  let createdScheduleId = '';

  before(async () => {
    resetDbInstanceForTests();
    clearSettingsCache();
    clearModulesHealthCache();
    clearAuthSettingsCache();
    clearOidcDiscoveryCache();
    clearRolesCache();
    clearRoomDefaultsCache();
    clearDirectCallsForTests();
    clearWebPushCache();
    realtimeHub.resetForTests();
    app = await buildApp({ dbPath: ':memory:', logger: false, serveClient: false });
    await app.ready();
  });

  after(async () => {
    await app.close();
    resetDbInstanceForTests();
    clearSettingsCache();
    clearModulesHealthCache();
    clearAuthSettingsCache();
    clearOidcDiscoveryCache();
    clearRolesCache();
    clearRoomDefaultsCache();
    clearDirectCallsForTests();
    clearWebPushCache();
    realtimeHub.resetForTests();
  });

  it('responds to /api/health', async () => {
    const res = await app.inject({ method: 'GET', url: '/api/health' });
    assert.equal(res.statusCode, 200);
    const body = res.json();
    assert.equal(body.status, 'ok');
  });

  it('authenticates seeded admin & member users and enforces RBAC', async () => {
    const loginRes = await app.inject({
      method: 'POST',
      url: '/api/auth/login',
      payload: { email: 'admin@jitsideck.local', password: 'admin12345' },
    });
    assert.equal(loginRes.statusCode, 200);
    const adminBody = loginRes.json();
    assert.equal(adminBody.user.role, 'ADMIN');
    adminToken = adminBody.token;

    const memberRes = await app.inject({
      method: 'POST',
      url: '/api/auth/login',
      payload: { email: 'user@jitsideck.local', password: 'user12345' },
    });
    assert.equal(memberRes.statusCode, 200);
    memberToken = memberRes.json().token;

    // Member cannot create users
    const forbiddenRes = await app.inject({
      method: 'POST',
      url: '/api/users',
      headers: { authorization: `Bearer ${memberToken}` },
      payload: { email: 'x@test.local', name: 'X', password: 'password123', role: 'MEMBER' },
    });
    assert.equal(forbiddenRes.statusCode, 403);
  });

  it('creates a room, mints valid Prosody HS256 JWT, and redeems public guest invite', async () => {
    const presetsRes = await app.inject({
      method: 'GET',
      url: '/api/presets',
      headers: { authorization: `Bearer ${adminToken}` },
    });
    assert.equal(presetsRes.statusCode, 200);
    const presets = presetsRes.json().presets;
    assert.ok(presets.length >= 5);

    const createRes = await app.inject({
      method: 'POST',
      url: '/api/rooms',
      headers: { authorization: `Bearer ${adminToken}` },
      payload: {
        name: 'Board Strategy Call',
        roomType: 'TEMPORARY',
        presetId: presets[0].id,
        lobbyEnabled: true,
        password: 'secret',
      },
    });
    assert.equal(createRes.statusCode, 201);
    const room = createRes.json().room;
    createdRoomId = room.id;
    assert.equal(room.lobbyEnabled, true);

    // Mint moderator JWT for admin
    const joinRes = await app.inject({
      method: 'POST',
      url: `/api/rooms/${room.slug}/join-token`,
      headers: { authorization: `Bearer ${adminToken}` },
      payload: {},
    });
    assert.equal(joinRes.statusCode, 200);
    const joinData = joinRes.json();
    assert.equal(joinData.isModerator, true);
    assert.ok(joinData.jwt);

    // Cryptographically verify Prosody JWT signature & claims
    const settings = getStoredSettings();
    const verified = await jwtVerify(
      joinData.jwt,
      new TextEncoder().encode(settings.jwtAppSecret),
      { audience: 'jitsi', issuer: settings.jwtAppId },
    );
    assert.equal(verified.payload.room, room.slug);
    assert.equal(verified.payload.moderator, true);

    // Create a guest invite & redeem it without auth
    const invRes = await app.inject({
      method: 'POST',
      url: `/api/rooms/${createdRoomId}/invites`,
      headers: { authorization: `Bearer ${adminToken}` },
      payload: { role: 'GUEST', label: 'External speaker', maxUses: 2 },
    });
    assert.equal(invRes.statusCode, 201);
    guestInviteCode = invRes.json().invite.code;

    // Wrong password should fail
    const badPw = await app.inject({
      method: 'POST',
      url: `/api/invites/public/${guestInviteCode}/join`,
      payload: { displayName: 'Guest Alex', password: 'wrong' },
    });
    assert.equal(badPw.statusCode, 403);

    // Correct password mints guest non-moderator JWT
    const okGuest = await app.inject({
      method: 'POST',
      url: `/api/invites/public/${guestInviteCode}/join`,
      payload: { displayName: 'Guest Alex', password: 'secret' },
    });
    assert.equal(okGuest.statusCode, 200);
    assert.equal(okGuest.json().isModerator, false);
    assert.ok(okGuest.json().jwt);
  });

  it('processes Prosody webhooks with secret verification and removes /api/sessions history endpoint', async () => {
    const settings = getStoredSettings();

    // Reject unauthenticated webhook
    const unauth = await app.inject({
      method: 'POST',
      url: '/api/webhooks/prosody',
      payload: { eventType: 'participant.joined', roomSlug: 'daily-standup', displayName: 'Test' },
    });
    assert.equal(unauth.statusCode, 401);

    // Accept authenticated Prosody webhook
    const okProsody = await app.inject({
      method: 'POST',
      url: '/api/webhooks/prosody',
      headers: { 'x-jitsideck-secret': settings.webhookSecret },
      payload: {
        eventType: 'participant.joined',
        roomSlug: 'daily-standup',
        displayName: 'Guest Test',
      },
    });
    assert.equal(okProsody.statusCode, 200);

    // History listing endpoint removed
    const sessionsRes = await app.inject({
      method: 'GET',
      url: '/api/sessions',
      headers: { authorization: `Bearer ${adminToken}` },
    });
    assert.equal(sessionsRes.statusCode, 404);
  });

  it('auto-expires and purges temporary rooms after last participant leaves', async () => {
    const startRes = await app.inject({
      method: 'POST',
      url: '/api/sessions/start',
      headers: { authorization: `Bearer ${adminToken}` },
      payload: { roomId: createdRoomId, source: 'PANEL' },
    });
    assert.equal(startRes.statusCode, 201);
    const sessionId = startRes.json().session.id;

    // End session -> sets expires_at grace window on temporary room
    const endRes = await app.inject({
      method: 'POST',
      url: `/api/sessions/${sessionId}/end`,
      headers: { authorization: `Bearer ${adminToken}` },
      payload: {},
    });
    assert.equal(endRes.statusCode, 200);

    // Simulate grace period elapsed
    getDb()
      .prepare('UPDATE rooms SET expires_at = ? WHERE id = ?')
      .run(new Date(Date.now() - 1000).toISOString(), createdRoomId);

    const purged = purgeExpiredTemporaryRooms();
    assert.equal(purged, 1);

    const getRes = await app.inject({
      method: 'GET',
      url: `/api/rooms/${createdRoomId}`,
      headers: { authorization: `Bearer ${adminToken}` },
    });
    assert.equal(getRes.statusCode, 404);
  });

  it('supports direct public room join without auth and applies full Jitsi room settings', async () => {
    const createRes = await app.inject({
      method: 'POST',
      url: '/api/rooms',
      headers: { authorization: `Bearer ${adminToken}` },
      payload: {
        name: 'Public Open Room',
        slug: 'open-direct-test',
        roomType: 'PERMANENT',
        allowPublicJoin: false,
        password: 'join-secret',
        configOverride: {
          resolution: 1080,
          maxFps: 60,
          videoCodec: 'H264',
          stereoAudio: true,
          channelLastN: 4,
          startAudioMuted: 5,
          disablePrivateChat: true,
          hideConferenceTimer: true,
          toolbarAlwaysVisible: true,
          themeBackground: '#101828',
          themeSurface: '#1d2939',
          themeAccent: '#7c3aed',
          themeText: '#f8fafc',
          showBrandLogo: true,
        },
      },
    });
    assert.equal(createRes.statusCode, 201);
    const roomId = createRes.json().room.id;

    // Blocked while allowPublicJoin = false
    const blockedRes = await app.inject({
      method: 'GET',
      url: '/api/rooms/public/open-direct-test',
    });
    assert.equal(blockedRes.statusCode, 403);
    assert.equal(blockedRes.json().requiresAuth, true);

    // Enable allowPublicJoin
    const patchRes = await app.inject({
      method: 'PATCH',
      url: `/api/rooms/${roomId}`,
      headers: { authorization: `Bearer ${adminToken}` },
      payload: { allowPublicJoin: true },
    });
    assert.equal(patchRes.statusCode, 200);
    assert.equal(patchRes.json().room.allowPublicJoin, true);

    // Public metadata now accessible without auth
    const pubInfo = await app.inject({
      method: 'GET',
      url: '/api/rooms/public/open-direct-test',
    });
    assert.equal(pubInfo.statusCode, 200);
    assert.equal(pubInfo.json().room.requiresPassword, true);

    // Wrong password rejected
    const badPw = await app.inject({
      method: 'POST',
      url: '/api/rooms/public/open-direct-test/join',
      payload: { displayName: 'Guest Alex', password: 'wrong' },
    });
    assert.equal(badPw.statusCode, 403);

    // Correct password succeeds -> Guest JWT + full Jitsi configOverwrite
    const okJoin = await app.inject({
      method: 'POST',
      url: '/api/rooms/public/open-direct-test/join',
      payload: { displayName: 'Guest Alex', password: 'join-secret' },
    });
    assert.equal(okJoin.statusCode, 200);
    const joinBody = okJoin.json();
    assert.equal(joinBody.isModerator, false);
    assert.equal(joinBody.room.password, null);
    assert.ok(typeof joinBody.jwt === 'string' && joinBody.jwt.length > 20);
    assert.equal(joinBody.configOverwrite.resolution, 1080);
    assert.equal(joinBody.configOverwrite.constraints.video.frameRate.max, 60);
    assert.equal(joinBody.configOverwrite.videoQuality.codecPreferenceOrder[0], 'H264');
    assert.equal(joinBody.configOverwrite.audioQuality.stereo, true);
    assert.equal(joinBody.configOverwrite.channelLastN, 4);
    assert.equal(joinBody.configOverwrite.startAudioMuted, 5);
    assert.equal(joinBody.configOverwrite.remoteVideoMenu.disablePrivateChat, true);
    assert.equal(joinBody.configOverwrite.hideConferenceTimer, true);
    assert.equal(joinBody.interfaceConfigOverwrite.TOOLBAR_ALWAYS_VISIBLE, true);
    assert.equal(joinBody.interfaceConfigOverwrite.DEFAULT_BACKGROUND, '#101828');

    // Verify dynamic Jitsi branding endpoint returns per-room theme + background image
    const brandingRes = await app.inject({
      method: 'GET',
      url: '/api/branding?conferenceFqn=open-direct-test',
    });
    assert.equal(brandingRes.statusCode, 200);
    const branding = brandingRes.json();
    assert.equal(branding.backgroundColor, '#101828');
    assert.match(branding.backgroundImageUrl, /\/brand-bg\.svg$/);
    assert.match(branding.logoImageUrl, /\/brand-logo\.svg(\?v=\d+)?$/);
    assert.equal(branding.customTheme.palette.action01, '#7c3aed');
    assert.equal(branding.customTheme.palette.ui01, '#1d2939');

    // Verify custom room background image upload & serving
    const tinyPng =
      'data:image/png;base64,iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAQAAAC1HAwCAAAAC0lEQVR42mNk+A8AAQUBAScY42YAAAAASUVORK5CYII=';
    const upRes = await app.inject({
      method: 'POST',
      url: '/api/branding/upload',
      headers: { authorization: `Bearer ${adminToken}` },
      payload: { filename: 'bg.png', dataUrl: tinyPng },
    });
    assert.equal(upRes.statusCode, 201);
    const assetUrl = upRes.json().url;
    assert.match(assetUrl, /^\/api\/branding\/assets\/bg_[a-zA-Z0-9_-]+\.png$/);

    const assetGet = await app.inject({ method: 'GET', url: assetUrl });
    assert.equal(assetGet.statusCode, 200);
    assert.equal(assetGet.headers['content-type'], 'image/png');
  });

  it('changes password via /api/auth/change-password and /api/users/:id and authenticates with new password', async () => {
    // Reject wrong current password
    const wrongCur = await app.inject({
      method: 'POST',
      url: '/api/auth/change-password',
      headers: { authorization: `Bearer ${memberToken}` },
      payload: { currentPassword: 'wrong-password', newPassword: 'newMemberPw1!' },
    });
    assert.equal(wrongCur.statusCode, 400);

    // Reject identical new password
    const samePw = await app.inject({
      method: 'POST',
      url: '/api/auth/change-password',
      headers: { authorization: `Bearer ${memberToken}` },
      payload: { currentPassword: 'user12345', newPassword: 'user12345' },
    });
    assert.equal(samePw.statusCode, 400);

    // Change password cleanly -> revokes old token and returns a fresh token
    const okChange = await app.inject({
      method: 'POST',
      url: '/api/auth/change-password',
      headers: { authorization: `Bearer ${memberToken}` },
      payload: { currentPassword: 'user12345', newPassword: 'newMemberPw1!' },
    });
    assert.equal(okChange.statusCode, 200);
    const freshMemberToken = okChange.json().token as string;
    assert.ok(freshMemberToken && freshMemberToken !== memberToken);

    // Old token must be revoked immediately!
    const oldMe = await app.inject({
      method: 'GET',
      url: '/api/auth/me',
      headers: { authorization: `Bearer ${memberToken}` },
    });
    assert.equal(oldMe.statusCode, 401);

    // Fresh token works immediately and update memberToken for subsequent tests
    const freshMe = await app.inject({
      method: 'GET',
      url: '/api/auth/me',
      headers: { authorization: `Bearer ${freshMemberToken}` },
    });
    assert.equal(freshMe.statusCode, 200);
    memberToken = freshMemberToken;

    // Old password must fail, new password must succeed
    const oldLogin = await app.inject({
      method: 'POST',
      url: '/api/auth/login',
      payload: { email: 'user@jitsideck.local', password: 'user12345' },
    });
    assert.equal(oldLogin.statusCode, 401);

    const newLogin = await app.inject({
      method: 'POST',
      url: '/api/auth/login',
      payload: { email: 'user@jitsideck.local', password: 'newMemberPw1!' },
    });
    assert.equal(newLogin.statusCode, 200);
    const memberId = newLogin.json().user.id;

    // Admin PATCH password reset
    const patchRes = await app.inject({
      method: 'PATCH',
      url: `/api/users/${memberId}`,
      headers: { authorization: `Bearer ${adminToken}` },
      payload: { password: 'adminResetPw9!' },
    });
    assert.equal(patchRes.statusCode, 200);

    const prevLogin = await app.inject({
      method: 'POST',
      url: '/api/auth/login',
      payload: { email: 'user@jitsideck.local', password: 'newMemberPw1!' },
    });
    assert.equal(prevLogin.statusCode, 401);

    const patchedLogin = await app.inject({
      method: 'POST',
      url: '/api/auth/login',
      payload: { email: 'user@jitsideck.local', password: 'adminResetPw9!' },
    });
    assert.equal(patchedLogin.statusCode, 200);
    // Token issued before admin password reset must be revoked
    const revokedAfterAdminReset = await app.inject({
      method: 'GET',
      url: '/api/auth/me',
      headers: { authorization: `Bearer ${memberToken}` },
    });
    assert.equal(revokedAfterAdminReset.statusCode, 401);
    memberToken = patchedLogin.json().token;
  });

  it('removes notes endpoint and supports full OIDC SSO (PKCE + JWKS) and LDAP helpers', async () => {
    // 1. Notes endpoint is removed
    const notesRes = await app.inject({
      method: 'PATCH',
      url: '/api/rooms/open-direct-test/notes',
      headers: { authorization: `Bearer ${adminToken}` },
      payload: { notes: 'should not exist' },
    });
    assert.equal(notesRes.statusCode, 404);

    // 2. LDAP injection escaping & AD DN group-to-role resolution
    assert.equal(escapeLdapFilterValue('a*(b)\\c'), 'a\\2a\\28b\\29\\5cc');
    assert.equal(escapeLdapDnValue('Doe, John+1'), 'Doe\\, John\\+1');
    assert.equal(
      resolveExternalUserRole(['CN=Jitsi-Admins,OU=Groups,DC=corp,DC=local'], {
        adminGroup: 'jitsi-admins',
        moderatorGroup: 'jitsi-mods',
        requiredGroup: 'jitsi-users',
        defaultRole: 'MEMBER',
      }),
      'ADMIN',
    );
    assert.equal(
      resolveExternalUserRole(['CN=Jitsi-Mods,OU=Groups,DC=corp,DC=local'], {
        adminGroup: 'jitsi-admins',
        moderatorGroup: 'jitsi-mods',
        requiredGroup: 'jitsi-users',
        defaultRole: 'MEMBER',
      }),
      'MODERATOR',
    );
    assert.throws(
      () =>
        resolveExternalUserRole(['CN=Other,DC=corp,DC=local'], {
          adminGroup: 'jitsi-admins',
          moderatorGroup: 'jitsi-mods',
          requiredGroup: 'jitsi-users',
          defaultRole: 'MEMBER',
        }),
      /required group/,
    );

    // 3. Spin up ephemeral mock OIDC IdP with real RS256 JWKS + PKCE S256 verification
    const { publicKey, privateKey } = await generateKeyPair('RS256');
    const pubJwk = await exportJWK(publicKey);
    pubJwk.kid = 'mock-oidc-key-1';
    pubJwk.alg = 'RS256';
    pubJwk.use = 'sig';

    let lastExpectedChallenge = '';
    let lastNonce = '';
    let issuer = '';

    const mockIdp = http.createServer(async (req, res) => {
      const url = new URL(req.url || '/', issuer);
      if (url.pathname === '/.well-known/openid-configuration') {
        res.writeHead(200, { 'Content-Type': 'application/json' });
        res.end(
          JSON.stringify({
            issuer,
            authorization_endpoint: `${issuer}/authorize`,
            token_endpoint: `${issuer}/token`,
            userinfo_endpoint: `${issuer}/userinfo`,
            jwks_uri: `${issuer}/jwks`,
          }),
        );
        return;
      }
      if (url.pathname === '/jwks') {
        res.writeHead(200, { 'Content-Type': 'application/json' });
        res.end(JSON.stringify({ keys: [pubJwk] }));
        return;
      }
      if (url.pathname === '/token' && req.method === 'POST') {
        const chunks: Buffer[] = [];
        for await (const ch of req) chunks.push(ch as Buffer);
        const params = new URLSearchParams(Buffer.concat(chunks).toString('utf8'));
        assert.equal(params.get('code'), 'mock-auth-code-123');
        assert.equal(params.get('client_id'), 'jitsideck-sso');
        assert.equal(params.get('client_secret'), 'super-sso-secret');
        const verifier = params.get('code_verifier') || '';
        const computedChallenge = crypto
          .createHash('sha256')
          .update(verifier)
          .digest('base64')
          .replace(/\+/g, '-')
          .replace(/\//g, '_')
          .replace(/=+$/, '');
        assert.equal(computedChallenge, lastExpectedChallenge);

        const idToken = await new SignJWT({
          sub: 'oidc-sub-alice-42',
          preferred_username: 'alice.sso',
          name: 'Alice SSO',
          nonce: lastNonce,
          realm_access: { roles: ['jitsi-mods'] },
        })
          .setProtectedHeader({ alg: 'RS256', kid: 'mock-oidc-key-1', typ: 'JWT' })
          .setIssuer(issuer)
          .setAudience('jitsideck-sso')
          .setIssuedAt()
          .setExpirationTime('5m')
          .sign(privateKey);

        res.writeHead(200, { 'Content-Type': 'application/json' });
        res.end(JSON.stringify({ id_token: idToken, access_token: 'mock-access-token' }));
        return;
      }
      if (url.pathname === '/userinfo') {
        res.writeHead(200, { 'Content-Type': 'application/json' });
        res.end(JSON.stringify({ sub: 'oidc-sub-alice-42', email: 'alice@corp.local' }));
        return;
      }
      res.writeHead(404);
      res.end();
    });

    await new Promise<void>((resolve) => mockIdp.listen(0, '127.0.0.1', resolve));
    const port = (mockIdp.address() as AddressInfo).port;
    issuer = `http://127.0.0.1:${port}`;

    try {
      // Configure OIDC via Admin API
      const saveAuth = await app.inject({
        method: 'PATCH',
        url: '/api/settings/auth',
        headers: { authorization: `Bearer ${adminToken}` },
        payload: {
          oidc: {
            enabled: true,
            displayName: 'Corporate SSO',
            issuerUrl: issuer,
            clientId: 'jitsideck-sso',
            clientSecret: 'super-sso-secret',
            groupsClaim: 'realm_access.roles',
            moderatorGroup: 'jitsi-mods',
            defaultRole: 'MEMBER',
          },
        },
      });
      assert.equal(saveAuth.statusCode, 200);
      assert.equal(saveAuth.json().auth.oidc.hasClientSecret, true);
      assert.notEqual(saveAuth.json().auth.oidc.clientSecretMasked, 'super-sso-secret');

      // Public providers endpoint exposes SSO button metadata only
      const provRes = await app.inject({ method: 'GET', url: '/api/auth/providers' });
      assert.equal(provRes.statusCode, 200);
      assert.equal(provRes.json().oidc.enabled, true);
      assert.equal(provRes.json().oidc.displayName, 'Corporate SSO');

      // Test OIDC Discovery + JWKS endpoint
      const testOidc = await app.inject({
        method: 'POST',
        url: '/api/settings/auth/test-oidc',
        headers: { authorization: `Bearer ${adminToken}` },
        payload: {},
      });
      assert.equal(testOidc.statusCode, 200);
      assert.equal(testOidc.json().ok, true);
      assert.equal(testOidc.json().jwksKeysCount, 1);

      // Step 1: /api/auth/sso/login -> redirect to IdP with PKCE
      const loginStart = await app.inject({
        method: 'GET',
        url: '/api/auth/sso/login?redirect=/meeting/open-direct-test',
      });
      assert.equal(loginStart.statusCode, 302);
      const authUrl = new URL(String(loginStart.headers.location));
      assert.equal(authUrl.origin, issuer);
      const state = authUrl.searchParams.get('state')!;
      lastNonce = authUrl.searchParams.get('nonce')!;
      lastExpectedChallenge = authUrl.searchParams.get('code_challenge')!;
      assert.ok(state && lastNonce && lastExpectedChallenge);

      // Step 2: /api/auth/sso/callback -> verifies JWT + provisions user -> redirects with one-time sso_code
      const cbRes = await app.inject({
        method: 'GET',
        url: `/api/auth/sso/callback?code=mock-auth-code-123&state=${encodeURIComponent(state)}`,
      });
      assert.equal(cbRes.statusCode, 302);
      const cbLoc = new URL(String(cbRes.headers.location), 'http://localhost');
      assert.equal(cbLoc.pathname, '/login');
      assert.equal(cbLoc.searchParams.get('redirect'), '/meeting/open-direct-test');
      const ssoCode = cbLoc.searchParams.get('sso_code')!;
      assert.ok(ssoCode.length > 15);

      // Step 3: /api/auth/sso/exchange -> mints panel JWT
      const exRes = await app.inject({
        method: 'POST',
        url: '/api/auth/sso/exchange',
        payload: { code: ssoCode },
      });
      assert.equal(exRes.statusCode, 200);
      const exBody = exRes.json();
      assert.equal(exBody.user.email, 'alice.sso');
      assert.equal(exBody.user.name, 'Alice SSO');
      assert.equal(exBody.user.role, 'MODERATOR');
      assert.equal(exBody.user.authSource, 'OIDC');
      assert.ok(exBody.token);

      // Re-using one-time code must fail
      const replayRes = await app.inject({
        method: 'POST',
        url: '/api/auth/sso/exchange',
        payload: { code: ssoCode },
      });
      assert.equal(replayRes.statusCode, 401);

      // External OIDC user cannot change password locally
      const blockPw = await app.inject({
        method: 'POST',
        url: '/api/auth/change-password',
        headers: { authorization: `Bearer ${exBody.token}` },
        payload: { currentPassword: 'anypassword', newPassword: 'newpassword123' },
      });
      assert.equal(blockPw.statusCode, 400);

      // Test LDAP error handling with invalid host returns clean structured result
      const ldapFail = await app.inject({
        method: 'POST',
        url: '/api/settings/auth/test-ldap',
        headers: { authorization: `Bearer ${adminToken}` },
        payload: {
          ldap: { url: 'ldap://127.0.0.1:1', timeoutMs: 1000 },
        },
      });
      assert.equal(ldapFail.statusCode, 200);
      assert.equal(ldapFail.json().ok, false);
    } finally {
      await new Promise<void>((resolve) => mockIdp.close(() => resolve()));
    }
  });

  it('supports user profile update, full Roles CRUD with live RBAC, and safe legacy DB migration', async () => {
    // 1. Update own profile (name + avatarUrl)
    const profRes = await app.inject({
      method: 'PATCH',
      url: '/api/auth/profile',
      headers: { authorization: `Bearer ${memberToken}` },
      payload: {
        name: 'Daniel Updated',
        avatarUrl: 'https://example.com/avatar.png',
      },
    });
    assert.equal(profRes.statusCode, 200);
    assert.equal(profRes.json().user.name, 'Daniel Updated');
    assert.equal(profRes.json().user.avatarUrl, 'https://example.com/avatar.png');
    assert.ok(profRes.json().token);

    // 2. List built-in system roles
    const listRoles = await app.inject({
      method: 'GET',
      url: '/api/roles',
      headers: { authorization: `Bearer ${adminToken}` },
    });
    assert.equal(listRoles.statusCode, 200);
    const rolesArr = listRoles.json().roles;
    assert.ok(rolesArr.some((r: { id: string }) => r.id === 'ADMIN'));
    assert.ok(rolesArr.some((r: { id: string }) => r.id === 'MODERATOR'));
    assert.ok(rolesArr.some((r: { id: string }) => r.id === 'MEMBER'));

    // 3. Create a custom role SPEAKER with room-creation & moderation permissions
    const createRoleRes = await app.inject({
      method: 'POST',
      url: '/api/roles',
      headers: { authorization: `Bearer ${adminToken}` },
      payload: {
        id: 'SPEAKER',
        name: 'Speaker',
        description: 'Can create rooms and host webinars',
        color: 'emerald',
        permissions: {
          canCreateRooms: true,
          canModerateRooms: true,
          canCreateModeratorInvites: false,
        },
      },
    });
    assert.equal(createRoleRes.statusCode, 201);
    assert.equal(createRoleRes.json().role.id, 'SPEAKER');
    assert.equal(createRoleRes.json().role.color, 'emerald');

    // 4. Create a user with the custom role SPEAKER and verify real RBAC enforcement
    const speakerUserRes = await app.inject({
      method: 'POST',
      url: '/api/users',
      headers: { authorization: `Bearer ${adminToken}` },
      payload: {
        email: 'speaker1',
        name: 'Speaker One',
        password: 'speakerPassword1!',
        role: 'SPEAKER',
      },
    });
    assert.equal(speakerUserRes.statusCode, 201);
    const speakerUserId = speakerUserRes.json().user.id;
    assert.equal(speakerUserRes.json().user.role, 'SPEAKER');
    assert.equal(speakerUserRes.json().user.roleName, 'Speaker');

    const speakerLogin = await app.inject({
      method: 'POST',
      url: '/api/auth/login',
      payload: { email: 'speaker1', password: 'speakerPassword1!' },
    });
    assert.equal(speakerLogin.statusCode, 200);
    const speakerToken = speakerLogin.json().token;
    assert.equal(speakerLogin.json().user.permissions.canCreateRooms, true);
    assert.equal(speakerLogin.json().user.permissions.canManageRoles, false);

    // Speaker CAN create a room (custom role permission)
    const speakerRoom = await app.inject({
      method: 'POST',
      url: '/api/rooms',
      headers: { authorization: `Bearer ${speakerToken}` },
      payload: { name: 'Speaker Webinar', roomType: 'PERMANENT' },
    });
    assert.equal(speakerRoom.statusCode, 201);

    // Speaker CANNOT manage roles
    const speakerDeny = await app.inject({
      method: 'POST',
      url: '/api/roles',
      headers: { authorization: `Bearer ${speakerToken}` },
      payload: { name: 'Unauthorized User' },
    });
    assert.equal(speakerDeny.statusCode, 403);

    // 5. Update role SPEAKER -> revoke canCreateRooms
    const patchRole = await app.inject({
      method: 'PATCH',
      url: '/api/roles/SPEAKER',
      headers: { authorization: `Bearer ${adminToken}` },
      payload: {
        name: 'Guest Speaker',
        permissions: { canCreateRooms: false },
      },
    });
    assert.equal(patchRole.statusCode, 200);
    assert.equal(patchRole.json().role.permissions.canCreateRooms, false);

    // Immediately enforced on next request without re-login!
    const speakerBlocked = await app.inject({
      method: 'POST',
      url: '/api/rooms',
      headers: { authorization: `Bearer ${speakerToken}` },
      payload: { name: 'Forbidden Room', roomType: 'PERMANENT' },
    });
    assert.equal(speakerBlocked.statusCode, 403);

    // 6. Cannot delete a system role or a role still assigned to users
    const delSys = await app.inject({
      method: 'DELETE',
      url: '/api/roles/ADMIN',
      headers: { authorization: `Bearer ${adminToken}` },
    });
    assert.equal(delSys.statusCode, 400);

    const delAssigned = await app.inject({
      method: 'DELETE',
      url: '/api/roles/SPEAKER',
      headers: { authorization: `Bearer ${adminToken}` },
    });
    assert.equal(delAssigned.statusCode, 409);

    // Reassign user to MEMBER, then delete custom role cleanly
    await app.inject({
      method: 'PATCH',
      url: `/api/users/${speakerUserId}`,
      headers: { authorization: `Bearer ${adminToken}` },
      payload: { role: 'MEMBER' },
    });
    const delOk = await app.inject({
      method: 'DELETE',
      url: '/api/roles/SPEAKER',
      headers: { authorization: `Bearer ${adminToken}` },
    });
    assert.equal(delOk.statusCode, 200);

    // 7. Verify safe migration of legacy SQLite DB with CHECK(role IN (...)) preserves users & rooms
    const legacyDb = new DatabaseSync(':memory:');
    legacyDb.exec(`
      PRAGMA foreign_keys = ON;
      CREATE TABLE users (
        id TEXT PRIMARY KEY,
        email TEXT NOT NULL UNIQUE COLLATE NOCASE,
        password_hash TEXT NOT NULL,
        name TEXT NOT NULL,
        role TEXT NOT NULL CHECK(role IN ('ADMIN', 'MODERATOR', 'MEMBER')),
        avatar_url TEXT,
        department TEXT,
        is_active INTEGER NOT NULL DEFAULT 1,
        last_login_at TEXT,
        created_at TEXT NOT NULL,
        updated_at TEXT NOT NULL
      );
      INSERT INTO users VALUES ('u1', 'admin', 'h', 'Admin', 'ADMIN', NULL, NULL, 1, NULL, '2026-01-01', '2026-01-01');
    `);
    initSchema(legacyDb);
    legacyDb
      .prepare(
        "INSERT INTO users (id, email, password_hash, name, role, auth_source, is_active, created_at, updated_at) VALUES ('u2', 'sp', 'h', 'Sp', 'CUSTOM_ROLE', 'LOCAL', 1, '2026-01-01', '2026-01-01')",
      )
      .run();
    const fkErrors = legacyDb.prepare('PRAGMA foreign_key_check').all();
    assert.equal(fkErrors.length, 0);
    const migratedUsers = legacyDb.prepare('SELECT id, role FROM users ORDER BY id').all();
    assert.equal(migratedUsers.length, 2);
    legacyDb.close();
  });

  it('supports priority group-to-custom-role mappings and default room settings for quick calls', async () => {
    // 1. Create custom role WEBINAR_HOST
    const roleRes = await app.inject({
      method: 'POST',
      url: '/api/roles',
      headers: { authorization: `Bearer ${adminToken}` },
      payload: {
        id: 'WEBINAR_HOST',
        name: 'Webinar Host',
        color: 'amber',
        permissions: { canCreateRooms: true, canModerateRooms: true },
      },
    });
    assert.equal(roleRes.statusCode, 201);

    // 2. Priority groupRoleMappings maps arbitrary AD/OIDC group to custom role
    assert.equal(
      resolveExternalUserRole(
        ['CN=All-Staff,DC=corp,DC=local', 'CN=Webinar-Team,OU=Groups,DC=corp,DC=local'],
        {
          groupRoleMappings: [
            { group: 'jitsi-admins', roleId: 'ADMIN' },
            { group: 'webinar-team', roleId: 'WEBINAR_HOST' },
            { group: 'all-staff', roleId: 'MEMBER' },
          ],
          requiredGroup: '',
          defaultRole: 'MEMBER',
        },
      ),
      'WEBINAR_HOST',
    );

    // Persisting groupRoleMappings through /api/settings/auth
    const saveMapping = await app.inject({
      method: 'PATCH',
      url: '/api/settings/auth',
      headers: { authorization: `Bearer ${adminToken}` },
      payload: {
        ldap: {
          groupRoleMappings: [
            { group: 'jitsi-admins', roleId: 'ADMIN' },
            { group: 'webinar-team', roleId: 'WEBINAR_HOST' },
          ],
          defaultRole: 'MEMBER',
        },
      },
    });
    assert.equal(saveMapping.statusCode, 200);
    assert.deepEqual(saveMapping.json().auth.ldap.groupRoleMappings, [
      { group: 'jitsi-admins', roleId: 'ADMIN' },
      { group: 'webinar-team', roleId: 'WEBINAR_HOST' },
    ]);

    // 3. Configure default room settings (public join ON, lobby ON, 1080p, H264, prejoin OFF, custom accent)
    const patchDefaults = await app.inject({
      method: 'PATCH',
      url: '/api/settings/room-defaults',
      headers: { authorization: `Bearer ${adminToken}` },
      payload: {
        lobbyEnabled: true,
        allowPublicJoin: true,
        maxParticipants: 25,
        config: {
          resolution: 1080,
          videoCodec: 'H264',
          prejoinPageEnabled: false,
          themeAccent: '#10b981',
        },
      },
    });
    assert.equal(patchDefaults.statusCode, 200);
    assert.equal(patchDefaults.json().defaults.allowPublicJoin, true);
    assert.equal(patchDefaults.json().defaults.lobbyEnabled, true);
    assert.equal(patchDefaults.json().defaults.config.resolution, 1080);

    // 4. Quick call sends minimal payload -> inherits ALL room defaults automatically!
    const quickCall = await app.inject({
      method: 'POST',
      url: '/api/rooms',
      headers: { authorization: `Bearer ${adminToken}` },
      payload: {
        name: 'Default Quick Call',
        roomType: 'TEMPORARY',
        presetId: null,
        expiresInHours: 12,
      },
    });
    assert.equal(quickCall.statusCode, 201);
    const createdQuick = quickCall.json().room;
    assert.equal(createdQuick.allowPublicJoin, true);
    assert.equal(createdQuick.lobbyEnabled, true);
    assert.equal(createdQuick.maxParticipants, 25);
    assert.equal(createdQuick.effectiveConfig.resolution, 1080);
    assert.equal(createdQuick.effectiveConfig.videoCodec, 'H264');
    assert.equal(createdQuick.effectiveConfig.prejoinPageEnabled, false);
    assert.equal(createdQuick.effectiveConfig.themeAccent, '#10b981');

    // 5. Reset defaults back to factory
    const resetRes = await app.inject({
      method: 'POST',
      url: '/api/settings/room-defaults/reset',
      headers: { authorization: `Bearer ${adminToken}` },
      payload: {},
    });
    assert.equal(resetRes.statusCode, 200);
    assert.equal(resetRes.json().defaults.allowPublicJoin, false);
    assert.equal(resetRes.json().defaults.lobbyEnabled, false);
    assert.equal(resetRes.json().defaults.config.resolution, 720);
  });

  it('hardens CORS, WS tickets, encrypts secrets at rest (AES-256-GCM), and injects HMAC TURN into Jitsi', async () => {
    // 1. CORS blocks arbitrary third-party origin
    const badCors = await app.inject({
      method: 'GET',
      url: '/api/health',
      headers: { origin: 'https://evil-attacker.example' },
    });
    assert.equal(badCors.statusCode, 200);
    assert.equal(badCors.headers['access-control-allow-origin'], undefined);

    // 2. Single-use WS ticket works once and blocks replay
    const wsTicketRes = await app.inject({
      method: 'POST',
      url: '/api/auth/ws-ticket',
      headers: { authorization: `Bearer ${adminToken}` },
      payload: {},
    });
    assert.equal(wsTicketRes.statusCode, 200);
    const ticket = wsTicketRes.json().ticket as string;
    assert.ok(ticket.length > 20);
    const wsUser = consumeWsTicket(ticket);
    assert.equal(wsUser?.role, 'ADMIN');
    assert.equal(consumeWsTicket(ticket), null);

    // 3. Configure TURN (SHARED_SECRET HMAC-SHA1) and verify AES-256-GCM encryption in SQLite
    const tcpServer = net.createServer((sock) => sock.end());
    await new Promise<void>((resolve) => tcpServer.listen(0, '127.0.0.1', resolve));
    const tcpPort = (tcpServer.address() as AddressInfo).port;

    try {
      const turnSecret = 'coturn-super-secret-hmac-key-2026';
      const patchTurn = await app.inject({
        method: 'PATCH',
        url: '/api/settings',
        headers: { authorization: `Bearer ${adminToken}` },
        payload: {
          turnEnabled: true,
          stunUrls: 'stun:turn.example.com:3478',
          turnUrls: `turn:127.0.0.1:${tcpPort}?transport=tcp`,
          turnAuthType: 'SHARED_SECRET',
          turnCredential: turnSecret,
          turnTtlSeconds: 3600,
          useTurnUdp: true,
          forceTurnRelay: true,
        },
      });
      assert.equal(patchTurn.statusCode, 200);
      assert.equal(patchTurn.json().settings.turnEnabled, true);
      assert.equal(patchTurn.json().settings.turnHasCredential, true);
      assert.match(patchTurn.json().snippets.dockerEnv, /TURN_CREDENTIALS=/);

      // Verify raw SQLite rows store encrypted secrets, NOT plaintext!
      const rawJitsiRow = getDb()
        .prepare('SELECT value_json FROM settings WHERE key = ?')
        .get('jitsi_server_settings') as { value_json: string };
      const parsedRawJitsi = JSON.parse(rawJitsiRow.value_json);
      assert.equal(isEncryptedSecret(parsedRawJitsi.turnCredential), true);
      assert.equal(isEncryptedSecret(parsedRawJitsi.jwtAppSecret), true);
      assert.ok(!rawJitsiRow.value_json.includes(turnSecret));

      const rawAuthRow = getDb()
        .prepare('SELECT value_json FROM settings WHERE key = ?')
        .get('auth_provider_settings') as { value_json: string };
      assert.ok(!rawAuthRow.value_json.includes('super-sso-secret'));

      // 4. Verify join-token injects valid coturn HMAC-SHA1 ICE credentials into Jitsi configOverwrite
      const joinRes = await app.inject({
        method: 'POST',
        url: '/api/rooms/open-direct-test/join-token',
        headers: { authorization: `Bearer ${adminToken}` },
        payload: {},
      });
      assert.equal(joinRes.statusCode, 200);
      const cfg = joinRes.json().configOverwrite;
      assert.equal(cfg.forceTurnRelay, true);
      assert.equal(cfg.useTurnUdp, true);
      assert.ok(Array.isArray(cfg.iceServers));
      const turnEntry = cfg.iceServers.find(
        (s: { urls: string }) => typeof s.urls === 'string' && s.urls.startsWith('turn:'),
      );
      assert.ok(turnEntry?.username && turnEntry?.credential);
      const expectedHmac = crypto
        .createHmac('sha1', turnSecret)
        .update(turnEntry.username)
        .digest('base64');
      assert.equal(turnEntry.credential, expectedHmac);

      // 5. Test live TURN TCP probe
      const testTurnRes = await app.inject({
        method: 'POST',
        url: '/api/settings/test-turn',
        headers: { authorization: `Bearer ${adminToken}` },
        payload: {
          stunUrls: '',
          turnUrls: `turn:127.0.0.1:${tcpPort}?transport=tcp`,
        },
      });
      assert.equal(testTurnRes.statusCode, 200);
      assert.equal(testTurnRes.json().ok, true);
      assert.equal(testTurnRes.json().results[0].transport, 'tcp');
    } finally {
      await new Promise<void>((resolve) => tcpServer.close(() => resolve()));
    }
  });

  it('monitors Jitsi modules directly (proxy-free) with metrics, RBAC, and URL validation', async () => {
    // 1. Unit check Prometheus text parser
    const metrics = parsePrometheusMetrics(`
# HELP jitsi_jvb_conferences Active conferences
# TYPE jitsi_jvb_conferences gauge
jitsi_jvb_conferences 3.0
jitsi_jvb_current_endpoints 14.0
jitsi_jvb_incoming_bitrate 1.5E6
jitsi_jvb_outgoing_bitrate 2.5E6
jitsi_jvb_stress 0.18
jitsi_jvb_healthy 1.0
jitsi_jvb_conferences_by_size_bucket{le="1.0"} 0.0
`);
    assert.equal(metrics.get('jitsi_jvb_conferences'), 3);
    assert.equal(metrics.get('jitsi_jvb_current_endpoints'), 14);
    assert.equal(metrics.get('jitsi_jvb_incoming_bitrate'), 1_500_000);
    assert.equal(metrics.get('jitsi_jvb_stress'), 0.18);

    // 2. Plain MEMBER is forbidden from reading internal module diagnostics
    const memberForbidden = await app.inject({
      method: 'GET',
      url: '/api/settings/modules',
      headers: { authorization: `Bearer ${memberToken}` },
    });
    assert.equal(memberForbidden.statusCode, 403);

    // 3. Reject invalid module URL schemes
    const badUrlRes = await app.inject({
      method: 'PATCH',
      url: '/api/settings',
      headers: { authorization: `Bearer ${adminToken}` },
      payload: { jvbUrl: 'file:///etc/passwd' },
    });
    assert.equal(badUrlRes.statusCode, 400);

    // 4. Spin up local mock HTTP servers for Jitsi Web, Prosody, Jicofo, and JVB
    let jicofoBridges = 1;
    let jvbHealthy = true;

    const mockServer = http.createServer((req, res) => {
      const p = (req.url || '/').split('?')[0];
      if (p === '/web/config.js') {
        res.writeHead(200, { 'Content-Type': 'application/javascript' });
        res.end("var config = {}; config.hosts = { domain: 'meet.jitsi' };");
        return;
      }
      if (p === '/web/external_api.js') {
        res.writeHead(200, { 'Content-Type': 'application/javascript' });
        res.end('');
        return;
      }
      if (p === '/prosody/xmpp-websocket' || p === '/prosody/http-bind') {
        res.writeHead(200, { 'Content-Type': 'text/html' });
        res.end('<html>Prosody OK</html>');
        return;
      }
      if (p === '/jicofo/about/health') {
        res.writeHead(200);
        res.end('');
        return;
      }
      if (p === '/jicofo/about/version') {
        res.writeHead(200, { 'Content-Type': 'application/json' });
        res.end(JSON.stringify({ name: 'Jicofo', version: '1.1-215-gabcdef1' }));
        return;
      }
      if (p === '/jicofo/stats') {
        res.writeHead(200, { 'Content-Type': 'application/json' });
        res.end(
          JSON.stringify({
            conferences: 2,
            participants: 7,
            bridge_selector: { bridge_count: 1, operational_bridge_count: jicofoBridges },
          }),
        );
        return;
      }
      if (p === '/jvb/about/health') {
        res.writeHead(jvbHealthy ? 200 : 503);
        res.end(jvbHealthy ? '' : 'unhealthy');
        return;
      }
      if (p === '/jvb/about/version') {
        res.writeHead(200, { 'Content-Type': 'application/json' });
        res.end(JSON.stringify({ name: 'JVB', version: '2.3.295-g8d5c0037b' }));
        return;
      }
      if (p === '/jvb/metrics') {
        res.writeHead(200, { 'Content-Type': 'text/plain' });
        res.end(
          [
            `jitsi_jvb_healthy ${jvbHealthy ? '1.0' : '0.0'}`,
            'jitsi_jvb_graceful_shutdown 0.0',
            'jitsi_jvb_conferences 2.0',
            'jitsi_jvb_current_endpoints 7.0',
            'jitsi_jvb_incoming_bitrate 1200000.0',
            'jitsi_jvb_outgoing_bitrate 1800000.0',
            'jitsi_jvb_stress 0.12',
          ].join('\n'),
        );
        return;
      }
      res.writeHead(404);
      res.end('not found');
    });

    await new Promise<void>((resolve) => mockServer.listen(0, '127.0.0.1', resolve));
    const port = (mockServer.address() as AddressInfo).port;
    const base = `http://127.0.0.1:${port}`;

    try {
      const saveUrls = await app.inject({
        method: 'PATCH',
        url: '/api/settings',
        headers: { authorization: `Bearer ${adminToken}` },
        payload: {
          turnEnabled: false,
          jitsiWebUrl: `${base}/web`,
          prosodyUrl: `${base}/prosody`,
          jicofoUrl: `${base}/jicofo`,
          jvbUrl: `${base}/jvb`,
        },
      });
      assert.equal(saveUrls.statusCode, 200);

      // Healthy 4/4 case
      const okRes = await app.inject({
        method: 'GET',
        url: '/api/settings/modules?refresh=1',
        headers: { authorization: `Bearer ${adminToken}` },
      });
      assert.equal(okRes.statusCode, 200);
      const okBody = okRes.json();
      assert.equal(okBody.overallStatus, 'ok');
      assert.equal(okBody.healthyCount, 4);
      assert.equal(okBody.totalCount, 4);

      const jicofoMod = okBody.modules.find((m: { id: string }) => m.id === 'jicofo');
      const jvbMod = okBody.modules.find((m: { id: string }) => m.id === 'jvb');
      assert.equal(jicofoMod.version, '1.1-215');
      assert.equal(jvbMod.version, '2.3.295');
      assert.ok(jvbMod.metrics.some((m: { label: string; value: string }) => m.label === 'Traffic' && m.value === '3.0 Mbps'));

      // Degraded case: Jicofo loses all operational bridges
      jicofoBridges = 0;
      const degRes = await app.inject({
        method: 'GET',
        url: '/api/settings/modules?refresh=1',
        headers: { authorization: `Bearer ${adminToken}` },
      });
      assert.equal(degRes.statusCode, 200);
      assert.equal(degRes.json().overallStatus, 'degraded');
      assert.equal(degRes.json().healthyCount, 3);

      // Down case: JVB fails health check
      jicofoBridges = 1;
      jvbHealthy = false;
      const downRes = await app.inject({
        method: 'GET',
        url: '/api/settings/modules?refresh=1',
        headers: { authorization: `Bearer ${adminToken}` },
      });
      assert.equal(downRes.statusCode, 200);
      assert.equal(downRes.json().overallStatus, 'down');
      assert.equal(downRes.json().healthyCount, 3);
    } finally {
      await new Promise<void>((resolve) => mockServer.close(() => resolve()));
    }
  });

  it('tracks live contact presence and orchestrates 1-on-1 direct calls (ring, decline, cancel, accept, call-state)', async () => {
    const createMockSocket = () => {
      const messages: Array<{ type: string; payload: Record<string, unknown> }> = [];
      const listeners: Record<string, Array<() => void>> = { close: [], error: [] };
      const sock: RealtimeSocket & {
        messages: typeof messages;
        triggerClose: () => void;
      } = {
        readyState: 1,
        messages,
        send(data: string) {
          messages.push(JSON.parse(data));
        },
        on(event, listener) {
          listeners[event].push(listener);
        },
        triggerClose() {
          this.readyState = 3;
          for (const fn of listeners.close) fn();
        },
      };
      return sock;
    };

    const adminMe = (
      await app.inject({
        method: 'GET',
        url: '/api/auth/me',
        headers: { authorization: `Bearer ${adminToken}` },
      })
    ).json().user as { id: string };

    const memberMe = (
      await app.inject({
        method: 'GET',
        url: '/api/auth/me',
        headers: { authorization: `Bearer ${memberToken}` },
      })
    ).json().user as { id: string };

    // 1. Before WS connection, contacts are OFFLINE and calling an offline user returns 409
    const initialContacts = await app.inject({
      method: 'GET',
      url: '/api/contacts',
      headers: { authorization: `Bearer ${adminToken}` },
    });
    assert.equal(initialContacts.statusCode, 200);
    const memberInitial = initialContacts
      .json()
      .contacts.find((c: { id: string }) => c.id === memberMe.id);
    assert.ok(memberInitial);
    assert.equal(memberInitial.status, 'OFFLINE');

    const callOffline = await app.inject({
      method: 'POST',
      url: '/api/contacts/call',
      headers: { authorization: `Bearer ${adminToken}` },
      payload: { calleeId: memberMe.id, mode: 'VIDEO' },
    });
    assert.equal(callOffline.statusCode, 409);

    const callSelf = await app.inject({
      method: 'POST',
      url: '/api/contacts/call',
      headers: { authorization: `Bearer ${adminToken}` },
      payload: { calleeId: adminMe.id, mode: 'VIDEO' },
    });
    assert.equal(callSelf.statusCode, 400);

    // 2. Connect both users -> status flips to ONLINE
    const adminSock = createMockSocket();
    const memberSock = createMockSocket();
    realtimeHub.addClient(adminSock, adminMe.id);
    realtimeHub.addClient(memberSock, memberMe.id);

    const onlineContacts = await app.inject({
      method: 'GET',
      url: '/api/contacts',
      headers: { authorization: `Bearer ${adminToken}` },
    });
    assert.equal(onlineContacts.statusCode, 200);
    const memberOnline = onlineContacts
      .json()
      .contacts.find((c: { id: string }) => c.id === memberMe.id);
    assert.equal(memberOnline.status, 'ONLINE');
    assert.ok(onlineContacts.json().counts.online >= 1);

    // 3. Start an AUDIO direct call -> delivers call.incoming, hides direct room from /api/rooms, sets BUSY
    const startAudio = await app.inject({
      method: 'POST',
      url: '/api/contacts/call',
      headers: { authorization: `Bearer ${adminToken}` },
      payload: { calleeId: memberMe.id, mode: 'AUDIO' },
    });
    assert.equal(startAudio.statusCode, 201);
    const audioCall = startAudio.json().call;
    assert.equal(audioCall.mode, 'AUDIO');
    assert.equal(audioCall.status, 'RINGING');
    assert.ok(String(audioCall.roomSlug).startsWith('direct-'));
    assert.ok(memberSock.messages.some((m) => m.type === 'call.incoming'));

    // Private direct room must NOT clutter /api/rooms
    const roomsList = await app.inject({
      method: 'GET',
      url: '/api/rooms',
      headers: { authorization: `Bearer ${adminToken}` },
    });
    assert.ok(
      !roomsList.json().rooms.some((r: { slug: string }) => r.slug === audioCall.roomSlug),
    );

    // Both peers show BUSY while ringing
    const busyCheck = await app.inject({
      method: 'GET',
      url: '/api/contacts',
      headers: { authorization: `Bearer ${adminToken}` },
    });
    assert.equal(
      busyCheck.json().contacts.find((c: { id: string }) => c.id === memberMe.id).status,
      'BUSY',
    );
    assert.equal(busyCheck.json().outgoingCall?.id, audioCall.id);

    // 4. Callee declines -> cleans up temp room, notifies caller, restores ONLINE
    const declineRes = await app.inject({
      method: 'POST',
      url: `/api/calls/${audioCall.id}/decline`,
      headers: { authorization: `Bearer ${memberToken}` },
      payload: {},
    });
    assert.equal(declineRes.statusCode, 200);
    assert.ok(adminSock.messages.some((m) => m.type === 'call.declined'));
    const deletedRoom = getDb().prepare('SELECT id FROM rooms WHERE id = ?').get(audioCall.roomId);
    assert.equal(deletedRoom, undefined);

    const afterDecline = await app.inject({
      method: 'GET',
      url: '/api/contacts',
      headers: { authorization: `Bearer ${adminToken}` },
    });
    assert.equal(
      afterDecline.json().contacts.find((c: { id: string }) => c.id === memberMe.id).status,
      'ONLINE',
    );

    // 5. Caller starts VIDEO call and cancels it
    const startCancel = await app.inject({
      method: 'POST',
      url: '/api/contacts/call',
      headers: { authorization: `Bearer ${adminToken}` },
      payload: { calleeId: memberMe.id, mode: 'VIDEO' },
    });
    assert.equal(startCancel.statusCode, 201);
    const cancelledCallId = startCancel.json().call.id;
    const cancelRes = await app.inject({
      method: 'POST',
      url: `/api/calls/${cancelledCallId}/cancel`,
      headers: { authorization: `Bearer ${adminToken}` },
      payload: {},
    });
    assert.equal(cancelRes.statusCode, 200);
    assert.ok(memberSock.messages.some((m) => m.type === 'call.cancelled'));

    // 6. Start VIDEO call -> callee accepts -> both can mint join-token with P2P & prejoin disabled
    const startVideo = await app.inject({
      method: 'POST',
      url: '/api/contacts/call',
      headers: { authorization: `Bearer ${adminToken}` },
      payload: { calleeId: memberMe.id, mode: 'VIDEO' },
    });
    assert.equal(startVideo.statusCode, 201);
    const videoCall = startVideo.json().call;

    const acceptRes = await app.inject({
      method: 'POST',
      url: `/api/calls/${videoCall.id}/accept`,
      headers: { authorization: `Bearer ${memberToken}` },
      payload: {},
    });
    assert.equal(acceptRes.statusCode, 200);
    assert.ok(adminSock.messages.some((m) => m.type === 'call.accepted'));

    // Plain MEMBER callee joins private direct room cleanly without moderator lockout
    const memberJoin = await app.inject({
      method: 'POST',
      url: `/api/rooms/${videoCall.roomSlug}/join-token`,
      headers: { authorization: `Bearer ${memberToken}` },
      payload: {},
    });
    assert.equal(memberJoin.statusCode, 200);
    assert.equal(memberJoin.json().isModerator, true);
    assert.equal(memberJoin.json().effectiveConfig.enableP2P, true);
    assert.equal(memberJoin.json().effectiveConfig.prejoinPageEnabled, false);

    // 7. Call-state updates toggle BUSY -> ONLINE cleanly when leaving the meeting
    await app.inject({
      method: 'POST',
      url: '/api/contacts/call-state',
      headers: { authorization: `Bearer ${memberToken}` },
      payload: { roomSlug: videoCall.roomSlug, inCall: true },
    });
    assert.equal(realtimeHub.getUserPresence(memberMe.id), 'BUSY');

    await app.inject({
      method: 'POST',
      url: '/api/contacts/call-state',
      headers: { authorization: `Bearer ${memberToken}` },
      payload: { roomSlug: videoCall.roomSlug, inCall: false },
    });
    assert.equal(realtimeHub.getUserPresence(memberMe.id), 'ONLINE');

    // 8. Disconnecting socket marks user OFFLINE
    memberSock.triggerClose();
    adminSock.triggerClose();
    assert.equal(realtimeHub.getUserPresence(memberMe.id), 'OFFLINE');
  });

  it('encrypts RFC 8291 Web Push payloads, signs VAPID ES256, wakes offline iOS/desktop contacts, and prunes 410 Gone', async () => {
    // 1. Fetch VAPID public key & verify encrypted storage at rest in SQLite
    const cfgRes = await app.inject({
      method: 'GET',
      url: '/api/push/config',
      headers: { authorization: `Bearer ${memberToken}` },
    });
    assert.equal(cfgRes.statusCode, 200);
    const { publicKey: vapidPubB64 } = cfgRes.json() as {
      enabled: boolean;
      publicKey: string;
      subscriptionCount: number;
    };
    const vapidPubBuf = Buffer.from(vapidPubB64, 'base64url');
    assert.equal(vapidPubBuf.length, 65);
    assert.equal(vapidPubBuf[0], 0x04);

    const rawVapidRow = getDb()
      .prepare('SELECT value_json FROM settings WHERE key = ?')
      .get('web_push_vapid_keys') as { value_json: string };
    const parsedVapidRow = JSON.parse(rawVapidRow.value_json);
    assert.equal(isEncryptedSecret(parsedVapidRow.privateKeyJwk), true);

    // 2. Generate a real P-256 client keypair + 16-byte auth secret (simulating iPhone Safari PushManager)
    const clientEcdh = crypto.createECDH('prime256v1');
    clientEcdh.generateKeys();
    const uaPublic = clientEcdh.getPublicKey();
    const authSecret = crypto.randomBytes(16);

    const decryptRfc8291 = (body: Buffer): string => {
      const salt = body.subarray(0, 16);
      const rs = body.readUInt32BE(16);
      assert.equal(rs, 4096);
      const idlen = body[20];
      assert.equal(idlen, 65);
      const asPublic = body.subarray(21, 21 + idlen);
      const ciphertextWithTag = body.subarray(21 + idlen);
      const ciphertext = ciphertextWithTag.subarray(0, ciphertextWithTag.length - 16);
      const tag = ciphertextWithTag.subarray(ciphertextWithTag.length - 16);

      const ecdhSecret = clientEcdh.computeSecret(asPublic);
      const keyInfo = Buffer.concat([Buffer.from('WebPush: info\0', 'ascii'), uaPublic, asPublic]);
      const ikm = Buffer.from(crypto.hkdfSync('sha256', ecdhSecret, authSecret, keyInfo, 32));
      const cek = Buffer.from(
        crypto.hkdfSync('sha256', ikm, salt, Buffer.from('Content-Encoding: aes128gcm\0', 'ascii'), 16),
      );
      const nonce = Buffer.from(
        crypto.hkdfSync('sha256', ikm, salt, Buffer.from('Content-Encoding: nonce\0', 'ascii'), 12),
      );
      const decipher = crypto.createDecipheriv('aes-128-gcm', cek, nonce);
      decipher.setAuthTag(tag);
      const padded = Buffer.concat([decipher.update(ciphertext), decipher.final()]);
      assert.equal(padded[padded.length - 1], 0x02);
      return padded.subarray(0, padded.length - 1).toString('utf8');
    };

    // 3. Spin up local mock Push Service endpoint (simulating web.push.apple.com)
    let nextPushStatus = 201;
    let lastPushHeaders: http.IncomingHttpHeaders = {};
    let lastPushBody: Buffer = Buffer.alloc(0);
    let resolvePush!: () => void;
    let pushReceived = new Promise<void>((r) => {
      resolvePush = r;
    });

    const mockPushServer = http.createServer((req, res) => {
      const chunks: Buffer[] = [];
      req.on('data', (c) => chunks.push(Buffer.from(c)));
      req.on('end', () => {
        lastPushHeaders = req.headers;
        lastPushBody = Buffer.concat(chunks);
        res.writeHead(nextPushStatus);
        res.end();
        resolvePush();
      });
    });

    await new Promise<void>((resolve) => mockPushServer.listen(0, '127.0.0.1', resolve));
    const pushPort = (mockPushServer.address() as AddressInfo).port;
    const mockEndpoint = `http://127.0.0.1:${pushPort}/push/device-iphone-1`;

    try {
      // Subscribe offline member
      const subRes = await app.inject({
        method: 'POST',
        url: '/api/push/subscribe',
        headers: { authorization: `Bearer ${memberToken}` },
        payload: {
          endpoint: mockEndpoint,
          keys: {
            p256dh: uaPublic.toString('base64url'),
            auth: authSecret.toString('base64url'),
          },
        },
      });
      assert.equal(subRes.statusCode, 200);
      assert.equal(subRes.json().subscriptionCount, 1);

      const memberMe = (
        await app.inject({
          method: 'GET',
          url: '/api/auth/me',
          headers: { authorization: `Bearer ${memberToken}` },
        })
      ).json().user as { id: string };

      // Contacts list exposes hasPush=true even while member is OFFLINE
      const contactsRes = await app.inject({
        method: 'GET',
        url: '/api/contacts',
        headers: { authorization: `Bearer ${adminToken}` },
      });
      const memberContact = contactsRes
        .json()
        .contacts.find((c: { id: string }) => c.id === memberMe.id);
      assert.equal(memberContact.status, 'OFFLINE');
      assert.equal(memberContact.hasPush, true);

      // 4. Calling an OFFLINE user WITH push subscription succeeds and fires encrypted RFC 8291 Push!
      const callRes = await app.inject({
        method: 'POST',
        url: '/api/contacts/call',
        headers: { authorization: `Bearer ${adminToken}` },
        payload: { calleeId: memberMe.id, mode: 'VIDEO' },
      });
      assert.equal(callRes.statusCode, 201);
      const wakeCall = callRes.json().call;

      await pushReceived;
      assert.equal(lastPushHeaders['content-encoding'], 'aes128gcm');
      assert.equal(lastPushHeaders['urgency'], 'high');
      assert.ok(Number(lastPushHeaders['ttl']) >= 45);
      const authHeader = String(lastPushHeaders['authorization'] ?? '');
      assert.match(authHeader, /^vapid t=[^,]+, k=/);

      // Verify ES256 VAPID signature using the exposed public key
      const jwtToken = authHeader.slice('vapid t='.length).split(',')[0]!;
      const [hB64, pB64, sB64] = jwtToken.split('.');
      const pubKeyObj = crypto.createPublicKey({
        key: {
          kty: 'EC',
          crv: 'P-256',
          x: vapidPubBuf.subarray(1, 33).toString('base64url'),
          y: vapidPubBuf.subarray(33, 65).toString('base64url'),
        },
        format: 'jwk',
      });
      const sigOk = crypto.verify(
        'sha256',
        Buffer.from(`${hB64}.${pB64}`, 'ascii'),
        { key: pubKeyObj, dsaEncoding: 'ieee-p1363' },
        Buffer.from(sB64!, 'base64url'),
      );
      assert.equal(sigOk, true);
      const jwtPayload = JSON.parse(Buffer.from(pB64!, 'base64url').toString('utf8'));
      assert.equal(jwtPayload.aud, `http://127.0.0.1:${pushPort}`);

      // Decrypt RFC 8291 ciphertext with the simulated iPhone's private key
      const decrypted = JSON.parse(decryptRfc8291(lastPushBody));
      assert.equal(decrypted.type, 'call.incoming');
      assert.equal(decrypted.callId, wakeCall.id);
      assert.equal(decrypted.mode, 'VIDEO');

      // Cancel wake call cleanly
      await app.inject({
        method: 'POST',
        url: `/api/calls/${wakeCall.id}/cancel`,
        headers: { authorization: `Bearer ${adminToken}` },
        payload: {},
      });

      // 5. Push endpoint returning 410 Gone auto-prunes the expired subscription
      nextPushStatus = 410;
      pushReceived = new Promise<void>((r) => {
        resolvePush = r;
      });
      const testRes = await app.inject({
        method: 'POST',
        url: '/api/push/test',
        headers: { authorization: `Bearer ${memberToken}` },
        payload: {},
      });
      assert.equal(testRes.statusCode, 200);
      assert.equal(testRes.json().cleaned, 1);

      const afterPrune = await app.inject({
        method: 'GET',
        url: '/api/push/config',
        headers: { authorization: `Bearer ${memberToken}` },
      });
      assert.equal(afterPrune.json().subscriptionCount, 0);
    } finally {
      await new Promise<void>((resolve) => mockPushServer.close(() => resolve()));
    }
  });
});
