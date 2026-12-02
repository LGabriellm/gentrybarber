'use client';

import Link from 'next/link';
import { usePathname } from 'next/navigation';

export function DashboardNavigation({ slug, agenda, customers }: { slug: string; agenda: boolean; customers: boolean }) {
  const pathname = usePathname();
  const home = `/?tenant=${encodeURIComponent(slug)}`;
  const base = `/tenants/${encodeURIComponent(slug)}`;
  const items = [
    { href: home, label: 'Início', icon: 'home', active: pathname === '/' },
    ...(agenda ? [{ href: `${base}/agenda`, label: 'Agenda', icon: 'calendar', active: pathname === `${base}/agenda` }] : []),
    ...(customers ? [{ href: `${base}/customers`, label: 'Clientes', icon: 'people', active: pathname === `${base}/customers` }] : []),
    { href: `${home}#settings-title`, label: 'Ajustes', icon: 'settings', active: false },
  ];
  return <nav className="dashboard-bottom-nav" aria-label="Navegação rápida">{items.map(item => <Link key={item.label} href={item.href} aria-current={item.active ? 'page' : undefined}><DashboardIcon name={item.icon} /><span>{item.label}</span></Link>)}</nav>;
}

export function DashboardIcon({ name }: { name: string }) {
  const paths: Record<string, string> = {
    home: 'M3 10 12 3l9 7v11h-6v-7H9v7H3Z',
    calendar: 'M5 5h14v16H5ZM8 3v4m8-4v4M5 10h14m-10 4h2m2 3h2',
    people: 'M16 21v-2a4 4 0 0 0-4-4H6a4 4 0 0 0-4 4v2m18 0v-2a4 4 0 0 0-3-4M9 3a4 4 0 1 0 0 8 4 4 0 0 0 0-8m8 0a4 4 0 0 1 0 8',
    clock: 'M12 3a9 9 0 1 0 0 18 9 9 0 0 0 0-18Zm0 5v4l3 2',
    finance: 'M4 18h16M7 15v-4m5 4V7m5 8v-6',
    scissors: 'M6 6a2.5 2.5 0 1 0 0 5 2.5 2.5 0 0 0 0-5Zm0 7a2.5 2.5 0 1 0 0 5 2.5 2.5 0 0 0 0-5Zm2.2-5.5L20 18M8.2 16.5 20 6',
    store: 'M4 10v10h16V10M3 10l2-6h14l2 6M9 20v-6h6v6',
    whatsapp: 'M20 11.5a8.5 8.5 0 0 1-12.5 7.5L4 20l1.1-3.3A8.5 8.5 0 1 1 20 11.5Zm-10.2-2.2c.3-.5.7-.5 1-.2l.9 1.2c.2.3.1.6-.1.9l-.5.5c.5.9 1.3 1.7 2.2 2.2l.5-.5c.3-.2.6-.3.9-.1l1.2.9c.3.2.3.7-.2 1-.9.6-2.2.5-3.6-.3-1.4-.8-2.6-2-3.4-3.4-.8-1.4-.9-2.7-.3-3.6Z',
    settings: 'M4 7h16M4 17h16M8 4v6m8 4v6',
  };
  return <svg width="21" height="21" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.7" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true"><path d={paths[name] ?? paths.settings} /></svg>;
}
