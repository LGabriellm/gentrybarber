import Link from 'next/link';
import { TenantNavigation } from './tenant-navigation';
import { companyName, platformName } from '@platform/config';
import type { AppointmentDay, BookingOptions, ScheduleView } from '@platform/types';
import type { ContextView, FeatureView } from '@platform/web-kit';
import { SignOutButton } from '@platform/web-kit/auth-form';
import { apiGet } from '@platform/web-kit/server';
import { localDate } from '../lib/booking-client';
import { AgendaManager } from './booking-agenda';
import { ScheduleManager } from './booking-schedule';
import './catalog.css';
import './booking.css';

export async function BookingPage({ slug, mode }: { slug: string; mode: 'agenda' | 'horarios' }) {
  const initialBase = `/v1/tenants/${encodeURIComponent(slug)}`;
  const [context, features] = await Promise.all([
    apiGet<ContextView>(`${initialBase}/context`),
    apiGet<FeatureView[]>(`${initialBase}/features`),
  ]);
  const base = `/v1/tenants/${encodeURIComponent(context.tenant.slug)}`;
  const hasFeature = (key: string) => features.some(feature => feature.key === key && feature.enabled);
  const permission = (key: string) => context.permissions.includes(key);
  const allowedAgenda = hasFeature('booking') && permission('appointments.read');
  const manageAll = allowedAgenda && permission('appointments.manage_all');
  const access = {
    create: manageAll && permission('appointments.create'),
    update: permission('appointments.update'),
    schedules: manageAll && permission('schedules.manage'),
    customersRead: hasFeature('customers') && permission('customers.read'),
    customersUpdate: manageAll && hasFeature('customers') && permission('customers.update'),
  };
  const canOpen = mode === 'agenda' ? allowedAgenda : access.schedules;
  const options = canOpen ? await apiGet<BookingOptions>(`${base}/booking/options`) : null;
  const first = options?.locations.find(location => location.active) ?? options?.locations[0];
  const date = first ? localDate(first.timezone) : '';
  const day = first && mode === 'agenda' ? await apiGet<AppointmentDay>(`${base}/appointments?${new URLSearchParams({ locationId: first.id, date })}`) : null;
  const schedule = first && mode === 'horarios' ? await apiGet<ScheduleView>(`${base}/schedule?${new URLSearchParams({ locationId: first.id })}`) : null;
  const hub = companyName();
  const name = platformName();
  return <div className="shell catalog-shell booking-shell">
    <header className="topbar"><Link className="brand" href="/"><span className="brand-mark" aria-hidden="true"><img src="/brand/gentry-hub-crest.png" alt="" width={34} height={34} /></span><span className="brand-name">{hub}</span></Link><SignOutButton /></header>
    <main className="main"><Link className="catalog-back" href={`/?tenant=${encodeURIComponent(context.tenant.slug)}`}>← Voltar ao painel</Link>
      <div className="intro"><span className="eyebrow">{context.tenant.name}</span><h1>{mode === 'agenda' ? 'Agenda' : 'Horários e bloqueios'}</h1><p>{mode === 'agenda' ? 'Acompanhe os atendimentos e gerencie os horários da sua rotina.' : 'Defina o expediente das unidades, a escala da equipe e os períodos indisponíveis.'}</p></div>
      <TenantNavigation context={context} features={features} />
      {!canOpen ? <section className="panel"><h2>Acesso indisponível</h2><p>Seu acesso e os recursos habilitados nesta barbearia não permitem abrir esta área. Consulte o responsável pelo ambiente.</p></section> : !options || !first ? <section className="panel"><h2>Nenhuma unidade disponível</h2><p>Uma unidade precisa estar cadastrada para organizar horários e atendimentos.</p></section> : mode === 'agenda' ? <AgendaManager slug={context.tenant.slug} options={options} initialDay={day!} initialLocationId={first.id} access={access} /> : <ScheduleManager slug={context.tenant.slug} options={options} initialSchedule={schedule!} />}
    </main><footer className="footer"><span>{hub} · {name}</span><span>{context.tenant.name}</span></footer>
  </div>;
}
