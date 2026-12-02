import { describe, expect, it, vi } from 'vitest';
import type { FastifyRequest } from 'fastify';
import { extractSdkApiKey, generateSdkApiKey, hashSdkApiKey, SdkService } from './sdk';
import type { FoundationServices } from './services';

function makeRequest(headers: Record<string, string> = {}): FastifyRequest {
  return { headers } as unknown as FastifyRequest;
}

describe('SdkService & API key security', () => {
  it('generates prefixed keys and stores only SHA-256 hashes', () => {
    const generated = generateSdkApiKey();
    expect(generated.plainKey).toMatch(/^ghk_live_[a-f0-9]{40}$/);
    expect(generated.keyPrefix).toBe(generated.plainKey.slice(0, 17));
    expect(generated.keyHash).toBe(hashSdkApiKey(generated.plainKey));
    expect(generated.keyHash).not.toContain(generated.plainKey);
  });

  it('extracts API keys from Authorization Bearer or x-gentryhub-api-key', () => {
    const { plainKey } = generateSdkApiKey();
    expect(extractSdkApiKey(makeRequest({ authorization: `Bearer ${plainKey}` }))).toBe(plainKey);
    expect(extractSdkApiKey(makeRequest({ 'x-gentryhub-api-key': plainKey }))).toBe(plainKey);
    expect(extractSdkApiKey(makeRequest({ authorization: 'Bearer invalid_token' }))).toBeNull();
    expect(extractSdkApiKey(makeRequest())).toBeNull();
  });

  it('rejects revoked, expired, or out-of-scope keys and enforces strict tenant isolation', async () => {
    const { plainKey, keyHash, keyPrefix } = generateSdkApiKey();
    const mockDb = {
      hubApiKey: {
        findUnique: vi.fn(),
        update: vi.fn().mockResolvedValue({}),
      },
      tenant: {
        findUnique: vi.fn(),
      },
    };
    const mockServices = {
      db: mockDb,
      features: {
        resolveAll: vi.fn().mockResolvedValue({
          website: { enabled: true },
          booking: { enabled: true },
          customers: { enabled: true },
          advanced_site_builder: { enabled: false },
          custom_domain: { enabled: false },
          custom_design: { enabled: false },
          custom_pages: { enabled: false },
          custom_css: { enabled: false },
          premium_animations: { enabled: false },
          white_label: { enabled: false },
          finance: { enabled: false },
          commissions: { enabled: false },
          inventory: { enabled: false },
          loyalty: { enabled: false },
          coupons: { enabled: false },
          reviews: { enabled: false },
          analytics: { enabled: false },
          whatsapp_automation: { enabled: true },
          multi_location: { enabled: false },
        }),
      },
    } as unknown as FoundationServices;

    const sdk = new SdkService(mockServices);

    // Revoked key -> UNAUTHENTICATED
    mockDb.hubApiKey.findUnique.mockResolvedValueOnce({
      id: 'k1', name: 'Revoked', serviceKey: 'gentrybarber', tenantId: null, keyPrefix, keyHash,
      scopes: ['tenant:read'], active: false, revokedAt: new Date(), expiresAt: null, lastUsedAt: null,
    });
    await expect(sdk.authenticate(makeRequest({ authorization: `Bearer ${plainKey}` }), 'tenant:read'))
      .rejects.toMatchObject({ code: 'UNAUTHENTICATED' });

    // Expired key -> UNAUTHENTICATED
    mockDb.hubApiKey.findUnique.mockResolvedValueOnce({
      id: 'k2', name: 'Expired', serviceKey: 'gentrybarber', tenantId: null, keyPrefix, keyHash,
      scopes: ['tenant:read'], active: true, revokedAt: null, expiresAt: new Date(Date.now() - 1000), lastUsedAt: null,
    });
    await expect(sdk.authenticate(makeRequest({ authorization: `Bearer ${plainKey}` }), 'tenant:read'))
      .rejects.toMatchObject({ code: 'UNAUTHENTICATED' });

    // Missing scope -> FORBIDDEN
    mockDb.hubApiKey.findUnique.mockResolvedValueOnce({
      id: 'k3', name: 'ReadOnly', serviceKey: 'gentrybarber', tenantId: null, keyPrefix, keyHash,
      scopes: ['site:read'], active: true, revokedAt: null, expiresAt: null, lastUsedAt: new Date(),
    });
    await expect(sdk.authenticate(makeRequest({ authorization: `Bearer ${plainKey}` }), 'booking:write'))
      .rejects.toMatchObject({ code: 'FORBIDDEN' });

    // Tenant-scoped key trying to read another tenant -> NOT_FOUND (anti-oracle cross-tenant isolation)
    mockDb.hubApiKey.findUnique.mockResolvedValueOnce({
      id: 'k4', name: 'Tenant A Key', serviceKey: 'gentrybarber', tenantId: 'tenant-a', keyPrefix, keyHash,
      scopes: ['tenant:read'], active: true, revokedAt: null, expiresAt: null, lastUsedAt: new Date(),
    });
    const keyA = await sdk.authenticate(makeRequest({ authorization: `Bearer ${plainKey}` }), 'tenant:read');

    mockDb.tenant.findUnique.mockResolvedValueOnce({
      id: 'tenant-b', slug: 'other-shop', name: 'Other', status: 'ACTIVE', timezone: 'America/Sao_Paulo',
      updatedAt: new Date('2026-11-27T12:00:00Z'), plan: { key: 'start', name: 'Start' }, siteConfiguration: null,
    });
    await expect(sdk.tenantStatus(keyA, 'other-shop')).rejects.toMatchObject({ code: 'NOT_FOUND' });

    // Same tenant succeeds and returns Kill Switch status
    mockDb.tenant.findUnique.mockResolvedValueOnce({
      id: 'tenant-a', slug: 'imperial', name: 'Barbearia Imperial', status: 'SUSPENDED', timezone: 'America/Sao_Paulo',
      updatedAt: new Date('2026-11-27T12:00:00Z'), plan: { key: 'premium', name: 'Premium' },
      siteConfiguration: { published: true, publishedThemeVersionId: 'v1' },
    });
    const status = await sdk.tenantStatus(keyA, 'imperial');
    expect(status.active).toBe(false);
    expect(status.suspended).toBe(true);
    expect(status.status).toBe('SUSPENDED');
    expect(status.features).toContain('booking');
  });
});
