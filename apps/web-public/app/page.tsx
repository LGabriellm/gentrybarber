import { platformName } from '@platform/config';
import { headers } from 'next/headers';
import { permanentRedirect } from 'next/navigation';
import type { Metadata } from 'next';
import { resolvePublicTheme } from '@platform/themes';
import { HubLanding } from '../components/hub-landing';
import {
  classifyPlatformApexHost,
  isLocalPlatformIndex,
  resolvePlatformDomain,
  resolvePublicHostname,
} from '../lib/hostname';
import { buildHubMetadata } from '../lib/hub-site';
import { getPublicSite } from '../lib/site';

export const dynamic = 'force-dynamic';

function canonicalOrigin(canonicalHost: string): string {
  return (process.env.NODE_ENV === 'production' ? 'https://' : 'http://')
    + canonicalHost
    + (process.env.NODE_ENV === 'production' ? '' : ':3000');
}

export async function generateMetadata(): Promise<Metadata> {
  const incoming = await headers();
  const host = resolvePublicHostname(incoming);
  if (isLocalPlatformIndex(host)) {
    return { title: 'Foundation · ' + platformName(), robots: { index: false, follow: false } };
  }
  if (classifyPlatformApexHost(host)) {
    return buildHubMetadata();
  }
  const site = await getPublicSite();
  const canonical = canonicalOrigin(site.canonicalHost);
  const description = site.data.content?.description || site.data.tenant.description;
  const ogImage = site.ogImagePath ? `${canonical}${site.ogImagePath}` : undefined;
  const favicon = site.faviconPath ? `${canonical}${site.faviconPath}` : undefined;

  return {
    title: site.title,
    description,
    alternates: { canonical },
    ...(favicon ? { icons: { icon: favicon, apple: favicon } } : {}),
    openGraph: {
      title: site.title,
      description,
      url: canonical,
      type: 'website',
      locale: 'pt_BR',
      siteName: site.data.tenant.name,
      ...(ogImage ? { images: [{ url: ogImage, alt: site.title }] } : {}),
    },
    twitter: {
      card: ogImage ? 'summary_large_image' : 'summary',
      title: site.title,
      description,
      ...(ogImage ? { images: [ogImage] } : {}),
    },
  };
}

export default async function PublicPage() {
  const name = platformName();
  const incoming = await headers();
  const host = resolvePublicHostname(incoming);

  if (isLocalPlatformIndex(host)) {
    return <div className="shell"><header className="topbar"><a className="brand" href="/"><span className="brand-mark">{name[0]}</span>{name}</a><span className="badge">Foundation</span></header><main className="main"><div className="intro"><span className="eyebrow">O Core é compartilhado. A experiência pode ser única.</span><h1>Uma base sólida.<br/>Identidades distintas.</h1><p>O primeiro passo de uma plataforma para transformar a presença digital, a operação e o relacionamento de uma barbearia.</p></div><div className="grid"><article className="card"><span className="eyebrow">Presença digital</span><h2>Imperial</h2><p>Um exemplo de apresentação bespoke, resolvida pela mesma API.</p><a className="button" href="http://imperial.localhost:3000">Abrir ambiente ↗</a></article><article className="card"><span className="eyebrow">Presença digital</span><h2>Studio</h2><p>Uma identidade urbana, com regras e infraestrutura compartilhadas.</p><a className="button" href="http://studio.localhost:3000">Abrir ambiente ↗</a></article><article className="card"><span className="eyebrow">Operação</span><h2>Seu espaço de gestão</h2><p>Acesse uma conta verificada e os ambientes aos quais ela está vinculada.</p><a className="button secondary" href="http://localhost:3001">Acessar painel ↗</a></article></div>{process.env.DEMO_MODE === 'true' && <section className="panel"><h2>Galeria de demonstração</h2><p>Conteúdo fictício para comparar os renderers. Não representa dados de uma barbearia em operação.</p><nav className="tenant-nav"><a href="/preview/classic">Classic</a><a href="/preview/urban">Urban</a><a href="/preview/minimal">Minimal</a><a href="/preview/imperial">Imperial bespoke</a></nav></section>}</main><footer className="footer"><span>Ambiente local de desenvolvimento</span><span>Fase 1 · MVP</span></footer></div>;
  }

  const apexKind = classifyPlatformApexHost(host);
  if (apexKind === 'www') {
    const domain = resolvePlatformDomain();
    if (domain) permanentRedirect(`https://${domain}/`);
  }
  if (apexKind) {
    const nonce = incoming.get('x-nonce') ?? undefined;
    return <HubLanding nonce={nonce} />;
  }

  const site = await getPublicSite();
  const cleanHost = host?.split(':')[0]?.toLowerCase() ?? '';
  if (
    process.env.NODE_ENV === 'production'
    && cleanHost
    && site.canonicalHost
    && cleanHost !== site.canonicalHost.toLowerCase()
  ) {
    permanentRedirect(`https://${site.canonicalHost}/`);
  }

  const { Renderer } = resolvePublicTheme(site.themeContext);
  const nonce = incoming.get('x-nonce') ?? undefined;
  const canonicalUrl = canonicalOrigin(site.canonicalHost);
  const loc = site.data.tenant.location;
  const hasAddress = Boolean(loc.address || loc.city || loc.state);
  const socialUrls = (site.data.content?.socialLinks ?? []).map(item => item.url).filter(Boolean);
  const services = site.data.services ?? [];

  const structuredData = {
    '@context': 'https://schema.org',
    '@type': 'BarberShop',
    name: site.data.tenant.name,
    url: canonicalUrl,
    description: site.data.content?.description || site.data.tenant.description,
    ...(site.ogImagePath ? { image: `${canonicalUrl}${site.ogImagePath}` } : {}),
    ...(site.data.tenant.contact.phone ? { telephone: site.data.tenant.contact.phone } : {}),
    ...(site.data.tenant.contact.email ? { email: site.data.tenant.contact.email } : {}),
    ...(socialUrls.length ? { sameAs: socialUrls } : {}),
    ...(hasAddress
      ? {
          address: {
            '@type': 'PostalAddress',
            ...(loc.address ? { streetAddress: loc.address } : {}),
            ...(loc.city ? { addressLocality: loc.city } : {}),
            ...(loc.state ? { addressRegion: loc.state } : {}),
            addressCountry: 'BR',
          },
        }
      : {}),
    ...(services.length
      ? {
          hasOfferCatalog: {
            '@type': 'OfferCatalog',
            name: 'Serviços',
            itemListElement: services.slice(0, 30).map(service => ({
              '@type': 'Offer',
              itemOffered: {
                '@type': 'Service',
                name: service.name,
                ...(service.description ? { description: service.description } : {}),
              },
              ...(typeof service.priceCents === 'number'
                ? { price: (service.priceCents / 100).toFixed(2), priceCurrency: 'BRL' }
                : {}),
            })),
          },
        }
      : {}),
  };

  return (
    <>
      <script
        nonce={nonce}
        type="application/ld+json"
        dangerouslySetInnerHTML={{ __html: JSON.stringify(structuredData).replace(/</g, '\\u003c') }}
      />
      <Renderer data={site.data} />
    </>
  );
}


