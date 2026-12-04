import type { FastifyInstance } from 'fastify';
import {
  parseZernioWebhookEvent,
  resolveZernioWebhookSecret,
  verifyZernioWebhookSignature,
  whatsappOutboxTemplateKeys,
} from '@platform/notifications';
import type { FoundationServices } from './services';

const disconnectedStatusRegex = /^(?:disconnected|revoked|suspended|expired|inactive|deleted|banned)$/i;
const PROCESSED_EVENT_TTL_SECONDS = 86_400;
const fallbackProcessedEvents = new Map<string, number>();

async function markEventProcessed(
  services: FoundationServices,
  eventId: string | null | undefined,
): Promise<boolean> {
  if (!eventId) return true;
  const redis = (services as { redis?: { set: (...args: unknown[]) => Promise<unknown> } }).redis;
  if (redis && typeof redis.set === 'function') {
    try {
      const result = await redis.set(`zernio:evt:${eventId}`, '1', 'EX', PROCESSED_EVENT_TTL_SECONDS, 'NX');
      return result === 'OK';
    } catch {
      // Fall through to bounded process-local guard if Redis is temporarily absent (e.g. unit tests)
    }
  }
  const now = Date.now();
  for (const [key, expiresAt] of fallbackProcessedEvents) {
    if (expiresAt <= now) fallbackProcessedEvents.delete(key);
  }
  if (fallbackProcessedEvents.has(eventId)) return false;
  if (fallbackProcessedEvents.size >= 5_000) {
    const oldest = fallbackProcessedEvents.keys().next().value;
    if (oldest) fallbackProcessedEvents.delete(oldest);
  }
  fallbackProcessedEvents.set(eventId, now + PROCESSED_EVENT_TTL_SECONDS * 1000);
  return true;
}

export function resetZernioWebhookReplayCacheForTests() {
  fallbackProcessedEvents.clear();
}

export async function handleZernioWebhookEvent(
  services: FoundationServices,
  rawBody: string | Buffer,
  signatureHeader: string | undefined,
  env: Record<string, string | undefined> = process.env,
): Promise<{ status: number; body: Record<string, unknown> }> {
  let secret: string | null;
  try {
    secret = resolveZernioWebhookSecret(env);
  } catch {
    return { status: 503, body: { error: 'WEBHOOK_UNAVAILABLE' } };
  }
  if (!secret) {
    return { status: 503, body: { error: 'WEBHOOK_UNAVAILABLE' } };
  }
  if (!verifyZernioWebhookSignature(rawBody, signatureHeader, secret)) {
    return { status: 401, body: { error: 'INVALID_SIGNATURE' } };
  }

  let json: unknown;
  try {
    const text = typeof rawBody === 'string' ? rawBody : rawBody.toString('utf8');
    json = JSON.parse(text);
  } catch {
    return { status: 400, body: { error: 'INVALID_PAYLOAD' } };
  }

  const parsed = parseZernioWebhookEvent(json);
  if (!parsed) {
    return { status: 400, body: { error: 'INVALID_PAYLOAD' } };
  }

  const isFresh = await markEventProcessed(services, parsed.eventId);
  if (!isFresh) {
    return { status: 200, body: { received: true, handled: 'duplicate' } };
  }

  const normalizedEvent = parsed.eventType.toLowerCase();
  const isAccountDisconnect =
    normalizedEvent === 'account.disconnected'
    || normalizedEvent === 'whatsapp.account.disconnected'
    || (
      (normalizedEvent === 'whatsapp.account.status_updated' || normalizedEvent === 'whatsapp.number.suspended')
      && (normalizedEvent === 'whatsapp.number.suspended' || Boolean(parsed.status && disconnectedStatusRegex.test(parsed.status)))
    );

  if (isAccountDisconnect && parsed.accountId) {
    const tenant = await services.db.tenant.findUnique({
      where: { zernioAccountId: parsed.accountId },
      select: { id: true },
    });
    if (tenant) {
      await services.db.$transaction([
        services.db.tenant.update({
          where: { id: tenant.id },
          data: {
            zernioAccountId: null,
            zernioPhone: null,
            whatsappAutomationPaused: true,
          },
        }),
        services.db.auditLog.create({
          data: {
            tenantId: tenant.id,
            actorUserId: null,
            action: 'whatsapp.webhook_account_disconnected',
            resource: 'Tenant',
            resourceId: tenant.id,
          },
        }),
      ]);
      if (typeof services.invalidatePublicSiteCache === 'function') {
        void services.invalidatePublicSiteCache(tenant.id);
      }
    }
    return { status: 200, body: { received: true, handled: 'account_disconnected' } };
  }

  const isDeliveryFailure =
    normalizedEvent === 'message.failed'
    || normalizedEvent === 'whatsapp.message.failed'
    || (
      (normalizedEvent === 'message.status_updated' || normalizedEvent === 'whatsapp.message.status_updated')
      && parsed.status?.toLowerCase() === 'failed'
    );

  if (isDeliveryFailure && parsed.messageId) {
    let scopedTenantId: string | undefined;
    if (parsed.accountId) {
      const tenant = await services.db.tenant.findUnique({
        where: { zernioAccountId: parsed.accountId },
        select: { id: true },
      });
      if (!tenant) {
        return { status: 200, body: { received: true, handled: 'ignored' } };
      }
      scopedTenantId = tenant.id;
    } else if (typeof services.db.notification.findMany === 'function') {
      const matches = await services.db.notification.findMany({
        where: {
          channel: 'WHATSAPP',
          templateKey: { in: [...whatsappOutboxTemplateKeys] },
          providerMessageId: parsed.messageId,
          status: { in: ['SENT', 'UNKNOWN'] },
        },
        select: { tenantId: true },
        take: 2,
      });
      const distinctTenants = new Set(matches.map(item => item.tenantId));
      if (distinctTenants.size !== 1) {
        return { status: 200, body: { received: true, handled: 'ignored' } };
      }
      scopedTenantId = matches[0]!.tenantId;
    }

    await services.db.notification.updateMany({
      where: {
        ...(scopedTenantId ? { tenantId: scopedTenantId } : {}),
        channel: 'WHATSAPP',
        templateKey: { in: [...whatsappOutboxTemplateKeys] },
        providerMessageId: parsed.messageId,
        status: { in: ['SENT', 'UNKNOWN'] },
      },
      data: {
        status: 'FAILED',
        lastError: 'DELIVERY_FAILED',
      },
    });
    return { status: 200, body: { received: true, handled: 'delivery_failed' } };
  }

  return { status: 200, body: { received: true, handled: 'ignored' } };
}

/**
 * Registers POST /v1/webhooks/zernio inside an encapsulated Fastify plugin so its raw UTF-8 body
 * parser does not affect standard JSON parsing on other routes.
 */
export function registerZernioWebhookRoute(fastify: FastifyInstance, services: FoundationServices) {
  fastify.register(async instance => {
    instance.removeAllContentTypeParsers();
    instance.addContentTypeParser(
      ['application/json', 'application/*+json'],
      { parseAs: 'buffer' },
      (_req, body, done) => done(null, body),
    );
    instance.post('/v1/webhooks/zernio', { bodyLimit: 64 * 1024 }, async (request, reply) => {
      const rawBody = Buffer.isBuffer(request.body)
        ? request.body
        : typeof request.body === 'string'
          ? request.body
          : Buffer.alloc(0);
      const sigHeader = request.headers['x-zernio-signature'];
      const signature = Array.isArray(sigHeader) ? sigHeader[0] : sigHeader;
      const result = await handleZernioWebhookEvent(services, rawBody, signature);
      return reply.code(result.status).send(result.body);
    });
  });
}
