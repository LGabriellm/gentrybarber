import Link from 'next/link';
import { featureLabels, roleLabels } from '@platform/web-kit';
import { companyName, defaultHubServiceKey, hubServices, platformName, supportContact } from '@platform/config';
import type { SetupStatusView } from '@platform/types';
import { apiGet } from '@platform/web-kit/server';
import { headers } from 'next/headers';
import { SignOutButton } from '@platform/web-kit/auth-form';
import { OnboardingForm } from '../components/onboarding-form';
import type { AccountView, ContextView, FeatureView } from '@platform/web-kit';

import '../components/dashboard-home.css';
import { DashboardDirectory } from '../components/dashboard-directory';
import { DashboardNavigation } from '../components/dashboard-navigation';

export const dynamic = 'force-dynamic';
export default async function Dashboard({ searchParams }: { searchParams: Promise<{ tenant?: string; service?: string }> }) {
  const me = await apiGet<AccountView>('/v1/me');
  const params = await searchParams;
  const activeService = hubServices.find(s => s.key === params.service) ?? hubServices.find(s => s.key === defaultHubServiceKey)!;
  const selected = me.memberships.find(m => m.tenant.slug === params.tenant) ?? me.memberships[0];
  const base = selected ? '/v1/tenants/' + encodeURIComponent(selected.tenant.slug) : '';

  const [context, features, setup] = await Promise.all([
    selected ? apiGet<ContextView>(base + '/context') : Promise.resolve(null),
    selected ? apiGet<FeatureView[]>(base + '/features') : Promise.resolve([]),
    selected ? apiGet<SetupStatusView>(base + '/setup') : Promise.resolve(null),
  ]);

  const enabled = (key: string) => features.some(f => f.key === key && f.enabled);
  const permitted = (key: string) => !!context?.permissions.includes(key);
  const booking = enabled('booking');
  const agenda = booking && permitted('appointments.read');
  const manageAllAgenda = agenda && permitted('appointments.manage_all');
  const customers = enabled('customers') && permitted('customers.read');
  const whatsapp = manageAllAgenda && enabled('whatsapp_automation');
  const schedules = manageAllAgenda && permitted('schedules.manage');
  const services = booking && permitted('services.manage');
  const professionals = booking && permitted('professionals.manage');
  const locations = permitted('team.manage');
  const finance = enabled('finance') && permitted('reports.read');

  const solo = setup?.activeProfessionalsCount === 1;
  const oneLocation = setup?.locationsCount === 1;
  const hub = companyName();
  const name = platformName();
  const support = supportContact();
  const supportWaDigits = support.whatsappDigits;
  const globalAdmin = me.user.platformRole === 'SUPER_ADMIN';
  const incoming = await headers();
  const rawDashboardHost = incoming.get('x-forwarded-host')?.split(',')[0]?.trim() || incoming.get('host') || 'localhost:3001';
  const dashboardHost = /^[a-zA-Z0-9.:-]+$/.test(rawDashboardHost) ? rawDashboardHost : 'localhost:3001';
  const platformDomain = process.env.PLATFORM_DOMAIN?.trim();
  const adminUrl = process.env.ADMIN_URL?.trim()
    || (process.env.NODE_ENV === 'production' && platformDomain && platformDomain !== 'localhost'
      ? `https://admin.${platformDomain}`
      : `http://${dashboardHost.replace(/:3001$/, ':3002')}`);
  const href = context ? '/tenants/' + encodeURIComponent(context.tenant.slug) : '';
  const routine = [
    ...(agenda ? [{ href: href + '/agenda', title: 'Agenda do dia', description: 'Veja os próximos atendimentos, reserve horários e acompanhe cada cliente.', mark: '01' }] : []),
    ...(customers ? [{ href: href + '/customers', title: 'Clientes', description: 'Encontre cadastros, atualize contatos e consulte suas anotações.', mark: '02' }] : []),
    ...(schedules ? [{ href: href + '/horarios', title: 'Horários e pausas', description: solo ? 'Organize sua semana, intervalos, folgas e férias em um só lugar.' : 'Defina o expediente, os horários da equipe e os períodos indisponíveis.', mark: '03' }] : []),
    ...(finance ? [{ href: href + '/finance', title: 'Gestão Financeira', description: 'Acompanhe o faturamento, os atendimentos e o desempenho da equipe.', mark: '04' }] : []),
  ];
  const configuration = [
    ...(services ? [{ href: href + '/services', title: 'Serviços e preços', description: 'Defina o que você oferece, quanto custa e quanto tempo cada serviço leva.', mark: 'S' }] : []),
    ...(professionals ? [{ href: href + '/professionals', title: solo ? 'Cadastro do profissional' : 'Profissionais', description: solo ? 'Atualize os dados de quem atende e os serviços que realiza. Adicione profissionais quando precisar.' : 'Cadastre quem atende e associe os serviços de cada profissional.', mark: 'P' }] : []),
    ...(locations ? [{ href: href + '/locations', title: oneLocation || !enabled('multi_location') ? 'Dados da barbearia' : 'Barbearias e unidades', description: oneLocation || !enabled('multi_location') ? 'Organize nome, endereço, contato e local de atendimento.' : 'Gerencie os endereços e os dados de cada unidade.', mark: 'U' }] : []),
    ...(whatsapp ? [{ href: href + '/whatsapp', title: 'Mensagens de WhatsApp', description: 'Acompanhe confirmações enviadas, lembretes ao cliente e avisos ao barbeiro.', mark: 'W' }] : []),
  ];
  return <div className="shell dashboard-home dashboard-workspace">
    <a className="skip-link" href="#main-content">Pular para o conteúdo principal</a>
    <header className="topbar">
      <Link className="brand" href="/"><span className="brand-mark" aria-hidden="true"><img src="/brand/gentry-hub-crest.png" alt="" width={34} height={34} /></span><span className="brand-name">{hub}</span> <small className="brand-sub">· {activeService.name}</small></Link>
      <SignOutButton />
    </header>
    <main id="main-content" className="main">
      {context && (
        <nav className="tenant-nav" aria-label="Serviços contratados">
          {hubServices.map(service => (
            <Link
              key={service.key}
              href={`/?service=${encodeURIComponent(service.key)}${selected ? `&tenant=${encodeURIComponent(selected.tenant.slug)}` : ''}`}
              aria-current={service.key === activeService.key ? 'page' : undefined}
            >
              {service.name}
            </Link>
          ))}
        </nav>
      )}
      {!context ? globalAdmin ? <div className="intro"><span className="eyebrow">Administração global {hub}</span><h1>Olá, {me.user.name.split(' ')[0]}.</h1><p>Sua conta possui autoridade global sobre todos os serviços e clientes da {hub}. O acesso operacional de cada ambiente continua separado para proteger os dados.</p><a className="button" href={adminUrl}>Abrir administração global <span aria-hidden="true">↗</span></a></div> : <><div className="intro"><span className="eyebrow">{name} · Comece por aqui</span><h1>Olá, {me.user.name.split(' ')[0]}.</h1><p>Cadastre sua barbearia no serviço {name} para organizar os serviços e começar a atender.</p></div><OnboardingForm /></> : <>
        {me.memberships.length > 1 && <nav className="tenant-nav" aria-label="Selecionar barbearia">{me.memberships.map(m => <Link key={m.id} href={`/?service=${encodeURIComponent(activeService.key)}&tenant=${encodeURIComponent(m.tenant.slug)}`} aria-current={m.tenant.slug === context.tenant.slug ? 'page' : undefined}>{m.tenant.name}</Link>)}</nav>}
        <section className="dashboard-welcome"><div><span className="eyebrow">{activeService.name} · Seu espaço de trabalho</span><h1>{context.tenant.name}</h1><p>{solo ? 'Sua rotina, do primeiro horário ao último atendimento.' : 'Tudo o que você precisa para organizar os atendimentos e cuidar da barbearia.'}</p>{solo && <span className="dashboard-context">Atendimento com {setup?.soloProfessionalName}</span>}</div>{agenda && <Link className="button" href={href + '/agenda'}>Abrir agenda <span aria-hidden="true">↗</span></Link>}</section>
        {setup && (!setup.hasActiveServices || setup.activeProfessionalsCount === 0 || setup.locationsCount === 0) && (
          <aside className="dashboard-setup" aria-label="Checklist inicial da barbearia">
            <strong>Prepare sua agenda ({[setup.locationsCount > 0, setup.hasActiveServices, setup.activeProfessionalsCount > 0].filter(Boolean).length}/3 etapas concluídas)</strong>
            <p>Complete os passos abaixo para liberar reservas online sem interrupções:</p>
            <div style={{ display: 'flex', flexWrap: 'wrap', gap: 10, marginTop: 10 }}>
              {locations && <Link className="button secondary" href={href + '/locations'}>{setup.locationsCount > 0 ? '✓ ' : '1. '}Unidade e endereço</Link>}
              {services && <Link className="button secondary" href={href + '/services'}>{setup.hasActiveServices ? '✓ ' : '2. '}Cadastrar serviços</Link>}
              {professionals && <Link className="button secondary" href={href + '/professionals'}>{setup.activeProfessionalsCount > 0 ? '✓ ' : '3. '}Cadastrar profissional</Link>}
              {schedules && <Link className="button secondary" href={href + '/horarios'}>Configurar horários</Link>}
            </div>
          </aside>
        )}
        {(!!routine.length || !!configuration.length) && <DashboardDirectory routine={routine} configuration={configuration} />}
        {!routine.length && !configuration.length && <section className="panel"><h2>Seu acesso está vinculado</h2><p>Peça ao responsável pela barbearia para conferir suas funções e liberar as áreas necessárias ao seu trabalho.</p></section>}
        <details className="dashboard-access"><summary>Seu acesso e recursos disponíveis</summary><p>Você acessa esta barbearia no serviço <strong>{activeService.name}</strong> como <strong>{roleLabels[context.role] ?? context.role}</strong>.</p><ul className="feature-list">{features.filter(f => f.enabled).map(f => <li key={f.key}>{featureLabels[f.key] ?? f.key}<span>Ativo</span></li>)}</ul></details>
      </>}
    </main>
    {context && <DashboardNavigation slug={context.tenant.slug} agenda={agenda} customers={customers} />}
    <footer className="footer">
      <span>{hub} · {name}</span>
      <span>
        {support.email && <a href={`mailto:${support.email}`} style={{ marginRight: 12 }}>{support.email}</a>}
        {supportWaDigits && <a href={`https://wa.me/${supportWaDigits}`} target="_blank" rel="noopener noreferrer">Suporte WhatsApp</a>}
        {!support.email && !supportWaDigits && 'Uma rotina mais organizada.'}
      </span>
    </footer>
  </div>;
}
