import { createHmac, timingSafeEqual } from 'node:crypto';
import rateLimit from '@fastify/rate-limit';
import type { FastifyInstance, FastifyRequest } from 'fastify';
import { createRedisClient } from '@platform/notifications';
import type { PlatformConfig } from '@platform/config';

const ipPattern = /^[a-fA-F0-9:.]{2,64}$/;

export function resolveVerifiedClientIp(request: FastifyRequest, internalProxySecret?: string): string {
  if (internalProxySecret && internalProxySecret.length >= 32) {
    const rawIp = request.headers['x-platform-forwarded-ip'];
    const rawSig = request.headers['x-platform-forwarded-ip-sig'];
    if (typeof rawIp === 'string' && typeof rawSig === 'string' && ipPattern.test(rawIp) && /^[a-f0-9]{64}$/i.test(rawSig)) {
      const expected = createHmac('sha256', internalProxySecret).update(rawIp).digest('hex');
      const providedBuf = Buffer.from(rawSig.toLowerCase(), 'utf8');
      const expectedBuf = Buffer.from(expected, 'utf8');
      if (providedBuf.length === expectedBuf.length && timingSafeEqual(providedBuf, expectedBuf)) {
        return rawIp;
      }
    }
  }
  return request.ip;
}

const strictPostRoutes = new Set([
  '/v1/public/booking/appointments',
  '/v1/sdk/tenants/:slug/bookings',
  '/v1/tenants/:slug/whatsapp/connect',
  '/v1/tenants/:slug/whatsapp/sync',
  '/v1/tenants/:slug/whatsapp/disconnect',
]);

/** Every replica must use the same Redis database and namespace. No local fallback. */
export async function registerAbuseProtection(server: FastifyInstance, config: PlatformConfig, max = config.RATE_LIMIT_MAX) {
  const redis = createRedisClient(config.REDIS_URL);
  redis.options.commandTimeout = 2_000;
  redis.on('error', () => server.log.warn('Rate limit Redis unavailable'));
  server.addHook('onClose', async () => { redis.disconnect(); });
  try { await redis.ping(); } catch { redis.disconnect(); throw new Error('Rate limit Redis unavailable'); }
  redis.options.enableOfflineQueue = false;
  server.addHook('onRoute', route => {
    if (route.url === '/health' || route.url === '/ready' || route.url === '/internal/tls/authorize') {
      route.config = { ...route.config, rateLimit: false };
    }
    if (route.method === 'POST' && strictPostRoutes.has(route.url)) {
      route.config = { ...route.config, rateLimit: { max: 6, timeWindow: 60_000 } };
    }
  });
  server.addHook('onRequest', async (request, reply) => {
    if (request.routeOptions.url !== '/health' && redis.status !== 'ready') return reply.code(503).send({ error: 'SERVICE_UNAVAILABLE' });
    if (request.routeOptions.url === '/ready') {
      try { await redis.ping(); } catch { return reply.code(503).send({ error: 'SERVICE_UNAVAILABLE' }); }
    }
  });
  await server.register(rateLimit, {
    redis,
    nameSpace: config.RATE_LIMIT_NAMESPACE,
    max,
    timeWindow: config.RATE_LIMIT_WINDOW_MS,
    skipOnError: false,
    keyGenerator: request => resolveVerifiedClientIp(request, config.INTERNAL_PROXY_SECRET),
  });
  return redis;
}
