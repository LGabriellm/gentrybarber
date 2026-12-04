import type { Prisma, PrismaClient } from '@platform/database';
import { FeatureEngine, prismaFeatureSource } from '@platform/billing';
import { sanitizeWhatsAppParam, WhatsAppSendError, whatsappOutboxTemplateKeys, type WhatsAppOutboxTemplateKey, type WhatsAppProvider } from './whatsapp';

export const CUSTOMER_REMINDER_LEAD_MS = 60 * 60_000;
export const BARBER_REMINDER_LEAD_MS = 15 * 60_000;

export async function cancelPendingWhatsAppNotifications(
  tx: Prisma.TransactionClient,
  tenantId: string,
  appointmentId: string,
  options: { maxVersionExclusive?: number } = {},
) {
  await tx.notification.updateMany({
    where: {
      tenantId,
      appointmentId,
      channel: 'WHATSAPP',
      templateKey: { in: [...whatsappOutboxTemplateKeys] },
      status: 'PENDING',
      ...(options.maxVersionExclusive !== undefined ? { appointmentVersion: { lt: options.maxVersionExclusive } } : {}),
    },
    data: {
      status: 'SKIPPED',
      lastError: 'NO_LONGER_ELIGIBLE',
    },
  });
}

export async function enqueueWhatsAppNotifications(
  tx: Prisma.TransactionClient,
  tenantId: string,
  appointmentId: string,
  now: Date = new Date(),
  options: { customerOptIn?: boolean } = {},
) {
  const appointment = await tx.appointment.findFirst({
    where: { tenantId, id: appointmentId },
    include: { customer: true, professional: true, tenant: { select: { status: true, whatsappAutomationPaused: true } } },
  });
  if (!appointment || appointment.status !== 'CONFIRMED' || appointment.startsAt <= now) return;
  if (appointment.tenant.status !== 'ACTIVE' || appointment.tenant.whatsappAutomationPaused) return;
  if (!await new FeatureEngine(prismaFeatureSource(tx)).hasFeature(tenantId, 'whatsapp_automation')) return;

  const jobs: Prisma.NotificationCreateManyInput[] = [];

  if (appointment.customer.whatsappOptInAt && options.customerOptIn !== false) {
    jobs.push({
      tenantId,
      appointmentId,
      appointmentVersion: appointment.version,
      channel: 'WHATSAPP',
      recipient: appointment.customer.phone,
      templateKey: 'booking.confirmation',
      payload: {},
      scheduledAt: now,
      idempotencyKey: `wa:${tenantId}:${appointmentId}:${appointment.version}`,
    });

    const customerReminderAt = new Date(appointment.startsAt.getTime() - CUSTOMER_REMINDER_LEAD_MS);
    if (customerReminderAt > now) {
      jobs.push({
        tenantId,
        appointmentId,
        appointmentVersion: appointment.version,
        channel: 'WHATSAPP',
        recipient: appointment.customer.phone,
        templateKey: 'booking.customer_reminder',
        payload: {},
        scheduledAt: customerReminderAt,
        idempotencyKey: `wa:customer_reminder:${tenantId}:${appointmentId}:${appointment.version}`,
      });
    }
  }

  if (appointment.professional.active && appointment.professional.phone) {
    const barberReminderAt = new Date(Math.max(now.getTime(), appointment.startsAt.getTime() - BARBER_REMINDER_LEAD_MS));
    jobs.push({
      tenantId,
      appointmentId,
      appointmentVersion: appointment.version,
      channel: 'WHATSAPP',
      recipient: appointment.professional.phone,
      templateKey: 'booking.barber_reminder',
      payload: {},
      scheduledAt: barberReminderAt,
      idempotencyKey: `wa:barber_reminder:${tenantId}:${appointmentId}:${appointment.version}`,
    });
  }

  if (jobs.length > 0) {
    await tx.notification.createMany({ data: jobs, skipDuplicates: true });
  }
}

export const enqueueWhatsAppConfirmation = enqueueWhatsAppNotifications;

function isWhatsAppTemplateKey(value: string): value is WhatsAppOutboxTemplateKey {
  return (whatsappOutboxTemplateKeys as readonly string[]).includes(value);
}

/** PostgreSQL is the durable queue; no external request participates in booking commit. */
export class WhatsAppOutbox {
  constructor(
    private readonly db: PrismaClient,
    private readonly provider: WhatsAppProvider,
    private readonly now = () => new Date(),
  ) {}

  private async processJob(job: Prisma.NotificationGetPayload<object>): Promise<void> {
    const finish = (
      status: 'SENT' | 'FAILED' | 'UNKNOWN' | 'SKIPPED' | 'PENDING',
      lastError: string | null,
      extra: Prisma.NotificationUpdateManyMutationInput = {},
    ) =>
      this.db.notification.updateMany({
        where: { tenantId: job.tenantId, id: job.id, status: 'PROCESSING' },
        data: { status, lastError, ...extra },
      });

    try {
      const templateKey = isWhatsAppTemplateKey(job.templateKey) ? job.templateKey : 'booking.confirmation';
      const appointment = await this.db.appointment.findFirst({
        where: { tenantId: job.tenantId, id: job.appointmentId ?? '' },
        include: {
          customer: true,
          professional: true,
          location: true,
          tenant: true,
          services: { where: { tenantId: job.tenantId }, orderBy: { serviceId: 'asc' } },
        },
      });
      const featureGrants = appointment
        ? await new FeatureEngine(prismaFeatureSource(this.db)).resolveAll(job.tenantId, ['booking', 'whatsapp_automation'])
        : null;
      const baseEligible = Boolean(
        appointment
        && appointment.version === job.appointmentVersion
        && appointment.status === 'CONFIRMED'
        && appointment.startsAt > this.now()
        && appointment.location.active
        && appointment.tenant.status === 'ACTIVE'
        && !appointment.tenant.whatsappAutomationPaused
        && featureGrants?.booking.enabled
        && featureGrants?.whatsapp_automation.enabled,
      );

      const recipientEligible = Boolean(
        appointment && (
          templateKey === 'booking.barber_reminder'
            ? appointment.professional.active && appointment.professional.phone && appointment.professional.phone === job.recipient
            : appointment.customer.whatsappOptInAt && appointment.customer.phone === job.recipient
        ),
      );

      if (!appointment || !baseEligible || !recipientEligible) {
        await finish('SKIPPED', 'NO_LONGER_ELIGIBLE');
        if (job.appointmentId && job.appointmentVersion !== null) {
          const siblingTemplates = !baseEligible
            ? [...whatsappOutboxTemplateKeys]
            : templateKey === 'booking.barber_reminder'
              ? (['booking.barber_reminder'] as const)
              : (['booking.confirmation', 'booking.customer_reminder'] as const);
          await this.db.notification.updateMany({
            where: {
              tenantId: job.tenantId,
              appointmentId: job.appointmentId,
              appointmentVersion: job.appointmentVersion,
              channel: 'WHATSAPP',
              templateKey: { in: [...siblingTemplates] },
              status: 'PENDING',
            },
            data: { status: 'SKIPPED', lastError: 'NO_LONGER_ELIGIBLE' },
          });
        }
        return;
      }

      const date = new Intl.DateTimeFormat('pt-BR', {
        timeZone: appointment.location.timezone,
        dateStyle: 'short',
      }).format(appointment.startsAt);
      const time = new Intl.DateTimeFormat('pt-BR', {
        timeZone: appointment.location.timezone,
        hour: '2-digit',
        minute: '2-digit',
        timeZoneName: 'shortOffset',
      }).format(appointment.startsAt);

      const servicesSummary = sanitizeWhatsAppParam(appointment.services.map(item => item.name).join(', ')) || sanitizeWhatsAppParam(appointment.tenant.name);
      const parameters = (templateKey === 'booking.barber_reminder'
        ? [appointment.professional.name, appointment.customer.name, servicesSummary, time]
        : [appointment.customer.name, appointment.tenant.name, date, time]
      ).map(sanitizeWhatsAppParam);

      // Unique per notification + scheduled window so retries after explicit rate-limit/manual retry
      // don't hit stale Zernio idempotency cache while in-flight network retries stay deduplicated.
      const dispatchIdempotencyKey = `${job.idempotencyKey}:${job.scheduledAt.getTime()}`.slice(0, 255);

      const result = await this.provider.send({
        tenantId: job.tenantId,
        ...(appointment.tenant.zernioAccountId ? { accountId: appointment.tenant.zernioAccountId } : {}),
        to: job.recipient,
        templateKey,
        parameters,
        idempotencyKey: dispatchIdempotencyKey,
      });
      await finish('SENT', null, { providerMessageId: result.messageId, sentAt: this.now() });
      console.info(JSON.stringify({
        event: 'notification.whatsapp_sent',
        tenantId: job.tenantId,
        notificationId: job.id,
        templateKey,
        attempts: job.attempts,
      }));
    } catch (error) {
      const known = error instanceof WhatsAppSendError ? error : new WhatsAppSendError('unknown', 'RESPONSE_UNKNOWN');
      if (known.kind === 'retryable' && job.attempts < 4) {
        const delayMs = known.retryAfterMs ?? 60_000 * 2 ** (job.attempts - 1);
        await finish('PENDING', known.code, {
          scheduledAt: new Date(this.now().getTime() + delayMs),
          processingAt: null,
        });
        console.warn(JSON.stringify({
          event: 'notification.whatsapp_retry_scheduled',
          tenantId: job.tenantId,
          notificationId: job.id,
          templateKey: job.templateKey,
          code: known.code,
          attempts: job.attempts,
          retryInMs: delayMs,
        }));
      } else {
        const finalStatus = known.kind === 'unknown' ? 'UNKNOWN' : 'FAILED';
        await finish(finalStatus, known.code);
        console.error(JSON.stringify({
          event: finalStatus === 'UNKNOWN' ? 'notification.whatsapp_unknown' : 'notification.whatsapp_failed',
          tenantId: job.tenantId,
          notificationId: job.id,
          templateKey: job.templateKey,
          code: known.code,
          attempts: job.attempts,
        }));
      }
    }
  }

  private lastRecoveryMs = 0;

  async runOnce(batchSize = 5): Promise<boolean> {
    const now = this.now();
    // Run stuck-PROCESSING recovery at most once every 30s (instead of every 50ms during backlog drain).
    if (now.getTime() - this.lastRecoveryMs >= 30_000) {
      this.lastRecoveryMs = now.getTime();
      // A worker may have died after the provider accepted a send. Never replay an ambiguous send.
      await this.db.notification.updateMany({
        where: {
          channel: 'WHATSAPP',
          templateKey: { in: [...whatsappOutboxTemplateKeys] },
          status: 'PROCESSING',
          processingAt: { lt: new Date(now.getTime() - 120_000) },
        },
        data: { status: 'UNKNOWN', lastError: 'WORKER_INTERRUPTED' },
      });
    }

    const templateKeysParam = [...whatsappOutboxTemplateKeys];
    const jobs = await this.db.$transaction(async tx => {
      const candidates = await tx.$queryRaw<{ id: string; tenant_id: string }[]>`
        SELECT id, tenant_id FROM notifications
        WHERE channel = 'WHATSAPP'
          AND template_key = ANY(${templateKeysParam}::text[])
          AND status = 'PENDING'
          AND scheduled_at <= ${now}
        ORDER BY scheduled_at, id
        FOR UPDATE SKIP LOCKED
        LIMIT ${Math.max(1, Math.min(20, batchSize))}`;
      if (!candidates.length) return [];
      const claimed: Prisma.NotificationGetPayload<object>[] = [];
      for (const candidate of candidates) {
        claimed.push(await tx.notification.update({
          where: { tenantId_id: { tenantId: candidate.tenant_id, id: candidate.id } },
          data: { status: 'PROCESSING', processingAt: now, attempts: { increment: 1 } },
        }));
      }
      return claimed;
    });

    if (!jobs.length) return false;
    await Promise.all(jobs.map(job => this.processJob(job)));
    return true;
  }
}
