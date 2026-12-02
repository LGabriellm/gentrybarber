import { cache } from 'react';
import { headers } from 'next/headers';
import { notFound } from 'next/navigation';
import type { PublicSiteData, ThemeAccessContext } from '@platform/theme-engine';
import { buildForwardedIpHeaders } from '@platform/web-kit/server';
import { resolvePublicHostname } from './hostname';

export interface PublicSite {
  data: PublicSiteData;
  themeId: string;
  themeContext: ThemeAccessContext;
  version: number;
  versionId?: string;
  title: string;
  canonicalHost: string;
  ogImagePath?: string | null;
  faviconPath?: string | null;
}

export const getPublicSite = cache(async (): Promise<PublicSite> => {
  const incoming = await headers();
  const host = resolvePublicHostname(incoming);
  if (!host) notFound();
  const target = new URL('/v1/public/site', process.env.API_URL || 'http://localhost:4000');
  target.searchParams.set('hostname', host);
  const useEdgeCache = process.env.NODE_ENV === 'production';
  const response = await fetch(target, {
    headers: buildForwardedIpHeaders(incoming),
    redirect: 'manual',
    signal: AbortSignal.timeout(10_000),
    ...(useEdgeCache
      ? { next: { revalidate: 60, tags: [`site:host:${host}`] } }
      : { cache: 'no-store' as const }),
  });
  if ([400, 403, 404].includes(response.status)) notFound();
  if (response.status >= 300 && response.status < 400) throw new Error('Site temporariamente indisponível');
  if (!response.ok) throw new Error('Site temporariamente indisponível');
  return response.json() as Promise<PublicSite>;
});

