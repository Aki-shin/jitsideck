import crypto from 'node:crypto';
import dgram from 'node:dgram';
import net from 'node:net';
import tls from 'node:tls';
import type { TurnAuthType } from '@jitsideck/shared';

export interface TurnConfigSlice {
  turnEnabled: boolean;
  stunUrls: string;
  turnUrls: string;
  turnAuthType: TurnAuthType;
  turnUsername: string;
  turnCredential: string;
  turnTtlSeconds: number;
  useTurnUdp: boolean;
  forceTurnRelay: boolean;
}

export interface ParsedIceEndpoint {
  raw: string;
  scheme: 'stun' | 'stuns' | 'turn' | 'turns';
  host: string;
  port: number;
  transport: 'udp' | 'tcp' | 'tls';
}

export function parseIceUrlList(raw: string): string[] {
  return raw
    .split(/[\n,;]+/)
    .map((s) => s.trim())
    .filter((s) => /^(stuns?|turns?):/i.test(s));
}

export function parseIceEndpoint(uri: string): ParsedIceEndpoint | null {
  const trimmed = uri.trim();
  const match = /^(stuns?|turns?):(?:\[([^\]]+)\]|([^:?/]+))(?::(\d+))?(?:\?(.*))?$/i.exec(trimmed);
  if (!match) return null;

  const scheme = match[1].toLowerCase() as ParsedIceEndpoint['scheme'];
  const host = (match[2] || match[3] || '').trim();
  if (!host) return null;

  const defaultPort = scheme === 'turns' || scheme === 'stuns' ? 5349 : 3478;
  const port = match[4] ? Number(match[4]) : defaultPort;
  if (!Number.isInteger(port) || port < 1 || port > 65535) return null;

  const query = new URLSearchParams(match[5] || '');
  const qTransport = (query.get('transport') || '').toLowerCase();

  let transport: ParsedIceEndpoint['transport'];
  if (scheme === 'turns' || scheme === 'stuns') {
    transport = 'tls';
  } else if (qTransport === 'tcp') {
    transport = 'tcp';
  } else {
    transport = 'udp';
  }

  return { raw: trimmed, scheme, host, port, transport };
}

/** Standard coturn / RFC REST HMAC-SHA1 time-limited credential derivation. */
export function generateTurnRestCredentials(
  sharedSecret: string,
  userId: string,
  ttlSeconds: number,
  nowUnixSec = Math.floor(Date.now() / 1000),
): { username: string; credential: string; expiresAt: number } {
  const ttl = Math.max(60, Math.min(604_800, Number(ttlSeconds) || 86_400));
  const expiresAt = nowUnixSec + ttl;
  const safeUser = (userId || 'jitsi').replace(/[^a-zA-Z0-9._@-]/g, '').slice(0, 48) || 'jitsi';
  const username = `${expiresAt}:${safeUser}`;
  const credential = crypto.createHmac('sha1', sharedSecret).update(username).digest('base64');
  return { username, credential, expiresAt };
}

export interface BuiltIceConfig {
  stunServers: Array<{ urls: string }>;
  iceServers: Array<{ urls: string | string[]; username?: string; credential?: string }>;
  useTurnUdp: boolean;
  forceTurnRelay: boolean;
}

export function buildIceConfigForUser(
  settings: TurnConfigSlice,
  userId: string,
): BuiltIceConfig | null {
  if (!settings.turnEnabled) return null;

  const stunList = parseIceUrlList(settings.stunUrls);
  const turnList = parseIceUrlList(settings.turnUrls);
  if (stunList.length === 0 && turnList.length === 0) return null;

  const iceServers: BuiltIceConfig['iceServers'] = [];
  if (stunList.length > 0) {
    iceServers.push({ urls: stunList.length === 1 ? stunList[0] : stunList });
  }

  if (turnList.length > 0) {
    let username = settings.turnUsername.trim();
    let credential = settings.turnCredential;

    if (settings.turnAuthType === 'SHARED_SECRET' && settings.turnCredential) {
      const rest = generateTurnRestCredentials(
        settings.turnCredential,
        userId,
        settings.turnTtlSeconds,
      );
      username = rest.username;
      credential = rest.credential;
    }

    for (const url of turnList) {
      iceServers.push({
        urls: url,
        ...(username ? { username } : {}),
        ...(credential ? { credential } : {}),
      });
    }
  }

  return {
    stunServers: stunList.map((urls) => ({ urls })),
    iceServers,
    useTurnUdp: settings.useTurnUdp,
    forceTurnRelay: settings.forceTurnRelay,
  };
}

export function applyTurnToJitsiConfigOverwrite(
  baseConfig: Record<string, unknown>,
  settings: TurnConfigSlice,
  userId: string,
): Record<string, unknown> {
  const built = buildIceConfigForUser(settings, userId);
  if (!built) return baseConfig;

  const existingP2p =
    baseConfig.p2p && typeof baseConfig.p2p === 'object'
      ? (baseConfig.p2p as Record<string, unknown>)
      : {};

  return {
    ...baseConfig,
    useTurnUdp: built.useTurnUdp,
    ...(built.forceTurnRelay ? { forceTurnRelay: true } : {}),
    ...(built.iceServers.length > 0 ? { iceServers: built.iceServers } : {}),
    p2p: {
      ...existingP2p,
      ...(built.stunServers.length > 0 ? { stunServers: built.stunServers } : {}),
      ...(built.iceServers.length > 0 ? { iceServers: built.iceServers } : {}),
    },
  };
}

export interface TurnEndpointCheckResult {
  url: string;
  host: string;
  port: number;
  transport: 'udp' | 'tcp' | 'tls';
  ok: boolean;
  latencyMs: number;
  detail: string;
}

function probeTcpOrTls(ep: ParsedIceEndpoint, timeoutMs = 3000): Promise<TurnEndpointCheckResult> {
  const started = Date.now();
  return new Promise((resolve) => {
    let settled = false;
    const done = (ok: boolean, detail: string) => {
      if (settled) return;
      settled = true;
      resolve({
        url: ep.raw,
        host: ep.host,
        port: ep.port,
        transport: ep.transport,
        ok,
        latencyMs: Date.now() - started,
        detail,
      });
    };

    const socket =
      ep.transport === 'tls'
        ? tls.connect({
            host: ep.host,
            port: ep.port,
            servername: net.isIP(ep.host) ? undefined : ep.host,
            rejectUnauthorized: false,
          })
        : net.createConnection({ host: ep.host, port: ep.port });

    socket.setTimeout(timeoutMs);
    socket.once(ep.transport === 'tls' ? 'secureConnect' : 'connect', () => {
      socket.destroy();
      done(true, ep.transport === 'tls' ? 'TLS connection established' : 'TCP port reachable');
    });
    socket.once('timeout', () => {
      socket.destroy();
      done(false, `Connection timeout (${timeoutMs} ms)`);
    });
    socket.once('error', (err) => {
      socket.destroy();
      done(false, err.message || 'Connection error');
    });
  });
}

/** Sends an RFC 5389 STUN Binding Request over UDP and validates the transaction ID in the response. */
function probeUdpStun(ep: ParsedIceEndpoint, timeoutMs = 3000): Promise<TurnEndpointCheckResult> {
  const started = Date.now();
  return new Promise((resolve) => {
    let settled = false;
    const sock = dgram.createSocket('udp4');
    const txId = crypto.randomBytes(12);
    // STUN Binding Request: type 0x0001, length 0x0000, magic cookie 0x2112A442, 12-byte txId
    const reqBuf = Buffer.alloc(20);
    reqBuf.writeUInt16BE(0x0001, 0);
    reqBuf.writeUInt16BE(0x0000, 2);
    reqBuf.writeUInt32BE(0x2112a442, 4);
    txId.copy(reqBuf, 8);

    const timer = setTimeout(() => {
      done(false, `No UDP STUN/TURN response (${timeoutMs} ms)`);
    }, timeoutMs);

    const done = (ok: boolean, detail: string) => {
      if (settled) return;
      settled = true;
      clearTimeout(timer);
      try {
        sock.close();
      } catch {
        // ignore close errors
      }
      resolve({
        url: ep.raw,
        host: ep.host,
        port: ep.port,
        transport: 'udp',
        ok,
        latencyMs: Date.now() - started,
        detail,
      });
    };

    sock.once('error', (err) => {
      done(false, err.message || 'UDP socket error');
    });

    sock.on('message', (msg) => {
      if (msg.length >= 20 && msg.readUInt32BE(4) === 0x2112a442 && msg.subarray(8, 20).equals(txId)) {
        done(true, 'STUN/TURN UDP responded to Binding Request');
      }
    });

    sock.send(reqBuf, ep.port, ep.host, (err) => {
      if (err) done(false, err.message || 'Failed to send UDP packet');
    });
  });
}

export async function testTurnConnectivity(settings: TurnConfigSlice): Promise<{
  ok: boolean;
  results: TurnEndpointCheckResult[];
  message: string;
}> {
  const allUrls = [...parseIceUrlList(settings.stunUrls), ...parseIceUrlList(settings.turnUrls)];
  if (allUrls.length === 0) {
    return {
      ok: false,
      results: [],
      message: 'Specify at least one STUN or TURN URL (e.g. turns:turn.example.com:5349)',
    };
  }

  const results: TurnEndpointCheckResult[] = [];
  for (const url of allUrls.slice(0, 8)) {
    const ep = parseIceEndpoint(url);
    if (!ep) {
      results.push({
        url,
        host: '',
        port: 0,
        transport: 'udp',
        ok: false,
        latencyMs: 0,
        detail: 'Invalid ICE URL format',
      });
      continue;
    }
    if (ep.transport === 'udp') {
      results.push(await probeUdpStun(ep));
    } else {
      results.push(await probeTcpOrTls(ep));
    }
  }

  const passed = results.filter((r) => r.ok).length;
  return {
    ok: passed === results.length,
    results,
    message:
      passed === results.length
        ? `All servers reachable (${passed}/${results.length})`
        : `${passed} of ${results.length} servers reachable`,
  };
}

export function buildTurnEnvSnippetLines(settings: TurnConfigSlice): string[] {
  if (!settings.turnEnabled) return [];
  const stuns = parseIceUrlList(settings.stunUrls)
    .map(parseIceEndpoint)
    .filter((x): x is ParsedIceEndpoint => Boolean(x));
  const turns = parseIceUrlList(settings.turnUrls)
    .map(parseIceEndpoint)
    .filter((x): x is ParsedIceEndpoint => Boolean(x));

  const lines: string[] = ['', '# TURN / STUN (jitsi-prosody)'];
  const firstStun = stuns[0];
  if (firstStun) {
    lines.push(`STUN_HOST=${firstStun.host}`);
    lines.push(`STUN_PORT=${firstStun.port}`);
  }
  const plainTurn = turns.find((t) => t.scheme === 'turn');
  if (plainTurn) {
    lines.push(`TURN_HOST=${plainTurn.host}`);
    lines.push(`TURN_PORT=${plainTurn.port}`);
    lines.push(`TURN_TRANSPORT=${plainTurn.transport === 'tcp' ? 'tcp' : 'udp,tcp'}`);
  }
  const tlsTurn = turns.find((t) => t.scheme === 'turns');
  if (tlsTurn) {
    lines.push(`TURNS_HOST=${tlsTurn.host}`);
    lines.push(`TURNS_PORT=${tlsTurn.port}`);
  }
  if (settings.turnAuthType === 'SHARED_SECRET') {
    lines.push(`TURN_CREDENTIALS=<YOUR_COTURN_STATIC_AUTH_SECRET>`);
    lines.push(`TURN_TTL=${settings.turnTtlSeconds || 86400}`);
  } else if (settings.turnUsername) {
    lines.push(`TURN_USERNAME=${settings.turnUsername}`);
    lines.push(`TURN_PASSWORD=<YOUR_TURN_PASSWORD>`);
  }
  return lines;
}
