import type { FastifyInstance } from 'fastify';
import { z } from 'zod';
import { requireAuth } from '../services/auth.service.js';
import { createRateLimiter } from '../services/rate-limit.service.js';
import { realtimeHub } from '../services/realtime.service.js';
import {
  countUserPushSubscriptions,
  getVapidPublicKey,
  removePushSubscription,
  sendWebPushToUser,
  upsertPushSubscription,
} from '../services/web-push.service.js';

const testPushLimiter = createRateLimiter({
  windowMs: 60_000,
  max: 10,
  message: 'Too many test notifications. Please wait a moment.',
});

const subscribeSchema = z.object({
  endpoint: z
    .string()
    .url('Invalid push endpoint URL')
    .refine((url) => url.startsWith('https://') || url.startsWith('http://127.0.0.1'), {
      message: 'Push endpoint must use HTTPS',
    }),
  keys: z.object({
    p256dh: z.string().min(40).max(200),
    auth: z.string().min(16).max(64),
  }),
});

const unsubscribeSchema = z.object({
  endpoint: z.string().min(8).max(2000),
});

export async function pushRoutes(app: FastifyInstance): Promise<void> {
  app.get('/api/push/config', { preHandler: requireAuth }, async (request) => {
    return {
      enabled: true,
      publicKey: getVapidPublicKey(),
      subscriptionCount: countUserPushSubscriptions(request.authUser!.id),
    };
  });

  app.post('/api/push/subscribe', { preHandler: requireAuth }, async (request, reply) => {
    const parsed = subscribeSchema.safeParse(request.body);
    if (!parsed.success) {
      return reply
        .code(400)
        .send({ error: parsed.error.issues[0]?.message ?? 'Invalid push subscription' });
    }
    try {
      const subscriptionCount = upsertPushSubscription({
        userId: request.authUser!.id,
        endpoint: parsed.data.endpoint,
        p256dh: parsed.data.keys.p256dh,
        auth: parsed.data.keys.auth,
        userAgent: typeof request.headers['user-agent'] === 'string' ? request.headers['user-agent'] : null,
      });
      realtimeHub.broadcast({
        type: 'presence.updated',
        payload: {
          userId: request.authUser!.id,
          status: realtimeHub.getUserPresence(request.authUser!.id),
          hasPush: subscriptionCount > 0,
        },
      });
      return { ok: true, subscriptionCount };
    } catch (err) {
      return reply
        .code(400)
        .send({ error: err instanceof Error ? err.message : 'Invalid push subscription' });
    }
  });

  app.post('/api/push/unsubscribe', { preHandler: requireAuth }, async (request, reply) => {
    const parsed = unsubscribeSchema.safeParse(request.body);
    if (!parsed.success) {
      return reply.code(400).send({ error: 'Invalid push endpoint' });
    }
    const subscriptionCount = removePushSubscription(request.authUser!.id, parsed.data.endpoint);
    realtimeHub.broadcast({
      type: 'presence.updated',
      payload: {
        userId: request.authUser!.id,
        status: realtimeHub.getUserPresence(request.authUser!.id),
        hasPush: subscriptionCount > 0,
      },
    });
    return { ok: true, subscriptionCount };
  });

  app.post(
    '/api/push/test',
    { preHandler: [requireAuth, testPushLimiter] },
    async (request, reply) => {
      const result = await sendWebPushToUser(
        request.authUser!.id,
        {
          type: 'push.test',
          title: 'JitsiDeck Push active',
          body: 'Incoming calls will wake this device even when the app is closed.',
          url: '/settings',
          tag: 'jitsideck-push-test',
          requireInteraction: false,
        },
        { ttl: 30, urgency: 'high', topic: 'jitsideck-test' },
      );

      if (result.sent === 0 && result.failed === 0 && result.cleaned === 0) {
        return reply.code(400).send({ error: 'No subscribed push devices found for your account' });
      }
      return { ok: result.sent > 0, ...result };
    },
  );
}
