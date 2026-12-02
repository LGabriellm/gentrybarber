import { createHmac } from 'node:crypto';
import { beforeEach, describe, expect, it, vi } from 'vitest';
import { handleZernioWebhookEvent, resetZernioWebhookReplayCacheForTests } from './zernio-webhook';
import type { FoundationServices } from './services';

const secret = 'zernio_test_webhook_secret_123456';

function sign(raw: string): string {
  return createHmac('sha256', secret).update(raw).digest('hex');
}

function makeServices() {
  const tenantFindUnique = vi.fn();
  const tenantUpdate = vi.fn().mockReturnValue('tenantUpdateOp');
  const auditCreate = vi.fn().mockReturnValue('auditCreateOp');
  const notificationFindMany = vi.fn().mockResolvedValue([{ tenantId: 'tenant_imperial' }]);
  const notificationUpdateMany = vi.fn().mockResolvedValue({ count: 1 });
  const transaction = vi.fn().mockResolvedValue([]);
  const services = {
    db: {
      tenant: { findUnique: tenantFindUnique, update: tenantUpdate },
      auditLog: { create: auditCreate },
      notification: { findMany: notificationFindMany, updateMany: notificationUpdateMany },
      $transaction: transaction,
    },
  } as unknown as FoundationServices;
  return { services, tenantFindUnique, tenantUpdate, auditCreate, notificationFindMany, notificationUpdateMany, transaction };
}

describe('Zernio webhook handler', () => {
  beforeEach(() => {
    resetZernioWebhookReplayCacheForTests();
  });

  it('fails closed with 503 when ZERNIO_WEBHOOK_SECRET is not configured', async () => {
    const { services } = makeServices();
    const res = await handleZernioWebhookEvent(services, '{}', '0'.repeat(64), {});
    expect(res.status).toBe(503);
  });

  it('rejects missing or invalid signatures with 401', async () => {
    const { services } = makeServices();
    const body = JSON.stringify({ event: 'account.disconnected' });
    expect((await handleZernioWebhookEvent(services, body, undefined, { ZERNIO_WEBHOOK_SECRET: secret })).status).toBe(401);
    expect((await handleZernioWebhookEvent(services, body, 'f'.repeat(64), { ZERNIO_WEBHOOK_SECRET: secret })).status).toBe(401);
  });

  it('rejects malformed payloads with 400 after signature check', async () => {
    const { services } = makeServices();
    const invalidJson = '{bad json';
    expect((await handleZernioWebhookEvent(services, invalidJson, sign(invalidJson), { ZERNIO_WEBHOOK_SECRET: secret })).status).toBe(400);
    const missingEvent = JSON.stringify({ hello: 'world' });
    expect((await handleZernioWebhookEvent(services, missingEvent, sign(missingEvent), { ZERNIO_WEBHOOK_SECRET: secret })).status).toBe(400);
  });

  it('detaches tenant WhatsApp account and pauses automation on account.disconnected and deduplicates replays', async () => {
    const { services, tenantFindUnique, tenantUpdate, auditCreate, transaction } = makeServices();
    tenantFindUnique.mockResolvedValue({ id: 'tenant_imperial' });
    const body = JSON.stringify({
      id: 'evt_disc_1',
      event: 'account.disconnected',
      data: { accountId: 'acc_999888', status: 'disconnected' },
    });

    const res = await handleZernioWebhookEvent(services, body, sign(body), { ZERNIO_WEBHOOK_SECRET: secret });
    expect(res).toEqual({ status: 200, body: { received: true, handled: 'account_disconnected' } });
    expect(tenantFindUnique).toHaveBeenCalledWith({
      where: { zernioAccountId: 'acc_999888' },
      select: { id: true },
    });
    expect(tenantUpdate).toHaveBeenCalledWith({
      where: { id: 'tenant_imperial' },
      data: { zernioAccountId: null, zernioPhone: null, whatsappAutomationPaused: true },
    });
    expect(auditCreate).toHaveBeenCalledWith({
      data: {
        tenantId: 'tenant_imperial',
        actorUserId: null,
        action: 'whatsapp.webhook_account_disconnected',
        resource: 'Tenant',
        resourceId: 'tenant_imperial',
      },
    });
    expect(transaction).toHaveBeenCalledTimes(1);

    // Replaying the same eventId must be deduplicated without mutating again
    const replay = await handleZernioWebhookEvent(services, body, sign(body), { ZERNIO_WEBHOOK_SECRET: secret });
    expect(replay).toEqual({ status: 200, body: { received: true, handled: 'duplicate' } });
    expect(transaction).toHaveBeenCalledTimes(1);
  });

  it('scopes delivery failure mutation strictly by tenantId', async () => {
    const { services, tenantFindUnique, notificationUpdateMany } = makeServices();
    tenantFindUnique.mockResolvedValue({ id: 'tenant_studio' });
    const body = JSON.stringify({
      id: 'evt_fail_1',
      event: 'whatsapp.message.failed',
      data: { accountId: 'acc_studio', messageId: 'wamid.test_123', status: 'failed' },
    });

    const res = await handleZernioWebhookEvent(services, body, `sha256=${sign(body)}`, { ZERNIO_WEBHOOK_SECRET: secret });
    expect(res).toEqual({ status: 200, body: { received: true, handled: 'delivery_failed' } });
    expect(notificationUpdateMany).toHaveBeenCalledWith({
      where: {
        tenantId: 'tenant_studio',
        channel: 'WHATSAPP',
        templateKey: { in: ['booking.confirmation', 'booking.customer_reminder', 'booking.barber_reminder'] },
        providerMessageId: 'wamid.test_123',
        status: { in: ['SENT', 'UNKNOWN'] },
      },
      data: {
        status: 'FAILED',
        lastError: 'DELIVERY_FAILED',
      },
    });
  });

  it('ignores delivery failure when accountId does not match any tenant or messageId is ambiguous across tenants', async () => {
    const { services, tenantFindUnique, notificationFindMany, notificationUpdateMany } = makeServices();
    tenantFindUnique.mockResolvedValue(null);
    const unknownAccBody = JSON.stringify({
      id: 'evt_fail_unknown',
      event: 'whatsapp.message.failed',
      data: { accountId: 'acc_missing', messageId: 'wamid.test_456', status: 'failed' },
    });
    const res1 = await handleZernioWebhookEvent(services, unknownAccBody, sign(unknownAccBody), { ZERNIO_WEBHOOK_SECRET: secret });
    expect(res1).toEqual({ status: 200, body: { received: true, handled: 'ignored' } });
    expect(notificationUpdateMany).not.toHaveBeenCalled();

    notificationFindMany.mockResolvedValue([{ tenantId: 'tenant_a' }, { tenantId: 'tenant_b' }]);
    const ambiguousBody = JSON.stringify({
      id: 'evt_fail_ambiguous',
      event: 'whatsapp.message.failed',
      data: { messageId: 'wamid.shared', status: 'failed' },
    });
    const res2 = await handleZernioWebhookEvent(services, ambiguousBody, sign(ambiguousBody), { ZERNIO_WEBHOOK_SECRET: secret });
    expect(res2).toEqual({ status: 200, body: { received: true, handled: 'ignored' } });
    expect(notificationUpdateMany).not.toHaveBeenCalled();
  });

  it('acknowledges unrelated valid events without mutating state', async () => {
    const { services, tenantFindUnique, notificationUpdateMany } = makeServices();
    const body = JSON.stringify({
      id: 'evt_tpl_1',
      event: 'whatsapp.template.status_updated',
      data: { templateName: 'booking_confirmation', status: 'APPROVED' },
    });

    const res = await handleZernioWebhookEvent(services, body, sign(body), { ZERNIO_WEBHOOK_SECRET: secret });
    expect(res).toEqual({ status: 200, body: { received: true, handled: 'ignored' } });
    expect(tenantFindUnique).not.toHaveBeenCalled();
    expect(notificationUpdateMany).not.toHaveBeenCalled();
  });
});
