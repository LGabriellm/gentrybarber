'use client';
import { createElement, useCallback, useEffect, useMemo, useRef, useState, type CSSProperties, type MouseEvent, type ReactNode } from 'react';
import { createRoot, type Root } from 'react-dom/client';
import { parseSiteHtml, scopeSiteCss, studioUtilities, validateSiteCss, type PublicSiteData, type SiteCodeNode } from '@platform/theme-engine';
import { CTABanner, designSystemCss, resolveDesignTokens, SocialLinks, tokensToCssVariables, type DesignTokens } from '@platform/design-system';
import { BookingWidget } from '@platform/web-kit';
import { PriceList } from './site-blocks';
import { BrandImage } from './brand-image';
import { FAQBlock, HoursBlock, StatsBlockSection, TestimonialsBlock } from './site-blocks-extended';
import { LocationMap } from './location-map';
import { WhatsAppFloat } from './shared';
import { scrollToSection } from './section-link';

function containsTag(nodes: (SiteCodeNode | string)[], tag: string): boolean {
  return nodes.some(node => typeof node !== 'string' && (node.tag === tag || containsTag(node.children, tag)));
}

const baseCodeSiteCss = `.site-canvas{font-family:var(--theme-body-font);color:var(--theme-text);background:var(--theme-background);min-height:100vh;display:flow-root}.site-canvas *{box-sizing:border-box}.site-canvas h1,.site-canvas h2,.site-canvas h3{font-family:var(--theme-heading-font)}.site-canvas .code-hero{padding:clamp(50px,8vw,120px) 24px;max-width:1180px;margin:auto}.site-canvas .code-hero h1{font-size:clamp(40px,7vw,85px);max-width:900px;line-height:1.05;overflow-wrap:anywhere}.site-canvas .code-hero p{font-size:20px;line-height:1.6;max-width:700px}.site-canvas .code-team{display:grid;grid-template-columns:repeat(auto-fit,minmax(230px,1fr));gap:24px}.site-canvas address{font-style:normal}.site-canvas .brand-image{display:block;width:100%;height:auto;object-fit:cover}.site-canvas .brand-logo{width:auto;max-width:220px;height:64px;object-fit:contain}.site-canvas .code-gallery{display:grid;grid-template-columns:repeat(auto-fit,minmax(min(260px,100%),1fr));gap:24px}.site-canvas .code-gallery figure{margin:0}.site-canvas .code-gallery figcaption{margin-top:10px;font-size:13px}.site-canvas .brand-image-fallback{display:block;padding:24px;border:1px solid currentColor}.site-skip-link{position:absolute;left:-9999px;top:8px;z-index:9999;padding:10px 16px;background:var(--theme-primary,#111);color:var(--theme-surface,#fff);border-radius:8px;text-decoration:none}.site-skip-link:focus{left:12px}`;

const previewBaseCss = `body{font-family:var(--theme-body-font);color:var(--theme-text);background:var(--theme-background)}h1,h2,h3{font-family:var(--theme-heading-font)}.code-hero{padding:clamp(50px,8vw,120px) 24px;max-width:1180px;margin:auto}.code-hero h1{font-size:clamp(40px,7vw,85px);max-width:900px;line-height:1.05;overflow-wrap:anywhere}.code-hero p{font-size:20px;line-height:1.6;max-width:700px}.code-team{display:grid;grid-template-columns:repeat(auto-fit,minmax(230px,1fr));gap:24px}address{font-style:normal}.brand-image{display:block;width:100%;height:auto;object-fit:cover}.brand-logo{width:auto;max-width:220px;height:64px;object-fit:contain}.code-gallery{display:grid;grid-template-columns:repeat(auto-fit,minmax(min(260px,100%),1fr));gap:24px}.code-gallery figure{margin:0}.code-gallery figcaption{margin-top:10px;font-size:13px}.brand-image-fallback{display:block;padding:24px;border:1px solid currentColor}`;

const scopedStudioUtilitiesCss = scopeSiteCss(studioUtilities, '.site-canvas');

function renderNodes(
  nodes: (SiteCodeNode | string)[],
  data: PublicSiteData,
  assets: readonly { name: string; src: string }[] | undefined,
): ReactNode[] {
  function render(node: SiteCodeNode | string, index: number): ReactNode {
    if (typeof node === 'string') return node;
    const props = Object.fromEntries(
      Object.entries(node.attrs)
        .filter(([key]) => key !== 'layout')
        .map(([key, value]) => [key === 'class' ? 'className' : key, value]),
    );
    if (node.tag === 'img' && node.attrs.src?.startsWith('assets/')) {
      const assetName = node.attrs.src.slice(7);
      if (data.assetBaseUrl && !data.preview) {
        props.src = `${data.assetBaseUrl}/${encodeURIComponent(assetName)}`;
      } else {
        props.src = assets?.find(asset => asset.name === assetName)?.src ?? '';
      }
    }
    let component: ReactNode;
    switch (node.tag) {
      case 'barber-logo': component = data.content?.logo ? <BrandImage image={data.content.logo} eager logo /> : <strong>{data.tenant.name}</strong>; break;
      case 'barber-cover': component = data.content?.heroImage ? <BrandImage image={data.content.heroImage} eager /> : null; break;
      case 'barber-gallery': component = <div className="code-gallery">{data.content?.sections.filter(section => section.type === 'gallery' && section.visible).flatMap(section => section.gallery ?? []).map((photo, photoIdx) => <figure key={photoIdx}><BrandImage image={photo} /><figcaption>{photo.alt}</figcaption></figure>)}</div>; break;
      case 'a': {
        const href = node.attrs.href ?? '';
        if (!href.startsWith('#')) return createElement('a', { ...props, key: index }, ...node.children.map(render));
        return createElement('a', { ...props, key: index, onClick: (event: MouseEvent<HTMLAnchorElement>) => scrollToSection(event, href) }, ...node.children.map(render));
      }
      case 'barber-prices': component = <PriceList data={data} layout={node.attrs.layout as 'cards' | 'table' | 'list' | undefined} />; break;
      case 'barber-booking': component = <BookingWidget locationId={data.tenant.location.id} timezone={data.tenant.location.timezone} services={data.services ?? []} professionals={data.professionals ?? []} preview={data.preview} whatsappOtpRequired={data.booking?.whatsappOtpRequired} />; break;
      case 'barber-hero': component = <header className="code-hero"><small>{data.tenant.name}</small><h1>{data.content?.heroTitle || data.tenant.name}</h1><p>{data.content?.heroSubtitle || data.tenant.description}</p></header>; break;
      case 'barber-team': component = <div className="code-team">{data.professionals?.map(person => <article key={person.id}><h3>{person.name}</h3><p>{person.specialty}</p></article>)}</div>; break;
      case 'barber-contact': component = <address><h2>{data.tenant.name}</h2><p>{data.tenant.location.address} · {data.tenant.location.city}</p><p>{data.tenant.contact.phone}</p><p>{data.tenant.contact.email}</p></address>; break;
      case 'barber-hours': component = data.content?.sections.filter(s => s.type === 'hours' && s.visible).flatMap(s => s.hours ?? []).length ? <HoursBlock hours={data.content!.sections.filter(s => s.type === 'hours' && s.visible).flatMap(s => s.hours ?? [])} /> : null; break;
      case 'barber-faq': component = <FAQBlock items={data.content?.sections.filter(s => s.type === 'faq' && s.visible).flatMap(s => s.faqItems ?? []) ?? []} />; break;
      case 'barber-stats': component = <StatsBlockSection stats={data.content?.sections.filter(s => s.type === 'stats' && s.visible).flatMap(s => s.stats ?? []) ?? []} />; break;
      case 'barber-testimonials': component = <TestimonialsBlock testimonials={data.content?.sections.filter(s => s.type === 'testimonials' && s.visible).flatMap(s => s.testimonials ?? []) ?? []} />; break;
      case 'barber-cta': component = data.content?.ctaLabel ? <CTABanner title={data.content.heroTitle} buttonLabel={data.content.ctaLabel} buttonHref="#agenda" onButtonClick={event => scrollToSection(event, '#agenda')} /> : null; break;
      case 'barber-map': { const mapSection = data.content?.sections.find(s => s.type === 'map' && s.visible); component = <LocationMap tenant={data.tenant} mapUrl={mapSection?.mapUrl} />; break; }
      case 'barber-social': component = <SocialLinks links={data.content?.socialLinks ?? []} />; break;
      case 'barber-whatsapp': return null;
      default: return createElement(node.tag, { ...props, key: index }, ...node.children.map(render));
    }
    return <div {...props} key={index}>{component}</div>;
  }

  return nodes.map(render);
}

function CodeSitePreviewFrame({
  data,
  defaults,
  nodes,
  sanitizedCss,
  parseError,
}: {
  data: PublicSiteData;
  defaults: DesignTokens;
  nodes: (SiteCodeNode | string)[];
  sanitizedCss: string;
  parseError: string;
}) {
  const [body, setBody] = useState<HTMLElement | null>(null);
  const frame = useRef<HTMLIFrameElement | null>(null);
  const root = useRef<Root | null>(null);
  const [height, setHeight] = useState(900);
  const code = data.code!;
  const attribution = data.brandAttribution || 'GentryHub';

  const attach = useCallback((element: HTMLIFrameElement | null) => {
    frame.current = element;
    if (element?.contentDocument?.readyState === 'complete') {
      const b = element.contentDocument.body;
      if (b) requestAnimationFrame(() => setBody(b));
    }
  }, []);

  useEffect(() => {
    if (!body) return;
    const observer = new ResizeObserver(() => setHeight(Math.min(16000, Math.max(300, body.scrollHeight))));
    observer.observe(body);
    return () => observer.disconnect();
  }, [body]);

  useEffect(() => {
    if (!body) return;
    for (const [key, value] of Object.entries(tokensToCssVariables(resolveDesignTokens(data.tokens ?? {}, defaults)))) {
      body.style.setProperty(key, value);
    }
  }, [body, data.tokens, defaults]);

  const contents = useMemo(() => (
    parseError
      ? <p role="alert">{parseError}</p>
      : (
          <>
            <style>{designSystemCss}</style>
            <style>{previewBaseCss}</style>
            <style>{studioUtilities}</style>
            <style>{sanitizedCss}</style>
            {renderNodes(nodes, data, code.assets)}
            {!data.whiteLabel && (
              <div style={{ textAlign: 'center', padding: '16px', fontSize: '11px', opacity: 0.5, borderTop: '1px solid color-mix(in srgb, currentColor 10%,transparent)' }}>
                Desenvolvido por <strong>{attribution}</strong> - Soluções Digitais
              </div>
            )}
          </>
        )
  ), [attribution, code.assets, data, nodes, parseError, sanitizedCss]);

  useEffect(() => {
    if (!body) return;
    const mounted = createRoot(body);
    root.current = mounted;
    return () => {
      root.current = null;
      window.setTimeout(() => mounted.unmount(), 0);
    };
  }, [body]);

  useEffect(() => { root.current?.render(contents); }, [body, contents]);

  return (
    <iframe
      ref={attach}
      title="Site personalizado"
      sandbox="allow-same-origin allow-forms"
      style={{ display: 'block', width: '100%', height, border: 0 }}
      srcDoc="<!doctype html><html lang='pt-BR'><head><meta name='viewport' content='width=device-width,initial-scale=1,viewport-fit=cover'><style>html,body{margin:0;min-height:0;-webkit-text-size-adjust:100%;text-size-adjust:100%}body{display:flow-root}*{box-sizing:border-box}</style></head><body></body></html>"
      onLoad={event => {
        const b = event.currentTarget.contentDocument?.body;
        if (b) requestAnimationFrame(() => setBody(b));
      }}
    />
  );
}

/**
 * Renders validated HTML/CSS sites.
 * - Live public sites (`!data.preview`) render directly via SSR React with PostCSS-scoped rules inside `.site-canvas`
 *   (full SEO, instant LCP, zero iframe CLS, native links/anchors/fixed elements).
 * - Admin workspace previews (`data.preview`) render inside an isolated preview iframe for viewport simulation.
 */
export function CodeSite({ data, defaults }: { data: PublicSiteData; defaults: DesignTokens }) {
  const code = data.code!;
  const isPreview = Boolean(data.preview);
  const attribution = data.brandAttribution || 'GentryHub';

  const compiled = useMemo(() => {
    try {
      const nodes = parseSiteHtml(code.html, code.assets);
      const sanitizedCss = isPreview ? validateSiteCss(code.css) : scopeSiteCss(code.css, '.site-canvas');
      return { nodes, sanitizedCss, parseError: '' };
    } catch (error) {
      return {
        nodes: [] as (SiteCodeNode | string)[],
        sanitizedCss: '',
        parseError: error instanceof Error ? error.message : 'Confira o HTML e o CSS no editor.',
      };
    }
  }, [code.assets, code.css, code.html, isPreview]);

  const hasWhatsAppTag = !compiled.parseError && containsTag(compiled.nodes, 'barber-whatsapp');
  const whatsappNumber = data.tenant.contact.whatsapp || data.tenant.contact.phone;

  if (isPreview) {
    return (
      <>
        <CodeSitePreviewFrame
          data={data}
          defaults={defaults}
          nodes={compiled.nodes}
          sanitizedCss={compiled.sanitizedCss}
          parseError={compiled.parseError}
        />
        {hasWhatsAppTag && <WhatsAppFloat phone={whatsappNumber} />}
      </>
    );
  }

  const tokenStyle = tokensToCssVariables(resolveDesignTokens(data.tokens ?? {}, defaults)) as CSSProperties;

  return (
    <div className="site-canvas" style={tokenStyle}>
      <a className="site-skip-link" href="#site-main-content">Ir para o conteúdo principal</a>
      <style>{designSystemCss}</style>
      <style>{baseCodeSiteCss}</style>
      <style>{scopedStudioUtilitiesCss}</style>
      <style>{compiled.sanitizedCss}</style>
      <div id="site-main-content">
        {compiled.parseError ? <p role="alert">{compiled.parseError}</p> : renderNodes(compiled.nodes, data, code.assets)}
      </div>
      {!data.whiteLabel && (
        <footer style={{ textAlign: 'center', padding: '16px', fontSize: '11px', opacity: 0.6, borderTop: '1px solid color-mix(in srgb, currentColor 10%,transparent)' }}>
          Desenvolvido por <strong>{attribution}</strong> - Soluções Digitais
        </footer>
      )}
      {hasWhatsAppTag && <WhatsAppFloat phone={whatsappNumber} />}
    </div>
  );
}
