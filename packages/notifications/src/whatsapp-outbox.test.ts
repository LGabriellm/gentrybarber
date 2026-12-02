import { describe, expect, it, vi } from 'vitest';
import type { Prisma, PrismaClient } from '@platform/database';
import { cancelPendingWhatsAppNotifications, WhatsAppOutbox } from './whatsapp-outbox';
import type { WhatsAppProvider } from './whatsapp';

describe('cancelPendingWhatsAppNotifications', () => {
  it('skips only older appointment revisions on reschedule', async () => {
    const updateMany = vi.fn().mockResolvedValue({ count: 2 });
    const tx = { notification: { updateMany } } as unknown as Prisma.TransactionClient;

    await cancelPendingWhatsAppNotifications(tx, 'tenant_1', 'apt_1', { maxVersionExclusive: 3 });

    expect(updateMany).toHaveBeenCalledWith({
      where: {
        tenantId: 'tenant_1',
        appointmentId: 'apt_1',
        channel: 'WHATSAPP',
        templateKey: { in: ['booking.confirmation', 'booking.customer_reminder', 'booking.barber_reminder'] },
        status: 'PENDING',
        appointmentVersion: { lt: 3 },
      },
      data: {
        status: 'SKIPPED',
        lastError: 'NO_LONGER_ELIGIBLE',
      },
    });
  });

  it('skips all pending WhatsApp jobs for an appointment on cancel', async () => {
    const updateMany = vi.fn().mockResolvedValue({ count: 3 });
    const tx = { notification: { updateMany } } as unknown as Prisma.TransactionClient;

    await cancelPendingWhatsAppNotifications(tx, 'tenant_1', 'apt_1');

    expect(updateMany).toHaveBeenCalledWith({
      where: {
        tenantId: 'tenant_1',
        appointmentId: 'apt_1',
        channel: 'WHATSAPP',
        templateKey: { in: ['booking.confirmation', 'booking.customer_reminder', 'booking.barber_reminder'] },
        status: 'PENDING',
      },
      data: {
        status: 'SKIPPED',
        lastError: 'NO_LONGER_ELIGIBLE',
      },
    });
  });
});

describe('WhatsAppOutbox.runOnce', () => {
  it('throttles stuck-PROCESSING recovery updates to at most once every 30 seconds', async () => {
    let clockMs = 1_750_000_000_000;
    const updateMany = vi.fn().mockResolvedValue({ count: 0 });
    const queryRaw = vi.fn().mockResolvedValue([]);
    const db = {
      notification: { updateMany },
      $transaction: vi.fn(async (cb: (tx: unknown) => Promise<unknown>) => cb({ $queryRaw: queryRaw })),
    } as unknown as PrismaClient;
    const provider = { send: vi.fn() } as unknown as WhatsAppProvider;
    const outbox = new WhatsAppOutbox(db, provider, () => new Date(clockMs));

    await outbox.runOnce();
    clockMs += 5_000;
    await outbox.runOnce();
    expect(updateMany).toHaveBeenCalledTimes(1);

    clockMs += 30_000;
    await outbox.runOnce();
    expect(updateMany).toHaveBeenCalledTimes(2);
  });
});
