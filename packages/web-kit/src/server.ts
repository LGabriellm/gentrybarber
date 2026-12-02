import { createHmac } from 'node:crypto';
import { isIP } from 'node:net';
import { cache } from 'react';
import { headers } from 'next/headers';
import { redirect } from 'next/navigation';

const DEFAULT_API_TIMEOUT_MS = 15_000;
const MAX_AUTH_BODY_BYTES = 32 * 1024;

function getOrigin(incoming: Headers) {
  return incoming.get('origin') || '';
}

function firstHeaderToken(value: string | null): string | null {
  if (!value) return null;
  const first = value.split(',')[0]?.trim();
  return first || null;
}

function resolveApiUrl(path: string): URL {
  if (!path.startsWith('/') || path.startsWith('//')) {
    throw new Error('INVALID_API_PATH');
  }
  const base = new URL(process.env.API_URL || 'http://localhost:4000');
  const target = new URL(path, base);
  if (target.origin !== base.origin) {
    throw new Error('INVALID_API_PATH');
  }
  return target;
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

export function buildForwardedIpHeaders(incoming: Headers, nowMs = Date.now()): Record<string, string> {
  const secret = process.env.INTERNAL_PROXY_SECRET?.trim();
  if (!secret || secret.length < 32) return {};
  const isVercel = process.env.VERCEL === '1';
  const clientIp = isVercel
    ? firstHeaderToken(incoming.get('x-vercel-forwarded-for'))
    : (
        firstHeaderToken(incoming.get('x-vercel-forwarded-for'))
        || firstHeaderToken(incoming.get('x-forwarded-for'))
        || firstHeaderToken(incoming.get('x-real-ip'))
      );
  if (!clientIp || clientIp.length > 64 || isIP(clientIp) === 0) return {};
  const ts = String(Math.floor(nowMs / 1000));
  const sig = createHmac('sha256', secret).update(`${ts}:${clientIp}`).digest('hex');
  return {
    'x-platform-forwarded-ip': clientIp,
    'x-platform-forwarded-ip-ts': ts,
    'x-platform-forwarded-ip-sig': sig,
  };
}

const cachedApiGet = cache(async (path: string, cookie: string, forwardedIp: string, forwardedTs: string, forwardedSig: string): Promise<unknown> => {
  const response = await fetch(resolveApiUrl(path), {
    headers: {
      cookie,
      ...(forwardedIp && forwardedTs && forwardedSig
        ? {
            'x-platform-forwarded-ip': forwardedIp,
            'x-platform-forwarded-ip-ts': forwardedTs,
            'x-platform-forwarded-ip-sig': forwardedSig,
          }
        : {}),
    },
    cache: 'no-store',
    redirect: 'manual',
    signal: AbortSignal.timeout(DEFAULT_API_TIMEOUT_MS),
  });
  if (response.status === 401) redirect('/login');
  if (response.status >= 300 && response.status < 400) {
    throw new Error('Resposta inesperada da plataforma.');
  }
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
    forwarded['x-platform-forwarded-ip-ts'] || '',
    forwarded['x-platform-forwarded-ip-sig'] || '',
  ) as Promise<T>;
}

export class ApiError extends Error {
  constructor(
    public readonly code: string,
    public readonly status: number,
    public readonly userMessage?: string,
  ) {
    super(code);
    this.name = 'ApiError';
  }
}

async function apiMutate<T>(method: 'POST' | 'PATCH' | 'PUT' | 'DELETE', path: string, body?: unknown): Promise<T> {
  const incoming = await headers();
  const requestHeaders: Record<string, string> = {
    cookie: incoming.get('cookie') || '',
    origin: getOrigin(incoming),
    ...buildForwardedIpHeaders(incoming),
  };
  if (method !== 'DELETE') {
    requestHeaders['Content-Type'] = 'application/json';
  }
  const response = await fetch(resolveApiUrl(path), {
    method,
    headers: requestHeaders,
    ...(method !== 'DELETE' ? { body: JSON.stringify(body) } : {}),
    cache: 'no-store',
    redirect: 'error',
    signal: AbortSignal.timeout(DEFAULT_API_TIMEOUT_MS),
  });
  if (response.status === 401) redirect('/login');
  if (!response.ok) {
    const errorBody = await response.json().catch(() => ({})) as { error?: unknown; message?: unknown };
    const code =
      (typeof errorBody.error === 'string' && errorBody.error.trim() ? errorBody.error.trim() : undefined)
      || (response.status === 403
        ? 'FORBIDDEN'
        : response.status === 404
          ? 'NOT_FOUND'
          : response.status === 409
            ? 'CONFLICT'
            : 'API_ERROR');
    const userMessage =
      typeof errorBody.message === 'string' && errorBody.message.trim() && errorBody.message.trim() !== code
        ? errorBody.message.trim()
        : undefined;
    throw new ApiError(code, response.status, userMessage);
  }
  return response.json() as Promise<T>;
}

export async function apiPost<T>(path: string, body: unknown): Promise<T> {
  return apiMutate<T>('POST', path, body);
}

export async function apiPatch<T>(path: string, body: unknown): Promise<T> {
  return apiMutate<T>('PATCH', path, body);
}

export async function apiPut<T>(path: string, body: unknown): Promise<T> {
  return apiMutate<T>('PUT', path, body);
}

export async function apiDelete<T>(path: string): Promise<T> {
  return apiMutate<T>('DELETE', path);
}

const authGetPaths = new Set(['get-session', 'verify-email']);
const authPostPaths = new Set([
  'sign-in/email',
  'sign-up/email',
  'sign-out',
  'verify-email',
  'send-verification-email',
  'request-password-reset',
  'reset-password',
]);

async function readBoundedText(request: Request, maxBytes: number): Promise<{ text: string } | { status: number }> {
  const contentLength = Number(request.headers.get('content-length') || '0');
  if (Number.isFinite(contentLength) && contentLength > maxBytes) {
    return { status: 413 };
  }
  const reader = request.body?.getReader();
  if (!reader) return { text: '' };
  const chunks: Uint8Array[] = [];
  let length = 0;
  try {
    while (true) {
      const chunk = await reader.read();
      if (chunk.done) break;
      length += chunk.value.byteLength;
      if (length > maxBytes) {
        await reader.cancel();
        return { status: 413 };
      }
      chunks.push(chunk.value);
    }
    const bytes = new Uint8Array(length);
    let offset = 0;
    for (const chunk of chunks) {
      bytes.set(chunk, offset);
      offset += chunk.byteLength;
    }
    return { text: new TextDecoder('utf-8', { fatal: true }).decode(bytes) };
  } catch {
    return { status: 400 };
  }
}

export async function proxyAuth(request: Request): Promise<Response> {
  const incoming = new URL(request.url);
  const path = incoming.pathname.replace(/^\/api\/auth\//, '');
  const isGet = request.method === 'GET';
  const isPost = request.method === 'POST';
  const isResetCallback = isGet && /^reset-password\/[A-Za-z0-9._-]{8,256}$/.test(path);
  const allowed = (isGet && (authGetPaths.has(path) || isResetCallback)) || (isPost && authPostPaths.has(path));
  if (!allowed) {
    return Response.json({ message: 'Not found' }, { status: 404, headers: { 'Cache-Control': 'no-store' } });
  }

  let body: string | undefined;
  if (isPost) {
    const expectedOrigin = resolvePublicOrigin(request);
    if (!expectedOrigin || request.headers.get('origin') !== expectedOrigin) {
      return Response.json({ message: 'Forbidden' }, { status: 403, headers: { 'Cache-Control': 'no-store' } });
    }
    const parsed = await readBoundedText(request, MAX_AUTH_BODY_BYTES);
    if ('status' in parsed) {
      return Response.json(
        { message: parsed.status === 413 ? 'Payload too large' : 'Invalid payload' },
        { status: parsed.status, headers: { 'Cache-Control': 'no-store' } },
      );
    }
    body = parsed.text;
  }

  const target = resolveApiUrl(`/api/auth/${path}`);
  target.search = incoming.search;
  const forwarded = new Headers(buildForwardedIpHeaders(request.headers));
  for (const key of ['content-type', 'cookie', 'origin', 'user-agent']) {
    const value = request.headers.get(key);
    if (value) forwarded.set(key, value);
  }
  try {
    const response = await fetch(target, {
      method: request.method,
      headers: forwarded,
      body,
      redirect: 'manual',
      cache: 'no-store',
      signal: AbortSignal.timeout(DEFAULT_API_TIMEOUT_MS),
    });
    const output = new Headers({ 'Cache-Control': 'no-store' });
    for (const key of ['content-type', 'location']) {
      const value = response.headers.get(key);
      if (value) output.set(key, value);
    }
    for (const cookie of response.headers.getSetCookie()) output.append('set-cookie', cookie);
    return new Response(response.body, { status: response.status, headers: output });
  } catch {
    return Response.json(
      { message: 'Serviço de autenticação temporariamente indisponível.' },
      { status: 503, headers: { 'Cache-Control': 'no-store' } },
    );
  }
}
