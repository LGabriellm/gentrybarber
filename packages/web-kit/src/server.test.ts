import { afterEach, expect, test, vi } from 'vitest';
import { type ApiError, apiGet, apiPost, apiPatch, resolvePublicOrigin, buildForwardedIpHeaders, proxyAuth } from './server';

const incoming = vi.hoisted(() => ({ value: new Headers() }));
vi.mock('next/headers', () => ({ headers: async () => incoming.value }));
vi.mock('next/navigation', () => ({ redirect: () => { throw new Error('redirect'); } }));
afterEach(() => { vi.unstubAllGlobals(); vi.unstubAllEnvs(); });
test.each([['POST', apiPost], ['PATCH', apiPatch]] as const)('%s preserves the browser origin and does not follow redirects with credentials', async (method, write) => {
  vi.stubEnv('API_URL', 'http://api.example.test');
  incoming.value = new Headers({ cookie: 'synthetic-session', origin: 'http://admin.example.test' });
  const request = vi.fn<typeof fetch>().mockResolvedValue(Response.json({ id: 'created' })); vi.stubGlobal('fetch', request);
  await expect(write('/v1/admin/users', { name: 'Test' })).resolves.toEqual({ id: 'created' });
  const [url, options] = request.mock.calls[0]!;
  expect(String(url)).toBe('http://api.example.test/v1/admin/users');
  expect(options).toMatchObject({ method, redirect: 'error', headers: { origin: 'http://admin.example.test', cookie: 'synthetic-session' } });
});
test('does not invent a trusted Origin when the request has none', async () => {
  incoming.value = new Headers({ cookie: 'synthetic-session' });
  const request = vi.fn<typeof fetch>().mockResolvedValue(Response.json({ error: 'FORBIDDEN' }, { status: 403 })); vi.stubGlobal('fetch', request);
  await expect(apiPost('/v1/admin/users', {})).rejects.toThrow('FORBIDDEN');
  expect(new Headers(request.mock.calls[0]![1]!.headers).get('origin')).toBe('');
});

test('apiPost throws typed ApiError preserving code in message and server userMessage', async () => {
  vi.stubEnv('API_URL', 'http://api.example.test');
  incoming.value = new Headers({ cookie: 'synthetic-session', origin: 'http://admin.example.test' });
  const request = vi.fn<typeof fetch>().mockResolvedValue(
    Response.json({ error: 'CONFLICT', message: 'Operação já em andamento.' }, { status: 409 }),
  );
  vi.stubGlobal('fetch', request);
  await expect(apiPost('/v1/admin/infra/vps/backup', { reason: 'Teste de backup' })).rejects.toMatchObject({
    name: 'ApiError',
    code: 'CONFLICT',
    status: 409,
    message: 'CONFLICT',
    userMessage: 'Operação já em andamento.',
  } satisfies Partial<ApiError>);
});

test('apiGet rejects absolute SSRF paths and 3xx redirects with credentials', async () => {
  vi.stubEnv('API_URL', 'http://api.example.test');
  incoming.value = new Headers({ cookie: 'synthetic-session' });
  await expect(apiGet('https://evil.example.test/steal')).rejects.toThrow('INVALID_API_PATH');
  await expect(apiGet('//evil.example.test/steal')).rejects.toThrow('INVALID_API_PATH');
  const request = vi.fn<typeof fetch>().mockResolvedValue(new Response(null, { status: 302, headers: { location: 'https://evil.example.test' } }));
  vi.stubGlobal('fetch', request);
  await expect(apiGet('/v1/admin/stats')).rejects.toThrow('Resposta inesperada');
  expect(request.mock.calls[0]![1]).toMatchObject({ redirect: 'manual' });
});

test('resolvePublicOrigin respects multi-hop x-forwarded-proto and x-forwarded-host behind TLS', () => {
  const req = new Request('http://127.0.0.1:3000/api/booking/appointments', {
    headers: { 'x-forwarded-proto': 'https, http', 'x-forwarded-host': 'imperial.gentryhub.com.br, 127.0.0.1:3000' },
  });
  expect(resolvePublicOrigin(req)).toBe('https://imperial.gentryhub.com.br');
});

test('buildForwardedIpHeaders signs valid client IP with timestamp only when INTERNAL_PROXY_SECRET is configured', () => {
  const headers = new Headers({ 'x-forwarded-for': '203.0.113.10, 10.0.0.1' });
  expect(buildForwardedIpHeaders(headers)).toEqual({});
  vi.stubEnv('INTERNAL_PROXY_SECRET', 'a'.repeat(32));
  const signed = buildForwardedIpHeaders(headers, 1_750_000_000_000);
  expect(signed['x-platform-forwarded-ip']).toBe('203.0.113.10');
  expect(signed['x-platform-forwarded-ip-ts']).toBe('1750000000');
  expect(signed['x-platform-forwarded-ip-sig']).toMatch(/^[a-f0-9]{64}$/);
  // Rejects syntactically invalid IP strings
  expect(buildForwardedIpHeaders(new Headers({ 'x-forwarded-for': '::::' }))).toEqual({});
  // On Vercel, ignores untrusted x-forwarded-for when x-vercel-forwarded-for is absent
  vi.stubEnv('VERCEL', '1');
  expect(buildForwardedIpHeaders(new Headers({ 'x-forwarded-for': '203.0.113.10' }))).toEqual({});
  expect(buildForwardedIpHeaders(new Headers({ 'x-vercel-forwarded-for': '198.51.100.42' }))['x-platform-forwarded-ip']).toBe('198.51.100.42');
});

test('proxyAuth enforces method allowlist, same-origin on POST, and 32 KiB body limit', async () => {
  // GET on sign-in/email is disallowed
  const badMethod = await proxyAuth(new Request('https://admin.gentryhub.com.br/api/auth/sign-in/email', { method: 'GET' }));
  expect(badMethod.status).toBe(404);
  // POST without matching Origin returns 403
  const badOrigin = await proxyAuth(new Request('https://admin.gentryhub.com.br/api/auth/sign-in/email', {
    method: 'POST',
    headers: { origin: 'https://evil.example.test', 'content-type': 'application/json' },
    body: JSON.stringify({ email: 'a@b.com', password: 'x' }),
  }));
  expect(badOrigin.status).toBe(403);
  // Oversized POST payload returns 413
  const hugeBody = 'x'.repeat(40_000);
  const tooLarge = await proxyAuth(new Request('https://admin.gentryhub.com.br/api/auth/sign-in/email', {
    method: 'POST',
    headers: { origin: 'https://admin.gentryhub.com.br', 'content-type': 'application/json' },
    body: hugeBody,
  }));
  expect(tooLarge.status).toBe(413);
});
