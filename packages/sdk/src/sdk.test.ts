import { describe, expect, it, vi } from 'vitest';
import { createGentryHubClient } from './client';
import { GentryHubSdkError } from './http';
import { GENTRYHUB_SIGNATURE_HEADER, safeEqual, signPayload, verifySignature } from './hmac';
import { createKillSwitchGuard } from './middleware';
import { buildSiteCssVariables, buildSiteMeta } from './site';
import type { PublicSiteResponse } from './schemas';

describe('@gentryhub/sdk', () => {
  it('validates client configuration strictly', () => {
    expect(() => createGentryHubClient({ apiUrl: 'ftp://api.gentryhub.com.br', apiKey: 'ghk_live_123' })).toThrow();
    expect(() => createGentryHubClient({ apiUrl: 'https://api.gentryhub.com.br', apiKey: 'invalid' })).toThrow();
  });

  it('performs authenticated handshake and tenant status checks with Zod validation', async () => {
    const fetchMock = vi.fn<typeof fetch>()
      .mockResolvedValueOnce(new Response(JSON.stringify({
        ok: true,
        hub: 'GentryHub',
        serviceKey: 'gentrybarber',
        tenantId: null,
        keyPrefix: 'ghk_live_12345678',
        scopes: ['tenant:read', 'site:read'],
        serverTime: '2026-11-27T12:00:00.000Z',
      }), { status: 200 }))
      .mockResolvedValueOnce(new Response(JSON.stringify({
        tenantId: 't1',
        slug: 'imperial',
        name: 'Barbearia Imperial',
        status: 'ACTIVE',
        active: true,
        suspended: false,
        timezone: 'America/Sao_Paulo',
        plan: { key: 'premium', name: 'Premium' },
        sitePublished: true,
        features: ['website', 'booking'],
        updatedAt: '2026-11-27T12:00:00.000Z',
      }), { status: 200 }));

    const client = createGentryHubClient({
      apiUrl: 'https://api.gentryhub.com.br/',
      apiKey: 'ghk_live_1234567890abcdef',
      fetchImpl: fetchMock,
    });

    const hello = await client.handshake();
    expect(hello.hub).toBe('GentryHub');
    expect(fetchMock).toHaveBeenCalledWith(
      'https://api.gentryhub.com.br/v1/sdk/handshake',
      expect.objectContaining({
        headers: expect.objectContaining({
          Authorization: 'Bearer ghk_live_1234567890abcdef',
          'X-GentryHub-Api-Key': 'ghk_live_1234567890abcdef',
        }),
      }),
    );

    const active = await client.isTenantActive('imperial');
    expect(active).toBe(true);
  });

  it('matches real API contracts for getAvailability, createBooking, and getSite', async () => {
    const fetchMock = vi.fn<typeof fetch>()
      .mockResolvedValueOnce(new Response(JSON.stringify({
        timezone: 'America/Sao_Paulo',
        durationMinutes: 45,
        totalCents: 6500,
        slots: [{ startsAt: '2026-12-03T13:00:00.000Z', endsAt: '2026-12-03T13:45:00.000Z' }],
      }), { status: 200 }))
      .mockResolvedValueOnce(new Response(JSON.stringify({
        id: 'appt-1',
        status: 'CONFIRMED',
        startsAt: '2026-12-03T13:00:00.000Z',
        endsAt: '2026-12-03T13:45:00.000Z',
        totalCents: 6500,
      }), { status: 201 }))
      .mockResolvedValueOnce(new Response(JSON.stringify({
        themeId: 'classic',
        version: 3,
        versionId: 'ver-3',
        title: 'Barbearia Imperial',
        canonicalHost: 'imperial.gentryhub.com.br',
        ogImagePath: '/api/assets/imperial/ver-3/hero',
        faviconPath: '/api/assets/imperial/ver-3/logo',
        themeContext: { tenantId: 't1', themeId: 'classic', allowedThemeIds: ['classic'], features: ['website'] },
        data: {
          tenant: { id: 't1', name: 'Imperial', slug: 'imperial', description: 'Clássica', contact: {}, location: { id: 'l1', address: 'Rua A', city: 'Recife', state: 'PE', timezone: 'America/Sao_Paulo' } },
          services: [],
          professionals: [],
          assetBaseUrl: '/api/assets/imperial/ver-3',
          brandAttribution: 'GentryHub',
          whiteLabel: false,
        },
      }), { status: 200 }));

    const client = createGentryHubClient({
      apiUrl: 'https://api.gentryhub.com.br',
      apiKey: 'ghk_live_1234567890abcdef',
      fetchImpl: fetchMock,
    });

    const availability = await client.getAvailability('imperial', {
      locationId: 'loc_1',
      professionalId: 'pro_1',
      date: '2026-12-03',
      serviceIds: ['svc_1'],
    });
    expect(availability.totalCents).toBe(6500);
    expect(availability.slots).toHaveLength(1);

    const booking = await client.createBooking('imperial', {
      locationId: 'loc_1',
      professionalId: 'pro_1',
      serviceIds: ['svc_1'],
      startsAt: '2026-12-03T13:00:00.000Z',
      customerName: 'Carlos Silva',
      customerPhone: '+5511999998888',
      customerEmail: 'carlos@example.com',
      whatsappOptIn: true,
    });
    expect(booking.id).toBe('appt-1');
    const bookingCall = fetchMock.mock.calls[1]!;
    expect(bookingCall[1]?.redirect).toBe('error');
    const sentBody = JSON.parse(String(bookingCall[1]?.body));
    expect(sentBody).toMatchObject({
      locationId: 'loc_1',
      professionalId: 'pro_1',
      serviceIds: ['svc_1'],
      startsAt: '2026-12-03T13:00:00.000Z',
      notes: null,
      customer: {
        name: 'Carlos Silva',
        phone: '+5511999998888',
        email: 'carlos@example.com',
        notes: null,
        whatsappOptIn: true,
      },
    });
    expect(sentBody.idempotencyKey).toMatch(/^[A-Za-z0-9_-]{8,128}$/);

    const site = await client.getSite('imperial.gentryhub.com.br');
    expect(site.versionId).toBe('ver-3');
    expect(site.ogImagePath).toBe('/api/assets/imperial/ver-3/hero');
    expect(site.data.assetBaseUrl).toBe('/api/assets/imperial/ver-3');
  });

  it('throws GentryHubSdkError on API error or malformed payload', async () => {
    const fetchMock = vi.fn<typeof fetch>()
      .mockResolvedValueOnce(new Response(JSON.stringify({ error: 'FORBIDDEN', message: 'Escopo insuficiente' }), { status: 403 }))
      .mockResolvedValueOnce(new Response(JSON.stringify({ unexpected: true }), { status: 200 }));

    const client = createGentryHubClient({
      apiUrl: 'https://api.gentryhub.com.br',
      apiKey: 'ghk_live_abcdef',
      fetchImpl: fetchMock,
    });

    await expect(client.handshake()).rejects.toMatchObject({
      name: 'GentryHubSdkError',
      status: 403,
      code: 'FORBIDDEN',
    });

    await expect(client.handshake()).rejects.toBeInstanceOf(GentryHubSdkError);
  });

  it('enforces Kill Switch guard with caching, invalidation and fail-closed default', async () => {
    const getTenantStatus = vi.fn()
      .mockResolvedValueOnce({
        tenantId: 't1', slug: 'imperial', name: 'Imperial', status: 'ACTIVE', active: true, suspended: false,
        timezone: 'America/Sao_Paulo', plan: { key: 'pro', name: 'Pro' }, sitePublished: true, features: ['booking'], updatedAt: '2026-11-27T12:00:00Z',
      })
      .mockResolvedValueOnce({
        tenantId: 't1', slug: 'imperial', name: 'Imperial', status: 'SUSPENDED', active: false, suspended: true,
        timezone: 'America/Sao_Paulo', plan: { key: 'pro', name: 'Pro' }, sitePublished: true, features: ['booking'], updatedAt: '2026-11-27T12:01:00Z',
      })
      .mockRejectedValueOnce(new Error('network down'));

    const guard = createKillSwitchGuard({ client: { getTenantStatus }, cacheTtlMs: 30_000 });

    const first = await guard.check('imperial');
    expect(first.allowed).toBe(true);
    expect(first.reason).toBe('active');

    // Cached hit does not call API again
    const cached = await guard.check('imperial');
    expect(cached.allowed).toBe(true);
    expect(getTenantStatus).toHaveBeenCalledTimes(1);

    // After invalidation, suspended tenant is blocked immediately
    guard.invalidate('imperial');
    const blocked = await guard.check('imperial');
    expect(blocked.allowed).toBe(false);
    expect(blocked.reason).toBe('suspended');

    // Unreachable API fails closed by default
    guard.clearCache();
    const unreachable = await guard.check('imperial');
    expect(unreachable.allowed).toBe(false);
    expect(unreachable.reason).toBe('unreachable');
  });

  it('signs and verifies HMAC-SHA256 webhooks safely', () => {
    const body = JSON.stringify({ event: 'tenant.suspended', slug: 'imperial' });
    const secret = 'super-secret-gentryhub-webhook-key-32-chars';
    const sig = signPayload(body, secret);

    expect(GENTRYHUB_SIGNATURE_HEADER).toBe('x-gentryhub-signature');
    expect(verifySignature(body, sig, secret)).toBe(true);
    expect(verifySignature(body, `sha256=${sig}`, secret)).toBe(true);
    expect(verifySignature(`${body} `, sig, secret)).toBe(false);
    expect(verifySignature(body, sig, 'wrong-secret')).toBe(false);
    expect(safeEqual('abc', 'abcd')).toBe(false);
  });

  it('sanitizes site tokens into CSS variables and builds metadata', () => {
    const vars = buildSiteCssVariables({
      primaryColor: '#B9945B',
      accentColor: 'javascript:alert(1)',
      borderRadius: '0.5rem',
      backgroundColor: '#141311',
    });
    expect(vars).toEqual({
      '--gh-primary': '#B9945B',
      '--gh-background': '#141311',
      '--gh-radius': '0.5rem',
    });

    const meta = buildSiteMeta({
      themeId: 'classic',
      version: 2,
      title: 'Barbearia Imperial',
      canonicalHost: 'imperial.gentryhub.com.br',
      themeContext: { tenantId: 't1', themeId: 'classic', allowedThemeIds: ['classic'], features: ['website'] },
      data: {
        tenant: { id: 't1', name: 'Imperial', slug: 'imperial', description: 'Barbearia clássica', contact: {}, location: { id: 'l1', address: 'Rua A', city: 'Recife', state: 'PE', timezone: 'America/Sao_Paulo' } },
        services: [],
        professionals: [],
        whiteLabel: true,
      },
    } as PublicSiteResponse);
    expect(meta.canonicalUrl).toBe('https://imperial.gentryhub.com.br');
    expect(meta.whiteLabel).toBe(true);
  });
});
