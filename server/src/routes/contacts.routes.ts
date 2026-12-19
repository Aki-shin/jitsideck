import type { FastifyInstance } from 'fastify';
import { z } from 'zod';
import { requireAuth } from '../services/auth.service.js';
import {
  DirectCallError,
  acceptDirectCall,
  cancelDirectCall,
  declineDirectCall,
  listContactsForUser,
  startDirectCall,
  updateUserCallState,
} from '../services/direct-calls.service.js';
import { createRateLimiter } from '../services/rate-limit.service.js';

const startCallLimiter = createRateLimiter({
  windowMs: 60_000,
  max: 20,
  message: 'Too many call requests. Please wait a moment.',
});

const startDirectCallSchema = z.object({
  calleeId: z.string().min(1, 'Select a contact'),
  mode: z.enum(['AUDIO', 'VIDEO']).default('VIDEO'),
});

const callStateSchema = z.object({
  roomSlug: z.string().min(1).max(160),
  inCall: z.boolean(),
});

export async function contactsRoutes(app: FastifyInstance): Promise<void> {
  app.get('/api/contacts', { preHandler: requireAuth }, async (request) => {
    return listContactsForUser(request.authUser!.id);
  });

  app.post(
    '/api/contacts/call',
    { preHandler: [requireAuth, startCallLimiter] },
    async (request, reply) => {
      const parsed = startDirectCallSchema.safeParse(request.body);
      if (!parsed.success) {
        return reply
          .code(400)
          .send({ error: parsed.error.issues[0]?.message ?? 'Invalid call request' });
      }
      try {
        const call = startDirectCall(request.authUser!, parsed.data.calleeId, parsed.data.mode);
        return reply.code(201).send({ call });
      } catch (err) {
        if (err instanceof DirectCallError) {
          return reply.code(err.statusCode).send({ error: err.message });
        }
        throw err;
      }
    },
  );

  app.post('/api/calls/:id/accept', { preHandler: requireAuth }, async (request, reply) => {
    const { id } = request.params as { id: string };
    try {
      const call = acceptDirectCall(id, request.authUser!.id);
      return { call };
    } catch (err) {
      if (err instanceof DirectCallError) {
        return reply.code(err.statusCode).send({ error: err.message });
      }
      throw err;
    }
  });

  app.post('/api/calls/:id/decline', { preHandler: requireAuth }, async (request, reply) => {
    const { id } = request.params as { id: string };
    try {
      const call = declineDirectCall(id, request.authUser!.id);
      return { call };
    } catch (err) {
      if (err instanceof DirectCallError) {
        return reply.code(err.statusCode).send({ error: err.message });
      }
      throw err;
    }
  });

  app.post('/api/calls/:id/cancel', { preHandler: requireAuth }, async (request, reply) => {
    const { id } = request.params as { id: string };
    try {
      const call = cancelDirectCall(id, request.authUser!.id);
      return { call };
    } catch (err) {
      if (err instanceof DirectCallError) {
        return reply.code(err.statusCode).send({ error: err.message });
      }
      throw err;
    }
  });

  app.post('/api/contacts/call-state', { preHandler: requireAuth }, async (request, reply) => {
    const parsed = callStateSchema.safeParse(request.body);
    if (!parsed.success) {
      return reply.code(400).send({ error: 'Invalid call state payload' });
    }
    updateUserCallState(request.authUser!.id, parsed.data.roomSlug, parsed.data.inCall);
    return { ok: true };
  });
}
