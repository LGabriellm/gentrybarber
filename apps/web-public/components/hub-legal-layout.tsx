import Link from 'next/link';
import type { ReactNode } from 'react';
import { hubDisplayFont, hubSansFont } from '../lib/hub-fonts';
import { getHubSiteConfig } from '../lib/hub-site';
import { HubHeader } from './hub-site-client';
import './hub-site.css';

export function HubLegalLayout({
  title,
  updatedAt,
  children,
}: {
  title: string;
  updatedAt: string;
  children: ReactNode;
}) {
  const config = getHubSiteConfig();
  const currentYear = new Date().getFullYear();

  return (
    <div className={`gh-site ${hubDisplayFont.variable} ${hubSansFont.variable}`}>
      <a className="skip-link" href="#conteudo-legal">Pular para o conteúdo</a>
      <HubHeader brandName={config.brandName} dashboardUrl={config.dashboardUrl} isHome={false} />

      <main id="conteudo-legal" className="gh-legal-main">
        <div className="gh-container">
          <div style={{ marginBottom: 20 }}>
            <Link href="/" className="gh-btn gh-btn-quiet">
              ← Voltar para a página inicial
            </Link>
          </div>
          <article className="gh-legal-article">
            <h1>{title}</h1>
            <p className="gh-legal-updated">Última atualização: {updatedAt}</p>
            {children}
          </article>
        </div>
      </main>

      <footer className="gh-footer">
        <div className="gh-container">
          <div className="gh-footer-bottom" style={{ paddingTop: 0 }}>
            <span>© {currentYear} {config.brandName} ({config.domain}). Todos os direitos reservados.</span>
            <span style={{ display: 'flex', gap: 18, flexWrap: 'wrap' }}>
              <Link href="/privacidade">Política de Privacidade</Link>
              <Link href="/termos">Termos de Uso</Link>
              <a href={`mailto:${config.supportEmail}`}>{config.supportEmail}</a>
            </span>
          </div>
        </div>
      </footer>
    </div>
  );
}
