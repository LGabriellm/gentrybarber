import { Body, Controller, Get, Inject, Post, Query, Req } from '@nestjs/common';
import { ApiCookieAuth, ApiTags } from '@nestjs/swagger';
import type { FastifyRequest } from 'fastify';
import { z } from 'zod';
import { AccessError } from '@platform/types';
import { FOUNDATION } from './tokens';
import type { FoundationServices } from './services';
import {
  HostingerInfraAdapter,
  VercelInfraAdapter,
  VpsInfraAdapter,
  vercelProjectKeys,
  vpsAllServices,
  vpsRestartableServices,
} from './infra-adapters';

const idSchema = z.string().min(1).max(128).regex(/^[a-zA-Z0-9_-]+$/);
const reasonSchema = z.string().trim().min(5, 'Informe um motivo auditável (mínimo 5 caracteres).').max(300);

@ApiTags('Admin Infrastructure')
@ApiCookieAuth()
@Controller('/v1/admin/infra')
export class InfraController {
  constructor(
    @Inject(FOUNDATION) private readonly services: FoundationServices,
  ) {}

  private assertAdminWrite(request: FastifyRequest) {
    z.object({}).strict().parse(request.query);
    if (!request.headers.origin || !this.services.config.TRUSTED_ORIGINS.includes(request.headers.origin)) {
      throw new AccessError('FORBIDDEN');
    }
    if (!/^application\/json(?:\s*;|$)/i.test(request.headers['content-type'] ?? '')) {
      throw new AccessError('INVALID_INPUT');
    }
  }

  private async acquireInfraLock(key: string, ttlSeconds: number) {
    if (!this.services.redis || this.services.redis.status !== 'ready') return;
    const ok = await this.services.redis.set(key, '1', 'EX', ttlSeconds, 'NX');
    if (ok !== 'OK') {
      throw new AccessError('CONFLICT', 'Já existe uma operação de infraestrutura em andamento para este recurso. Aguarde alguns segundos.');
    }
  }

  @Get('/overview')
  async overview(@Req() request: FastifyRequest) {
    await this.services.requireSuperAdmin(request);
    z.object({}).strict().parse(request.query);

    const vercel = new VercelInfraAdapter(this.services.config);
    const vps = new VpsInfraAdapter(this.services.config);
    const hostinger = new HostingerInfraAdapter(this.services.config);

    const dbStart = Date.now();
    let dbOk = false;
    let dbLatencyMs: number | null = null;
    try {
      await this.services.db.$queryRaw`SELECT 1`;
      dbOk = true;
      dbLatencyMs = Date.now() - dbStart;
    } catch {
      dbOk = false;
    }

    const redisStart = Date.now();
    let redisOk = false;
    let redisLatencyMs: number | null = null;
    if (this.services.redis) {
      try {
        await this.services.redis.ping();
        redisOk = true;
        redisLatencyMs = Date.now() - redisStart;
      } catch {
        redisOk = false;
      }
    }

    const [vercelOverview, vpsOverview, hostingerOverview] = await Promise.all([
      vercel.getOverview(),
      vps.getStatus(),
      hostinger.getVmOverview(),
    ]);

    return {
      generatedAt: new Date().toISOString(),
      core: {
        environment: this.services.config.NODE_ENV,
        platformDomain: this.services.config.PLATFORM_DOMAIN,
        database: { ok: dbOk, latencyMs: dbLatencyMs },
        redis: { ok: redisOk, latencyMs: redisLatencyMs },
        smtpConfigured: Boolean(this.services.config.SMTP_HOST && this.services.config.SMTP_FROM),
        internalProxySigned: Boolean(this.services.config.INTERNAL_PROXY_SECRET && this.services.config.INTERNAL_PROXY_SECRET.length >= 32),
        webPublicRevalidationConfigured: Boolean(this.services.config.WEB_PUBLIC_URL && this.services.config.INTERNAL_PROXY_SECRET),
      },
      vercel: vercelOverview,
      vps: vpsOverview,
      hostinger: hostingerOverview,
    };
  }

  @Get('/vps/logs')
  async vpsLogs(@Req() request: FastifyRequest, @Query() query: unknown) {
    const session = await this.services.requireSuperAdmin(request);
    const input = z.object({
      service: z.enum(vpsAllServices),
      tail: z.coerce.number().int().min(10).max(300).default(100),
    }).strict().parse(query);

    const vps = new VpsInfraAdapter(this.services.config);
    const result = await vps.getLogs(input.service, input.tail);
    await this.services.db.auditLog.create({
      data: {
        tenantId: null,
        actorUserId: session.user.id,
        action: 'infra.vps_logs_viewed',
        resource: 'VpsContainer',
        resourceId: input.service,
        metadata: { tail: result.tail },
      },
    });
    return result;
  }

  @Post('/vercel/redeploy')
  async vercelRedeploy(@Req() request: FastifyRequest, @Body() body: unknown) {
    const session = await this.services.requireSuperAdmin(request);
    this.assertAdminWrite(request);
    const input = z.object({
      project: z.enum(vercelProjectKeys),
      deploymentId: z.string().trim().min(5).max(128).regex(/^[a-zA-Z0-9_-]+$/).optional(),
      reason: reasonSchema,
    }).strict().parse(body);

    await this.acquireInfraLock(`infra:lock:vercel:redeploy:${input.project}`, 60);

    const vercel = new VercelInfraAdapter(this.services.config);
    const deployment = await vercel.triggerRedeploy(input.project, input.deploymentId);

    await this.services.db.auditLog.create({
      data: {
        tenantId: null,
        actorUserId: session.user.id,
        action: 'infra.vercel_redeploy',
        resource: 'VercelProject',
        resourceId: input.project,
        metadata: { deploymentId: deployment.id, state: deployment.state, reason: input.reason },
      },
    });

    return { ok: true, project: input.project, deployment };
  }

  @Post('/vercel/domains/sync')
  async syncVercelDomain(@Req() request: FastifyRequest, @Body() body: unknown) {
    const session = await this.services.requireSuperAdmin(request);
    this.assertAdminWrite(request);
    const input = z.object({
      tenantId: idSchema,
      domainId: idSchema,
      action: z.enum(['add', 'verify', 'remove']),
    }).strict().parse(body);

    const domain = await this.services.db.domain.findFirst({
      where: { id: input.domainId, tenantId: input.tenantId },
      select: { id: true, hostname: true, status: true },
    });
    if (!domain) throw new AccessError('NOT_FOUND');

    const vercel = new VercelInfraAdapter(this.services.config);
    const sync = await vercel.syncWebPublicDomain(domain.hostname, input.action);

    if (input.action !== 'remove' && sync.verified && domain.status !== 'ACTIVE') {
      await this.services.db.domain.updateMany({
        where: { id: domain.id, tenantId: input.tenantId },
        data: { status: 'ACTIVE', verifiedAt: new Date() },
      });
      void this.services.invalidatePublicSiteCache(input.tenantId);
    }

    await this.services.db.auditLog.create({
      data: {
        tenantId: input.tenantId,
        actorUserId: session.user.id,
        action: 'infra.vercel_domain_synced',
        resource: 'Domain',
        resourceId: domain.id,
        metadata: { hostname: domain.hostname, action: input.action, verified: sync.verified },
      },
    });

    return { ok: true, ...sync };
  }

  @Post('/vps/restart')
  async restartVpsContainer(@Req() request: FastifyRequest, @Body() body: unknown) {
    const session = await this.services.requireSuperAdmin(request);
    this.assertAdminWrite(request);
    const input = z.object({
      service: z.enum(vpsRestartableServices),
      reason: reasonSchema,
    }).strict().parse(body);

    await this.acquireInfraLock(`infra:lock:vps:restart:${input.service}`, 60);

    const vps = new VpsInfraAdapter(this.services.config);
    const result = await vps.restartService(input.service);

    await this.services.db.auditLog.create({
      data: {
        tenantId: null,
        actorUserId: session.user.id,
        action: 'infra.vps_container_restarted',
        resource: 'VpsContainer',
        resourceId: input.service,
        metadata: { reason: input.reason },
      },
    });

    return result;
  }

  @Post('/vps/backup')
  async triggerVpsBackup(@Req() request: FastifyRequest, @Body() body: unknown) {
    const session = await this.services.requireSuperAdmin(request);
    this.assertAdminWrite(request);
    const input = z.object({
      reason: reasonSchema,
    }).strict().parse(body);

    await this.acquireInfraLock('infra:lock:vps:backup', 300);

    const vps = new VpsInfraAdapter(this.services.config);
    const result = await vps.triggerBackup();

    await this.services.db.auditLog.create({
      data: {
        tenantId: null,
        actorUserId: session.user.id,
        action: 'infra.vps_backup_triggered',
        resource: 'VpsHost',
        resourceId: 'postgres-backup',
        metadata: { reason: input.reason },
      },
    });

    return result;
  }
}
