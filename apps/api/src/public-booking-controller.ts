import { Controller, Get, HttpCode, Post, Query, Body, Inject, Req } from '@nestjs/common';
import { ApiTags } from '@nestjs/swagger';
import { z } from 'zod';
import { FOUNDATION } from './tokens';
import type { FoundationServices } from './services';
import { resolvePublicTenant, normalizeHostname } from '@platform/tenancy';
import { AccessError } from '@platform/types';
import type { FastifyRequest } from 'fastify';
import { resolveVerifiedClientIp } from './rate-limit';
import { verifyTurnstileToken } from './turnstile';

@ApiTags('Public Booking')
@Controller('/v1/public/booking')
export class PublicBookingController {
  constructor(
    @Inject(FOUNDATION) private readonly services: FoundationServices,
  ) {}

  private async authorizePublic(hostname: string, options: { requireCustomers?: boolean } = {}) {
    const tenant = await resolvePublicTenant(hostname, this.services.config.PLATFORM_DOMAIN, this.services.directory);
    const grants = await this.services.features.resolveAll(tenant.id, ['custom_domain', 'website', 'booking', 'customers']);
    if (!normalizeHostname(hostname).endsWith(`.${normalizeHostname(this.services.config.PLATFORM_DOMAIN)}`) && !grants.custom_domain.enabled) {
      throw new AccessError('FEATURE_DISABLED');
    }
    if (!grants.website.enabled || !grants.booking.enabled) throw new AccessError('FEATURE_DISABLED');
    if (options.requireCustomers && !grants.customers.enabled) throw new AccessError('FEATURE_DISABLED');
    await this.services.requirePublishedSite(tenant.id);
    return tenant.id;
  }

  private async verifyTurnstileIfConfigured(request: FastifyRequest, turnstileToken?: string) {
    const turnstileSecret = this.services.config.TURNSTILE_SECRET_KEY;
    if (!turnstileSecret) return;
    if (!turnstileToken) {
      throw new AccessError('FORBIDDEN', 'Verificação anti-robô obrigatória.');
    }
    const remoteIp = resolveVerifiedClientIp(request, this.services.config.INTERNAL_PROXY_SECRET);
    const check = await verifyTurnstileToken(turnstileSecret, turnstileToken, remoteIp);
    if (!check.ok) {
      throw new AccessError('FORBIDDEN', 'Verificação de segurança inválida. Recarregue e tente novamente.');
    }
  }

  @Get('/availability')
  async getAvailability(@Query() query: Record<string, unknown>) {
    const parsed = z.object({ hostname: z.string().min(1).max(260) }).passthrough().parse(query);
    const tenantId = await this.authorizePublic(parsed.hostname);
    const restQuery = { ...query }; delete restQuery.hostname;
    return this.services.booking.getPublicAvailability(tenantId, restQuery);
  }

  @Get('/options')
  async options(@Query() query: unknown) {
    const { hostname } = z.object({ hostname: z.string().min(1).max(260) }).strict().parse(query);
    const tenantId = await this.authorizePublic(hostname);
    const [locations, services, professionals, whatsappOtpRequired] = await Promise.all([
      this.services.db.location.findMany({ where: { tenantId, active: true }, orderBy: { name: 'asc' }, take: 100, select: { id: true, name: true, timezone: true } }),
      this.services.db.service.findMany({ where: { tenantId, active: true, location: { active: true } }, orderBy: { name: 'asc' }, take: 200, select: { id: true, locationId: true, name: true, priceCents: true, durationMinutes: true } }),
      this.services.db.professional.findMany({ where: { tenantId, active: true, location: { active: true } }, orderBy: { name: 'asc' }, take: 200, select: { id: true, locationId: true, name: true, services: { where: { tenantId, service: { active: true } }, select: { serviceId: true } } } }),
      this.services.whatsappOtp.isRequiredForTenant(tenantId),
    ]);
    return {
      locations,
      services,
      professionals: professionals.map(person => ({ id: person.id, locationId: person.locationId, name: person.name, serviceIds: person.services.map(service => service.serviceId) })),
      whatsappOtpRequired,
    };
  }

  @Post('/otp/send')
  @HttpCode(200)
  async sendOtp(@Body() body: Record<string, unknown>, @Req() request: FastifyRequest) {
    z.object({}).strict().parse(request.query);
    if (!/^application\/json(?:\s*;|$)/i.test(request.headers['content-type'] ?? '')) throw new AccessError('INVALID_INPUT');
    const parsed = z.object({
      hostname: z.string().min(1).max(260),
      turnstileToken: z.string().trim().min(1).max(2048).optional(),
    }).passthrough().parse(body);

    await this.verifyTurnstileIfConfigured(request, parsed.turnstileToken);
    const tenantId = await this.authorizePublic(parsed.hostname, { requireCustomers: true });
    const restBody = { ...body };
    delete restBody.hostname;
    delete restBody.turnstileToken;
    return this.services.whatsappOtp.sendChallenge(tenantId, restBody);
  }

  @Post('/otp/verify')
  @HttpCode(200)
  async verifyOtp(@Body() body: Record<string, unknown>, @Req() request: FastifyRequest) {
    z.object({}).strict().parse(request.query);
    if (!/^application\/json(?:\s*;|$)/i.test(request.headers['content-type'] ?? '')) throw new AccessError('INVALID_INPUT');
    const parsed = z.object({
      hostname: z.string().min(1).max(260),
    }).passthrough().parse(body);

    const tenantId = await this.authorizePublic(parsed.hostname, { requireCustomers: true });
    const restBody = { ...body };
    delete restBody.hostname;
    return this.services.whatsappOtp.verifyChallenge(tenantId, restBody);
  }

  @Post('/appointments')
  async createAppointment(@Body() body: Record<string, unknown>, @Req() request: FastifyRequest) {
    z.object({}).strict().parse(request.query);
    if (!/^application\/json(?:\s*;|$)/i.test(request.headers['content-type'] ?? '')) throw new AccessError('INVALID_INPUT');
    const parsed = z.object({
      hostname: z.string().min(1).max(260),
      turnstileToken: z.string().trim().min(1).max(2048).optional(),
    }).passthrough().parse(body);

    await this.verifyTurnstileIfConfigured(request, parsed.turnstileToken);

    const tenantId = await this.authorizePublic(parsed.hostname, { requireCustomers: true });
    const requireOtp = await this.services.whatsappOtp.isRequiredForTenant(tenantId);
    const restBody = { ...body };
    delete restBody.hostname;
    delete restBody.turnstileToken;
    return this.services.booking.createPublicAppointment(tenantId, restBody, {
      requireOtp,
      consumeOtpToken: (tx, tid, phone, token) => this.services.whatsappOtp.consumeVerificationToken(tx, tid, phone, token),
      hashOtpToken: token => this.services.whatsappOtp.hashVerificationToken(token),
    });
  }
}
