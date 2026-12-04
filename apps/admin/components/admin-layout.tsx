import Link from 'next/link';
import type { ReactNode } from 'react';
import { companyName, platformName, supportContact } from '@platform/config';
import { SignOutButton } from '@platform/web-kit/auth-form';
import { AdminIcon, type AdminIconName } from './admin-icon';
import './admin.css';

const navGroups = [
  {
    title: 'OPERAÇÃO',
    items: [
      { key: 'overview', href: '/', label: 'Visão geral', icon: 'overview' as AdminIconName },
      { key: 'tenants', href: '/tenants', label: 'Barbearias', icon: 'shop' as AdminIconName },
    ],
  },
  {
    title: 'GESTÃO & PLANOS',
    items: [
      { key: 'users', href: '/users', label: 'Usuários', icon: 'users' as AdminIconName },
      { key: 'plans', href: '/plans', label: 'Planos', icon: 'plans' as AdminIconName },
    ],
  },
  {
    title: 'INFRA & AUDITORIA',
    items: [
      { key: 'infrastructure', href: '/infrastructure', label: 'Infraestrutura', icon: 'infra' as AdminIconName },
      { key: 'integrations', href: '/integrations', label: 'SDK & Serviços', icon: 'sdk' as AdminIconName },
      { key: 'events', href: '/events', label: 'Auditoria & Eventos', icon: 'activity' as AdminIconName },
    ],
  },
] as const;

export type AdminTabKey = (typeof navGroups)[number]['items'][number]['key'];
interface AdminNavItem {
  readonly key: AdminTabKey;
  readonly href: string;
  readonly label: string;
  readonly icon: AdminIconName;
}
const allNavItems: readonly AdminNavItem[] = navGroups.flatMap((group): readonly AdminNavItem[] => group.items);

export function AdminLayout({ children, activeTab, title, description, action }: { children: ReactNode; activeTab: AdminTabKey; title?: string; description?: string; action?: ReactNode }) {
  const hub = companyName();
  const product = platformName();
  const support = supportContact();
  const supportWaDigits = support.whatsappDigits;
  const current = allNavItems.find(item => item.key === activeTab)!;
  return <div className="admin-app">
    <a className="admin-skip" href="#admin-content">Pular para o conteúdo</a>
    <aside className="admin-sidebar">
      <Link className="admin-brand" href="/"><span className="admin-brand-mark" aria-hidden="true"><img src="/brand/gentry-hub-crest.png" alt="" width={34} height={34} /></span><span className="admin-brand-text"><span className="admin-brand-name">{hub}</span><small>Central Master</small></span></Link>
      <nav aria-label="Navegação de administração" className="admin-nav-groups">
        {navGroups.map(group => (
          <div key={group.title} className="admin-nav-group">
            <div className="admin-nav-label">{group.title}</div>
            {group.items.map(item => (
              <Link key={item.key} href={item.href} aria-current={activeTab === item.key ? 'page' : undefined}>
                <span className="admin-nav-icon" aria-hidden="true"><AdminIcon name={item.icon} size={17} /></span>
                <span>{item.label}</span>
                {activeTab === item.key && <span className="admin-nav-current" aria-hidden="true">›</span>}
              </Link>
            ))}
          </div>
        ))}
      </nav>
      <div className="admin-sidebar-bottom"><span className="admin-role-mark" aria-hidden="true">M</span><div><strong>Master Admin</strong><small>Controle global · {hub}</small></div><SignOutButton /></div>
    </aside>
    <div className="admin-workspace">
      <header className="admin-topbar"><span>{hub} <span aria-hidden="true">/</span> {product} <span aria-hidden="true">/</span> <strong>{current.label}</strong></span><span className="admin-access"><i aria-hidden="true" /> Central Master · {hub}</span></header>
      <main id="admin-content" className="admin-content"><div className="admin-page-heading"><div><span className="eyebrow">{activeTab === 'overview' ? 'CENTRAL MASTER · CONTROLE DO ECOSSISTEMA' : `GESTÃO · ${hub.toUpperCase()}`}</span><h1>{title ?? current.label}</h1><p>{description ?? 'Acompanhe os serviços, clientes, chaves SDK, sites e planos da plataforma.'}</p></div>{action}</div>{children}</main>
      <footer className="admin-footer">
        <span>{hub} · Central Master ({product})</span>
        <span>
          {support.email && <a href={`mailto:${support.email}`} style={{ marginRight: 12 }}>{support.email}</a>}
          {supportWaDigits && <a href={`https://wa.me/${supportWaDigits}`} target="_blank" rel="noopener noreferrer">WhatsApp comercial</a>}
          {!support.email && !supportWaDigits && 'Todos os serviços, SDK e clientes em um só controle.'}
        </span>
      </footer>
    </div>
  </div>;
}
