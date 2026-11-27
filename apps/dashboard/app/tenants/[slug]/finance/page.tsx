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

export default async function FinancePage({
  params,
  searchParams,
}: {
  params: Promise<{ slug: string }>;
  searchParams: Promise<{ location?: string }>;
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

  const summary = allowed
    ? await apiGet<FinanceSummaryView>(`${base}/finance/summary?${new URLSearchParams({ ...(selectedLocation ? { locationId: selectedLocation.id } : {}), timezone })}`)
    : null;

  const hub = companyName();
  const name = platformName();

  return (
    <div className="shell catalog-shell booking-shell finance-shell">
      <header className="topbar">
        <Link className="brand" href="/"><span className="brand-mark">{hub[0]}</span>{hub}</Link>
        <SignOutButton />
      </header>
      <main className="main">
        <Link className="catalog-back" href={`/?tenant=${encodeURIComponent(context.tenant.slug)}`}>← Voltar ao painel</Link>
        <div className="intro">
          <span className="eyebrow">{context.tenant.name}</span>
          <h1>Gestão Financeira</h1>
          <p>Acompanhe o faturamento, os atendimentos realizados e o desempenho da equipe.</p>
        </div>
        <TenantNavigation context={context} features={features} />

        {allowed && options && options.locations.length > 1 && (
          <nav className="tenant-nav" aria-label="Filtrar por unidade">
            {options.locations.map(location => (
              <Link
                key={location.id}
                href={`/tenants/${encodeURIComponent(context.tenant.slug)}/finance?location=${encodeURIComponent(location.id)}`}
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
          <FinanceManager summary={summary} timezone={timezone} />
        )}
      </main>
      <footer className="footer">
        <span>{hub} · {name}</span>
        <span>{context.tenant.name}</span>
      </footer>
    </div>
  );
}
