import type { MetadataRoute } from 'next';
import { headers } from 'next/headers';
import { isLocalPlatformIndex, resolvePublicHostname, resolvePublicProto } from '../lib/hostname';
import { getPublicSite } from '../lib/site';

export const dynamic = 'force-dynamic';

export default async function sitemap(): Promise<MetadataRoute.Sitemap> {
  const incoming = await headers();
  const host = resolvePublicHostname(incoming);
  if (isLocalPlatformIndex(host)) return [];
  const site = await getPublicSite();
  const proto = resolvePublicProto(incoming);
  return [{ url: `${proto}://${site.canonicalHost}/`, lastModified: new Date(), changeFrequency: 'weekly', priority: 1 }];
}

