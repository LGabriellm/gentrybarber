const HOST_PATTERN = /^[a-zA-Z0-9.:-]+$/;

function firstToken(value: string | null): string | null {
  if (!value) return null;
  const token = value.split(',')[0]?.trim();
  return token || null;
}

/**
 * Single authoritative hostname extractor for all web-public routes (SSR, robots, sitemap, booking proxy).
 * Prefers `host` on Vercel Edge (where Host is canonicalized by the edge router) and respects
 * `x-forwarded-host` behind reverse proxies when present and valid.
 */
export function resolvePublicHostname(incoming: Headers): string | null {
  const isVercel = process.env.VERCEL === '1';
  const raw = isVercel
    ? (firstToken(incoming.get('host')) || firstToken(incoming.get('x-forwarded-host')))
    : (firstToken(incoming.get('x-forwarded-host')) || firstToken(incoming.get('host')));
  if (!raw || raw.length > 253 || !HOST_PATTERN.test(raw)) return null;
  return raw.toLowerCase();
}

export function resolvePublicProto(incoming: Headers): 'http' | 'https' {
  const raw = firstToken(incoming.get('x-forwarded-proto'))?.toLowerCase();
  if (raw === 'http' || raw === 'https') return raw;
  return process.env.NODE_ENV === 'production' ? 'https' : 'http';
}

export function isLocalPlatformIndex(host: string | null): boolean {
  return process.env.NODE_ENV !== 'production' && (host === 'localhost:3000' || host === '127.0.0.1:3000');
}
