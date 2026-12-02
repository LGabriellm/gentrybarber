import { createHmac, timingSafeEqual } from 'node:crypto';
import { revalidateTag } from 'next/cache';
import type { NextRequest } from 'next/server';

const MAX_SKEW_SECONDS = 60;
const HOST_PATTERN = /^[a-z0-9.-]{1,253}$/;
const ID_PATTERN = /^[a-zA-Z0-9_-]{1,128}$/;

export async function POST(request: NextRequest) {
  const secret = process.env.INTERNAL_PROXY_SECRET?.trim();
  if (!secret || secret.length < 32) {
    return Response.json({ error: 'UNAVAILABLE' }, { status: 503, headers: { 'Cache-Control': 'no-store' } });
  }

  const ts = request.headers.get('x-platform-revalidate-ts') ?? '';
  const sig = request.headers.get('x-platform-revalidate-sig') ?? '';
  if (!/^\d{9,12}$/.test(ts) || !/^[a-f0-9]{64}$/i.test(sig)) {
    return Response.json({ error: 'UNAUTHORIZED' }, { status: 401, headers: { 'Cache-Control': 'no-store' } });
  }
  const nowSec = Math.floor(Date.now() / 1000);
  if (Math.abs(nowSec - Number(ts)) > MAX_SKEW_SECONDS) {
    return Response.json({ error: 'EXPIRED' }, { status: 401, headers: { 'Cache-Control': 'no-store' } });
  }

  const rawBody = await request.text();
  if (rawBody.length > 16_384) {
    return Response.json({ error: 'PAYLOAD_TOO_LARGE' }, { status: 413, headers: { 'Cache-Control': 'no-store' } });
  }

  const expected = createHmac('sha256', secret).update(`${ts}:${rawBody}`).digest('hex');
  const providedBuf = Buffer.from(sig.toLowerCase(), 'utf8');
  const expectedBuf = Buffer.from(expected, 'utf8');
  if (providedBuf.length !== expectedBuf.length || !timingSafeEqual(providedBuf, expectedBuf)) {
    return Response.json({ error: 'UNAUTHORIZED' }, { status: 401, headers: { 'Cache-Control': 'no-store' } });
  }

  let parsed: { tenantId?: unknown; hosts?: unknown };
  try {
    parsed = JSON.parse(rawBody) as { tenantId?: unknown; hosts?: unknown };
  } catch {
    return Response.json({ error: 'INVALID_PAYLOAD' }, { status: 400, headers: { 'Cache-Control': 'no-store' } });
  }

  const revalidated: string[] = [];
  if (typeof parsed.tenantId === 'string' && ID_PATTERN.test(parsed.tenantId)) {
    const tag = `site:tenant:${parsed.tenantId}`;
    revalidateTag(tag, 'max');
    revalidated.push(tag);
  }
  if (Array.isArray(parsed.hosts)) {
    for (const host of parsed.hosts.slice(0, 20)) {
      if (typeof host === 'string' && HOST_PATTERN.test(host.toLowerCase())) {
        const tag = `site:host:${host.toLowerCase()}`;
        revalidateTag(tag, 'max');
        revalidated.push(tag);
      }
    }
  }

  return Response.json({ revalidated }, { status: 200, headers: { 'Cache-Control': 'no-store' } });
}
