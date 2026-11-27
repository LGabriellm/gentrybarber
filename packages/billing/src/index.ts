import type { PrismaClient, Prisma } from '@platform/database';
import { AccessError, featureKeys, type FeatureKey } from '@platform/types';

export interface FeatureGrant { enabled: boolean; limit: number | null }
export interface FeatureSource {
  tenant(tenantId: string): Promise<{ status: string; planId: string } | null>;
  override(tenantId: string, key: FeatureKey): Promise<(FeatureGrant & { expiresAt: Date | null }) | null>;
  planFeature(planId: string, key: FeatureKey): Promise<FeatureGrant | null>;
  allOverrides?(tenantId: string): Promise<(FeatureGrant & { key: FeatureKey; expiresAt: Date | null })[]>;
  allPlanFeatures?(planId: string): Promise<(FeatureGrant & { key: FeatureKey })[]>;
}
const denied: FeatureGrant = Object.freeze({ enabled: false, limit: null });

export class FeatureEngine {
  constructor(private readonly source: FeatureSource, private readonly now = () => new Date()) {}

  async access(tenantId: string, feature: FeatureKey): Promise<FeatureGrant> {
    const tenant = await this.source.tenant(tenantId);
    if (!tenant || tenant.status !== 'ACTIVE') return denied;
    const override = await this.source.override(tenantId, feature);
    if (override && (!override.expiresAt || override.expiresAt > this.now())) return { enabled: override.enabled, limit: override.limit };
    return (await this.source.planFeature(tenant.planId, feature)) ?? denied;
  }

  /** Batch-resolve features for a tenant in 2–3 queries instead of 3*N queries. */
  async resolveAll(tenantId: string, keys: readonly FeatureKey[] = featureKeys): Promise<Record<FeatureKey, FeatureGrant>> {
    const result = {} as Record<FeatureKey, FeatureGrant>;
    for (const key of keys) result[key] = denied;

    const tenant = await this.source.tenant(tenantId);
    if (!tenant || tenant.status !== 'ACTIVE') return result;

    if (this.source.allOverrides && this.source.allPlanFeatures) {
      const [overrides, planFeatures] = await Promise.all([
        this.source.allOverrides(tenantId),
        this.source.allPlanFeatures(tenant.planId),
      ]);
      const now = this.now();
      const planMap = new Map<FeatureKey, FeatureGrant>();
      for (const item of planFeatures) planMap.set(item.key, { enabled: item.enabled, limit: item.limit });
      const overrideMap = new Map<FeatureKey, FeatureGrant>();
      for (const item of overrides) {
        if (!item.expiresAt || item.expiresAt > now) {
          overrideMap.set(item.key, { enabled: item.enabled, limit: item.limit });
        }
      }
      for (const key of keys) {
        result[key] = overrideMap.get(key) ?? planMap.get(key) ?? denied;
      }
      return result;
    }

    const entries = await Promise.all(keys.map(async key => [key, await this.access(tenantId, key)] as const));
    for (const [key, grant] of entries) result[key] = grant;
    return result;
  }

  async hasFeature(tenantId: string, feature: FeatureKey): Promise<boolean> { return (await this.access(tenantId, feature)).enabled; }
  async require(tenantId: string, feature: FeatureKey): Promise<void> { if (!await this.hasFeature(tenantId, feature)) throw new AccessError('FEATURE_DISABLED'); }
}

const featureKeySet = new Set<string>(featureKeys);
function isFeatureKey(value: string): value is FeatureKey { return featureKeySet.has(value); }

export function prismaFeatureSource(db: PrismaClient | Prisma.TransactionClient): FeatureSource {
  return {
    tenant: tenantId => db.tenant.findUnique({ where: { id: tenantId }, select: { status: true, planId: true } }),
    override: (tenantId, key) => db.tenantFeatureOverride.findFirst({ where: { tenantId, feature: { key } }, select: { enabled: true, limit: true, expiresAt: true } }),
    planFeature: (planId, key) => db.planFeature.findFirst({ where: { planId, feature: { key } }, select: { enabled: true, limit: true } }),
    allOverrides: async tenantId => {
      const rows = await db.tenantFeatureOverride.findMany({
        where: { tenantId },
        select: { enabled: true, limit: true, expiresAt: true, feature: { select: { key: true } } },
      });
      return rows
        .filter(row => isFeatureKey(row.feature.key))
        .map(row => ({ key: row.feature.key as FeatureKey, enabled: row.enabled, limit: row.limit, expiresAt: row.expiresAt }));
    },
    allPlanFeatures: async planId => {
      const rows = await db.planFeature.findMany({
        where: { planId },
        select: { enabled: true, limit: true, feature: { select: { key: true } } },
      });
      return rows
        .filter(row => isFeatureKey(row.feature.key))
        .map(row => ({ key: row.feature.key as FeatureKey, enabled: row.enabled, limit: row.limit }));
    },
  };
}

// Adapter contract only. Mercado Pago integration and signed webhooks belong to Phase 2.
export interface BillingProvider {
  createCustomer(input: { tenantId: string; email: string; idempotencyKey: string }): Promise<{ customerId: string }>;
  createSetupPayment(input: { tenantId: string; amountCents: number; idempotencyKey: string }): Promise<{ paymentId: string; checkoutUrl: string }>;
  createSubscription(input: { tenantId: string; planId: string; idempotencyKey: string }): Promise<{ subscriptionId: string }>;
  changeSubscription(subscriptionId: string, planId: string): Promise<void>;
  cancelSubscription(subscriptionId: string): Promise<void>;
  processWebhook(rawBody: Uint8Array, headers: Record<string, string>): Promise<{ eventId: string; processed: boolean }>;
}
