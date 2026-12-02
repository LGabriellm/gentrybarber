import { describe, expect, it, vi } from 'vitest';
import type { PlatformConfig } from '@platform/config';
import { HostingerInfraAdapter, redactInfraLogs, VercelInfraAdapter, VpsInfraAdapter } from './infra-adapters';

function baseConfig(overrides: Partial<PlatformConfig> = {}): PlatformConfig {
  return {
    NODE_ENV: 'test',
    COMPANY_NAME: 'GentryHub',
    PLATFORM_NAME: 'GentryBarber',
    PLATFORM_DOMAIN: 'gentryhub.com.br',
    DATABASE_URL: 'postgresql://user:pass@localhost:5432/db',
    BETTER_AUTH_SECRET: 'a'.repeat(32),
    BETTER_AUTH_URL: 'http://localhost:4000',
    TRUSTED_ORIGINS: ['http://localhost:3002'],
    REDIS_URL: 'redis://localhost:6379',
    RATE_LIMIT_MAX: 120,
    RATE_LIMIT_WINDOW_MS: 60000,
    RATE_LIMIT_NAMESPACE: 'test:',
    API_PORT: 4000,
    BIND_HOST: '127.0.0.1',
    TRUST_PROXY_CIDRS: [],
    SMTP_PORT: 1025,
    ...overrides,
  } as PlatformConfig;
}

describe('Infrastructure adapters security & contracts', () => {
  it('redacts sensitive tokens, cookies, API keys, and passwords from container logs', () => {
    const raw = [
      'Authorization: Bearer secret_jwt_12345',
      'cookie: better-auth.session_token=abc123',
      'key=ghk_live_abcdef1234567890',
      'SMTP_PASSWORD=supersecretvalue',
    ].join('\n');
    const clean = redactInfraLogs(raw);
    expect(clean).not.toContain('secret_jwt_12345');
    expect(clean).not.toContain('abc123');
    expect(clean).not.toContain('ghk_live_abcdef1234567890');
    expect(clean).not.toContain('supersecretvalue');
    expect(clean).toContain('[REDACTED]');
  });

  it('VercelInfraAdapter never exposes env var secret values and degrades cleanly when unconfigured', async () => {
    const unconfigured = new VercelInfraAdapter(baseConfig());
    const empty = await unconfigured.getOverview();
    expect(empty.configured).toBe(false);
    expect(empty.projects).toHaveLength(3);

    const mockFetch = vi.fn<typeof fetch>()
      .mockResolvedValueOnce(Response.json({ deployments: [{ uid: 'dpl_1', url: 'web.vercel.app', state: 'READY', target: 'production', created: 1700000000000 }] }))
      .mockResolvedValueOnce(Response.json({ domains: [{ name: 'imperial.gentryhub.com.br', verified: true }] }))
      .mockResolvedValueOnce(Response.json({ envs: [{ id: 'env_1', key: 'INTERNAL_PROXY_SECRET', value: 'TOP_SECRET_VALUE', target: ['production'], type: 'encrypted', updatedAt: 1700000000000 }] }));

    const adapter = new VercelInfraAdapter(
      baseConfig({ VERCEL_API_TOKEN: 'vcp_test_token', VERCEL_PROJECT_WEB_PUBLIC: 'prj_web_public' }),
      mockFetch,
    );
    const overview = await adapter.getOverview();
    expect(overview.configured).toBe(true);
    const webProject = overview.projects.find(p => p.key === 'web-public')!;
    expect(webProject.envVars).toEqual([
      { id: 'env_1', key: 'INTERNAL_PROXY_SECRET', target: ['production'], type: 'encrypted', updatedAt: 1700000000000 },
    ]);
    expect(JSON.stringify(overview)).not.toContain('TOP_SECRET_VALUE');
  });

  it('VpsInfraAdapter rejects non-private/public agent URLs and signs requests with HMAC-SHA256', async () => {
    const publicAdapter = new VpsInfraAdapter(baseConfig({
      VPS_AGENT_URL: 'https://evil.example.com:4099',
      VPS_AGENT_SECRET: 'x'.repeat(32),
    }));
    expect(publicAdapter.configured).toBe(false);

    const mockFetch = vi.fn<typeof fetch>().mockResolvedValue(Response.json({
      releaseId: 'rel_123',
      containers: [{ service: 'api', state: 'running', health: 'healthy', statusText: 'running (healthy)', imageId: 'sha256:abc', memoryUsage: '120MiB', cpuPercent: '1.2%' }],
    }));
    const validAdapter = new VpsInfraAdapter(baseConfig({
      VPS_AGENT_URL: 'http://127.0.0.1:4099',
      VPS_AGENT_SECRET: 'x'.repeat(32),
    }), mockFetch);
    expect(validAdapter.configured).toBe(true);
    const status = await validAdapter.getStatus();
    expect(status.reachable).toBe(true);
    expect(status.releaseId).toBe('rel_123');
    const headers = mockFetch.mock.calls[0]![1]!.headers as Record<string, string>;
    expect(headers['x-vps-agent-ts']).toMatch(/^\d+$/);
    expect(headers['x-vps-agent-sig']).toMatch(/^[a-f0-9]{64}$/);
  });

  it('HostingerInfraAdapter degrades cleanly when unconfigured', async () => {
    const adapter = new HostingerInfraAdapter(baseConfig());
    await expect(adapter.getVmOverview()).resolves.toEqual({ configured: false, reachable: false });
  });
});
