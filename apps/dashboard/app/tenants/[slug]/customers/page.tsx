import Link from 'next/link';
import { TenantNavigation } from '../../../../components/tenant-navigation';
import { platformName } from '@platform/config';
import type { CustomerListResponse } from '@platform/types';
import type { ContextView, FeatureView } from '@platform/web-kit';
import { SignOutButton } from '@platform/web-kit/auth-form';
import { apiGet } from '@platform/web-kit/server';
import { CustomerManager } from '../../../../components/customer-manager';

async function CustomerPage({ slug }: { slug: string }) {
  const initialBase = `/v1/tenants/${encodeURIComponent(slug)}`;
  const [context, features] = await Promise.all([
    apiGet<ContextView>(`${initialBase}/context`),
    apiGet<FeatureView[]>(`${initialBase}/features`),
  ]);
  const basePath = `/v1/tenants/${encodeURIComponent(context.tenant.slug)}`;
  const entitled = features.some(feature => feature.key === 'customers' && feature.enabled);
  const permitted = context.permissions.includes('customers.read');
  const allowed = entitled && permitted;
  const data = allowed ? await apiGet<CustomerListResponse>(`${basePath}/customers`) : null;
  const name = platformName();


  return <div className="shell catalog-shell">
    <header className="topbar"><Link className="brand" href="/"><span className="brand-mark" aria-hidden="true"><img src="/brand/gentry-hub-crest.png" alt="" width={34} height={34} /></span><span className="brand-name">{name}</span></Link><SignOutButton /></header>
    <main className="main">
      <Link className="catalog-back" href={`/?tenant=${encodeURIComponent(context.tenant.slug)}`}>← Voltar ao painel</Link>
      <div className="intro"><span className="eyebrow">{context.tenant.name}</span><h1>Clientes</h1><p>Gerencie sua base de clientes, edite contatos e registre anotações sobre preferências.</p></div>
      <TenantNavigation context={context} features={features} />
      {data ? <CustomerManager slug={context.tenant.slug} initialData={data} canUpdate={context.permissions.includes('customers.update')} /> : <section className="panel"><h2>Acesso indisponível</h2><p>{!permitted ? 'Seu acesso nesta barbearia não permite gerenciar clientes. Entre em contato com o responsável pelo ambiente.' : 'O recurso de gestão de clientes ainda não está habilitado para esta barbearia. Entre em contato com o responsável pelo ambiente.'}</p></section>}
    </main>
    <footer className="footer"><span>{name} · Área da barbearia</span><span>{context.tenant.name}</span></footer>
  </div>;
}

export const dynamic = 'force-dynamic';
export default async function Page({ params }: { params: Promise<{ slug: string }> }) {
  const { slug } = await params;
  return <CustomerPage slug={slug} />;
}
