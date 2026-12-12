import type { FastifyReply, FastifyRequest } from 'fastify';

interface RateBucket {
  count: number;
  resetAt: number;
}

export function createRateLimiter(options: { windowMs: number; max: number; message?: string }) {
  const buckets = new Map<string, RateBucket>();

  return async (request: FastifyRequest, reply: FastifyReply): Promise<void> => {
    const now = Date.now();
    // Periodic lightweight cleanup to prevent unbounded growth
    if (buckets.size > 2000) {
      for (const [key, b] of buckets.entries()) {
        if (b.resetAt <= now) buckets.delete(key);
      }
    }

    // Prefer X-Real-IP overwritten authoritatively by Caddy; fallback to rightmost X-Forwarded-For entry
    const realIp = request.headers['x-real-ip'];
    const fwd = request.headers['x-forwarded-for'];
    let clientIp = request.ip || 'unknown';
    if (typeof realIp === 'string' && realIp.trim().length > 0) {
      clientIp = realIp.trim();
    } else if (typeof fwd === 'string' && fwd.trim().length > 0) {
      const parts = fwd
        .split(',')
        .map((p) => p.trim())
        .filter(Boolean);
      if (parts.length > 0) {
        clientIp = parts[parts.length - 1];
      }
    }

    const current = buckets.get(clientIp);
    if (!current || current.resetAt <= now) {
      buckets.set(clientIp, { count: 1, resetAt: now + options.windowMs });
      return;
    }

    current.count += 1;
    if (current.count > options.max) {
      const retryAfterSec = Math.max(1, Math.ceil((current.resetAt - now) / 1000));
      reply
        .code(429)
        .header('Retry-After', String(retryAfterSec))
        .send({
          error:
            options.message ??
            `Too many attempts. Please try again in ${retryAfterSec}s.`,
        });
    }
  };
}
