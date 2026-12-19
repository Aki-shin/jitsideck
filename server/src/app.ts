import fs from 'node:fs';
import path from 'node:path';
import Fastify, { type FastifyInstance } from 'fastify';
import cors from '@fastify/cors';
import fastifyStatic from '@fastify/static';
import websocket from '@fastify/websocket';
import { env } from './config/env.js';
import { getDb, initSchema } from './db/client.js';
import { seedDatabase } from './db/seed.js';
import { authRoutes } from './routes/auth.routes.js';
import { brandingRoutes } from './routes/branding.routes.js';
import { contactsRoutes } from './routes/contacts.routes.js';
import { invitesRoutes } from './routes/invites.routes.js';
import { presetsRoutes } from './routes/presets.routes.js';
import { pushRoutes } from './routes/push.routes.js';
import { rolesRoutes } from './routes/roles.routes.js';
import { roomsRoutes } from './routes/rooms.routes.js';
import { sessionsRoutes } from './routes/sessions.routes.js';
import { settingsRoutes } from './routes/settings.routes.js';
import { usersRoutes } from './routes/users.routes.js';
import { webhooksRoutes } from './routes/webhooks.routes.js';
import { authenticateTokenString, consumeWsTicket } from './services/auth.service.js';
import { getStoredSettings } from './services/jitsi-jwt.service.js';
import { ensureSystemRoles } from './services/roles.service.js';
import { realtimeHub } from './services/realtime.service.js';
import { startTempRoomCleanupWorker } from './services/room-cleanup.service.js';

export interface BuildAppOptions {
  dbPath?: string;
  logger?: boolean;
  serveClient?: boolean;
}

function redactSensitiveUrl(rawUrl: string | undefined): string {
  if (!rawUrl) return '';
  return rawUrl.replace(/([?&](?:token|ticket|sso_code|code)=)[^&]+/gi, '$1[REDACTED]');
}

function isAllowedCorsOrigin(origin: string): boolean {
  const settings = getStoredSettings();
  const allowed = new Set<string>();

  try {
    allowed.add(new URL(settings.appPublicUrl).origin);
  } catch {
    // ignore invalid URL
  }
  try {
    allowed.add(new URL(`${settings.jitsiProtocol}://${settings.jitsiDomain}`).origin);
  } catch {
    // ignore invalid URL
  }

  if (allowed.has(origin)) return true;

  if (env.nodeEnv !== 'production') {
    if (/^https?:\/\/(localhost|127\.0\.0\.1)(:\d+)?$/i.test(origin)) {
      return true;
    }
  }
  return false;
}

export async function buildApp(options: BuildAppOptions = {}): Promise<FastifyInstance> {
  const db = getDb(options.dbPath);
  initSchema(db);
  ensureSystemRoles();
  seedDatabase();

  const loggerOption =
    options.logger === false
      ? false
      : {
          level: options.logger === true ? 'info' : env.nodeEnv === 'test' ? 'silent' : 'warn',
          serializers: {
            req(req: { method?: string; url?: string; hostname?: string; remoteAddress?: string }) {
              return {
                method: req.method,
                url: redactSensitiveUrl(req.url),
                hostname: req.hostname,
                remoteAddress: req.remoteAddress,
              };
            },
          },
        };

  const app = Fastify({
    trustProxy: true,
    logger: env.nodeEnv === 'test' && options.logger === undefined ? false : loggerOption,
  });

  const cleanupTimer = startTempRoomCleanupWorker(30_000);
  app.addHook('onClose', async () => {
    clearInterval(cleanupTimer);
  });

  await app.register(cors, {
    origin: (origin, cb) => {
      if (!origin || isAllowedCorsOrigin(origin)) {
        cb(null, true);
      } else {
        cb(null, false);
      }
    },
    credentials: true,
  });

  await app.register(websocket);

  // Healthcheck
  app.get('/api/health', async () => ({
    status: 'ok',
    service: 'jitsideck-api',
    wsClients: realtimeHub.getConnectedCount(),
    timestamp: new Date().toISOString(),
  }));

  // Realtime WebSocket endpoint — requires a valid single-use WS ticket or Bearer/query JWT
  app.get('/ws', { websocket: true }, async (socket, request) => {
    const query = request.query as { ticket?: string; token?: string } | undefined;
    let authedUser = null;

    if (query?.ticket) {
      authedUser = consumeWsTicket(query.ticket);
    } else if (query?.token) {
      authedUser = await authenticateTokenString(query.token);
    } else if (
      typeof request.headers.authorization === 'string' &&
      request.headers.authorization.startsWith('Bearer ')
    ) {
      authedUser = await authenticateTokenString(request.headers.authorization.slice(7).trim());
    }

    if (!authedUser) {
      socket.close(4401, 'Unauthorized');
      return;
    }

    realtimeHub.addClient(socket, authedUser.id);
    socket.send(
      JSON.stringify({
        type: 'connected',
        payload: { message: 'JitsiDeck Realtime Hub connected', userId: authedUser.id },
        timestamp: new Date().toISOString(),
      }),
    );
  });

  // Register REST API routes
  await app.register(authRoutes);
  await app.register(brandingRoutes);
  await app.register(rolesRoutes);
  await app.register(usersRoutes);
  await app.register(contactsRoutes);
  await app.register(pushRoutes);
  await app.register(presetsRoutes);
  await app.register(roomsRoutes);
  await app.register(invitesRoutes);
  await app.register(sessionsRoutes);
  await app.register(webhooksRoutes);
  await app.register(settingsRoutes);

  // Serve compiled frontend SPA in production with aggressive immutable asset caching
  const clientDist = path.join(env.workspaceRoot, 'client', 'dist');
  if ((options.serveClient ?? env.nodeEnv === 'production') && fs.existsSync(clientDist)) {
    await app.register(fastifyStatic, {
      root: clientDist,
      prefix: '/',
      cacheControl: false,
      setHeaders: (res, filePath) => {
        const normalized = filePath.replace(/\\/g, '/');
        if (normalized.includes('/assets/')) {
          res.setHeader('Cache-Control', 'public, max-age=31536000, immutable');
        } else if (
          normalized.endsWith('/favicon.svg') ||
          normalized.endsWith('/favicon.ico') ||
          normalized.endsWith('/apple-touch-icon.png') ||
          normalized.endsWith('/brand-bg.svg') ||
          normalized.endsWith('/brand-logo.svg')
        ) {
          res.setHeader('Cache-Control', 'public, max-age=604800');
          res.setHeader('Cross-Origin-Resource-Policy', 'cross-origin');
        } else if (
          normalized.endsWith('/index.html') ||
          normalized.endsWith('/sw.js') ||
          normalized.endsWith('/manifest.webmanifest')
        ) {
          res.setHeader('Cache-Control', 'no-cache');
        }
      },
    });

    app.setNotFoundHandler((request, reply) => {
      if (request.url.startsWith('/api/') || request.url.startsWith('/ws')) {
        return reply.code(404).send({ error: 'API route not found' });
      }
      reply.header('Cache-Control', 'no-cache');
      return reply.sendFile('index.html');
    });
  }

  return app;
}
