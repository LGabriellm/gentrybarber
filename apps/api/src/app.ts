import "reflect-metadata";
import {
  Body,
  Catch,
  Controller,
  Delete,
  Get,
  HttpException,
  Inject,
  Module,
  Param,
  Patch,
  Post,
  Put,
  Query,
  Req,
  Res,
  type ArgumentsHost,
  type ExceptionFilter,
} from "@nestjs/common";
import { NestFactory } from "@nestjs/core";
import {
  FastifyAdapter,
  type NestFastifyApplication,
} from "@nestjs/platform-fastify";
import {
  ApiCookieAuth,
  ApiExcludeEndpoint,
  ApiOperation,
  ApiTags,
  DocumentBuilder,
  SwaggerModule,
} from "@nestjs/swagger";
import helmet from "@fastify/helmet";
import { registerAbuseProtection, resolveVerifiedClientIp } from './rate-limit';
import type { FastifyRequest, FastifyReply } from "fastify";
import { fromNodeHeaders } from "better-auth/node";
import { z, ZodError } from "zod";
import { AccessError, type PermissionKey } from "@platform/types";
import type { PlatformConfig } from "@platform/config";
import type { FoundationServices } from "./services";
import { BookingController } from "./booking-controller";
import { OnboardingController } from "./onboarding-controller";
import { LocationController } from "./locations-controller";
import { PublicBookingController } from "./public-booking-controller";
import { FinanceController } from "./finance-controller";
import { registerZernioWebhookRoute } from "./zernio-webhook";
import { SdkController } from "./sdk-controller";
import { InfraController } from "./infra-controller";
import { FOUNDATION } from "./tokens";

function isLoopbackIp(ip: string | undefined): boolean {
  if (!ip) return false;
  if (ip === '::1') return true;
  const normalized = ip.startsWith('::ffff:') ? ip.slice(7) : ip;
  return /^127\.(?:25[0-5]|2[0-4]\d|1\d\d|[1-9]?\d)\.(?:25[0-5]|2[0-4]\d|1\d\d|[1-9]?\d)\.(?:25[0-5]|2[0-4]\d|1\d\d|[1-9]?\d)$/.test(normalized);
}

export { FOUNDATION } from "./tokens";
@Catch()
class BoundaryErrorFilter implements ExceptionFilter {
  catch(error: unknown, host: ArgumentsHost) {
    const reply = host.switchToHttp().getResponse<FastifyReply>();
    if (error instanceof AccessError || error instanceof ZodError) {
      const code = error instanceof ZodError ? "INVALID_INPUT" : error.code;
      const details = error instanceof ZodError && process.env.NODE_ENV !== "production" ? error.issues : undefined;
      const status = {
        UNAUTHENTICATED: 401,
        FORBIDDEN: 403,
        NOT_FOUND: 404,
        FEATURE_DISABLED: 403,
        INVALID_INPUT: 400,
        CONFLICT: 409,
      }[code];
      const message = error instanceof ZodError
        ? 'Dados inválidos.'
        : (error.message && error.message !== code ? error.message : undefined);
      reply.status(status).send({ error: code, ...(message ? { message } : {}), ...(details ? { details } : {}) });
      return;
    }
    if (error instanceof HttpException) {
      const status = error.getStatus();
      const code = status === 404 ? 'NOT_FOUND' : status === 400 ? 'INVALID_INPUT' : status === 403 ? 'FORBIDDEN' : status === 401 ? 'UNAUTHENTICATED' : status === 413 ? 'PAYLOAD_TOO_LARGE' : 'HTTP_ERROR';
      reply.status(status).send({ error: code });
      return;
    }
    const fastifyStatus = typeof error === 'object' && error !== null && 'statusCode' in error && typeof (error as { statusCode?: unknown }).statusCode === 'number'
      ? (error as { statusCode: number }).statusCode
      : 500;
    if (fastifyStatus >= 400 && fastifyStatus < 500) {
      const code = fastifyStatus === 413 ? 'PAYLOAD_TOO_LARGE' : fastifyStatus === 404 ? 'NOT_FOUND' : 'INVALID_INPUT';
      reply.status(fastifyStatus).send({ error: code });
      return;
    }
    if (process.env.NODE_ENV !== 'test') {
      console.error(JSON.stringify({ event: 'api.unhandled_exception', name: error instanceof Error ? error.name : 'unknown' }));
    }
    reply.status(500).send({ error: 'INTERNAL_ERROR', message: 'Erro interno inesperado.' });
  }
}
@ApiTags("Foundation")
@Controller()
class FoundationController {
  constructor(
    @Inject(FOUNDATION) private readonly services: FoundationServices,
  ) {}
  @Get("/health")
  @ApiOperation({ summary: "Process liveness" })
  health() {
    return { status: "ok", phase: "foundation" };
  }

  @Get("/ready")
  @ApiOperation({ summary: "Database readiness" })
  async ready(@Res() reply: FastifyReply) {
    try {
      await this.services.db.$queryRaw`SELECT 1`;
      return reply.status(200).send({ status: "ready" });
    } catch {
      return reply.status(503).send({ error: "SERVICE_UNAVAILABLE" });
    }
  }

  @Get('/internal/tls/authorize')
  @ApiExcludeEndpoint()
  authorizeTlsHostname(@Req() request: FastifyRequest, @Query() query: unknown) {
    const remoteIp = request.socket?.remoteAddress || request.ip;
    if (!isLoopbackIp(remoteIp) && !isLoopbackIp(request.ip)) {
      throw new AccessError('NOT_FOUND');
    }
    return this.services.authorizePlatformTlsHostname(
      z.object({ domain: z.string().min(1).max(253) }).strict().parse(query).domain,
    );
  }

  @Get("/v1/me")
  @ApiCookieAuth()
  me(@Req() request: FastifyRequest) {
    return this.services.me(request);
  }

  @Get("/v1/tenants/:slug/context")
  @ApiCookieAuth()
  context(@Req() request: FastifyRequest, @Param("slug") slug: string) {
    return this.services.authorize(request, slug);
  }

  @Get("/v1/tenants/:slug/features")
  @ApiCookieAuth()
  async features(@Req() request: FastifyRequest, @Param("slug") slug: string) {
    return this.services.entitlements(
      await this.services.authorize(request, slug),
    );
  }

  @Get("/v1/tenants/:slug/setup")
  @ApiCookieAuth()
  async setup(@Req() request: FastifyRequest, @Param("slug") slug: string) {
    return this.services.setupStatus(
      await this.services.authorize(request, slug),
    );
  }

  @Get("/v1/tenants/:slug/site")
  @ApiCookieAuth()
  async site(@Req() request: FastifyRequest, @Param("slug") slug: string) {
    return this.services.site(
      await this.services.authorize(request, slug, "website.manage", "website"),
    );
  }

  @Get("/v1/tenants/:slug/sites/:id")
  @ApiCookieAuth()
  async siteById(
    @Req() request: FastifyRequest,
    @Param("slug") slug: string,
    @Param("id") id: string,
  ) {
    return this.services.site(
      await this.services.authorize(request, slug, "website.manage", "website"),
      z.string().min(1).max(128).parse(id),
    );
  }

  @Get("/v1/tenants/:slug/design")
  @ApiCookieAuth()
  async getDesignConfig(@Req() request: FastifyRequest, @Param("slug") slug: string) {
    return this.services.getDesignConfig(
      await this.services.authorize(request, slug, "website.manage", "website"),
    );
  }

  @Patch("/v1/tenants/:slug/design")
  @ApiCookieAuth()
  async updateDesignConfig(
    @Req() request: FastifyRequest,
    @Param("slug") slug: string,
    @Res({ passthrough: true }) reply: FastifyReply,
  ) {
    await this.services.authorize(request, slug, "website.manage", "website");
    reply.code(410);
    return { error: 'EDITOR_MOVED', message: 'Use o editor do site no painel global para salvar um rascunho e publicar as alterações.' };
  }

  @Get("/v1/tenants/:slug/domains")
  @ApiCookieAuth()
  async domains(@Req() request: FastifyRequest, @Param("slug") slug: string) {
    return this.services.domains(
      await this.services.authorize(
        request,
        slug,
        "domains.manage",
        "custom_domain",
      ),
    );
  }

  @Get("/v1/admin/stats")
  @ApiCookieAuth()
  adminStats(@Req() request: FastifyRequest) {
    return this.services.adminStats(request);
  }

  @Get("/v1/admin/audit-logs")
  @ApiCookieAuth()
  adminAuditLogs(@Req() request: FastifyRequest) {
    return this.services.adminAuditLogs(request);
  }

  @Get("/v1/admin/api-keys")
  @ApiCookieAuth()
  adminApiKeys(@Req() request: FastifyRequest) {
    return this.services.adminListApiKeys(request);
  }

  @Post("/v1/admin/api-keys")
  @ApiCookieAuth()
  adminCreateApiKey(@Req() request: FastifyRequest, @Body() body: unknown) {
    return this.services.adminCreateApiKey(request, body);
  }

  @Delete("/v1/admin/api-keys/:id")
  @ApiCookieAuth()
  adminRevokeApiKey(@Req() request: FastifyRequest, @Param("id") id: string) {
    return this.services.adminRevokeApiKey(request, id);
  }

  @Get("/v1/admin/plans/:id/features")
  @ApiCookieAuth()
  adminPlanFeatures(@Req() request: FastifyRequest, @Param("id") id: string) {
    return this.services.adminPlanFeatures(request, id);
  }

  @Put("/v1/admin/plans/:id/features")
  @ApiCookieAuth()
  adminUpdatePlanFeatures(@Req() request: FastifyRequest, @Param("id") id: string, @Body() body: unknown) {
    return this.services.adminUpdatePlanFeatures(request, id, body);
  }

  @Post("/v1/admin/tenants/:id/status")
  @ApiCookieAuth()
  adminSetTenantStatus(@Req() request: FastifyRequest, @Param("id") id: string, @Body() body: unknown) {
    return this.services.adminSetTenantStatus(request, id, body);
  }

  @Get("/v1/admin/tenants/:id/features")
  @ApiCookieAuth()
  adminTenantFeatures(@Req() request: FastifyRequest, @Param("id") id: string) {
    return this.services.adminTenantFeatures(request, id);
  }

  @Put("/v1/admin/tenants/:id/features/:featureKey")
  @ApiCookieAuth()
  adminSetTenantFeatureOverride(@Req() request: FastifyRequest, @Param("id") id: string, @Param("featureKey") featureKey: string, @Body() body: unknown) {
    return this.services.adminSetTenantFeatureOverride(request, id, featureKey, body);
  }

  @Delete("/v1/admin/tenants/:id/features/:featureKey")
  @ApiCookieAuth()
  adminRemoveTenantFeatureOverride(@Req() request: FastifyRequest, @Param("id") id: string, @Param("featureKey") featureKey: string) {
    return this.services.adminRemoveTenantFeatureOverride(request, id, featureKey);
  }

  @Get("/v1/admin/tenants/:id/domains")
  @ApiCookieAuth()
  adminTenantDomains(@Req() request: FastifyRequest, @Param("id") id: string) {
    return this.services.adminTenantDomains(request, id);
  }

  @Post("/v1/admin/tenants/:id/domains")
  @ApiCookieAuth()
  adminAddTenantDomain(@Req() request: FastifyRequest, @Param("id") id: string, @Body() body: unknown) {
    return this.services.adminAddTenantDomain(request, id, body);
  }

  @Patch("/v1/admin/tenants/:id/domains/:domainId")
  @ApiCookieAuth()
  adminUpdateTenantDomain(@Req() request: FastifyRequest, @Param("id") id: string, @Param("domainId") domainId: string, @Body() body: unknown) {
    return this.services.adminUpdateTenantDomain(request, id, domainId, body);
  }

  @Delete("/v1/admin/tenants/:id/domains/:domainId")
  @ApiCookieAuth()
  adminDeleteTenantDomain(@Req() request: FastifyRequest, @Param("id") id: string, @Param("domainId") domainId: string) {
    return this.services.adminDeleteTenantDomain(request, id, domainId);
  }

  @Get("/v1/admin/users")
  @ApiCookieAuth()
  adminUsers(@Req() request: FastifyRequest) {
    return this.services.adminUsers(request);
  }

  @Post("/v1/admin/users")
  @ApiCookieAuth()
  adminCreateUser(@Req() request: FastifyRequest, @Body() body: unknown) {
    return this.services.adminCreateUser(request, body);
  }

  @Get("/v1/admin/users/:id")
  @ApiCookieAuth()
  adminUser(@Req() request: FastifyRequest, @Param("id") id: string) {
    return this.services.adminUser(request, id);
  }

  @Patch("/v1/admin/users/:id")
  @ApiCookieAuth()
  adminUpdateUser(@Req() request: FastifyRequest, @Param("id") id: string, @Body() body: unknown) {
    return this.services.adminUpdateUser(request, id, body);
  }

  @Post("/v1/admin/users/:id/password-reset")
  @ApiCookieAuth()
  adminRequestPasswordReset(@Req() request: FastifyRequest, @Param("id") id: string) {
    return this.services.adminRequestPasswordReset(request, id);
  }

  @Get("/v1/admin/plans")
  @ApiCookieAuth()
  adminPlans(@Req() request: FastifyRequest) {
    return this.services.adminPlans(request);
  }

  @Post("/v1/admin/plans")
  @ApiCookieAuth()
  adminCreatePlan(@Req() request: FastifyRequest, @Body() body: unknown) {
    return this.services.adminCreatePlan(request, body);
  }

  @Patch("/v1/admin/plans/:id")
  @ApiCookieAuth()
  adminUpdatePlan(@Req() request: FastifyRequest, @Param("id") id: string, @Body() body: unknown) {
    return this.services.adminUpdatePlan(request, id, body);
  }

  @Delete("/v1/admin/plans/:id")
  @ApiCookieAuth()
  adminDeletePlan(@Req() request: FastifyRequest, @Param("id") id: string) {
    return this.services.adminDeletePlan(request, id);
  }

  @Get("/v1/admin/tenants")
  @ApiCookieAuth()
  adminTenants(@Req() request: FastifyRequest) {
    return this.services.adminTenants(request);
  }

  @Post("/v1/admin/tenants")
  @ApiCookieAuth()
  adminCreateTenant(@Req() request: FastifyRequest, @Body() body: unknown) {
    return this.services.adminCreateTenant(request, body);
  }

  @Patch("/v1/admin/tenants/:id")
  @ApiCookieAuth()
  adminUpdateTenant(@Req() request: FastifyRequest, @Param("id") id: string, @Body() body: unknown) {
    return this.services.adminUpdateTenant(request, id, body);
  }

  @Get('/v1/admin/tenants/:id')
  @ApiCookieAuth()
  adminTenant(@Req() request: FastifyRequest, @Param('id') id: string) {
    return this.services.adminTenant(request, id);
  }
  @Post('/v1/admin/tenants/:id/locations')
  @ApiCookieAuth()
  adminCreateLocation(@Req() request: FastifyRequest, @Param('id') id: string, @Body() body: unknown) {
    return this.services.adminLocation(request, id, undefined, body);
  }
  @Patch('/v1/admin/tenants/:id/locations/:locationId')
  @ApiCookieAuth()
  adminUpdateLocation(@Req() request: FastifyRequest, @Param('id') id: string, @Param('locationId') locationId: string, @Body() body: unknown) {
    return this.services.adminLocation(request, id, locationId, body);
  }

  @Get('/v1/admin/tenants/:id/services')
  @ApiCookieAuth()
  adminServices(@Req() request: FastifyRequest, @Param('id') id: string) {
    return this.services.adminCatalog(request, id, 'services', 'list');
  }
  @Post('/v1/admin/tenants/:id/services')
  @ApiCookieAuth()
  adminCreateService(@Req() request: FastifyRequest, @Param('id') id: string, @Body() body: unknown) {
    return this.services.adminCatalog(request, id, 'services', 'create', body);
  }
  @Patch('/v1/admin/tenants/:id/services/:resourceId')
  @ApiCookieAuth()
  adminUpdateService(@Req() request: FastifyRequest, @Param('id') id: string, @Param('resourceId') resourceId: string, @Body() body: unknown) {
    return this.services.adminCatalog(request, id, 'services', 'update', body, resourceId);
  }
  @Delete('/v1/admin/tenants/:id/services/:resourceId')
  @ApiCookieAuth()
  adminDeleteService(@Req() request: FastifyRequest, @Param('id') id: string, @Param('resourceId') resourceId: string) {
    return this.services.adminCatalog(request, id, 'services', 'delete', undefined, resourceId);
  }
  @Get('/v1/admin/tenants/:id/professionals')
  @ApiCookieAuth()
  adminProfessionals(@Req() request: FastifyRequest, @Param('id') id: string) {
    return this.services.adminCatalog(request, id, 'professionals', 'list');
  }
  @Post('/v1/admin/tenants/:id/professionals')
  @ApiCookieAuth()
  adminCreateProfessional(@Req() request: FastifyRequest, @Param('id') id: string, @Body() body: unknown) {
    return this.services.adminCatalog(request, id, 'professionals', 'create', body);
  }
  @Patch('/v1/admin/tenants/:id/professionals/:resourceId')
  @ApiCookieAuth()
  adminUpdateProfessional(@Req() request: FastifyRequest, @Param('id') id: string, @Param('resourceId') resourceId: string, @Body() body: unknown) {
    return this.services.adminCatalog(request, id, 'professionals', 'update', body, resourceId);
  }
  @Delete('/v1/admin/tenants/:id/professionals/:resourceId')
  @ApiCookieAuth()
  adminDeleteProfessional(@Req() request: FastifyRequest, @Param('id') id: string, @Param('resourceId') resourceId: string) {
    return this.services.adminCatalog(request, id, 'professionals', 'delete', undefined, resourceId);
  }
  @Get('/v1/admin/tenants/:id/schedule')
  @ApiCookieAuth()
  adminSchedule(@Req() request: FastifyRequest, @Param('id') id: string) {
    return this.services.adminSchedule(request, id, 'read');
  }
  @Put('/v1/admin/tenants/:id/schedule')
  @ApiCookieAuth()
  adminUpdateSchedule(@Req() request: FastifyRequest, @Param('id') id: string, @Body() body: unknown) {
    return this.services.adminSchedule(request, id, 'update', body);
  }
  @Post('/v1/admin/tenants/:id/time-offs')
  @ApiCookieAuth()
  adminCreateTimeOff(@Req() request: FastifyRequest, @Param('id') id: string, @Body() body: unknown) {
    return this.services.adminSchedule(request, id, 'create-time-off', body);
  }
  @Delete('/v1/admin/tenants/:id/time-offs/:resourceId')
  @ApiCookieAuth()
  adminDeleteTimeOff(@Req() request: FastifyRequest, @Param('id') id: string, @Param('resourceId') resourceId: string) {
    return this.services.adminSchedule(request, id, 'delete-time-off', undefined, resourceId);
  }

  @Get('/v1/admin/tenants/:id/website')
  @ApiCookieAuth()
  adminWebsite(@Req() request: FastifyRequest, @Param('id') id: string) {
    return this.services.adminSiteEditor(request, id, 'read');
  }
  @Post('/v1/admin/tenants/:id/website/drafts')
  @ApiCookieAuth()
  adminWebsiteDraft(@Req() request: FastifyRequest, @Param('id') id: string, @Body() body: unknown) {
    return this.services.adminSiteEditor(request, id, 'save', body);
  }
  @Post('/v1/admin/tenants/:id/website/transitions')
  @ApiCookieAuth()
  adminWebsiteTransition(@Req() request: FastifyRequest, @Param('id') id: string, @Body() body: unknown) {
    return this.services.adminSiteEditor(request, id, 'transition', body);
  }

  @Get('/v1/public/site')
  publicSite(@Query() query: unknown) {
    return this.services.publicSite(
      z
        .object({ hostname: z.string().min(1).max(260) })
        .strict()
        .parse(query).hostname,
    );
  }

  @Get('/v1/public/site/assets/:tenantSlug/:versionId/:name')
  async publicSiteAsset(
    @Param('tenantSlug') tenantSlug: string,
    @Param('versionId') versionId: string,
    @Param('name') name: string,
    @Req() request: FastifyRequest,
    @Res() reply: FastifyReply,
  ) {
    z.object({}).strict().parse(request.query);
    const asset = await this.services.publicSiteAsset(tenantSlug, versionId, name);
    if (request.headers['if-none-match'] === asset.etag) {
      return reply
        .status(304)
        .header('ETag', asset.etag)
        .header('Cache-Control', 'public, max-age=31536000, immutable')
        .send();
    }
    return reply
      .status(200)
      .header('Content-Type', asset.contentType)
      .header('ETag', asset.etag)
      .header('Cache-Control', 'public, max-age=31536000, immutable')
      .header('X-Content-Type-Options', 'nosniff')
      .send(asset.buffer);
  }
}
@ApiTags("Catalog")
@ApiCookieAuth()
@Controller("/v1/tenants/:slug")
class CatalogController {
  constructor(
    @Inject(FOUNDATION) private readonly services: FoundationServices,
  ) {}

  private async context(
    request: FastifyRequest,
    slug: string,
    permission: PermissionKey,
    writing = false,
  ) {
    const context = await this.services.authorize(
      request,
      slug,
      permission,
      "booking",
    );
    z.object({}).strict().parse(request.query);
    if (writing) {
      const origin = request.headers.origin;
      if (!origin || !this.services.config.TRUSTED_ORIGINS.includes(origin))
        throw new AccessError("FORBIDDEN");
      if (
        request.method !== "DELETE" &&
        !/^application\/json(?:\s*;|$)/i.test(
          request.headers["content-type"] ?? "",
        )
      )
        throw new AccessError("INVALID_INPUT");
    }
    return context;
  }

  @Get("/services")
  @ApiOperation({
    summary: "List tenant services and locations, including inactive records",
  })
  async servicesList(
    @Req() request: FastifyRequest,
    @Param("slug") slug: string,
  ) {
    return this.services.catalog.listServices(
      await this.context(request, slug, "services.manage"),
    );
  }

  @Post("/services")
  @ApiOperation({ summary: "Create a service in an active tenant location" })
  async createService(
    @Req() request: FastifyRequest,
    @Param("slug") slug: string,
    @Body() body: unknown,
  ) {
    const ctx = await this.context(request, slug, "services.manage", true);
    const result = await this.services.catalog.createService(ctx, body);
    void this.services.invalidatePublicSiteCache(ctx.tenant.id);
    return result;
  }

  @Patch("/services/:id")
  @ApiOperation({
    summary:
      "Edit service fields with expectedVersion concurrency protection",
  })
  async updateService(
    @Req() request: FastifyRequest,
    @Param("slug") slug: string,
    @Param("id") id: string,
    @Body() body: unknown,
  ) {
    const ctx = await this.context(request, slug, "services.manage", true);
    const result = await this.services.catalog.updateService(ctx, id, body);
    void this.services.invalidatePublicSiteCache(ctx.tenant.id);
    return result;
  }

  @Delete("/services/:id")
  @ApiOperation({ summary: "Delete service if no linked appointments exist" })
  async deleteService(
    @Req() request: FastifyRequest,
    @Param("slug") slug: string,
    @Param("id") id: string,
  ) {
    const ctx = await this.context(request, slug, "services.manage", true);
    const result = await this.services.catalog.deleteService(ctx, id);
    void this.services.invalidatePublicSiteCache(ctx.tenant.id);
    return result;
  }

  @Get("/professionals")
  @ApiOperation({
    summary:
      "List tenant professionals, locations and service assignment options",
  })
  async professionalsList(
    @Req() request: FastifyRequest,
    @Param("slug") slug: string,
  ) {
    return this.services.catalog.listProfessionals(
      await this.context(request, slug, "professionals.manage"),
    );
  }

  @Post("/professionals")
  @ApiOperation({
    summary:
      "Create a professional and service assignments in an active location",
  })
  async createProfessional(
    @Req() request: FastifyRequest,
    @Param("slug") slug: string,
    @Body() body: unknown,
  ) {
    const ctx = await this.context(request, slug, "professionals.manage", true);
    const result = await this.services.catalog.createProfessional(ctx, body);
    void this.services.invalidatePublicSiteCache(ctx.tenant.id);
    return result;
  }

  @Patch("/professionals/:id")
  @ApiOperation({
    summary:
      "Edit professional and service assignments atomically with expectedVersion",
  })
  async updateProfessional(
    @Req() request: FastifyRequest,
    @Param("slug") slug: string,
    @Param("id") id: string,
    @Body() body: unknown,
  ) {
    const ctx = await this.context(request, slug, "professionals.manage", true);
    const result = await this.services.catalog.updateProfessional(ctx, id, body);
    void this.services.invalidatePublicSiteCache(ctx.tenant.id);
    return result;
  }

  @Delete("/professionals/:id")
  @ApiOperation({ summary: "Delete professional if no linked appointments exist" })
  async deleteProfessional(
    @Req() request: FastifyRequest,
    @Param("slug") slug: string,
    @Param("id") id: string,
  ) {
    const ctx = await this.context(request, slug, "professionals.manage", true);
    const result = await this.services.catalog.deleteProfessional(ctx, id);
    void this.services.invalidatePublicSiteCache(ctx.tenant.id);
    return result;
  }
}
@Module({})
class AppModule {}
export async function createApplication(
  config: PlatformConfig,
  services: FoundationServices,
  options: { testRateLimitMax?: number } = {},
) {
  if (options.testRateLimitMax !== undefined && config.NODE_ENV !== 'test') throw new Error('Test rate limit override requires NODE_ENV=test');
  const adapter = new FastifyAdapter({
    bodyLimit: 32 * 1024,
    trustProxy: config.TRUST_PROXY_CIDRS.length
      ? config.TRUST_PROXY_CIDRS
      : false,
    logger:
      config.NODE_ENV === "production"
        ? {
            redact: [
              "req.headers.cookie",
              "req.headers.authorization",
              "req.headers['x-zernio-signature']",
              "req.headers['x-gentryhub-api-key']",
              "req.headers['x-platform-forwarded-ip-sig']",
              "req.headers['x-platform-forwarded-ip-ts']",
              "res.headers.set-cookie",
            ],
          }
        : false,
  });
  const app = await NestFactory.create<NestFastifyApplication>(
    {
      module: AppModule,
      controllers: [FoundationController, CatalogController, BookingController, OnboardingController, LocationController, PublicBookingController, FinanceController, SdkController, InfraController],
      providers: [{ provide: FOUNDATION, useValue: services }],
    },
    adapter,
    { logger: config.NODE_ENV === "test" ? false : ["error", "warn", "log"] },
  );
  app.useGlobalFilters(new BoundaryErrorFilter());
  await app.register(helmet, {
    contentSecurityPolicy: {
      directives: { defaultSrc: ["'none'"], frameAncestors: ["'none'"] },
    },
    referrerPolicy: { policy: "no-referrer" },
  });
  const redis = await registerAbuseProtection(adapter.getInstance(), config, options.testRateLimitMax);
  services.attachRedis(redis);
  app.enableCors({
    origin: config.TRUSTED_ORIGINS,
    credentials: true,
    methods: ["GET", "POST", "PATCH", "PUT", "DELETE"],
    allowedHeaders: ["Content-Type", "Authorization", "X-GentryHub-Api-Key"],
  });
  const fastify = adapter.getInstance();
  registerZernioWebhookRoute(fastify, services);
  fastify.addHook('onRoute', route => {
    if (route.method === 'POST' && route.url === '/v1/admin/tenants/:id/website/drafts') route.bodyLimit = 1024 * 1024;
  });
  fastify.addHook("onSend", async (_request, reply, payload) => {
    if (!reply.getHeader("cache-control")) {
      reply.header("Cache-Control", "no-store");
    }
    return payload;
  });
  const allowedAuthRoutes = new Set([
    '/api/auth/sign-in/email',
    '/api/auth/sign-up/email',
    '/api/auth/sign-out',
    '/api/auth/get-session',
    '/api/auth/verify-email',
    '/api/auth/send-verification-email',
    '/api/auth/request-password-reset',
    '/api/auth/reset-password',
  ]);
  fastify.route({
    method: ["GET", "POST"],
    url: "/api/auth/*",
    handler: async (request, reply) => {
      const url = new URL(request.url, config.BETTER_AUTH_URL);
      const isResetPasswordCallback = request.method === 'GET' && /^\/api\/auth\/reset-password\/[A-Za-z0-9._-]{8,256}$/.test(url.pathname);
      if (!allowedAuthRoutes.has(url.pathname) && !isResetPasswordCallback) {
        return reply.status(404).send({ error: "NOT_FOUND" });
      }
      const headers = fromNodeHeaders(request.headers);
      // Forwarded identity/host headers are not trusted; canonical auth URL comes from configuration.
      for (const key of [
        "host",
        "content-length",
        "transfer-encoding",
        "x-forwarded-host",
        "x-forwarded-for",
        "x-forwarded-proto",
        "x-platform-client-ip",
        "x-platform-forwarded-ip",
        "x-platform-forwarded-ip-ts",
        "x-platform-forwarded-ip-sig",
      ])
        headers.delete(key);
      headers.set("x-platform-client-ip", resolveVerifiedClientIp(request, config.INTERNAL_PROXY_SECRET));
      const response = await services.auth.handler(
        new Request(url, {
          method: request.method,
          headers,
          ...(request.method !== "GET" && request.body
            ? { body: JSON.stringify(request.body) }
            : {}),
        }),
      );
      reply.status(response.status);
      response.headers.forEach((value, key) => {
        if (key !== "set-cookie") reply.header(key, value);
      });
      const cookies = response.headers.getSetCookie();
      if (cookies.length) reply.header("set-cookie", cookies);
      return reply.send(response.body ? await response.text() : null);
    },
  });
  if (config.NODE_ENV !== "production") {
    const document = SwaggerModule.createDocument(
      app,
      new DocumentBuilder()
        .setTitle(`${config.PLATFORM_NAME} API`)
        .setVersion("0.2.0")
        .addCookieAuth("better-auth.session_token")
        .build(),
    );
    fastify.get("/openapi.json", async () => document);
  }
  await app.init();
  await fastify.ready();
  return app;
}
