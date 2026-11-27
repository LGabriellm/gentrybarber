import type { GentryHubClient } from './client';
import type { TenantStatusResponse } from './schemas';

export interface KillSwitchGuardOptions {
  client: Pick<GentryHubClient, 'getTenantStatus'>;
  /** Short TTL cache in ms to avoid hitting the API on every edge request (default: 15000ms). */
  cacheTtlMs?: number;
  /** Behavior when the GentryHub API is unreachable (default: 'closed' for strict enforcement). */
  failMode?: 'closed' | 'open';
}

export interface KillSwitchDecision {
  allowed: boolean;
  reason: 'active' | 'suspended' | 'trial' | 'canceled' | 'unreachable';
  status: TenantStatusResponse | null;
}

interface CacheEntry {
  expiresAt: number;
  status: TenantStatusResponse;
}

/**
 * SpecHub-inspired Kill Switch guard for Next.js Middleware/Proxy or service gateways.
 * Blocks suspended/non-active tenants cleanly while keeping latency low via bounded caching.
 */
export function createKillSwitchGuard(options: KillSwitchGuardOptions) {
  const ttlMs = Math.max(0, options.cacheTtlMs ?? 15_000);
  const failMode = options.failMode ?? 'closed';
  const cache = new Map<string, CacheEntry>();

  function mapDecision(status: TenantStatusResponse): KillSwitchDecision {
    if (status.active) return { allowed: true, reason: 'active', status };
    if (status.status === 'SUSPENDED') return { allowed: false, reason: 'suspended', status };
    if (status.status === 'TRIAL') return { allowed: false, reason: 'trial', status };
    return { allowed: false, reason: 'canceled', status };
  }

  return {
    async check(slug: string): Promise<KillSwitchDecision> {
      const key = slug.trim().toLowerCase();
      const now = Date.now();
      const cached = cache.get(key);
      if (cached && cached.expiresAt > now) {
        return mapDecision(cached.status);
      }

      try {
        const status = await options.client.getTenantStatus(key);
        if (ttlMs > 0) {
          if (cache.size >= 500) {
            const firstKey = cache.keys().next().value;
            if (firstKey) cache.delete(firstKey);
          }
          cache.set(key, { status, expiresAt: now + ttlMs });
        }
        return mapDecision(status);
      } catch {
        return {
          allowed: failMode === 'open',
          reason: 'unreachable',
          status: null,
        };
      }
    },

    invalidate(slug: string) {
      cache.delete(slug.trim().toLowerCase());
    },

    clearCache() {
      cache.clear();
    },
  };
}
