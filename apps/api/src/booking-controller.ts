import { Body, Controller, Delete, Get, HttpCode, Inject, Param, Patch, Post, Put, Query, Req } from '@nestjs/common';
import { ApiCookieAuth, ApiOperation, ApiTags } from '@nestjs/swagger';
import type { FastifyRequest } from 'fastify';
import { AccessError, type PermissionKey } from '@platform/types';
import {
  createZernioProfile,
  disconnectZernioWhatsAppAccount,
  getZernioWhatsAppConnectUrl,
  inspectZernioWhatsAppTemplates,
  listZernioProfileWhatsAppAccounts,
  normalizeWhatsAppPhoneToE164,
  provisionZernioWhatsAppTemplates,
  resolveWhatsAppAccount,
  resolveWhatsAppTemplateName,
  WhatsAppSendError,
  whatsappOutboxTemplateKeys,
  whatsappRuntime,
  whatsappTemplateKeys,
  ZernioWhatsAppProvider,
} from '@platform/notifications';
import { requirePermission } from '@platform/tenancy';
import { z } from 'zod';
import type { FoundationServices } from './services';
import { FOUNDATION } from './tokens';

@ApiTags('Booking')
@ApiCookieAuth()
@Controller('/v1/tenants/:slug')
export class BookingController {
  constructor(@Inject(FOUNDATION) private readonly services: FoundationServices) {}

  private async context(
    request: FastifyRequest,
    slug: string,
    permission: PermissionKey,
    options: { writing?: boolean; customers?: boolean; manageAll?: boolean; allowEmptyBody?: boolean } = {},
  ) {
    const context = await this.services.authorize(request, slug, permission, 'booking');
    if (options.manageAll) requirePermission(context, 'appointments.manage_all');
    if (options.customers) await this.services.features.require(context.tenant.id, 'customers');
    if (options.writing) {
      if (!request.headers.origin || !this.services.config.TRUSTED_ORIGINS.includes(request.headers.origin)) throw new AccessError('FORBIDDEN');
      if (!options.allowEmptyBody && !/^application\/json(?:\s*;|$)/i.test(request.headers['content-type'] ?? '')) throw new AccessError('INVALID_INPUT');
      z.object({}).strict().parse(request.query);
    }
    return context;
  }

  @Get('/booking/options')
  @ApiOperation({ summary: 'Tenant-scoped locations and catalog for operational booking' })
  async options(@Req() request: FastifyRequest, @Param('slug') slug: string, @Query() query: unknown) {
    const context = await this.context(request, slug, 'appointments.read');
    z.object({}).strict().parse(query);
    return this.services.booking.getOptions(context);
  }

  @Get('/schedule')
  async schedule(@Req() request: FastifyRequest, @Param('slug') slug: string, @Query() query: unknown) {
    return this.services.booking.getSchedule(await this.context(request, slug, 'appointments.read'), query);
  }

  @Put('/schedule')
  @ApiOperation({ summary: 'Change recurring hours without invalidating existing appointments' })
  async updateSchedule(@Req() request: FastifyRequest, @Param('slug') slug: string, @Body() body: unknown) {
    return this.services.booking.updateSchedule(await this.context(request, slug, 'schedules.manage', { writing: true, manageAll: true }), body);
  }

  @Post('/time-offs')
  async block(@Req() request: FastifyRequest, @Param('slug') slug: string, @Body() body: unknown) {
    return this.services.booking.createTimeOff(await this.context(request, slug, 'schedules.manage', { writing: true, manageAll: true }), body);
  }

  @Delete('/time-offs/:id')
  async unblock(@Req() request: FastifyRequest, @Param('slug') slug: string, @Param('id') id: string, @Body() body: unknown) {
    const context = await this.context(request, slug, 'schedules.manage', { writing: true, manageAll: true, allowEmptyBody: true });
    if (body !== undefined && body !== null && body !== '') z.object({}).strict().parse(body);
    return this.services.booking.deleteTimeOff(context, id);
  }

  @Get('/customers')
  async customers(@Req() request: FastifyRequest, @Param('slug') slug: string, @Query() query: unknown) {
    return this.services.booking.listCustomers(await this.context(request, slug, 'customers.read', { customers: true }), query);
  }

  @Get('/customers/:id')
  async customerDetail(@Req() request: FastifyRequest, @Param('slug') slug: string, @Param('id') id: string, @Query() query: unknown) {
    const context = await this.context(request, slug, 'customers.read', { customers: true });
    z.object({}).strict().parse(query);
    return this.services.booking.getCustomer(context, id);
  }

  @Post('/customers')
  async createCustomer(@Req() request: FastifyRequest, @Param('slug') slug: string, @Body() body: unknown) {
    return this.services.booking.createCustomer(await this.context(request, slug, 'customers.update', { writing: true, customers: true, manageAll: true }), body);
  }

  @Patch('/customers/:id')
  async updateCustomer(@Req() request: FastifyRequest, @Param('slug') slug: string, @Param('id') id: string, @Body() body: unknown) {
    return this.services.booking.updateCustomer(await this.context(request, slug, 'customers.update', { writing: true, customers: true, manageAll: true }), id, body);
  }

  @Get('/availability')
  async availability(@Req() request: FastifyRequest, @Param('slug') slug: string, @Query() query: unknown) {
    return this.services.booking.availability(await this.context(request, slug, 'appointments.read'), query);
  }

  @Get('/appointments')
  async appointments(@Req() request: FastifyRequest, @Param('slug') slug: string, @Query() query: unknown) {
    return this.services.booking.listAppointments(await this.context(request, slug, 'appointments.read'), query);
  }

  @Get('/whatsapp')
  async whatsapp(@Req() request: FastifyRequest, @Param('slug') slug: string, @Query() query: unknown) {
    const context = await this.context(request, slug, 'appointments.read', { manageAll: true });
    await this.services.features.require(context.tenant.id, 'whatsapp_automation');
    z.object({}).strict().parse(query);
    const [items, tenant] = await Promise.all([
      this.services.db.notification.findMany({
        where: { tenantId: context.tenant.id, channel: 'WHATSAPP', templateKey: { in: [...whatsappOutboxTemplateKeys] } },
        select: { id: true, appointmentId: true, templateKey: true, status: true, attempts: true, scheduledAt: true, createdAt: true, sentAt: true, lastError: true },
        orderBy: [{ createdAt: 'desc' }, { id: 'desc' }],
        take: 50,
      }),
      this.services.db.tenant.findUnique({
        where: { id: context.tenant.id },
        select: { timezone: true, zernioProfileId: true, zernioAccountId: true, zernioPhone: true, whatsappAutomationPaused: true },
      }),
    ]);
    const runtime = whatsappRuntime();
    return {
      items,
      timezone: tenant?.timezone ?? 'America/Sao_Paulo',
      connection: {
        platformConfigured: Boolean(runtime.apiKey),
        globalFallbackConfigured: Boolean(runtime.defaultAccount),
        automationPaused: Boolean(tenant?.whatsappAutomationPaused),
        connected: Boolean(tenant?.zernioAccountId),
        profileId: tenant?.zernioProfileId ?? null,
        accountId: tenant?.zernioAccountId ?? null,
        phone: tenant?.zernioPhone ?? null,
      },
    };
  }

  @Post('/whatsapp/connect')
  @HttpCode(200)
  async connectWhatsApp(@Req() request: FastifyRequest, @Param('slug') slug: string, @Body() body: unknown) {
    const context = await this.context(request, slug, 'team.manage', { writing: true, manageAll: true });
    await this.services.features.require(context.tenant.id, 'whatsapp_automation');
    const input = z.object({
      redirectUrl: z.url(),
      mode: z.enum(['coexistence', 'api']).default('coexistence'),
    }).strict().parse(body);

    const parsedRedirect = new URL(input.redirectUrl);
    if (!this.services.config.TRUSTED_ORIGINS.includes(parsedRedirect.origin)) {
      throw new AccessError('FORBIDDEN');
    }

    const runtime = whatsappRuntime();
    if (!runtime.apiKey) throw new AccessError('INVALID_INPUT');

    const tenant = await this.services.db.tenant.findUniqueOrThrow({
      where: { id: context.tenant.id },
      select: { id: true, name: true, slug: true, zernioProfileId: true },
    });

    let profileId = tenant.zernioProfileId;
    if (!profileId) {
      // Never hold a PostgreSQL transaction or advisory lock across an external HTTP call.
      let createdProfileId: string;
      try {
        const created = await createZernioProfile(runtime.apiKey, tenant, fetch, runtime.baseUrl);
        createdProfileId = created.profileId;
      } catch (err) {
        if (err instanceof WhatsAppSendError || err instanceof z.ZodError) {
          throw new AccessError('CONFLICT', 'Não foi possível preparar o perfil de WhatsApp no provedor.');
        }
        throw err;
      }

      profileId = await this.services.db.$transaction(async tx => {
        const updated = await tx.tenant.updateMany({
          where: { id: context.tenant.id, zernioProfileId: null },
          data: { zernioProfileId: createdProfileId },
        });
        if (updated.count === 1) {
          await tx.auditLog.create({
            data: {
              tenantId: context.tenant.id,
              actorUserId: context.userId,
              action: 'whatsapp.profile_created',
              resource: 'Tenant',
              resourceId: context.tenant.id,
            },
          });
          return createdProfileId;
        }
        const current = await tx.tenant.findUniqueOrThrow({
          where: { id: context.tenant.id },
          select: { zernioProfileId: true },
        });
        return current.zernioProfileId ?? createdProfileId;
      });
    }

    let authUrl: string;
    try {
      const result = await getZernioWhatsAppConnectUrl(
        runtime.apiKey,
        { profileId, redirectUrl: input.redirectUrl, mode: input.mode },
        fetch,
        runtime.baseUrl,
      );
      authUrl = result.authUrl;
    } catch (err) {
      if (err instanceof WhatsAppSendError || err instanceof z.ZodError) {
        throw new AccessError('CONFLICT', 'Não foi possível iniciar a autorização de WhatsApp.');
      }
      throw err;
    }

    await this.services.db.auditLog.create({
      data: {
        tenantId: context.tenant.id,
        actorUserId: context.userId,
        action: 'whatsapp.connect_initiated',
        resource: 'Tenant',
        resourceId: context.tenant.id,
      },
    });

    return { authUrl, profileId };
  }

  @Post('/whatsapp/sync')
  @HttpCode(200)
  async syncWhatsApp(@Req() request: FastifyRequest, @Param('slug') slug: string, @Body() body: unknown) {
    const context = await this.context(request, slug, 'team.manage', { writing: true, manageAll: true });
    await this.services.features.require(context.tenant.id, 'whatsapp_automation');
    z.object({}).strict().parse(body);

    const runtime = whatsappRuntime();
    if (!runtime.apiKey) throw new AccessError('INVALID_INPUT');

    const tenant = await this.services.db.tenant.findUniqueOrThrow({
      where: { id: context.tenant.id },
      select: { zernioProfileId: true, zernioAccountId: true, zernioPhone: true, whatsappAutomationPaused: true },
    });

    if (!tenant.zernioProfileId) {
      return { connected: false, accountId: null, phone: null, automationPaused: tenant.whatsappAutomationPaused, templates: [] };
    }

    let accounts: Awaited<ReturnType<typeof listZernioProfileWhatsAppAccounts>>;
    try {
      accounts = await listZernioProfileWhatsAppAccounts(runtime.apiKey, tenant.zernioProfileId, fetch, runtime.baseUrl);
    } catch (err) {
      if (err instanceof WhatsAppSendError || err instanceof z.ZodError) {
        throw new AccessError('CONFLICT', 'Não foi possível consultar as contas de WhatsApp conectadas.');
      }
      throw err;
    }

    const active = accounts.find(acc => acc.isActive);
    if (!active) {
      if (tenant.zernioAccountId) {
        await this.services.db.$transaction([
          this.services.db.tenant.update({
            where: { id: context.tenant.id },
            data: { zernioAccountId: null, zernioPhone: null },
          }),
          this.services.db.auditLog.create({
            data: {
              tenantId: context.tenant.id,
              actorUserId: context.userId,
              action: 'whatsapp.account_detached_on_sync',
              resource: 'Tenant',
              resourceId: context.tenant.id,
            },
          }),
        ]);
      }
      return { connected: false, accountId: null, phone: null, automationPaused: tenant.whatsappAutomationPaused, templates: [] };
    }

    try {
      await this.services.db.$transaction([
        this.services.db.tenant.update({
          where: { id: context.tenant.id },
          data: {
            zernioAccountId: active.accountId,
            zernioPhone: active.phone,
            whatsappAutomationPaused: false,
          },
        }),
        this.services.db.auditLog.create({
          data: {
            tenantId: context.tenant.id,
            actorUserId: context.userId,
            action: 'whatsapp.account_synced',
            resource: 'Tenant',
            resourceId: context.tenant.id,
          },
        }),
      ]);
    } catch {
      throw new AccessError('CONFLICT', 'Esta conta de WhatsApp já está vinculada a outro ambiente.');
    }

    let templates: { name: string; status: string }[] = [];
    if (runtime.defaultTemplates) {
      const provisioned = await provisionZernioWhatsAppTemplates(
        {
          apiKey: runtime.apiKey,
          accountId: active.accountId,
          template: runtime.defaultTemplates.template,
          customerReminderTemplate: runtime.defaultTemplates.customerReminderTemplate,
          barberReminderTemplate: runtime.defaultTemplates.barberReminderTemplate,
          otpTemplate: runtime.defaultTemplates.otpTemplate ?? 'booking_otp',
          language: runtime.defaultTemplates.language,
        },
        fetch,
        runtime.baseUrl,
      ).catch(() => [{ name: 'templates', status: 'FAILED_SYNC' }]);
      // Strip raw provider detail before returning to the dashboard client.
      templates = provisioned.map(({ name, status }) => ({ name, status }));
    }

    this.services.whatsappOtp.invalidateTemplateApprovalCache(active.accountId);
    void this.services.invalidatePublicSiteCache(context.tenant.id);

    return {
      connected: true,
      accountId: active.accountId,
      phone: active.phone,
      automationPaused: false,
      templates,
    };
  }

  @Get('/whatsapp/templates')
  async whatsappTemplates(@Req() request: FastifyRequest, @Param('slug') slug: string, @Query() query: unknown) {
    const context = await this.context(request, slug, 'appointments.read', { manageAll: true });
    await this.services.features.require(context.tenant.id, 'whatsapp_automation');
    z.object({}).strict().parse(query);

    const tenant = await this.services.db.tenant.findUnique({
      where: { id: context.tenant.id },
      select: { zernioAccountId: true, whatsappAutomationPaused: true },
    });
    const runtime = whatsappRuntime();
    const resolved = resolveWhatsAppAccount(runtime, {
      tenantId: context.tenant.id,
      accountId: tenant?.zernioAccountId,
    });
    if (!resolved) {
      return { source: 'none' as const, templates: [] };
    }
    try {
      const templates = await inspectZernioWhatsAppTemplates(resolved.account, fetch, runtime.baseUrl);
      return { source: resolved.source, templates };
    } catch (err) {
      if (err instanceof WhatsAppSendError || err instanceof z.ZodError) {
        throw new AccessError('CONFLICT', 'Não foi possível consultar o status dos templates na Zernio.');
      }
      throw err;
    }
  }

  @Post('/whatsapp/test')
  @HttpCode(200)
  async testWhatsApp(@Req() request: FastifyRequest, @Param('slug') slug: string, @Body() body: unknown) {
    const context = await this.context(request, slug, 'team.manage', { writing: true, manageAll: true });
    await this.services.features.require(context.tenant.id, 'whatsapp_automation');
    const input = z.object({
      to: z.string().trim().min(8).max(32),
      templateKey: z.enum(whatsappTemplateKeys).default('booking.confirmation'),
    }).strict().parse(body);

    const normalizedTo = normalizeWhatsAppPhoneToE164(input.to);
    if (!normalizedTo) {
      throw new AccessError('INVALID_INPUT', 'Informe um número de WhatsApp válido (ex: (11) 99999-9999 ou +5511999999999).');
    }

    const tenant = await this.services.db.tenant.findUniqueOrThrow({
      where: { id: context.tenant.id },
      select: { name: true, timezone: true, zernioAccountId: true, whatsappAutomationPaused: true },
    });
    if (tenant.whatsappAutomationPaused && !tenant.zernioAccountId) {
      throw new AccessError('CONFLICT', 'A automação de WhatsApp está pausada para esta barbearia. Conecte seu número ou reative o canal padrão.');
    }

    const runtime = whatsappRuntime();
    const resolved = resolveWhatsAppAccount(runtime, {
      tenantId: context.tenant.id,
      accountId: tenant.zernioAccountId,
    });
    if (!resolved) {
      throw new AccessError('CONFLICT', 'Nenhuma conta de WhatsApp (própria ou padrão da plataforma) está configurada.');
    }

    if (resolved.source === 'platform') {
      // Protect the shared platform WABA from abuse via arbitrary test sends.
      const dayAgo = new Date(Date.now() - 24 * 60 * 60 * 1000);
      const dailyTests = await this.services.db.auditLog.count({
        where: {
          tenantId: context.tenant.id,
          action: 'whatsapp.test_sent',
          createdAt: { gte: dayAgo },
        },
      });
      if (dailyTests >= 5) {
        throw new AccessError('CONFLICT', 'Limite diário de mensagens de teste no canal padrão da plataforma atingido. Conecte o WhatsApp próprio da barbearia.');
      }
    }

    const now = new Date();
    const tz = tenant.timezone || 'America/Sao_Paulo';
    const date = new Intl.DateTimeFormat('pt-BR', { timeZone: tz, dateStyle: 'short' }).format(now);
    const time = new Intl.DateTimeFormat('pt-BR', { timeZone: tz, hour: '2-digit', minute: '2-digit', timeZoneName: 'shortOffset' }).format(now);
    const parameters = input.templateKey === 'booking.otp'
      ? ['123456']
      : input.templateKey === 'booking.barber_reminder'
        ? ['Profissional Teste', 'Cliente Teste', 'Corte de teste', time]
        : ['Cliente Teste', tenant.name, date, time];

    const provider = new ZernioWhatsAppProvider(runtime);
    try {
      await provider.send({
        tenantId: context.tenant.id,
        accountId: tenant.zernioAccountId,
        to: normalizedTo,
        templateKey: input.templateKey,
        parameters,
        idempotencyKey: `wa:test:${context.tenant.id}:${now.getTime()}`,
      });
    } catch (err) {
      if (err instanceof WhatsAppSendError) {
        const friendly: Record<string, string> = {
          NOT_CONFIGURED: 'Nenhuma conta de WhatsApp está configurada no provedor.',
          PROVIDER_UNAUTHORIZED: 'A chave da Zernio (ZERNIO_API_KEY) foi recusada pelo provedor.',
          PROVIDER_FORBIDDEN: 'A conta conectada não tem permissão para enviar esta mensagem na Meta.',
          ACCOUNT_OR_TEMPLATE_NOT_FOUND: 'Conta ou template não encontrado na Zernio. Sincronize a conta e os templates.',
          TEMPLATE_NOT_APPROVED: 'O template selecionado ainda não foi aprovado pela Meta ou não existe nesta conta.',
          INVALID_RECIPIENT: 'O número de destino não pôde receber a mensagem no WhatsApp.',
          RATE_LIMITED: 'O provedor limitou temporariamente os envios. Aguarde um instante e tente novamente.',
        };
        throw new AccessError('CONFLICT', friendly[err.code] ?? 'Não foi possível enviar a mensagem de teste pela Zernio.');
      }
      throw err;
    }

    await this.services.db.auditLog.create({
      data: {
        tenantId: context.tenant.id,
        actorUserId: context.userId,
        action: 'whatsapp.test_sent',
        resource: 'Tenant',
        resourceId: context.tenant.id,
      },
    });

    return {
      sent: true,
      templateKey: input.templateKey,
      templateName: resolveWhatsAppTemplateName(resolved.account, input.templateKey),
      source: resolved.source,
    };
  }

  @Post('/whatsapp/disconnect')
  @HttpCode(200)
  async disconnectWhatsApp(@Req() request: FastifyRequest, @Param('slug') slug: string, @Body() body: unknown) {
    const context = await this.context(request, slug, 'team.manage', { writing: true, manageAll: true });
    await this.services.features.require(context.tenant.id, 'whatsapp_automation');
    const { behavior } = z.object({ behavior: z.enum(['pause', 'fallback']).default('pause') }).strict().parse(body);
    const automationPaused = behavior === 'pause';

    const existing = await this.services.db.tenant.findUnique({
      where: { id: context.tenant.id },
      select: { zernioAccountId: true },
    });

    let remoteDisconnected = false;
    if (existing?.zernioAccountId) {
      const runtime = whatsappRuntime();
      if (runtime.apiKey) {
        try {
          await disconnectZernioWhatsAppAccount(runtime.apiKey, existing.zernioAccountId, fetch, runtime.baseUrl);
          remoteDisconnected = true;
        } catch {
          // Always allow local disconnect/pause even if Zernio is temporarily unreachable.
          remoteDisconnected = false;
        }
      }
    }

    await this.services.db.$transaction([
      this.services.db.tenant.update({
        where: { id: context.tenant.id },
        data: {
          zernioAccountId: null,
          zernioPhone: null,
          whatsappAutomationPaused: automationPaused,
        },
      }),
      this.services.db.auditLog.create({
        data: {
          tenantId: context.tenant.id,
          actorUserId: context.userId,
          action: automationPaused ? 'whatsapp.account_disconnected_paused' : 'whatsapp.account_disconnected_fallback',
          resource: 'Tenant',
          resourceId: context.tenant.id,
        },
      }),
    ]);

    this.services.whatsappOtp.invalidateTemplateApprovalCache(existing?.zernioAccountId);
    void this.services.invalidatePublicSiteCache(context.tenant.id);

    return { connected: false, accountId: null, phone: null, automationPaused, remoteDisconnected };
  }

  @Post('/whatsapp/:id/retry')
  @HttpCode(200)
  async retryWhatsApp(@Req() request: FastifyRequest, @Param('slug') slug: string, @Param('id') id: string, @Body() body: unknown) {
    const context = await this.context(request, slug, 'appointments.update', { writing: true, manageAll: true });
    await this.services.features.require(context.tenant.id, 'whatsapp_automation');
    z.string().min(1).max(128).regex(/^[a-zA-Z0-9_-]+$/).parse(id);
    z.object({}).strict().parse(body);
    return this.services.db.$transaction(async tx => {
      const current = await tx.notification.findFirst({ where: { tenantId: context.tenant.id, id, channel: 'WHATSAPP', templateKey: { in: [...whatsappOutboxTemplateKeys] } } });
      if (!current) throw new AccessError('NOT_FOUND');
      const changed = await tx.notification.updateMany({ where: { tenantId: context.tenant.id, id, status: 'FAILED' }, data: { status: 'PENDING', processingAt: null, scheduledAt: new Date(), lastError: null, attempts: 0 } });
      if (changed.count !== 1) throw new AccessError('CONFLICT');
      await tx.auditLog.create({ data: { tenantId: context.tenant.id, actorUserId: context.userId, action: 'notification.retry_requested', resource: 'Notification', resourceId: id } });
      return { queued: true };
    });
  }

  @Post('/appointments')
  @ApiOperation({ summary: 'Confirm a booking with transactional availability and idempotency' })
  async book(@Req() request: FastifyRequest, @Param('slug') slug: string, @Body() body: unknown) {
    return this.services.booking.createAppointment(await this.context(request, slug, 'appointments.create', { writing: true, customers: true, manageAll: true }), body);
  }

  @Post('/appointments/:id/reschedule')
  @HttpCode(200)
  async reschedule(@Req() request: FastifyRequest, @Param('slug') slug: string, @Param('id') id: string, @Body() body: unknown) {
    return this.services.booking.reschedule(await this.context(request, slug, 'appointments.update', { writing: true }), id, body);
  }

  @Post('/appointments/:id/status')
  @HttpCode(200)
  async transition(@Req() request: FastifyRequest, @Param('slug') slug: string, @Param('id') id: string, @Body() body: unknown) {
    return this.services.booking.transition(await this.context(request, slug, 'appointments.update', { writing: true }), id, body);
  }
}
