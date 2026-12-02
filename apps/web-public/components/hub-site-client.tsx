'use client';

import Link from 'next/link';
import { useEffect, useState } from 'react';

export interface HubSolutionPillar {
  id: string;
  title: string;
  summary: string;
  detailLabel: string;
  headline: string;
  description: string;
  deliverables: string[];
  outcome: string;
}

export interface HubFaqItem {
  id: string;
  question: string;
  answer: string;
}

export function HubHeader({
  brandName,
  dashboardUrl,
  isHome = true,
}: {
  brandName: string;
  dashboardUrl: string;
  isHome?: boolean;
}) {
  const [scrolled, setScrolled] = useState(false);
  const [menuOpen, setMenuOpen] = useState(false);

  useEffect(() => {
    const onScroll = () => setScrolled(window.scrollY > 20);
    onScroll();
    window.addEventListener('scroll', onScroll, { passive: true });
    return () => window.removeEventListener('scroll', onScroll);
  }, []);

  const anchor = (hash: string) => (isHome ? hash : `/${hash}`);

  return (
    <header className="gh-header" data-scrolled={scrolled ? 'true' : 'false'}>
      <div className="gh-container gh-header-inner">
        <Link href="/" className="gh-brand" aria-label={`${brandName} — Página inicial`}>
          <img
            src="/brand/gentry-hub-crest.png"
            alt=""
            width={38}
            height={38}
            className="gh-brand-crest"
          />
          <span className="gh-brand-text">
            <span className="gh-brand-name">GENTRY HUB</span>
            <span className="gh-brand-sub">Soluções Digitais</span>
          </span>
        </Link>

        <nav className="gh-nav" aria-label="Navegação principal">
          <a href={anchor('#solucoes')} className="gh-nav-link">Soluções</a>
          <a href={anchor('#ecossistema')} className="gh-nav-link">Ecossistema</a>
          <a href={anchor('#processo')} className="gh-nav-link">Como trabalhamos</a>
          <a href={anchor('#contato')} className="gh-nav-link">Contato</a>
        </nav>

        <div className="gh-header-actions">
          <a href={dashboardUrl} className="gh-btn gh-btn-quiet">
            Área do cliente
          </a>
          <a href={anchor('#contato')} className="gh-btn gh-btn-primary">
            Falar com a Gentry Hub
          </a>
        </div>

        <button
          type="button"
          className="gh-menu-toggle"
          aria-expanded={menuOpen}
          aria-controls="gh-mobile-drawer"
          aria-label={menuOpen ? 'Fechar menu' : 'Abrir menu'}
          onClick={() => setMenuOpen(open => !open)}
        >
          <svg width="20" height="20" viewBox="0 0 20 20" fill="none" aria-hidden="true">
            {menuOpen ? (
              <path d="M5 5L15 15M15 5L5 15" stroke="currentColor" strokeWidth="1.7" strokeLinecap="round" />
            ) : (
              <path d="M3.5 6H16.5M3.5 10H16.5M3.5 14H16.5" stroke="currentColor" strokeWidth="1.7" strokeLinecap="round" />
            )}
          </svg>
        </button>
      </div>

      <nav
        id="gh-mobile-drawer"
        className="gh-mobile-nav"
        data-open={menuOpen ? 'true' : 'false'}
        aria-label="Navegação móvel"
      >
        <a href={anchor('#solucoes')} onClick={() => setMenuOpen(false)}>Soluções</a>
        <a href={anchor('#ecossistema')} onClick={() => setMenuOpen(false)}>Ecossistema</a>
        <a href={anchor('#processo')} onClick={() => setMenuOpen(false)}>Como trabalhamos</a>
        <a href={anchor('#contato')} onClick={() => setMenuOpen(false)}>Contato</a>
        <a href={dashboardUrl} className="gh-btn gh-btn-secondary" onClick={() => setMenuOpen(false)}>
          Área do cliente
        </a>
        <a href={anchor('#contato')} className="gh-btn gh-btn-primary" onClick={() => setMenuOpen(false)}>
          Falar com a Gentry Hub
        </a>
      </nav>
    </header>
  );
}

export function HubSolutionsExplorer({ pillars }: { pillars: HubSolutionPillar[] }) {
  const [activeId, setActiveId] = useState(pillars[0]?.id ?? '');
  const active = pillars.find(item => item.id === activeId) ?? pillars[0]!;

  return (
    <div className="gh-solutions-layout">
      <div className="gh-solution-tabs" role="tablist" aria-label="Áreas de atuação da Gentry Hub">
        {pillars.map(pillar => {
          const isSelected = pillar.id === active.id;
          return (
            <button
              key={pillar.id}
              id={`tab-${pillar.id}`}
              type="button"
              role="tab"
              aria-selected={isSelected}
              aria-controls={`panel-${pillar.id}`}
              className="gh-solution-tab"
              onClick={() => setActiveId(pillar.id)}
            >
              <span className="gh-solution-tab-top">
                <strong>{pillar.title}</strong>
                <span className="gh-solution-tab-indicator" aria-hidden="true" />
              </span>
              <span>{pillar.summary}</span>
            </button>
          );
        })}
      </div>

      <article
        key={active.id}
        id={`panel-${active.id}`}
        role="tabpanel"
        aria-labelledby={`tab-${active.id}`}
        className="gh-solution-detail"
      >
        <span className="gh-solution-detail-label">{active.detailLabel}</span>
        <h3>{active.headline}</h3>
        <p>{active.description}</p>
        <ul className="gh-deliverables">
          {active.deliverables.map(item => (
            <li key={item}>
              <span className="gh-check-mark" aria-hidden="true">✓</span>
              <span>{item}</span>
            </li>
          ))}
        </ul>
        <div className="gh-detail-outcome">{active.outcome}</div>
      </article>
    </div>
  );
}

export function HubFaqAccordion({ items }: { items: HubFaqItem[] }) {
  const [openId, setOpenId] = useState<string | null>(items[0]?.id ?? null);

  return (
    <div className="gh-faq-list">
      {items.map(item => {
        const isOpen = openId === item.id;
        return (
          <div key={item.id} className="gh-faq-item" data-open={isOpen ? 'true' : 'false'}>
            <button
              type="button"
              className="gh-faq-trigger"
              aria-expanded={isOpen}
              aria-controls={`faq-body-${item.id}`}
              onClick={() => setOpenId(current => (current === item.id ? null : item.id))}
            >
              <span>{item.question}</span>
              <span className="gh-faq-icon" aria-hidden="true">+</span>
            </button>
            {isOpen && (
              <div id={`faq-body-${item.id}`} className="gh-faq-body">
                {item.answer}
              </div>
            )}
          </div>
        );
      })}
    </div>
  );
}

export function HubCopyEmailButton({ email }: { email: string }) {
  const [copied, setCopied] = useState(false);

  async function handleCopy() {
    try {
      await navigator.clipboard.writeText(email);
      setCopied(true);
      window.setTimeout(() => setCopied(false), 2400);
    } catch {
      setCopied(false);
    }
  }

  return (
    <button type="button" className="gh-btn gh-btn-secondary" onClick={handleCopy}>
      {copied ? 'E-mail copiado' : 'Copiar e-mail'}
    </button>
  );
}

/**
 * Progressive-enhancement scroll reveal:
 * Server-rendered HTML is 100% visible by default (for crawlers, Meta verification and reduced-motion).
 * After hydration, off-screen sections gently glide into place as the visitor scrolls.
 */
export function HubScrollReveal() {
  useEffect(() => {
    const root = document.querySelector<HTMLElement>('.gh-site');
    if (!root) return;

    const prefersReduced = window.matchMedia('(prefers-reduced-motion: reduce)').matches;
    if (prefersReduced || typeof IntersectionObserver === 'undefined') return;

    const targets = Array.from(root.querySelectorAll<HTMLElement>('[data-reveal]'));
    if (!targets.length) return;

    const viewportH = window.innerHeight || 800;
    for (const el of targets) {
      const rect = el.getBoundingClientRect();
      el.dataset.reveal = rect.top < viewportH * 0.92 ? 'visible' : 'pending';
    }
    root.dataset.revealReady = 'true';

    const observer = new IntersectionObserver(
      entries => {
        for (const entry of entries) {
          if (entry.isIntersecting) {
            const target = entry.target as HTMLElement;
            target.dataset.reveal = 'visible';
            observer.unobserve(target);
          }
        }
      },
      { rootMargin: '0px 0px -8% 0px', threshold: 0.08 },
    );

    for (const el of targets) {
      if (el.dataset.reveal === 'pending') observer.observe(el);
    }

    return () => observer.disconnect();
  }, []);

  return null;
}
