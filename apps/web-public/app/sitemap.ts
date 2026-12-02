import type { MetadataRoute } from 'next';
import { headers } from 'next/headers';
import {
  classifyPlatformApexHost,
  isLocalPlatformIndex,
  resolvePlatformDomain,
  resolvePublicHostname,
  resolvePublicProto,
} from '../lib/hostname';
import { getPublicSite } from '../lib/site';

export const dynamic = 'force-dynamic';

export default async function sitemap(): Promise<MetadataRoute.Sitemap> {
  const incoming = await headers();
  const host = resolvePublicHostname(incoming);
  if (isLocalPlatformIndex(host)) return [];
  if (classifyPlatformApexHost(host)) {
    const domain = resolvePlatformDomain() ?? host ?? 'localhost:3000';
    const proto = resolvePublicProto(incoming);
    const origin = `${proto}://${domain}`;
    const lastModified = new Date();
    return [
      { url: `${origin}/`, lastModified, changeFrequency: 'weekly', priority: 1 },
      { url: `${origin}/privacidade`, lastModified, changeFrequency: 'monthly', priority: 0.5 },
      { url: `${origin}/termos`, lastModified, changeFrequency: 'monthly', priority: 0.5 },
    ];
  }
  const site = await getPublicSite();
  const proto = resolvePublicProto(incoming);
  return [{ url: `${proto}://${site.canonicalHost}/`, lastModified: new Date(), changeFrequency: 'weekly', priority: 1 }];
}

