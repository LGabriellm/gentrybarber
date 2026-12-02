import type { MetadataRoute } from 'next';
import { headers } from 'next/headers';
import { resolvePublicHostname, resolvePublicProto } from '../lib/hostname';

export default async function robots(): Promise<MetadataRoute.Robots> {
  const incoming = await headers();
  const validHost = resolvePublicHostname(incoming);
  const proto = resolvePublicProto(incoming);
  return {
    rules: [{ userAgent: '*', allow: '/', disallow: ['/preview/', '/api/'] }],
    ...(validHost ? { sitemap: `${proto}://${validHost}/sitemap.xml` } : {}),
  };
}
