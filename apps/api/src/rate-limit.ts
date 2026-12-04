import { createHmac, timingSafeEqual } from 'node:crypto';
import { isIP } from 'node:net';
import rateLimit from '@fastify/rate-limit';
import type { FastifyInstance, FastifyRequest } from 'fastify';
import { createRedisClient } from '@platform/notifications';
import type { PlatformConfig } from '@platform/config';

const FORWARDED_IP_MAX_SKEW_SECONDS = 60;

export function resolveVerifiedClientIp(
  request: FastifyRequest,
  internalProxySecret?: string,
  nowMs = Date.now(),
): string {
  if (internalProxySecret && internalProxySecret.length >= 32) {
    const rawIp = request.headers['x-platform-forwarded-ip'];
    const rawTs = request.headers['x-platform-forwarded-ip-ts'];
    const rawSig = request.headers['x-platform-forwarded-ip-sig'];
    if (
      typeof rawIp === 'string'
      && typeof rawSig === 'string'
      && rawIp.length <= 64
      && isIP(rawIp) !== 0
      && /^[a-f0-9]{64}$/i.test(rawSig)
    ) {
      if (typeof rawTs === 'string' && /^\d{9,12}$/.test(rawTs)) {
        const tsSeconds = Number(rawTs);
        const nowSeconds = Math.floor(nowMs / 1000);
        if (Math.abs(nowSeconds - tsSeconds) <= FORWARDED_IP_MAX_SKEW_SECONDS) {
          const expected = createHmac('sha256', internalProxySecret).update(`${rawTs}:${rawIp}`).digest('hex');
          const providedBuf = Buffer.from(rawSig.toLowerCase(), 'utf8');
          const expectedBuf = Buffer.from(expected, 'utf8');
          if (providedBuf.length === expectedBuf.length && timingSafeEqual(providedBuf, expectedBuf)) {
            return rawIp;
          }
        }
      }
    }
  }
  return request.ip;
}

const strictPostRoutes = new Set([
  '/v1/public/booking/appointments',
  '/v1/public/booking/otp/send',
  '/v1/sdk/tenants/:slug/bookings',
  '/v1/tenants/:slug/whatsapp/connect',
  '/v1/tenants/:slug/whatsapp/sync',
  '/v1/tenants/:slug/whatsapp/disconnect',
  '/v1/tenants/:slug/whatsapp/test',
]);

const otpVerifyPostRoutes = new Set([
  '/v1/public/booking/otp/verify',
]);

const strictInfraPostRoutes = new Set([
  '/v1/admin/infra/vercel/redeploy',
  '/v1/admin/infra/vercel/domains/sync',
  '/v1/admin/infra/vps/restart',
  '/v1/admin/infra/vps/backup',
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
    if (route.url === '/health' || route.url === '/ready') {
      route.config = { ...route.config, rateLimit: false };
    }
    if (route.method === 'POST' && strictPostRoutes.has(route.url)) {
      route.config = { ...route.config, rateLimit: { max: 6, timeWindow: 60_000 } };
    }
    if (route.method === 'POST' && otpVerifyPostRoutes.has(route.url)) {
      route.config = { ...route.config, rateLimit: { max: 12, timeWindow: 60_000 } };
    }
    if (route.method === 'POST' && strictInfraPostRoutes.has(route.url)) {
      route.config = { ...route.config, rateLimit: { max: 3, timeWindow: 60_000 } };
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
