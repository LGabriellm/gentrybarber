import type { NextRequest } from 'next/server';
import { buildForwardedIpHeaders } from '@platform/web-kit/server';

const SLUG_PATTERN = /^[a-z0-9](?:[a-z0-9-]{0,61}[a-z0-9])?$/;
const ID_PATTERN = /^[a-zA-Z0-9_-]{1,128}$/;
const ASSET_NAME_PATTERN = /^(?:hero|logo|[a-zA-Z0-9][a-zA-Z0-9_-]{0,63}\.(?:png|jpe?g|webp))$/;
const ALLOWED_MIME = new Set(['image/png', 'image/jpeg', 'image/webp']);

export async function GET(
  request: NextRequest,
  context: { params: Promise<{ tenantSlug: string; versionId: string; name: string }> },
) {
  const { tenantSlug, versionId, name } = await context.params;
  if (!SLUG_PATTERN.test(tenantSlug) || !ID_PATTERN.test(versionId) || !ASSET_NAME_PATTERN.test(name)) {
    return new Response(null, { status: 404, headers: { 'Cache-Control': 'no-store' } });
  }

  const target = new URL(
    `/v1/public/site/assets/${encodeURIComponent(tenantSlug)}/${encodeURIComponent(versionId)}/${encodeURIComponent(name)}`,
    process.env.API_URL || 'http://localhost:4000',
  );
  const headers: Record<string, string> = {
    ...buildForwardedIpHeaders(request.headers),
  };
  const ifNoneMatch = request.headers.get('if-none-match');
  if (ifNoneMatch) headers['if-none-match'] = ifNoneMatch;

  try {
    const response = await fetch(target, {
      headers,
      redirect: 'manual',
      signal: AbortSignal.timeout(10_000),
      next: { revalidate: 3600 },
    });
    if (response.status === 304) {
      return new Response(null, {
        status: 304,
        headers: {
          'Cache-Control': 'public, max-age=31536000, immutable',
          ...(response.headers.get('etag') ? { ETag: response.headers.get('etag')! } : {}),
        },
      });
    }
    if (!response.ok) {
      return new Response(null, { status: response.status === 404 ? 404 : 502, headers: { 'Cache-Control': 'no-store' } });
    }
    const contentType = response.headers.get('content-type')?.split(';')[0]?.trim().toLowerCase() ?? '';
    if (!ALLOWED_MIME.has(contentType)) {
      return new Response(null, { status: 502, headers: { 'Cache-Control': 'no-store' } });
    }
    const bytes = await response.arrayBuffer();
    return new Response(bytes, {
      status: 200,
      headers: {
        'Content-Type': contentType,
        'Cache-Control': 'public, max-age=31536000, immutable',
        'X-Content-Type-Options': 'nosniff',
        ...(response.headers.get('etag') ? { ETag: response.headers.get('etag')! } : {}),
      },
    });
  } catch {
    return new Response(null, { status: 503, headers: { 'Cache-Control': 'no-store' } });
  }
}
