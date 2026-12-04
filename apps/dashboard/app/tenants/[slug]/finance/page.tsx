import Link from 'next/link';
import { TenantNavigation } from '../../../../components/tenant-navigation';
import { companyName, platformName } from '@platform/config';
import type { BookingOptions, FinanceSummaryView } from '@platform/types';
import type { ContextView, FeatureView } from '@platform/web-kit';
import { SignOutButton } from '@platform/web-kit/auth-form';
import { apiGet } from '@platform/web-kit/server';
import { FinanceManager } from '../../../../components/finance-manager';
import '../../../../components/catalog.css';
import '../../../../components/booking.css';

function shiftMonth(monthKey: string, delta: number): string {
  const [y, m] = monthKey.split('-').map(Number);
  const date = new Date(Date.UTC(y!, m! - 1 + delta, 1));
  return `${date.getUTCFullYear()}-${String(date.getUTCMonth() + 1).padStart(2, '0')}`;
}

function formatMonthLabel(monthKey: string): string {
  const [y, m] = monthKey.split('-').map(Number);
  return new Intl.DateTimeFormat('pt-BR', { month: 'long', year: 'numeric', timeZone: 'UTC' }).format(
    new Date(Date.UTC(y!, m! - 1, 15)),
  );
}

export default async function FinancePage({
  params,
  searchParams,
}: {
  params: Promise<{ slug: string }>;
  searchParams: Promise<{ location?: string; month?: string }>;
}) {
  const [{ slug }, query] = await Promise.all([params, searchParams]);
  const initialBase = `/v1/tenants/${encodeURIComponent(slug)}`;
  const [context, features] = await Promise.all([
    apiGet<ContextView>(`${initialBase}/context`),
    apiGet<FeatureView[]>(`${initialBase}/features`),
  ]);
  const base = `/v1/tenants/${encodeURIComponent(context.tenant.slug)}`;
  const hasFeature = (key: string) => features.some(feature => feature.key === key && feature.enabled);
  const permission = (key: string) => context.permissions.includes(key);

  const allowed = hasFeature('finance') && permission('reports.read');

  const options = allowed && hasFeature('booking') && permission('appointments.read')
    ? await apiGet<BookingOptions>(`${base}/booking/options`)
    : null;
  const selectedLocation = (query.location ? options?.locations.find(l => l.id === query.location) : undefined)
    ?? options?.locations.find(location => location.active)
    ?? options?.locations[0];
  const timezone = selectedLocation?.timezone || 'America/Sao_Paulo';
  const currentMonthKey = new Intl.DateTimeFormat('en-CA', { timeZone: timezone, year: 'numeric', month: '2-digit' }).format(new Date());
  const selectedMonth = query.month && /^\d{4}-(?:0[1-9]|1[0-2])$/.test(query.month) ? query.month : currentMonthKey;
  const prevMonth = shiftMonth(selectedMonth, -1);
  const nextMonth = shiftMonth(selectedMonth, 1);

  const summary = allowed
    ? await apiGet<FinanceSummaryView>(`${base}/finance/summary?${new URLSearchParams({ ...(selectedLocation ? { locationId: selectedLocation.id } : {}), timezone, month: selectedMonth })}`)
    : null;

  const hub = companyName();
  const name = platformName();
  const buildFinanceHref = (opts: { locationId?: string; month?: string }) => {
    const sp = new URLSearchParams();
    if (opts.locationId) sp.set('location', opts.locationId);
    if (opts.month) sp.set('month', opts.month);
    const qs = sp.toString();
    return `/tenants/${encodeURIComponent(context.tenant.slug)}/finance${qs ? `?${qs}` : ''}`;
  };

  return (
    <div className="shell catalog-shell booking-shell finance-shell">
      <a className="skip-link" href="#main-content">Pular para o conteúdo principal</a>
      <header className="topbar">
        <Link className="brand" href="/"><span className="brand-mark" aria-hidden="true"><img src="/brand/gentry-hub-crest.png" alt="" width={34} height={34} /></span><span className="brand-name">{hub}</span></Link>
        <SignOutButton />
      </header>
      <main id="main-content" className="main">
        <Link className="catalog-back" href={`/?tenant=${encodeURIComponent(context.tenant.slug)}`}>← Voltar ao painel</Link>
        <div className="intro">
          <span className="eyebrow">{context.tenant.name}</span>
          <h1>Gestão Financeira</h1>
          <p>Acompanhe o faturamento, o ticket médio, os atendimentos realizados e o desempenho da equipe.</p>
        </div>
        <TenantNavigation context={context} features={features} />

        {allowed && (
          <nav className="tenant-nav" aria-label="Selecionar mês de referência">
            <Link href={buildFinanceHref({ locationId: selectedLocation?.id, month: prevMonth })}>← Mês anterior</Link>
            <Link href={buildFinanceHref({ locationId: selectedLocation?.id, month: currentMonthKey })} aria-current={selectedMonth === currentMonthKey ? 'page' : undefined}>Mês atual</Link>
            <Link href={buildFinanceHref({ locationId: selectedLocation?.id, month: nextMonth })}>Próximo mês →</Link>
          </nav>
        )}

        {allowed && options && options.locations.length > 1 && (
          <nav className="tenant-nav" aria-label="Filtrar por unidade">
            {options.locations.map(location => (
              <Link
                key={location.id}
                href={buildFinanceHref({ locationId: location.id, month: selectedMonth })}
                aria-current={selectedLocation?.id === location.id ? 'page' : undefined}
              >
                {location.name}
              </Link>
            ))}
          </nav>
        )}

        {!allowed ? (
          <section className="panel">
            <h2>Acesso indisponível</h2>
            <p>Seu acesso e os recursos habilitados nesta barbearia não permitem abrir esta área. Consulte o responsável pelo ambiente.</p>
          </section>
        ) : !summary ? (
          <section className="panel">
            <h2>Nenhuma unidade disponível</h2>
            <p>Uma unidade precisa estar cadastrada para consultar dados financeiros.</p>
          </section>
        ) : (
          <FinanceManager
            summary={summary}
            timezone={timezone}
            monthKey={selectedMonth}
            monthLabel={formatMonthLabel(selectedMonth)}
            tenantName={context.tenant.name}
          />
        )}
      </main>
      <footer className="footer">
        <span>{hub} · {name}</span>
        <span>{context.tenant.name}</span>
      </footer>
    </div>
  );
}
