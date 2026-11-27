import { Body, Controller, Delete, Get, HttpCode, Inject, Param, Patch, Post, Put, Query, Req } from '@nestjs/common';
import { ApiCookieAuth, ApiOperation, ApiTags } from '@nestjs/swagger';
import type { FastifyRequest } from 'fastify';
import { AccessError, type PermissionKey } from '@platform/types';
import {
  createZernioProfile,
  getZernioWhatsAppConnectUrl,
  listZernioProfileWhatsAppAccounts,
  provisionZernioWhatsAppTemplates,
  WhatsAppSendError,
  whatsappRuntime,
  whatsappTemplateKeys,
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
        where: { tenantId: context.tenant.id, channel: 'WHATSAPP', templateKey: { in: [...whatsappTemplateKeys] } },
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

    const profileId = await this.services.db.$transaction(async tx => {
      await tx.$executeRaw`SELECT pg_advisory_xact_lock(hashtextextended(${`whatsapp-profile:${context.tenant.id}`}, 0))`;
      const tenant = await tx.tenant.findUniqueOrThrow({
        where: { id: context.tenant.id },
        select: { id: true, name: true, slug: true, zernioProfileId: true },
      });
      if (tenant.zernioProfileId) return tenant.zernioProfileId;
      try {
        const created = await createZernioProfile(runtime.apiKey!, tenant, fetch, runtime.baseUrl);
        await tx.tenant.update({
          where: { id: context.tenant.id },
          data: { zernioProfileId: created.profileId },
        });
        await tx.auditLog.create({
          data: {
            tenantId: context.tenant.id,
            actorUserId: context.userId,
            action: 'whatsapp.profile_created',
            resource: 'Tenant',
            resourceId: context.tenant.id,
          },
        });
        return created.profileId;
      } catch (err) {
        if (err instanceof WhatsAppSendError || err instanceof z.ZodError) {
          throw new AccessError('CONFLICT', 'Não foi possível preparar o perfil de WhatsApp no provedor.');
        }
        throw err;
      }
    });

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

    const active = accounts.find(acc => acc.status === 'connected') ?? accounts[0];
    if (!active) {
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
      templates = await provisionZernioWhatsAppTemplates(
        { apiKey: runtime.apiKey, accountId: active.accountId, ...runtime.defaultTemplates },
        fetch,
        runtime.baseUrl,
      ).catch(() => [{ name: 'templates', status: 'FAILED_SYNC' }]);
    }

    return {
      connected: true,
      accountId: active.accountId,
      phone: active.phone,
      automationPaused: false,
      templates,
    };
  }

  @Post('/whatsapp/disconnect')
  @HttpCode(200)
  async disconnectWhatsApp(@Req() request: FastifyRequest, @Param('slug') slug: string, @Body() body: unknown) {
    const context = await this.context(request, slug, 'team.manage', { writing: true, manageAll: true });
    await this.services.features.require(context.tenant.id, 'whatsapp_automation');
    const { behavior } = z.object({ behavior: z.enum(['pause', 'fallback']).default('pause') }).strict().parse(body);
    const automationPaused = behavior === 'pause';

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

    return { connected: false, accountId: null, phone: null, automationPaused };
  }

  @Post('/whatsapp/:id/retry')
  @HttpCode(200)
  async retryWhatsApp(@Req() request: FastifyRequest, @Param('slug') slug: string, @Param('id') id: string, @Body() body: unknown) {
    const context = await this.context(request, slug, 'appointments.update', { writing: true, manageAll: true });
    await this.services.features.require(context.tenant.id, 'whatsapp_automation');
    z.string().min(1).max(128).regex(/^[a-zA-Z0-9_-]+$/).parse(id);
    z.object({}).strict().parse(body);
    return this.services.db.$transaction(async tx => {
      const current = await tx.notification.findFirst({ where: { tenantId: context.tenant.id, id, channel: 'WHATSAPP', templateKey: { in: [...whatsappTemplateKeys] } } });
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
