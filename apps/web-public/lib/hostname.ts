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

export function resolvePlatformDomain(rawDomain: string | undefined = process.env.PLATFORM_DOMAIN): string | null {
  const normalized = rawDomain?.trim().toLowerCase().replace(/:\d+$/, '').replace(/\.$/, '');
  if (!normalized || normalized === 'localhost' || !normalized.includes('.')) return null;
  if (normalized.length > 253 || !HOST_PATTERN.test(normalized)) return null;
  return normalized;
}

export type PlatformApexKind = 'apex' | 'www' | 'local' | null;

/**
 * Identifies whether the incoming hostname belongs to the institutional Gentry Hub site.
 * Never matches arbitrary tenant subdomains or custom domains — those must go through
 * backend tenant resolution and fail closed with 404 when unknown.
 */
export function classifyPlatformApexHost(
  host: string | null,
  options?: { platformDomain?: string | null; nodeEnv?: string; demoMode?: string },
): PlatformApexKind {
  if (!host) return null;
  const cleanHost = host.split(':')[0]?.toLowerCase().replace(/\.$/, '') ?? '';
  if (!cleanHost) return null;

  const domain = options && 'platformDomain' in options
    ? resolvePlatformDomain(options.platformDomain ?? undefined)
    : resolvePlatformDomain();

  if (domain) {
    if (cleanHost === domain) return 'apex';
    if (cleanHost === `www.${domain}`) return 'www';
  }

  const nodeEnv = options?.nodeEnv ?? process.env.NODE_ENV;
  const demoMode = options?.demoMode ?? process.env.DEMO_MODE;
  if (
    nodeEnv !== 'production'
    && demoMode !== 'true'
    && (host === 'localhost:3000' || host === '127.0.0.1:3000')
  ) {
    return 'local';
  }

  return null;
}

export function isLocalPlatformIndex(host: string | null): boolean {
  return (
    process.env.NODE_ENV !== 'production'
    && process.env.DEMO_MODE === 'true'
    && (host === 'localhost:3000' || host === '127.0.0.1:3000')
  );
}
