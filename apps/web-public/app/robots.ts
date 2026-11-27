import type { MetadataRoute } from 'next';
import { headers } from 'next/headers';

export default async function robots(): Promise<MetadataRoute.Robots> {
  const incoming = await headers();
  const host = incoming.get('x-forwarded-host')?.split(',')[0]?.trim() || incoming.get('host');
  const proto = incoming.get('x-forwarded-proto')?.split(',')[0]?.trim() || (process.env.NODE_ENV === 'production' ? 'https' : 'http');
  const validHost = host && /^[a-zA-Z0-9.:-]+$/.test(host) ? host : null;
  return {
    rules: [{ userAgent: '*', allow: '/', disallow: ['/preview/', '/api/'] }],
    ...(validHost ? { sitemap: `${proto}://${validHost}/sitemap.xml` } : {}),
  };
}
