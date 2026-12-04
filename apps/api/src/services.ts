import { createHash, createHmac } from 'node:crypto';
import { fromNodeHeaders } from 'better-auth/node';
import type { FastifyRequest } from 'fastify';
import type { PlatformAuth } from '@platform/auth';
import type { PlatformConfig } from '@platform/config';
import type { PrismaClient } from '@platform/database';
import type { createRedisClient } from '@platform/notifications';
import { FeatureEngine, prismaFeatureSource } from '@platform/billing';
import { prismaTenantDirectory, resolvePublicTenant, normalizeHostname, resolveAuthenticatedTenant, requirePermission, TenantSiteRepository, TenantContextStore } from '@platform/tenancy';
import { AccessError, featureKeys, type TenantContext, type PermissionKey, type FeatureKey } from '@platform/types';
import type { PublicSiteData } from '@platform/theme-engine';
import { resolvePublicTheme } from '@platform/themes';
import { z } from 'zod';
import { designTokenOverridesSchema } from '@platform/design-system';
import { CatalogService } from './catalog';
import { BookingService } from './booking';
import { OnboardingService } from './onboarding';
import { LocationService } from './locations';
import { AdminService } from './admin';
import { SiteEditorService } from './site-editor';
import { siteContentSchema, siteCodeSchema, siteAssetName } from '@platform/theme-engine';

import { FinanceService } from './finance';
import { SdkService } from './sdk';
import { WhatsAppOtpService, type WhatsAppOtpOptions } from './whatsapp-otp';

const addressSchema = z.object({ street: z.string().optional(), address: z.string().optional(), city: z.string().default(''), state: z.string().default(''), mapUrl: z.string().optional() });
const publishedConfigSchema = z.object({ tokens: designTokenOverridesSchema.optional(), content: siteContentSchema.optional(), code: siteCodeSchema.optional() });
export class FoundationServices {
  readonly directory;
  readonly features;
  readonly catalog: CatalogService;
  readonly booking: BookingService;
  readonly whatsappOtp: WhatsAppOtpService;
  readonly onboarding: OnboardingService;
  readonly locations: LocationService;
  readonly finance: FinanceService;
  readonly sdk: SdkService;
  readonly contexts = new TenantContextStore();
  redis: ReturnType<typeof createRedisClient> | null = null;
  constructor(
    readonly db: PrismaClient,
    readonly auth: PlatformAuth,
    readonly config: PlatformConfig,
    options: { whatsappOtp?: WhatsAppOtpOptions } = {},
  ) {
    this.directory = prismaTenantDirectory(db);
    this.features = new FeatureEngine(prismaFeatureSource(db));
    this.catalog = new CatalogService(db);
    this.booking = new BookingService(db);
    this.whatsappOtp = new WhatsAppOtpService(db, this.features, config.BETTER_AUTH_SECRET, {
      isProduction: config.NODE_ENV === 'production',
      ...options.whatsappOtp,
    });
    this.onboarding = new OnboardingService(db);
    this.locations = new LocationService(db);
    this.finance = new FinanceService(db);
    this.sdk = new SdkService(this);
  }
  attachRedis(redis: ReturnType<typeof createRedisClient>) {
    this.redis = redis;
  }
  async session(request: FastifyRequest) {
    const session = await this.auth.api.getSession({ headers: fromNodeHeaders(request.headers) });
    if (!session || !session.user.emailVerified) throw new AccessError('UNAUTHENTICATED');
    return session;
  }
  async authorize(request: FastifyRequest, slug: string, permission?: PermissionKey, feature?: FeatureKey): Promise<TenantContext> {
    const { user } = await this.session(request);
    const context = await resolveAuthenticatedTenant(user.id, slug, this.directory);
    if (permission) requirePermission(context, permission);
    if (feature) await this.features.require(context.tenant.id, feature);
    return context;
  }
  async me(request: FastifyRequest) {
    const { user } = await this.session(request);
    const [identity, records] = await Promise.all([
      this.db.user.findUniqueOrThrow({ where: { id: user.id }, select: { platformRole: true } }),
      this.db.membership.findMany({ where: { userId: user.id, status: 'ACTIVE', tenant: { status: 'ACTIVE' } }, select: { id: true, role: { select: { key: true } }, tenant: { select: { id: true, name: true, slug: true } } }, orderBy: { createdAt: 'asc' } }),
    ]);
    return { user: { id: user.id, name: user.name, email: user.email, platformRole: identity.platformRole }, memberships: records.map(record => ({ ...record, role: record.role.key })) };
  }
  async site(context: TenantContext, id?: string) {
    return this.contexts.run(context, async () => {
      const site = id ? await new TenantSiteRepository(this.db, this.contexts.get()).findSite(id) : await this.db.siteConfiguration.findFirst({ where: { tenantId: context.tenant.id }, select: { id: true, title: true, description: true, themeId: true } });
      if (!site) throw new AccessError('NOT_FOUND');
      return site;
    });
  }
  async setupStatus(context: TenantContext) {
    const [locationsCount, activeServicesCount, activeProfessionals] = await Promise.all([
      this.db.location.count({ where: { tenantId: context.tenant.id } }),
      this.db.service.count({ where: { tenantId: context.tenant.id, active: true } }),
      this.db.professional.findMany({ where: { tenantId: context.tenant.id, active: true, location: { active: true } }, select: { name: true }, take: 2 })
    ]);
    return {
      locationsCount,
      hasActiveServices: activeServicesCount > 0,
      activeProfessionalsCount: activeProfessionals.length,
      soloProfessionalName: activeProfessionals.length === 1 ? activeProfessionals[0]!.name : null,
    };
  }
  async entitlements(context: TenantContext) {
    const resolved = await this.features.resolveAll(context.tenant.id);
    return featureKeys.map(key => ({ key, ...resolved[key] }));
  }
  async getDesignConfig(context: TenantContext) {
    return this.contexts.run(context, async () => {
      const config = await this.db.tenantDesignConfig.findUnique({ where: { tenantId: context.tenant.id } });
      return config ?? { tenantId: context.tenant.id };
    });
  }
  async domains(context: TenantContext) { return new TenantSiteRepository(this.db, context).listDomains(); }
  async requireSuperAdmin(request: FastifyRequest) {
    const session = await this.session(request);
    const user = await this.db.user.findUnique({ where: { id: session.user.id }, select: { platformRole: true } });
    if (user?.platformRole !== 'SUPER_ADMIN') throw new AccessError('FORBIDDEN');
    return session;
  }
  private adminWrite(request: FastifyRequest) {
    z.object({}).strict().parse(request.query);
    if (!request.headers.origin || !this.config.TRUSTED_ORIGINS.includes(request.headers.origin)) throw new AccessError('FORBIDDEN');
    if (request.method !== 'DELETE' && !/^application\/json(?:\s*;|$)/i.test(request.headers['content-type'] ?? '')) throw new AccessError('INVALID_INPUT');
  }
  async adminStats(request: FastifyRequest) {
    await this.requireSuperAdmin(request);
    z.object({}).strict().parse(request.query);
    const [
      tenants,
      users,
      subscriptions,
      totalTenants,
      suspendedTenants,
      trialTenants,
      canceledTenants,
      verifiedUsers,
      publishedSites,
      activeApiKeys,
      activeTenantPlans,
      recentAudit,
    ] = await Promise.all([
      this.db.tenant.count({ where: { status: 'ACTIVE' } }),
      this.db.user.count(),
      this.db.subscription.count({ where: { status: 'ACTIVE' } }),
      this.db.tenant.count(),
      this.db.tenant.count({ where: { status: 'SUSPENDED' } }),
      this.db.tenant.count({ where: { status: 'TRIAL' } }),
      this.db.tenant.count({ where: { status: 'CANCELED' } }),
      this.db.user.count({ where: { emailVerified: true } }),
      this.db.siteConfiguration.count({ where: { published: true, publishedThemeVersionId: { not: null } } }),
      this.db.hubApiKey.count({ where: { active: true, revokedAt: null } }),
      this.db.tenant.findMany({ where: { status: 'ACTIVE' }, select: { plan: { select: { monthlyPriceCents: true } } } }),
      this.db.auditLog.findMany({
        orderBy: [{ createdAt: 'desc' }, { id: 'desc' }],
        take: 10,
        select: {
          id: true,
          action: true,
          resource: true,
          resourceId: true,
          createdAt: true,
          tenant: { select: { name: true, slug: true } },
          actor: { select: { name: true, email: true } },
        },
      }),
    ]);
    const estimatedMrrCents = activeTenantPlans.reduce((sum, item) => sum + item.plan.monthlyPriceCents, 0);
    return {
      tenants,
      users,
      subscriptions,
      totalTenants,
      suspendedTenants,
      trialTenants,
      canceledTenants,
      verifiedUsers,
      publishedSites,
      activeApiKeys,
      estimatedMrrCents,
      recentAudit,
      infrastructure: {
        environment: this.config.NODE_ENV,
        platformDomain: this.config.PLATFORM_DOMAIN,
        companyName: this.config.COMPANY_NAME,
        smtpConfigured: Boolean(this.config.SMTP_HOST && this.config.SMTP_FROM),
        internalProxySigned: Boolean(this.config.INTERNAL_PROXY_SECRET && this.config.INTERNAL_PROXY_SECRET.length >= 32),
      },
    };
  }
  async adminAuditLogs(request: FastifyRequest) {
    await this.requireSuperAdmin(request);
    return new AdminService(this.db).auditLogs(request.query);
  }
  async adminSetTenantStatus(request: FastifyRequest, id: string, body: unknown) {
    const session = await this.requireSuperAdmin(request);
    this.adminWrite(request);
    const result = await new AdminService(this.db).setTenantStatus(session.user.id, id, body);
    void this.invalidatePublicSiteCache(id);
    return result;
  }
  async adminPlanFeatures(request: FastifyRequest, id: string) {
    await this.requireSuperAdmin(request);
    z.object({}).strict().parse(request.query);
    return new AdminService(this.db).planFeatures(id);
  }
  async adminUpdatePlanFeatures(request: FastifyRequest, id: string, body: unknown) {
    const session = await this.requireSuperAdmin(request);
    this.adminWrite(request);
    return new AdminService(this.db).updatePlanFeatures(session.user.id, id, body);
  }
  async adminTenantFeatures(request: FastifyRequest, id: string) {
    await this.requireSuperAdmin(request);
    z.object({}).strict().parse(request.query);
    return new AdminService(this.db).tenantFeatures(id);
  }
  async adminSetTenantFeatureOverride(request: FastifyRequest, id: string, featureKey: string, body: unknown) {
    const session = await this.requireSuperAdmin(request);
    this.adminWrite(request);
    const result = await new AdminService(this.db).setTenantFeatureOverride(session.user.id, id, featureKey, body);
    void this.invalidatePublicSiteCache(id);
    return result;
  }
  async adminRemoveTenantFeatureOverride(request: FastifyRequest, id: string, featureKey: string) {
    const session = await this.requireSuperAdmin(request);
    this.adminWrite(request);
    const result = await new AdminService(this.db).removeTenantFeatureOverride(session.user.id, id, featureKey);
    void this.invalidatePublicSiteCache(id);
    return result;
  }
  async adminTenantDomains(request: FastifyRequest, id: string) {
    await this.requireSuperAdmin(request);
    z.object({}).strict().parse(request.query);
    return new AdminService(this.db).tenantDomains(id);
  }
  async adminAddTenantDomain(request: FastifyRequest, id: string, body: unknown) {
    const session = await this.requireSuperAdmin(request);
    this.adminWrite(request);
    const result = await new AdminService(this.db).addTenantDomain(session.user.id, id, body, this.config.PLATFORM_DOMAIN);
    void this.invalidatePublicSiteCache(id);
    return result;
  }
  async adminUpdateTenantDomain(request: FastifyRequest, id: string, domainId: string, body: unknown) {
    const session = await this.requireSuperAdmin(request);
    this.adminWrite(request);
    const result = await new AdminService(this.db).updateTenantDomain(session.user.id, id, domainId, body);
    void this.invalidatePublicSiteCache(id);
    return result;
  }
  async adminDeleteTenantDomain(request: FastifyRequest, id: string, domainId: string) {
    const session = await this.requireSuperAdmin(request);
    this.adminWrite(request);
    const result = await new AdminService(this.db).deleteTenantDomain(session.user.id, id, domainId);
    void this.invalidatePublicSiteCache(id, result.hostname ? [result.hostname] : []);
    return result;
  }
  async adminListApiKeys(request: FastifyRequest) {
    await this.requireSuperAdmin(request);
    const { tenantId } = z.object({ tenantId: z.string().trim().max(128).optional() }).strict().parse(request.query);
    return this.sdk.listKeys(tenantId || undefined);
  }
  async adminCreateApiKey(request: FastifyRequest, body: unknown) {
    const session = await this.requireSuperAdmin(request);
    this.adminWrite(request);
    return this.sdk.createKey(session.user.id, body);
  }
  async adminRevokeApiKey(request: FastifyRequest, id: string) {
    const session = await this.requireSuperAdmin(request);
    this.adminWrite(request);
    return this.sdk.revokeKey(session.user.id, id);
  }
  async adminTenants(request: FastifyRequest) {
    await this.requireSuperAdmin(request);
    return new AdminService(this.db).tenants(request.query);
  }
  async adminUsers(request: FastifyRequest) {
    await this.requireSuperAdmin(request);
    return new AdminService(this.db).users(request.query);
  }
  async adminUser(request: FastifyRequest, id: string) {
    await this.requireSuperAdmin(request);
    z.object({}).strict().parse(request.query);
    return new AdminService(this.db).userDetail(id);
  }
  async adminUpdateUser(request: FastifyRequest, id: string, body: unknown) {
    const session = await this.requireSuperAdmin(request);
    this.adminWrite(request);
    return new AdminService(this.db).updateUser(session.user.id, id, body);
  }
  async adminRequestPasswordReset(request: FastifyRequest, id: string) {
    const session = await this.requireSuperAdmin(request);
    this.adminWrite(request);
    z.string().min(1).max(128).regex(/^[a-zA-Z0-9_-]+$/).parse(id);
    const user = await this.db.user.findUnique({ where: { id }, select: { id: true, email: true, platformRole: true } });
    if (!user) throw new AccessError('NOT_FOUND');
    const targetOrigin = user.platformRole === 'SUPER_ADMIN'
      ? (this.config.TRUSTED_ORIGINS.find(origin => origin.includes('admin.') || origin.endsWith(':3002')) ?? this.config.TRUSTED_ORIGINS[0]!)
      : (this.config.TRUSTED_ORIGINS.find(origin => origin.includes('dashboard.') || origin.endsWith(':3001')) ?? this.config.TRUSTED_ORIGINS[0]!);
    await this.auth.api.requestPasswordReset({ body: { email: user.email, redirectTo: `${targetOrigin}/reset-password` } });
    await this.db.auditLog.create({ data: { tenantId: null, actorUserId: session.user.id, action: 'admin.user_password_reset_requested', resource: 'User', resourceId: user.id } });
    return { success: true };
  }
  async adminPlans(request: FastifyRequest) {
    await this.requireSuperAdmin(request);
    z.object({}).strict().parse(request.query);
    return this.db.plan.findMany({ orderBy: [{ monthlyPriceCents: 'asc' }, { id: 'asc' }], select: { id: true, key: true, name: true, description: true, active: true, monthlyPriceCents: true, setupFeeCents: true, customDesignFeeCents: true } });
  }
  async adminCreateUser(request: FastifyRequest, body: unknown) {
    const session = await this.requireSuperAdmin(request);
    this.adminWrite(request);
    return new AdminService(this.db).createUser(session.user.id, body);
  }
  async adminCreatePlan(request: FastifyRequest, body: unknown) {
    const session = await this.requireSuperAdmin(request);
    this.adminWrite(request);
    return new AdminService(this.db).createPlan(session.user.id, body);
  }
  async adminUpdatePlan(request: FastifyRequest, id: string, body: unknown) {
    const session = await this.requireSuperAdmin(request);
    this.adminWrite(request);
    return new AdminService(this.db).updatePlan(session.user.id, id, body);
  }
  async adminDeletePlan(request: FastifyRequest, id: string) {
    const session = await this.requireSuperAdmin(request);
    this.adminWrite(request);
    return new AdminService(this.db).deletePlan(session.user.id, id);
  }
  async adminCreateTenant(request: FastifyRequest, body: unknown) {
    const session = await this.requireSuperAdmin(request);
    this.adminWrite(request);
    return new AdminService(this.db).create(session.user.id, body);
  }
  async adminTenant(request: FastifyRequest, id: string) {
    await this.requireSuperAdmin(request);
    z.object({}).strict().parse(request.query);
    return new AdminService(this.db).detail(id);
  }
  async adminLocation(request: FastifyRequest, id: string, locationId: string | undefined, body: unknown) {
    const session = await this.requireSuperAdmin(request);
    this.adminWrite(request);
    const result = await new AdminService(this.db).location(session.user.id, id, locationId, body);
    void this.invalidatePublicSiteCache(id);
    return result;
  }
  async adminCatalog(request: FastifyRequest, tenantId: string, resource: 'services' | 'professionals', operation: 'list' | 'create' | 'update' | 'delete', body?: unknown, resourceId?: string) {
    const session = await this.requireSuperAdmin(request);
    if (operation === 'list') z.object({}).strict().parse(request.query); else this.adminWrite(request);
    const result = await new AdminService(this.db).catalog(session.user.id, tenantId, resource, operation, body, resourceId);
    if (operation !== 'list') void this.invalidatePublicSiteCache(tenantId);
    return result;
  }
  async adminSchedule(request: FastifyRequest, tenantId: string, operation: 'read' | 'update' | 'create-time-off' | 'delete-time-off', body?: unknown, resourceId?: string) {
    const session = await this.requireSuperAdmin(request);
    const actor = await new AdminService(this.db).tenantActor(session.user.id, tenantId);
    if (operation === 'read') return this.booking.getScheduleForActor(actor, request.query);
    this.adminWrite(request);
    if (operation === 'update') return this.booking.updateScheduleForActor(actor, body);
    if (operation === 'create-time-off') return this.booking.createTimeOffForActor(actor, body);
    return this.booking.deleteTimeOffForActor(actor, resourceId ?? '');
  }
  async adminUpdateTenant(request: FastifyRequest, id: string, body: unknown) {
    const session = await this.requireSuperAdmin(request);
    this.adminWrite(request);
    const result = await new AdminService(this.db).update(session.user.id, id, body);
    void this.invalidatePublicSiteCache(id);
    return result;
  }
  async adminSiteEditor(request: FastifyRequest, id: string, operation: 'read' | 'save' | 'transition', body?: unknown) {
    const session = await this.requireSuperAdmin(request);
    const editor = new SiteEditorService(this.db);
    if (operation === 'read') { z.object({}).strict().parse(request.query); return editor.read(id); }
    this.adminWrite(request);
    const result = operation === 'save' ? await editor.save(id, session.user.id, body) : await editor.transition(id, session.user.id, body);
    if (operation === 'transition') void this.invalidatePublicSiteCache(id);
    return result;
  }
  async requirePublishedSite(tenantId: string) {
    const site = await this.db.siteConfiguration.findFirst({ where: { tenantId, published: true }, include: { theme: true, publishedThemeVersion: true } });
    if (!site || !site.theme.active || !site.publishedThemeVersion || site.publishedThemeVersion.status !== 'PUBLISHED' || (site.theme.ownerTenantId && site.theme.ownerTenantId !== tenantId)) {
      throw new AccessError('NOT_FOUND');
    }
    return { ...site, publishedThemeVersion: site.publishedThemeVersion };
  }

  async invalidatePublicSiteCache(tenantId: string, extraHosts: readonly string[] = []) {
    try {
      const tenant = await this.db.tenant.findUnique({
        where: { id: tenantId },
        select: { slug: true, domains: { select: { hostname: true } } },
      });
      if (!tenant && extraHosts.length === 0) return;
      const hostSet = new Set<string>();
      if (tenant) {
        hostSet.add(`${tenant.slug}.${normalizeHostname(this.config.PLATFORM_DOMAIN)}`);
        for (const d of tenant.domains) hostSet.add(normalizeHostname(d.hostname));
      }
      for (const extra of extraHosts) {
        if (extra) hostSet.add(normalizeHostname(extra));
      }
      const hosts = [...hostSet];
      if (!hosts.length) return;
      if (this.redis && this.redis.status === 'ready') {
        const keys = hosts.map(h => `public-site:v1:${h}`);
        if (keys.length) await this.redis.del(...keys).catch(() => {});
      }
      const webPublicUrl = this.config.WEB_PUBLIC_URL;
      const secret = this.config.INTERNAL_PROXY_SECRET?.trim();
      if (webPublicUrl && secret && secret.length >= 32) {
        const payload = JSON.stringify({ tenantId, hosts });
        const ts = String(Math.floor(Date.now() / 1000));
        const sig = createHmac('sha256', secret).update(`${ts}:${payload}`).digest('hex');
        await fetch(new URL('/api/revalidate', webPublicUrl), {
          method: 'POST',
          headers: {
            'content-type': 'application/json',
            'x-platform-revalidate-ts': ts,
            'x-platform-revalidate-sig': sig,
          },
          body: payload,
          signal: AbortSignal.timeout(5_000),
        }).catch(() => {});
      }
    } catch {
      // Cache invalidation is best-effort; TTL bounds staleness.
    }
  }

  async publicSite(hostname: string) {
    const host = normalizeHostname(hostname);
    const cacheKey = `public-site:v1:${host}`;
    const shouldCache = this.config.NODE_ENV === 'production' && this.redis && this.redis.status === 'ready';
    if (shouldCache) {
      try {
        const cached = await this.redis!.get(cacheKey);
        if (cached) return JSON.parse(cached) as Record<string, unknown>;
      } catch { /* fall through to DB */ }
    }

    const tenant = await resolvePublicTenant(hostname, this.config.PLATFORM_DOMAIN, this.directory);
    const featureGrants = await this.features.resolveAll(tenant.id);
    if (!host.endsWith(`.${normalizeHostname(this.config.PLATFORM_DOMAIN)}`) && !featureGrants.custom_domain.enabled) {
      throw new AccessError('FEATURE_DISABLED');
    }
    if (!featureGrants.website.enabled) throw new AccessError('FEATURE_DISABLED');
    const site = await this.requirePublishedSite(tenant.id);
    const features = featureKeys.filter(key => featureGrants[key].enabled);
    const context = { tenantId: tenant.id, themeId: site.theme.key, allowedThemeIds: [site.theme.key], features };
    const definition = resolvePublicTheme(context);
    const [identity, location, primaryDomain, whatsappOtpRequired] = await Promise.all([
      this.db.tenant.findUniqueOrThrow({ where: { id: tenant.id }, select: { phone: true, email: true, whatsapp: true } }),
      this.db.location.findFirst({ where: { tenantId: tenant.id, active: true }, orderBy: { id: 'asc' }, select: { id: true, address: true, timezone: true } }),
      features.includes('custom_domain')
        ? this.db.domain.findFirst({ where: { tenantId: tenant.id, status: 'ACTIVE', isPrimary: true }, select: { hostname: true } })
        : Promise.resolve(null),
      features.includes('whatsapp_automation')
        ? this.whatsappOtp.isRequiredForTenant(tenant.id)
        : Promise.resolve(false),
    ]);
    const [services, professionals] = location ? await Promise.all([
      this.db.service.findMany({ where: { tenantId: tenant.id, locationId: location.id, active: true }, orderBy: { name: 'asc' }, take: 100, select: { id: true, name: true, description: true, priceCents: true, durationMinutes: true } }),
      this.db.professional.findMany({ where: { tenantId: tenant.id, locationId: location.id, active: true }, orderBy: { name: 'asc' }, take: 100, select: { id: true, name: true, bio: true, services: { where: { tenantId: tenant.id, service: { locationId: location.id, active: true } }, select: { serviceId: true } } } }),
    ]) : [[], []];
    const address = addressSchema.parse(location?.address ?? {});
    const version = publishedConfigSchema.parse(site.publishedThemeVersion.config);
    const versionId = site.publishedThemeVersion.id;
    const assetBaseUrl = `/api/assets/${encodeURIComponent(tenant.slug)}/${encodeURIComponent(versionId)}`;

    // Decouple heavy base64 blobs from JSON payload by rewriting code assets to immutable asset URLs.
    const decoupledCode = version.code
      ? {
          ...version.code,
          assets: version.code.assets?.map(asset => ({
            name: asset.name,
            src: `${assetBaseUrl}/${encodeURIComponent(asset.name)}`,
          })),
        }
      : undefined;

    const isInlineRaster = (src: string | undefined): boolean =>
      typeof src === 'string' && /^data:image\/(?:png|jpeg|webp);base64,[A-Za-z0-9+/=]+$/.test(src);

    const ogImagePath = isInlineRaster(version.content?.heroImage?.src)
      ? `${assetBaseUrl}/hero`
      : version.code?.assets?.[0] && isInlineRaster(version.code.assets[0].src)
        ? `${assetBaseUrl}/${encodeURIComponent(version.code.assets[0].name)}`
        : isInlineRaster(version.content?.logo?.src)
          ? `${assetBaseUrl}/logo`
          : null;
    const faviconPath = isInlineRaster(version.content?.logo?.src) ? `${assetBaseUrl}/logo` : null;

    const data: PublicSiteData = {
      tenant: { id: tenant.id, name: tenant.name, slug: tenant.slug, description: site.description, contact: { phone: identity.phone ?? undefined, email: identity.email ?? undefined, whatsapp: identity.whatsapp ?? undefined }, location: { id: location?.id ?? '', address: address.street ?? address.address ?? '', city: address.city, state: address.state, timezone: location?.timezone ?? 'America/Sao_Paulo', mapUrl: address.mapUrl } },
      services: services.map(service => ({ id: service.id, name: service.name, description: service.description ?? undefined, durationMinutes: service.durationMinutes, priceCents: service.priceCents, priceLabel: new Intl.NumberFormat('pt-BR', { style: 'currency', currency: 'BRL' }).format(service.priceCents / 100) })),
      professionals: professionals.map(professional => ({ id: professional.id, name: professional.name, specialty: professional.bio ?? undefined, serviceIds: professional.services.map(s => s.serviceId) })),
      tokens: version.tokens,
      content: version.content,
      code: decoupledCode,
      assetBaseUrl,
      brandAttribution: this.config.COMPANY_NAME,
      whiteLabel: features.includes('white_label'),
      booking: { whatsappOtpRequired },
    };
    const payload = {
      data,
      themeId: definition.id,
      themeContext: context,
      version: site.publishedThemeVersion.version,
      versionId,
      title: site.title,
      canonicalHost: primaryDomain?.hostname ?? `${tenant.slug}.${this.config.PLATFORM_DOMAIN}`,
      ogImagePath,
      faviconPath,
    };
    if (shouldCache) {
      void this.redis!.set(cacheKey, JSON.stringify(payload), 'EX', 60).catch(() => {});
    }
    return payload;
  }

  async publicSiteAsset(rawSlug: string, rawVersionId: string, rawName: string): Promise<{ buffer: Buffer; contentType: string; etag: string }> {
    const slug = z.string().trim().min(2).max(63).regex(/^[a-z0-9](?:[a-z0-9-]{0,61}[a-z0-9])?$/).parse(rawSlug.toLowerCase());
    const versionId = z.string().min(1).max(128).regex(/^[a-zA-Z0-9_-]+$/).parse(rawVersionId);
    const isNamedBrandAsset = rawName === 'hero' || rawName === 'logo';
    if (!isNamedBrandAsset && !siteAssetName.test(rawName)) {
      throw new AccessError('NOT_FOUND');
    }

    const tenant = await this.db.tenant.findUnique({ where: { slug }, select: { id: true, status: true } });
    if (!tenant || tenant.status !== 'ACTIVE') throw new AccessError('NOT_FOUND');
    await this.features.require(tenant.id, 'website');

    const site = await this.requirePublishedSite(tenant.id);
    if (site.publishedThemeVersion.id !== versionId) {
      throw new AccessError('NOT_FOUND');
    }

    const version = publishedConfigSchema.parse(site.publishedThemeVersion.config);
    let dataUri: string | undefined;
    if (rawName === 'hero') {
      dataUri = version.content?.heroImage?.src;
    } else if (rawName === 'logo') {
      dataUri = version.content?.logo?.src;
    } else {
      dataUri = version.code?.assets?.find(item => item.name === rawName)?.src;
    }

    if (!dataUri) throw new AccessError('NOT_FOUND');
    const match = /^data:(image\/(?:png|jpeg|webp));base64,([A-Za-z0-9+/=]+)$/.exec(dataUri);
    if (!match) throw new AccessError('NOT_FOUND');

    const contentType = match[1]!;
    const buffer = Buffer.from(match[2]!, 'base64');
    const etag = `"${createHash('sha256').update(buffer).digest('hex').slice(0, 24)}"`;
    return { buffer, contentType, etag };
  }

  async authorizePlatformTlsHostname(hostname: string) {
    const host = normalizeHostname(hostname);
    const platformDomain = normalizeHostname(this.config.PLATFORM_DOMAIN);
    if (hostname !== host || !host.endsWith(`.${platformDomain}`)) throw new AccessError('NOT_FOUND');
    const tenant = await resolvePublicTenant(host, platformDomain, this.directory);
    await this.features.require(tenant.id, 'website');
    await this.requirePublishedSite(tenant.id);
    return { allowed: true };
  }
}

