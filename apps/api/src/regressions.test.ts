import { describe, expect, it, vi } from 'vitest';
import type { PrismaClient } from '@platform/database';
import type { PlatformConfig } from '@platform/config';
import type { PlatformAuth } from '@platform/auth';
import { LocationOperations } from './locations';
import { OnboardingService } from './onboarding';
import { FoundationServices } from './services';

describe('Bug-fix regressions (locations, onboarding, public site cache invalidation)', () => {
  it('generates a valid fallback slug for symbol-only location names and maps P2002 to CONFLICT', async () => {
    const create = vi.fn()
      .mockResolvedValueOnce({ id: 'loc_1', slug: 'unidade-abc12345', name: '💈✂️', active: true })
      .mockRejectedValueOnce({ code: 'P2002' });
    const db = {
      $transaction: vi.fn(async (cb: (tx: unknown) => Promise<unknown>) => cb({
        $executeRaw: vi.fn().mockResolvedValue(1),
        location: {
          count: vi.fn().mockResolvedValue(0),
          findUnique: vi.fn().mockResolvedValue(null),
          create,
        },
        tenant: { findUniqueOrThrow: vi.fn().mockResolvedValue({ timezone: 'America/Sao_Paulo' }) },
        auditLog: { create: vi.fn().mockResolvedValue({}) },
      })),
    } as unknown as PrismaClient;

    const ops = new LocationOperations(db);
    const created = await ops.createLocation({ tenant: { id: 't1' }, userId: 'u1' }, { name: '💈✂️', active: true });
    expect(created.id).toBe('loc_1');
    const createdSlug = (create.mock.calls[0]![0] as { data: { slug: string } }).data.slug;
    expect(createdSlug).toMatch(/^unidade-[a-f0-9]{8}$/);

    await expect(
      ops.createLocation({ tenant: { id: 't1' }, userId: 'u1' }, { name: 'Centro', active: true }),
    ).rejects.toMatchObject({ code: 'CONFLICT' });
  });

  it('throws AccessError(FEATURE_DISABLED) instead of raw 500 when OWNER role is missing in onboarding', async () => {
    const db = {
      $transaction: vi.fn(async (cb: (tx: unknown) => Promise<unknown>) => cb({
        $executeRaw: vi.fn().mockResolvedValue(1),
        user: { findUnique: vi.fn().mockResolvedValue({ emailVerified: true, platformRole: 'USER' }) },
        membership: { count: vi.fn().mockResolvedValue(0) },
        tenant: { findUnique: vi.fn().mockResolvedValue(null) },
        systemSetting: { findUnique: vi.fn().mockResolvedValue({ value: { planId: 'plan_1' } }) },
        plan: { findFirst: vi.fn().mockResolvedValue({ id: 'plan_1', active: true }) },
        role: { findUnique: vi.fn().mockResolvedValue(null) },
      })),
    } as unknown as PrismaClient;

    const svc = new OnboardingService(db);
    await expect(
      svc.onboard('u1', { tenantName: 'Barbearia Nova', tenantSlug: 'barbearia-nova', locationName: 'Matriz' }),
    ).rejects.toMatchObject({ code: 'FEATURE_DISABLED' });
  });

  it('evicts deleted custom domain hostnames passed via extraHosts in invalidatePublicSiteCache', async () => {
    const del = vi.fn().mockResolvedValue(2);
    const db = {
      tenant: {
        findUnique: vi.fn().mockResolvedValue({
          slug: 'imperial',
          domains: [{ hostname: 'ativo.com.br' }],
        }),
      },
    } as unknown as PrismaClient;
    const config = {
      PLATFORM_DOMAIN: 'gentryhub.com.br',
      NODE_ENV: 'production',
    } as unknown as PlatformConfig;

    const services = new FoundationServices(db, {} as PlatformAuth, config);
    services.attachRedis({ status: 'ready', del } as never);

    await services.invalidatePublicSiteCache('t1', ['REMOVIDO.COM.BR']);
    expect(del).toHaveBeenCalledWith(
      'public-site:v1:imperial.gentryhub.com.br',
      'public-site:v1:ativo.com.br',
      'public-site:v1:removido.com.br',
    );
  });
});
