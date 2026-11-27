import { createHmac } from 'node:crypto';
import { cache } from 'react';
import { headers } from 'next/headers';
import { redirect } from 'next/navigation';

function getOrigin(incoming: Headers) {
  return incoming.get('origin') || '';
}

function firstHeaderToken(value: string | null): string | null {
  if (!value) return null;
  const first = value.split(',')[0]?.trim();
  return first || null;
}

export function resolvePublicOrigin(request: Request): string | null {
  try {
    const incoming = new URL(request.url);
    const forwardedProto = firstHeaderToken(request.headers.get('x-forwarded-proto'))?.toLowerCase();
    const proto = forwardedProto === 'http' || forwardedProto === 'https'
      ? forwardedProto
      : incoming.protocol.replace(':', '');
    const host = firstHeaderToken(request.headers.get('x-forwarded-host'))
      || firstHeaderToken(request.headers.get('host'))
      || incoming.host;
    if (!host || !/^[a-zA-Z0-9.:-]+$/.test(host)) return null;
    return new URL(`${proto}://${host}`).origin;
  } catch {
    return null;
  }
}

export function buildForwardedIpHeaders(incoming: Headers): Record<string, string> {
  const secret = process.env.INTERNAL_PROXY_SECRET?.trim();
  if (!secret || secret.length < 32) return {};
  const clientIp = firstHeaderToken(incoming.get('x-vercel-forwarded-for'))
    || firstHeaderToken(incoming.get('x-forwarded-for'))
    || firstHeaderToken(incoming.get('x-real-ip'));
  if (!clientIp || clientIp.length > 64 || !/^[a-fA-F0-9:.]+$/.test(clientIp)) return {};
  const sig = createHmac('sha256', secret).update(clientIp).digest('hex');
  return {
    'x-platform-forwarded-ip': clientIp,
    'x-platform-forwarded-ip-sig': sig,
  };
}

const cachedApiGet = cache(async (path: string, cookie: string, forwardedIp: string, forwardedSig: string): Promise<unknown> => {
  const response = await fetch(new URL(path, process.env.API_URL || 'http://localhost:4000'), {
    headers: {
      cookie,
      ...(forwardedIp && forwardedSig ? { 'x-platform-forwarded-ip': forwardedIp, 'x-platform-forwarded-ip-sig': forwardedSig } : {}),
    },
    cache: 'no-store',
  });
  if (response.status === 401) redirect('/login');
  if (!response.ok) throw new Error(response.status === 403 ? 'Sua conta não possui permissão para acessar este recurso.' : response.status === 404 ? 'Recurso não encontrado para sua barbearia.' : 'Não foi possível acessar a plataforma. Verifique se a API está disponível.');
  return response.json();
});

export async function apiGet<T>(path: string): Promise<T> {
  const incoming = await headers();
  const forwarded = buildForwardedIpHeaders(incoming);
  return cachedApiGet(
    path,
    incoming.get('cookie') || '',
    forwarded['x-platform-forwarded-ip'] || '',
    forwarded['x-platform-forwarded-ip-sig'] || '',
  ) as Promise<T>;
}

export async function apiPost<T>(path: string, body: unknown): Promise<T> {
  const incoming = await headers();
  const response = await fetch(new URL(path, process.env.API_URL || 'http://localhost:4000'), {
    method: 'POST',
    headers: { cookie: incoming.get('cookie') || '', origin: getOrigin(incoming), 'Content-Type': 'application/json', ...buildForwardedIpHeaders(incoming) },
    body: JSON.stringify(body),
    cache: 'no-store',
    redirect: 'error',
  });
  if (response.status === 401) redirect('/login');
  if (!response.ok) {
    const errorBody = await response.json().catch(() => ({}));
    throw new Error(errorBody.error || (response.status === 403 ? 'FORBIDDEN' : response.status === 404 ? 'NOT_FOUND' : 'API_ERROR'));
  }
  return response.json() as Promise<T>;
}

export async function apiPatch<T>(path: string, body: unknown): Promise<T> {
  const incoming = await headers();
  const response = await fetch(new URL(path, process.env.API_URL || 'http://localhost:4000'), {
    method: 'PATCH',
    headers: { cookie: incoming.get('cookie') || '', origin: getOrigin(incoming), 'Content-Type': 'application/json', ...buildForwardedIpHeaders(incoming) },
    body: JSON.stringify(body),
    cache: 'no-store',
    redirect: 'error',
  });
  if (response.status === 401) redirect('/login');
  if (!response.ok) {
    const errorBody = await response.json().catch(() => ({}));
    throw new Error(errorBody.error || (response.status === 403 ? 'FORBIDDEN' : response.status === 404 ? 'NOT_FOUND' : 'API_ERROR'));
  }
  return response.json() as Promise<T>;
}

export async function apiPut<T>(path: string, body: unknown): Promise<T> {
  const incoming = await headers();
  const response = await fetch(new URL(path, process.env.API_URL || 'http://localhost:4000'), {
    method: 'PUT',
    headers: { cookie: incoming.get('cookie') || '', origin: getOrigin(incoming), 'Content-Type': 'application/json', ...buildForwardedIpHeaders(incoming) },
    body: JSON.stringify(body),
    cache: 'no-store',
    redirect: 'error',
  });
  if (response.status === 401) redirect('/login');
  if (!response.ok) {
    const errorBody = await response.json().catch(() => ({}));
    throw new Error(errorBody.error || (response.status === 403 ? 'FORBIDDEN' : response.status === 404 ? 'NOT_FOUND' : 'API_ERROR'));
  }
  return response.json() as Promise<T>;
}

export async function apiDelete<T>(path: string): Promise<T> {
  const incoming = await headers();
  const response = await fetch(new URL(path, process.env.API_URL || 'http://localhost:4000'), {
    method: 'DELETE',
    headers: { cookie: incoming.get('cookie') || '', origin: getOrigin(incoming), ...buildForwardedIpHeaders(incoming) },
    cache: 'no-store',
    redirect: 'error',
  });
  if (response.status === 401) redirect('/login');
  if (!response.ok) {
    const errorBody = await response.json().catch(() => ({}));
    throw new Error(errorBody.error || (response.status === 403 ? 'FORBIDDEN' : response.status === 404 ? 'NOT_FOUND' : response.status === 409 ? 'CONFLICT' : 'API_ERROR'));
  }
  return response.json() as Promise<T>;
}

const authPaths = new Set(['sign-in/email', 'sign-up/email', 'sign-out', 'get-session', 'verify-email', 'send-verification-email', 'request-password-reset', 'reset-password']);
export async function proxyAuth(request: Request): Promise<Response> {
  const incoming = new URL(request.url);
  const path = incoming.pathname.replace(/^\/api\/auth\//, '');
  if (!authPaths.has(path)) return Response.json({ message: 'Not found' }, { status: 404 });
  const target = new URL(`/api/auth/${path}`, process.env.API_URL || 'http://localhost:4000');
  target.search = incoming.search;
  const forwarded = new Headers(buildForwardedIpHeaders(request.headers));
  for (const key of ['content-type', 'cookie', 'origin', 'user-agent']) { const value = request.headers.get(key); if (value) forwarded.set(key, value); }
  const response = await fetch(target, { method: request.method, headers: forwarded, body: request.method === 'GET' ? undefined : await request.text(), redirect: 'manual', cache: 'no-store' });
  const output = new Headers({ 'Cache-Control': 'no-store' });
  for (const key of ['content-type', 'location']) { const value = response.headers.get(key); if (value) output.set(key, value); }
  for (const cookie of response.headers.getSetCookie()) output.append('set-cookie', cookie);
  return new Response(response.body, { status: response.status, headers: output });
}
