import http from 'node:http';
import https from 'node:https';
import net from 'node:net';
import type {
  JitsiModuleHealthDTO,
  JitsiModuleMetric,
  JitsiModulesReportDTO,
  JitsiModuleStatus,
} from '@jitsideck/shared';
import type { StoredJitsiSettings } from './jitsi-jwt.service.js';
import { testTurnConnectivity } from './turn.service.js';

interface HttpProbeResult {
  ok: boolean;
  status: number | null;
  body: string;
  latencyMs: number;
  error?: string;
  errorCode?: string;
}

const PROBE_TIMEOUT_MS = 2500;
const MAX_BODY_BYTES = 256 * 1024;
const CACHE_TTL_MS = 8000;

let cachedReport: { key: string; expiresAt: number; report: JitsiModulesReportDTO } | null = null;

export function clearModulesHealthCache(): void {
  cachedReport = null;
}

export function normalizeModuleBaseUrl(raw: string | undefined): string {
  const trimmed = (raw ?? '').trim();
  if (!trimmed) return '';
  try {
    const parsed = new URL(trimmed);
    if (parsed.protocol !== 'http:' && parsed.protocol !== 'https:') return '';
    return `${parsed.origin}${parsed.pathname}`.replace(/\/+$/, '');
  } catch {
    return '';
  }
}

export function isValidOptionalModuleUrl(raw: string): boolean {
  const trimmed = raw.trim();
  if (!trimmed) return true;
  return normalizeModuleBaseUrl(trimmed) !== '';
}

function humanizeNetworkError(err: unknown): { message: string; code?: string } {
  const e = err as { code?: string; message?: string; cause?: { code?: string } };
  const code = e?.code || e?.cause?.code;
  if (code === 'ECONNREFUSED') return { message: 'Connection refused', code };
  if (code === 'ENOTFOUND' || code === 'EAI_AGAIN') return { message: 'Host not found (DNS)', code };
  if (code === 'ETIMEDOUT' || code === 'ABORT_ERR') return { message: 'Response timeout', code };
  if (code === 'EHOSTUNREACH' || code === 'ENETUNREACH') return { message: 'Host unreachable', code };
  return { message: e?.message || 'Connection error', code };
}

function httpProbe(
  url: string,
  method: 'GET' | 'HEAD' = 'GET',
  timeoutMs = PROBE_TIMEOUT_MS,
  accept = '*/*',
): Promise<HttpProbeResult> {
  const started = Date.now();
  return new Promise((resolve) => {
    let settled = false;
    const finish = (result: HttpProbeResult) => {
      if (settled) return;
      settled = true;
      resolve(result);
    };

    let parsed: URL;
    try {
      parsed = new URL(url);
    } catch {
      finish({ ok: false, status: null, body: '', latencyMs: 0, error: 'Invalid URL' });
      return;
    }

    const mod = parsed.protocol === 'https:' ? https : http;
    const req = mod.request(
      parsed,
      {
        method,
        timeout: timeoutMs,
        headers: {
          'User-Agent': 'JitsiDeck-HealthMonitor/1.0',
          Accept: accept,
        },
        ...(parsed.protocol === 'https:' ? { rejectUnauthorized: false } : {}),
      },
      (res) => {
        const chunks: Buffer[] = [];
        let totalBytes = 0;

        res.on('data', (chunk: Buffer) => {
          if (method === 'HEAD') return;
          if (totalBytes < MAX_BODY_BYTES) {
            const slice = chunk.subarray(0, MAX_BODY_BYTES - totalBytes);
            chunks.push(slice);
            totalBytes += slice.length;
          }
        });

        res.on('end', () => {
          const status = res.statusCode ?? 0;
          finish({
            ok: status >= 200 && status < 300,
            status,
            body: chunks.length > 0 ? Buffer.concat(chunks).toString('utf8') : '',
            latencyMs: Date.now() - started,
          });
        });

        res.on('error', (err) => {
          const { message, code } = humanizeNetworkError(err);
          finish({
            ok: false,
            status: res.statusCode ?? null,
            body: '',
            latencyMs: Date.now() - started,
            error: message,
            errorCode: code,
          });
        });
      },
    );

    req.on('timeout', () => {
      req.destroy(Object.assign(new Error('Response timeout'), { code: 'ETIMEDOUT' }));
    });

    req.on('error', (err) => {
      const { message, code } = humanizeNetworkError(err);
      finish({
        ok: false,
        status: null,
        body: '',
        latencyMs: Date.now() - started,
        error: message,
        errorCode: code,
      });
    });

    req.end();
  });
}

function tcpProbe(host: string, port: number, timeoutMs = 1500): Promise<boolean> {
  return new Promise((resolve) => {
    let settled = false;
    const done = (ok: boolean) => {
      if (settled) return;
      settled = true;
      resolve(ok);
    };
    const sock = net.createConnection({ host, port });
    sock.setTimeout(timeoutMs);
    sock.once('connect', () => {
      sock.destroy();
      done(true);
    });
    sock.once('timeout', () => {
      sock.destroy();
      done(false);
    });
    sock.once('error', () => {
      sock.destroy();
      done(false);
    });
  });
}

/** Parses Prometheus text exposition metrics (unlabeled scalar gauges/counters). */
export function parsePrometheusMetrics(text: string): Map<string, number> {
  const out = new Map<string, number>();
  for (const rawLine of text.split(/\r?\n/)) {
    const line = rawLine.trim();
    if (!line || line.startsWith('#')) continue;
    // Match metric_name value (skip labeled histogram buckets with {..})
    const match = /^([a-zA-Z_:][a-zA-Z0-9_:]*)\s+([+-]?(?:\d+\.?\d*|\.\d+)(?:[eE][+-]?\d+)?)/.exec(
      line,
    );
    if (!match) continue;
    const val = Number(match[2]);
    if (Number.isFinite(val)) {
      out.set(match[1], val);
    }
  }
  return out;
}

function formatBitrateBps(bps: number): string {
  if (!Number.isFinite(bps) || bps <= 0) return '0 kbps';
  if (bps >= 1_000_000) return `${(bps / 1_000_000).toFixed(1)} Mbps`;
  return `${Math.round(bps / 1000)} kbps`;
}

function parseVersionFromBody(body: string): string | null {
  try {
    const parsed = JSON.parse(body) as { version?: string };
    if (typeof parsed.version === 'string' && parsed.version.trim()) {
      // Shorten commit hashes like "2.3.295-g8d5c0037b" -> "2.3.295"
      return parsed.version.trim().replace(/-g[0-9a-f]{6,}$/i, '');
    }
  } catch {
    // ignore invalid JSON
  }
  return null;
}

async function checkJitsiWeb(settings: StoredJitsiSettings, checkedAt: string): Promise<JitsiModuleHealthDTO> {
  const configured = normalizeModuleBaseUrl(settings.jitsiWebUrl);
  const fallback = settings.jitsiDomain
    ? `${settings.jitsiProtocol}://${settings.jitsiDomain}`
    : '';
  const base = configured || fallback;

  if (!base) {
    return {
      id: 'web',
      name: 'Jitsi Web',
      role: 'Web UI & API',
      status: 'unconfigured',
      endpoint: '',
      latencyMs: null,
      detail: 'Endpoint not configured',
      metrics: [],
      checkedAt,
    };
  }

  const [configRes, apiRes] = await Promise.all([
    httpProbe(`${base}/config.js`, 'GET'),
    httpProbe(`${base}/external_api.js`, 'HEAD'),
  ]);

  const configOk = configRes.ok && configRes.body.includes('config');
  const apiOk = apiRes.ok;

  let status: JitsiModuleStatus;
  let detail: string;
  if (configOk && apiOk) {
    status = 'ok';
    detail = 'Operating normally';
  } else if (configOk || apiOk) {
    status = 'degraded';
    detail = !configOk
      ? `config.js unavailable (${configRes.error || `HTTP ${configRes.status}`})`
      : `external_api.js unavailable (${apiRes.error || `HTTP ${apiRes.status}`})`;
  } else {
    status = 'down';
    detail = configRes.error || (configRes.status ? `HTTP ${configRes.status}` : 'Service unavailable');
  }

  const metrics: JitsiModuleMetric[] = [];
  if (status !== 'down') {
    metrics.push({
      label: 'config.js',
      value: configOk ? 'OK' : 'Fail',
      tone: configOk ? 'emerald' : 'rose',
    });
    metrics.push({
      label: 'API',
      value: apiOk ? 'OK' : 'Fail',
      tone: apiOk ? 'emerald' : 'rose',
    });
    const domainMatch = /config\.hosts\.domain\s*=\s*['"]([^'"]+)['"]/.exec(configRes.body);
    if (domainMatch && domainMatch[1] && domainMatch[1] !== settings.xmppDomain) {
      metrics.push({
        label: 'XMPP in config.js',
        value: domainMatch[1],
        tone: 'amber',
      });
    }
  }

  return {
    id: 'web',
    name: 'Jitsi Web',
    role: 'Web UI & API',
    status,
    endpoint: base,
    latencyMs: configRes.ok ? configRes.latencyMs : apiRes.ok ? apiRes.latencyMs : null,
    detail,
    metrics,
    checkedAt,
  };
}

async function checkProsody(settings: StoredJitsiSettings, checkedAt: string): Promise<JitsiModuleHealthDTO> {
  const base = normalizeModuleBaseUrl(settings.prosodyUrl);
  if (!base) {
    return {
      id: 'prosody',
      name: 'Prosody',
      role: 'XMPP, JWT & Lobby',
      status: 'unconfigured',
      endpoint: '',
      latencyMs: null,
      detail: 'Endpoint not configured',
      metrics: [],
      checkedAt,
    };
  }

  let host = '';
  try {
    host = new URL(base).hostname;
  } catch {
    host = '';
  }

  const [wsRes, boshRes, xmppTcpOk] = await Promise.all([
    httpProbe(`${base}/xmpp-websocket`, 'GET'),
    httpProbe(`${base}/http-bind`, 'GET'),
    host ? tcpProbe(host, 5222) : Promise.resolve(false),
  ]);

  // Prosody responds 200 (info page) or 426 (Upgrade Required) on /xmpp-websocket
  const wsOk = wsRes.ok || wsRes.status === 426;
  const boshOk = boshRes.ok;

  let status: JitsiModuleStatus;
  let detail: string;
  if (wsOk && boshOk) {
    status = 'ok';
    detail = 'Operating normally';
  } else if (wsOk || boshOk) {
    status = 'degraded';
    detail = !wsOk ? 'WebSocket endpoint unavailable' : 'BOSH endpoint unavailable';
  } else {
    status = 'down';
    detail = wsRes.error || (wsRes.status ? `HTTP ${wsRes.status}` : 'Prosody unavailable');
  }

  const metrics: JitsiModuleMetric[] = [];
  if (status !== 'down') {
    metrics.push({
      label: 'WebSocket',
      value: wsOk ? 'OK' : 'Fail',
      tone: wsOk ? 'emerald' : 'rose',
    });
    metrics.push({
      label: 'BOSH',
      value: boshOk ? 'OK' : 'Fail',
      tone: boshOk ? 'emerald' : 'rose',
    });
    if (xmppTcpOk) {
      metrics.push({ label: 'XMPP :5222', value: 'OK', tone: 'emerald' });
    }
  }

  return {
    id: 'prosody',
    name: 'Prosody',
    role: 'XMPP, JWT & Lobby',
    status,
    endpoint: base,
    latencyMs: wsOk ? wsRes.latencyMs : boshOk ? boshRes.latencyMs : null,
    detail,
    metrics,
    checkedAt,
  };
}

async function checkJicofo(settings: StoredJitsiSettings, checkedAt: string): Promise<JitsiModuleHealthDTO> {
  const base = normalizeModuleBaseUrl(settings.jicofoUrl);
  if (!base) {
    return {
      id: 'jicofo',
      name: 'Jicofo',
      role: 'Conference Focus',
      status: 'unconfigured',
      endpoint: '',
      latencyMs: null,
      detail: 'Endpoint not configured',
      metrics: [],
      checkedAt,
    };
  }

  const [healthRes, versionRes, statsRes] = await Promise.all([
    httpProbe(`${base}/about/health`, 'GET'),
    httpProbe(`${base}/about/version`, 'GET'),
    httpProbe(`${base}/stats`, 'GET'),
  ]);

  const version = versionRes.ok ? parseVersionFromBody(versionRes.body) : null;
  let conferences: number | null = null;
  let participants: number | null = null;
  let bridgeCount: number | null = null;
  let operationalBridges: number | null = null;

  if (statsRes.ok && statsRes.body) {
    try {
      const s = JSON.parse(statsRes.body) as Record<string, unknown>;
      if (typeof s.conferences === 'number') conferences = s.conferences;
      if (typeof s.participants === 'number') participants = s.participants;
      const bs = s.bridge_selector as Record<string, unknown> | undefined;
      if (bs && typeof bs === 'object') {
        if (typeof bs.bridge_count === 'number') bridgeCount = bs.bridge_count;
        if (typeof bs.operational_bridge_count === 'number') {
          operationalBridges = bs.operational_bridge_count;
        }
      }
      if (bridgeCount === null && typeof s.bridges === 'number') {
        bridgeCount = s.bridges;
      }
    } catch {
      // ignore non-JSON stats
    }
  }

  let status: JitsiModuleStatus;
  let detail: string;

  if (healthRes.ok) {
    if (operationalBridges !== null && operationalBridges === 0) {
      status = 'degraded';
      detail = 'No active JVB bridges';
    } else if (bridgeCount !== null && bridgeCount === 0) {
      status = 'degraded';
      detail = 'JVB is not connected to Jicofo';
    } else {
      status = 'ok';
      detail = 'Operating normally';
    }
  } else if (healthRes.status === 404 && (statsRes.ok || versionRes.ok)) {
    status = 'ok';
    detail = 'REST API reachable (enable JICOFO_ENABLE_HEALTH_CHECKS=1 for health)';
  } else if (healthRes.status && healthRes.status >= 500) {
    status = 'degraded';
    const bodyMsg = healthRes.body.trim().slice(0, 120);
    detail = bodyMsg ? `Health check: ${bodyMsg}` : `Health check returned HTTP ${healthRes.status}`;
  } else {
    status = 'down';
    if (healthRes.errorCode === 'ECONNREFUSED') {
      detail = 'REST port unreachable (enable JICOFO_ENABLE_REST=1)';
    } else {
      detail = healthRes.error || (healthRes.status ? `HTTP ${healthRes.status}` : 'Jicofo unavailable');
    }
  }

  const metrics: JitsiModuleMetric[] = [];
  if (status !== 'down') {
    const shownBridges = operationalBridges ?? bridgeCount;
    if (shownBridges !== null) {
      metrics.push({
        label: 'JVB Bridges',
        value:
          bridgeCount !== null && operationalBridges !== null && operationalBridges !== bridgeCount
            ? `${operationalBridges}/${bridgeCount}`
            : String(shownBridges),
        tone: shownBridges > 0 ? 'emerald' : 'amber',
      });
    }
    if (conferences !== null) {
      metrics.push({ label: 'Confs', value: String(conferences) });
    }
    if (participants !== null) {
      metrics.push({ label: 'Users', value: String(participants) });
    }
  }

  return {
    id: 'jicofo',
    name: 'Jicofo',
    role: 'Conference Focus',
    status,
    endpoint: base,
    latencyMs: healthRes.status !== null ? healthRes.latencyMs : statsRes.ok ? statsRes.latencyMs : null,
    version,
    detail,
    metrics,
    checkedAt,
  };
}

async function checkJvb(settings: StoredJitsiSettings, checkedAt: string): Promise<JitsiModuleHealthDTO> {
  const base = normalizeModuleBaseUrl(settings.jvbUrl);
  if (!base) {
    return {
      id: 'jvb',
      name: 'JVB',
      role: 'WebRTC Media (SFU)',
      status: 'unconfigured',
      endpoint: '',
      latencyMs: null,
      detail: 'Endpoint not configured',
      metrics: [],
      checkedAt,
    };
  }

  const [healthRes, versionRes, metricsRes] = await Promise.all([
    httpProbe(`${base}/about/health`, 'GET'),
    httpProbe(`${base}/about/version`, 'GET'),
    httpProbe(`${base}/metrics`, 'GET', PROBE_TIMEOUT_MS, 'text/plain; version=0.0.4, text/plain, */*'),
  ]);

  const version = versionRes.ok ? parseVersionFromBody(versionRes.body) : null;
  const parsed = metricsRes.ok ? parsePrometheusMetrics(metricsRes.body) : new Map<string, number>();

  const jvbHealthy = parsed.get('jitsi_jvb_healthy');
  const gracefulShutdown = parsed.get('jitsi_jvb_graceful_shutdown');
  const conferences = parsed.get('jitsi_jvb_conferences');
  const endpoints = parsed.get('jitsi_jvb_current_endpoints');
  const inBitrate = parsed.get('jitsi_jvb_incoming_bitrate') ?? 0;
  const outBitrate = parsed.get('jitsi_jvb_outgoing_bitrate') ?? 0;
  const stress = parsed.get('jitsi_jvb_stress');
  const avgRtt = parsed.get('jitsi_jvb_average_rtt');
  const lossFraction = parsed.get('jitsi_jvb_loss_fraction');

  let status: JitsiModuleStatus;
  let detail: string;
  if (!healthRes.ok || jvbHealthy === 0) {
    status = 'down';
    detail =
      jvbHealthy === 0
        ? 'JVB reported unhealthy (healthy=0)'
        : healthRes.error || (healthRes.status ? `HTTP ${healthRes.status}` : 'JVB unavailable');
  } else if (gracefulShutdown === 1) {
    status = 'degraded';
    detail = 'Draining (graceful shutdown)';
  } else if (stress !== undefined && stress >= 0.85) {
    status = 'degraded';
    detail = `High load (${Math.round(stress * 100)}%)`;
  } else {
    status = 'ok';
    detail = 'Operating normally';
  }

  const metrics: JitsiModuleMetric[] = [];
  if (status !== 'down' && parsed.size > 0) {
    if (conferences !== undefined) {
      metrics.push({ label: 'Confs', value: String(Math.round(conferences)) });
    }
    if (endpoints !== undefined) {
      metrics.push({ label: 'Users', value: String(Math.round(endpoints)) });
    }
    const totalBitrate = inBitrate + outBitrate;
    metrics.push({ label: 'Traffic', value: formatBitrateBps(totalBitrate) });
    if (stress !== undefined) {
      const pct = Math.round(stress * 100);
      metrics.push({
        label: 'Load',
        value: `${pct}%`,
        tone: pct >= 85 ? 'rose' : pct >= 60 ? 'amber' : 'neutral',
      });
    }
    if (avgRtt !== undefined && avgRtt > 0) {
      metrics.push({
        label: 'RTT',
        value: `${Math.round(avgRtt)} ms`,
        tone: avgRtt > 250 ? 'amber' : 'neutral',
      });
    }
    if (lossFraction !== undefined && lossFraction > 0.001) {
      const lossPct = (lossFraction * 100).toFixed(1);
      metrics.push({
        label: 'Loss',
        value: `${lossPct}%`,
        tone: lossFraction >= 0.05 ? 'rose' : 'amber',
      });
    }
  }

  return {
    id: 'jvb',
    name: 'JVB',
    role: 'WebRTC Media (SFU)',
    status,
    endpoint: base,
    latencyMs: healthRes.ok ? healthRes.latencyMs : null,
    version,
    detail,
    metrics,
    checkedAt,
  };
}

async function checkTurnModule(
  settings: StoredJitsiSettings,
  checkedAt: string,
): Promise<JitsiModuleHealthDTO> {
  const res = await testTurnConnectivity(settings);
  const total = res.results.length;
  const passed = res.results.filter((r) => r.ok).length;
  const latencies = res.results.filter((r) => r.ok).map((r) => r.latencyMs);
  const avgLatency =
    latencies.length > 0
      ? Math.round(latencies.reduce((acc, v) => acc + v, 0) / latencies.length)
      : null;

  let status: JitsiModuleStatus;
  if (total === 0) {
    status = 'degraded';
  } else if (passed === total) {
    status = 'ok';
  } else if (passed > 0) {
    status = 'degraded';
  } else {
    status = 'down';
  }

  const endpointPreview = res.results.map((r) => `${r.host}:${r.port}`).slice(0, 2).join(', ');
  const metrics: JitsiModuleMetric[] =
    total > 0
      ? [
          {
            label: 'Nodes',
            value: `${passed}/${total}`,
            tone: passed === total ? 'emerald' : passed > 0 ? 'amber' : 'rose',
          },
          {
            label: 'Mode',
            value: settings.forceTurnRelay ? 'Force Relay' : 'Auto',
          },
        ]
      : [];

  return {
    id: 'turn',
    name: 'TURN / STUN',
    role: 'WebRTC Relay',
    status,
    endpoint: endpointPreview || 'No URLs configured',
    latencyMs: avgLatency,
    detail: res.message,
    metrics,
    checkedAt,
  };
}

export async function collectJitsiModulesReport(
  settings: StoredJitsiSettings,
  options?: { forceRefresh?: boolean },
): Promise<JitsiModulesReportDTO> {
  const cacheKey = JSON.stringify([
    settings.jitsiWebUrl,
    settings.jitsiProtocol,
    settings.jitsiDomain,
    settings.xmppDomain,
    settings.prosodyUrl,
    settings.jicofoUrl,
    settings.jvbUrl,
    settings.turnEnabled,
    settings.stunUrls,
    settings.turnUrls,
    settings.forceTurnRelay,
  ]);

  if (!options?.forceRefresh && cachedReport && cachedReport.key === cacheKey && cachedReport.expiresAt > Date.now()) {
    return cachedReport.report;
  }

  const checkedAt = new Date().toISOString();
  const tasks: Array<Promise<JitsiModuleHealthDTO>> = [
    checkJitsiWeb(settings, checkedAt),
    checkProsody(settings, checkedAt),
    checkJicofo(settings, checkedAt),
    checkJvb(settings, checkedAt),
  ];
  if (settings.turnEnabled) {
    tasks.push(checkTurnModule(settings, checkedAt));
  }

  const modules = await Promise.all(tasks);
  const configured = modules.filter((m) => m.status !== 'unconfigured');
  const healthyCount = configured.filter((m) => m.status === 'ok').length;
  const hasDown = configured.some((m) => m.status === 'down');
  const hasDegraded = configured.some((m) => m.status === 'degraded');

  const overallStatus: JitsiModulesReportDTO['overallStatus'] = hasDown
    ? 'down'
    : hasDegraded
      ? 'degraded'
      : 'ok';

  const report: JitsiModulesReportDTO = {
    overallStatus,
    healthyCount,
    totalCount: configured.length,
    checkedAt,
    modules,
  };

  cachedReport = {
    key: cacheKey,
    expiresAt: Date.now() + CACHE_TTL_MS,
    report,
  };

  return report;
}
