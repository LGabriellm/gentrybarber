import { companyName, supportContact } from '@platform/config';
import type { Metadata } from 'next';
import { resolvePlatformDomain } from './hostname';

export interface HubSiteConfig {
  brandName: string;
  domain: string;
  origin: string;
  dashboardUrl: string;
  supportEmail: string;
  supportWhatsappDigits?: string;
  supportWhatsappDisplay?: string;
}

export function getHubSiteConfig(): HubSiteConfig {
  const domain = resolvePlatformDomain() ?? 'gentryhub.com.br';
  const isProd = process.env.NODE_ENV === 'production';
  const origin = isProd ? `https://${domain}` : 'http://localhost:3000';
  const dashboardUrl = isProd ? `https://dashboard.${domain}` : 'http://localhost:3001';
  const contact = supportContact();
  const configuredBrand = companyName();
  const brandName = configuredBrand === 'GentryHub' ? 'Gentry Hub' : configuredBrand;

  return {
    brandName,
    domain,
    origin,
    dashboardUrl,
    supportEmail: contact.email ?? `suporte@${domain}`,
    supportWhatsappDigits: contact.whatsappDigits,
    supportWhatsappDisplay: contact.whatsapp,
  };
}

export function buildHubMetadata(page?: {
  title?: string;
  description?: string;
  path?: string;
}): Metadata {
  const config = getHubSiteConfig();
  const path = page?.path ?? '/';
  const normalizedPath = path === '/' ? '/' : path.startsWith('/') ? path : `/${path}`;
  const canonicalUrl = normalizedPath === '/' ? `${config.origin}/` : `${config.origin}${normalizedPath}`;
  const title = page?.title
    ? `${page.title} · ${config.brandName}`
    : `${config.brandName} — Soluções Digitais Sob Medida`;
  const description = page?.description
    ?? 'A Gentry Hub cria a solução digital que sua empresa precisa: plataformas web, sistemas sob medida, automação de atendimento e presença digital de alto padrão.';
  const ogImage = `${config.origin}/brand/gentry-hub-og.png`;
  const favicon = `${config.origin}/brand/favicon.png`;

  return {
    title,
    description,
    applicationName: config.brandName,
    alternates: { canonical: canonicalUrl },
    icons: {
      icon: [{ url: favicon, type: 'image/png' }],
      apple: [{ url: favicon, type: 'image/png' }],
    },
    robots: {
      index: true,
      follow: true,
    },
    openGraph: {
      title,
      description,
      url: canonicalUrl,
      type: 'website',
      locale: 'pt_BR',
      siteName: config.brandName,
      images: [
        {
          url: ogImage,
          width: 1200,
          height: 630,
          alt: `${config.brandName} — Soluções Digitais Sob Medida`,
        },
      ],
    },
    twitter: {
      card: 'summary_large_image',
      title,
      description,
      images: [ogImage],
    },
  };
}
