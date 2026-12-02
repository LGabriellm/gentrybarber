import { createHash, randomBytes } from 'node:crypto';
import type { FastifyRequest } from 'fastify';
import { z } from 'zod';
import { companyName, hubServices } from '@platform/config';
import type { PrismaClient } from '@platform/database';
import { normalizeHostname, resolvePublicTenant } from '@platform/tenancy';
import { AccessError, featureKeys } from '@platform/types';
import type { FoundationServices } from './services';

export const sdkScopes = [
  'tenant:read',
  'entitlements:read',
  'site:read',
  'catalog:read',
  'booking:read',
  'booking:write',
] as const;

export type SdkScope = (typeof sdkScopes)[number];

const slugSchema = z.string().trim().min(2).max(63).regex(/^[a-z0-9](?:[a-z0-9-]{0,61}[a-z0-9])?$/);
const serviceKeySchema = z.string().trim().min(2).max(64).regex(/^[a-z0-9][a-z0-9_-]*$/);
const identifierSchema = z.string().min(1).max(128).regex(/^[a-zA-Z0-9_-]+$/);

export interface AuthenticatedSdkKey {
  id: string;
  name: string;
  serviceKey: string;
  tenantId: string | null;
  keyPrefix: string;
  scopes: string[];
  lastUsedAt: Date | null;
}

export function hashSdkApiKey(plainKey: string): string {
  return createHash('sha256').update(plainKey, 'utf8').digest('hex');
}

export function generateSdkApiKey(): { plainKey: string; keyPrefix: string; keyHash: string } {
  const token = randomBytes(20).toString('hex');
  const plainKey = `ghk_live_${token}`;
  return {
    plainKey,
    keyPrefix: plainKey.slice(0, 17),
    keyHash: hashSdkApiKey(plainKey),
  };
}

export function extractSdkApiKey(request: FastifyRequest): string | null {
  const auth = request.headers.authorization;
  if (typeof auth === 'string') {
    const match = /^Bearer\s+(ghk_[a-zA-Z0-9_]+)$/i.exec(auth.trim());
    if (match?.[1]) return match[1];
  }
  const direct = request.headers['x-gentryhub-api-key'];
  if (typeof direct === 'string' && /^ghk_[a-zA-Z0-9_]+$/.test(direct.trim())) {
    return direct.trim();
  }
  return null;
}

export class SdkService {
  constructor(private readonly services: FoundationServices) {}

  private get db(): PrismaClient {
    return this.services.db;
  }

  async authenticate(request: FastifyRequest, requiredScope?: SdkScope): Promise<AuthenticatedSdkKey> {
    const plainKey = extractSdkApiKey(request);
    if (!plainKey) throw new AccessError('UNAUTHENTICATED');

    const keyHash = hashSdkApiKey(plainKey);
    const key = await this.db.hubApiKey.findUnique({
      where: { keyHash },
      select: {
        id: true,
        name: true,
        serviceKey: true,
        tenantId: true,
        keyPrefix: true,
        scopes: true,
        active: true,
        expiresAt: true,
        revokedAt: true,
        lastUsedAt: true,
      },
    });

    if (!key || !key.active || key.revokedAt || (key.expiresAt && key.expiresAt <= new Date())) {
      throw new AccessError('UNAUTHENTICATED');
    }

    if (requiredScope && !key.scopes.includes(requiredScope)) {
      throw new AccessError('FORBIDDEN');
    }

    const now = Date.now();
    if (!key.lastUsedAt || now - key.lastUsedAt.getTime() > 60_000) {
      void this.db.hubApiKey
        .update({ where: { id: key.id }, data: { lastUsedAt: new Date(now) } })
        .catch(() => {});
    }

    return {
      id: key.id,
      name: key.name,
      serviceKey: key.serviceKey,
      tenantId: key.tenantId,
      keyPrefix: key.keyPrefix,
      scopes: key.scopes,
      lastUsedAt: key.lastUsedAt,
    };
  }

  private assertTenantScope(key: AuthenticatedSdkKey, tenantId: string) {
    if (key.tenantId && key.tenantId !== tenantId) {
      // Return NOT_FOUND (not FORBIDDEN) to avoid cross-tenant slug/domain existence oracles.
      throw new AccessError('NOT_FOUND');
    }
  }

  handshake(key: AuthenticatedSdkKey) {
    return {
      ok: true,
      hub: companyName(),
      serviceKey: key.serviceKey,
      tenantId: key.tenantId,
      keyPrefix: key.keyPrefix,
      scopes: key.scopes,
      serverTime: new Date().toISOString(),
    };
  }

  async tenantStatus(key: AuthenticatedSdkKey, rawSlug: string) {
    const slug = slugSchema.parse(rawSlug.toLowerCase());
    const tenant = await this.db.tenant.findUnique({
      where: { slug },
      select: {
        id: true,
        slug: true,
        name: true,
        status: true,
        timezone: true,
        updatedAt: true,
        plan: { select: { key: true, name: true } },
        siteConfiguration: { select: { published: true, publishedThemeVersionId: true } },
      },
    });
    if (!tenant) throw new AccessError('NOT_FOUND');
    this.assertTenantScope(key, tenant.id);

    const grants = await this.services.features.resolveAll(tenant.id);
    const enabledFeatures = featureKeys.filter(k => grants[k].enabled);

    return {
      tenantId: tenant.id,
      slug: tenant.slug,
      name: tenant.name,
      status: tenant.status,
      active: tenant.status === 'ACTIVE',
      suspended: tenant.status === 'SUSPENDED',
      timezone: tenant.timezone,
      plan: tenant.plan,
      sitePublished: tenant.siteConfiguration?.published === true && Boolean(tenant.siteConfiguration.publishedThemeVersionId),
      features: enabledFeatures,
      updatedAt: tenant.updatedAt.toISOString(),
    };
  }

  async tenantEntitlements(key: AuthenticatedSdkKey, rawSlug: string) {
    const slug = slugSchema.parse(rawSlug.toLowerCase());
    const tenant = await this.db.tenant.findUnique({
      where: { slug },
      select: { id: true, slug: true, status: true },
    });
    if (!tenant) throw new AccessError('NOT_FOUND');
    this.assertTenantScope(key, tenant.id);

    const resolved = await this.services.features.resolveAll(tenant.id);
    return {
      tenantId: tenant.id,
      slug: tenant.slug,
      status: tenant.status,
      entitlements: featureKeys.map(feature => ({ key: feature, ...resolved[feature] })),
    };
  }

  async publicSite(key: AuthenticatedSdkKey, rawHostname: string) {
    const hostname = z.string().trim().min(1).max(260).parse(rawHostname);
    const tenant = await resolvePublicTenant(hostname, this.services.config.PLATFORM_DOMAIN, this.services.directory);
    this.assertTenantScope(key, tenant.id);
    return this.services.publicSite(normalizeHostname(hostname));
  }

  async catalog(key: AuthenticatedSdkKey, rawSlug: string) {
    const slug = slugSchema.parse(rawSlug.toLowerCase());
    const tenant = await this.db.tenant.findUnique({
      where: { slug },
      select: { id: true, slug: true, name: true, status: true, timezone: true },
    });
    if (!tenant) throw new AccessError('NOT_FOUND');
    this.assertTenantScope(key, tenant.id);
    if (tenant.status !== 'ACTIVE') throw new AccessError('FORBIDDEN');

    const [locations, services, professionals] = await Promise.all([
      this.db.location.findMany({
        where: { tenantId: tenant.id, active: true },
        orderBy: { id: 'asc' },
        select: { id: true, name: true, slug: true, timezone: true, phone: true, address: true },
      }),
      this.db.service.findMany({
        where: { tenantId: tenant.id, active: true, location: { active: true } },
        orderBy: { name: 'asc' },
        take: 100,
        select: { id: true, locationId: true, name: true, description: true, durationMinutes: true, priceCents: true },
      }),
      this.db.professional.findMany({
        where: { tenantId: tenant.id, active: true, location: { active: true } },
        orderBy: { name: 'asc' },
        take: 100,
        select: {
          id: true,
          locationId: true,
          name: true,
          bio: true,
          services: {
            where: { tenantId: tenant.id, service: { active: true } },
            select: { serviceId: true },
          },
        },
      }),
    ]);

    return {
      tenant: { id: tenant.id, slug: tenant.slug, name: tenant.name, timezone: tenant.timezone },
      locations,
      services,
      professionals: professionals.map(p => ({
        id: p.id,
        locationId: p.locationId,
        name: p.name,
        bio: p.bio,
        serviceIds: p.services.map(s => s.serviceId),
      })),
    };
  }

  async availability(key: AuthenticatedSdkKey, rawSlug: string, query: unknown) {
    const slug = slugSchema.parse(rawSlug.toLowerCase());
    const tenant = await this.db.tenant.findUnique({
      where: { slug },
      select: { id: true, status: true },
    });
    if (!tenant) throw new AccessError('NOT_FOUND');
    this.assertTenantScope(key, tenant.id);
    if (tenant.status !== 'ACTIVE') throw new AccessError('FORBIDDEN');
    await this.services.features.require(tenant.id, 'booking');
    return this.services.booking.getPublicAvailability(tenant.id, query);
  }

  async createBooking(key: AuthenticatedSdkKey, rawSlug: string, body: unknown) {
    const slug = slugSchema.parse(rawSlug.toLowerCase());
    const tenant = await this.db.tenant.findUnique({
      where: { slug },
      select: { id: true, status: true },
    });
    if (!tenant) throw new AccessError('NOT_FOUND');
    this.assertTenantScope(key, tenant.id);
    if (tenant.status !== 'ACTIVE') throw new AccessError('FORBIDDEN');
    await this.services.features.require(tenant.id, 'booking');
    await this.services.features.require(tenant.id, 'customers');
    return this.services.booking.createPublicAppointment(tenant.id, body);
  }

  // ── Admin management methods for SDK API Keys ──────────────────

  async listKeys(tenantId?: string) {
    if (tenantId) identifierSchema.parse(tenantId);
    const items = await this.db.hubApiKey.findMany({
      where: tenantId ? { tenantId } : undefined,
      orderBy: [{ active: 'desc' }, { createdAt: 'desc' }],
      take: 200,
      select: {
        id: true,
        name: true,
        serviceKey: true,
        tenantId: true,
        keyPrefix: true,
        scopes: true,
        active: true,
        lastUsedAt: true,
        expiresAt: true,
        revokedAt: true,
        createdAt: true,
        tenant: { select: { id: true, name: true, slug: true } },
        createdBy: { select: { name: true, email: true } },
      },
    });
    return {
      services: hubServices,
      availableScopes: sdkScopes,
      items,
    };
  }

  async createKey(actorUserId: string, body: unknown) {
    const input = z.object({
      name: z.string().trim().min(2).max(120),
      serviceKey: serviceKeySchema.default('gentrybarber'),
      tenantId: identifierSchema.nullable().optional(),
      scopes: z.array(z.enum(sdkScopes)).min(1).max(sdkScopes.length),
      expiresInDays: z.number().int().min(1).max(3650).nullable().optional(),
    }).strict().parse(body);

    const uniqueScopes = [...new Set(input.scopes)];
    if (input.tenantId) {
      const tenant = await this.db.tenant.findUnique({ where: { id: input.tenantId }, select: { id: true } });
      if (!tenant) throw new AccessError('NOT_FOUND');
    }

    const { plainKey, keyPrefix, keyHash } = generateSdkApiKey();
    const expiresAt = input.expiresInDays ? new Date(Date.now() + input.expiresInDays * 86_400_000) : null;

    return this.db.$transaction(async tx => {
      const created = await tx.hubApiKey.create({
        data: {
          name: input.name,
          serviceKey: input.serviceKey,
          tenantId: input.tenantId ?? null,
          keyPrefix,
          keyHash,
          scopes: uniqueScopes,
          expiresAt,
          createdByUserId: actorUserId,
        },
        select: {
          id: true,
          name: true,
          serviceKey: true,
          tenantId: true,
          keyPrefix: true,
          scopes: true,
          active: true,
          expiresAt: true,
          createdAt: true,
        },
      });
      await tx.auditLog.create({
        data: {
          tenantId: input.tenantId ?? null,
          actorUserId,
          action: 'admin.sdk_key_created',
          resource: 'HubApiKey',
          resourceId: created.id,
          metadata: { name: created.name, serviceKey: created.serviceKey, keyPrefix, scopes: uniqueScopes },
        },
      });
      return { ...created, plainKey };
    });
  }

  async revokeKey(actorUserId: string, id: string) {
    identifierSchema.parse(id);
    return this.db.$transaction(async tx => {
      const existing = await tx.hubApiKey.findUnique({
        where: { id },
        select: { id: true, name: true, tenantId: true, keyPrefix: true, active: true },
      });
      if (!existing) throw new AccessError('NOT_FOUND');
      await tx.hubApiKey.update({
        where: { id },
        data: { active: false, revokedAt: new Date() },
      });
      await tx.auditLog.create({
        data: {
          tenantId: existing.tenantId,
          actorUserId,
          action: 'admin.sdk_key_revoked',
          resource: 'HubApiKey',
          resourceId: existing.id,
          metadata: { name: existing.name, keyPrefix: existing.keyPrefix },
        },
      });
      return { success: true };
    });
  }
}
