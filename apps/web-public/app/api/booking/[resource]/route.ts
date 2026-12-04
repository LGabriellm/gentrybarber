import type { NextRequest } from 'next/server';
import { logger } from '@platform/config';
import { buildForwardedIpHeaders, resolvePublicOrigin } from '@platform/web-kit/server';
import { resolvePublicHostname } from '../../../../lib/hostname';

const postRouteMap: Record<string, string> = {
  appointments: '/v1/public/booking/appointments',
  'otp-send': '/v1/public/booking/otp/send',
  'otp-verify': '/v1/public/booking/otp/verify',
};

async function forward(request: NextRequest, params: Promise<{ resource: string }>) {
  const { resource } = await params;
  const getAllowed = ['options', 'availability'];
  const failure = (status: number) => Response.json({ error: 'INVALID_REQUEST' }, { status, headers: { 'Cache-Control': 'no-store' } });
  const targetPath = request.method === 'GET'
    ? (getAllowed.includes(resource) ? `/v1/public/booking/${resource}` : null)
    : (postRouteMap[resource] ?? null);
  if (!targetPath) return failure(404);
  const hostname = resolvePublicHostname(request.headers);
  if (!hostname) return failure(400);
  const target = new URL(targetPath, process.env.API_URL || 'http://localhost:4000');
  let body: string | undefined;
  if (request.method === 'POST') {
    const publicOrigin = resolvePublicOrigin(request);
    if (!publicOrigin) {
      logger.error('Invalid public origin', undefined, { hostname });
      return failure(400);
    }
    if (request.headers.get('origin') !== publicOrigin || !/^application\/json(?:\s*;|$)/i.test(request.headers.get('content-type') ?? '') || request.nextUrl.search) return failure(403);
    const reader = request.body?.getReader(); if (!reader) return failure(400);
    const chunks: Uint8Array[] = []; let length = 0;
    try {
      while (true) { const chunk = await reader.read(); if (chunk.done) break; length += chunk.value.byteLength; if (length > 32768) { await reader.cancel(); return failure(413); } chunks.push(chunk.value); }
      const bytes = new Uint8Array(length); let offset = 0; for (const chunk of chunks) { bytes.set(chunk, offset); offset += chunk.byteLength; }
      const input = JSON.parse(new TextDecoder('utf-8', { fatal: true }).decode(bytes));
      if (!input || typeof input !== 'object' || Array.isArray(input) || 'hostname' in input) return failure(400);
      body = JSON.stringify({ ...input, hostname });
    } catch (err) {
      logger.error('Failed to parse booking request payload', err);
      return failure(400);
    }
  } else {
    const keys = resource === 'availability' ? ['locationId', 'professionalId', 'serviceIds', 'date'] : [];
    for (const [key, value] of request.nextUrl.searchParams) { if (!keys.includes(key) || target.searchParams.has(key)) return failure(400); target.searchParams.set(key, value); }
    target.searchParams.set('hostname', hostname);
  }
  try {
    const headers: Record<string, string> = {
      ...buildForwardedIpHeaders(request.headers),
      ...(body ? { 'content-type': 'application/json' } : {}),
    };
    const response = await fetch(target, { method: request.method, body, cache: 'no-store', redirect: 'manual', signal: AbortSignal.timeout(15000), headers });
    if (response.status >= 300 && response.status < 400) return failure(502);
    const contentType = response.headers.get('content-type') ?? '';
    if (!contentType.includes('application/json')) return failure(502);
    const payload = await response.json();
    return Response.json(payload, { status: response.status, headers: { 'Cache-Control': 'no-store' } });
  } catch (err) {
    logger.error('Failed to proxy public booking request', err, { pathname: target.pathname });
    return failure(503);
  }
}
export function GET(request: NextRequest, context: { params: Promise<{ resource: string }> }) { return forward(request, context.params); }
export function POST(request: NextRequest, context: { params: Promise<{ resource: string }> }) { return forward(request, context.params); }
