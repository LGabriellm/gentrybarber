import Link from 'next/link';
import { apiGet } from '@platform/web-kit/server';
import { AdminLayout } from '../../../components/admin-layout';
import { TenantStatus, type AdminPlan } from '../../../components/admin-data';
import { BarbershopForm, LocationManager, type BarbershopDetail } from './editor';
import { TenantOperations, type ProfessionalCatalog, type Schedule, type ServiceCatalog } from './operations';
import {
  KillSwitchBar,
  TenantDomainsPanel,
  TenantFeatureOverridesPanel,
  type TenantDomainRow,
  type TenantFeatureRow,
} from './controls';
import type { ApiKeyItem } from '../../integrations/client';

export const dynamic = 'force-dynamic';

async function apiGetOptional<T>(path: string, fallback: T): Promise<T> {
  try {
    return await apiGet<T>(path);
  } catch (error) {
    if (error && typeof error === 'object' && 'digest' in error && String((error as { digest?: unknown }).digest).startsWith('NEXT_REDIRECT')) {
      throw error;
    }
    return fallback;
  }
}

export default async function BarbershopPage({ params }: { params: Promise<{ id: string }> }) {
  const { id } = await params;
  const encodedId = encodeURIComponent(id);
  const [tenant, plans, services, professionals] = await Promise.all([
    apiGet<BarbershopDetail>(`/v1/admin/tenants/${encodedId}`),
    apiGet<AdminPlan[]>('/v1/admin/plans'),
    apiGet<ServiceCatalog>(`/v1/admin/tenants/${encodedId}/services`),
    apiGet<ProfessionalCatalog>(`/v1/admin/tenants/${encodedId}/professionals`),
  ]);
  const [tenantFeatures, tenantDomains, tenantKeys] = await Promise.all([
    apiGetOptional<{ planName: string; features: TenantFeatureRow[] }>(`/v1/admin/tenants/${encodedId}/features`, { planName: tenant.plan.name, features: [] }),
    apiGetOptional<{ items: TenantDomainRow[] }>(`/v1/admin/tenants/${encodedId}/domains`, { items: [] }),
    apiGetOptional<{ items: ApiKeyItem[] }>(`/v1/admin/api-keys?tenantId=${encodedId}`, { items: [] }),
  ]);
  const firstLocation = tenant.locations.find(location => location.active) ?? tenant.locations[0];
  const schedule = firstLocation ? await apiGet<Schedule>(`/v1/admin/tenants/${encodedId}/schedule?locationId=${encodeURIComponent(firstLocation.id)}`) : null;
  const published = tenant.siteConfiguration?.published === true && !!tenant.siteConfiguration.publishedThemeVersionId;
  const platformDomain = process.env.PLATFORM_DOMAIN || 'localhost';
  const isProd = process.env.NODE_ENV === 'production';
  const publicUrl = `${isProd ? 'https' : 'http'}://${tenant.slug}.${platformDomain}${isProd ? '' : ':3000'}`;
  const activeKeyCount = tenantKeys.items.filter(k => k.active && !k.revokedAt).length;

  return (
    <AdminLayout
      activeTab="tenants"
      title={tenant.name}
      description="Ficha completa do cliente: Kill Switch, módulos, domínios, unidades, catálogo, equipe e credenciais SDK."
      action={<Link href="/tenants" className="button secondary">Voltar às barbearias</Link>}
    >
      <div className="admin-detail-summary">
        <TenantStatus status={tenant.status} />
        <span>{tenant.plan.name}</span>
        <span>{tenant.locations.length} unidade(s)</span>
        <span>{tenant._count.services} serviço(s)</span>
        <span>{tenant._count.professionals} profissional(is)</span>
        <span>{tenantDomains.items.length} domínio(s)</span>
        <span>{activeKeyCount} chave(s) SDK</span>
        <span>{published ? 'Site publicado' : 'Site ainda não publicado'}</span>
      </div>

      <nav className="admin-section-nav" aria-label="Seções da barbearia">
        <a href="#configuracao">Dados e plano</a>
        <a href="#modulos">Módulos & Overrides</a>
        <a href="#dominios">Domínios & DNS</a>
        <a href="#unidades">Unidades</a>
        <a href="#servicos">Serviços</a>
        <a href="#profissionais">Profissionais</a>
        <a href="#horarios">Horários</a>
        <a href="#acessos">Pessoas & SDK</a>
        <Link href={`/tenants/${tenant.id}/website`}>{published ? 'Editar site' : 'Preparar e publicar site'}</Link>
        <Link href={`/events?tenantId=${encodeURIComponent(tenant.id)}`}>Auditoria do cliente</Link>
        {published && <a href={publicUrl} target="_blank" rel="noreferrer">Abrir site público</a>}
      </nav>

      <KillSwitchBar tenantId={tenant.id} tenantName={tenant.name} status={tenant.status} />

      <div className="admin-editor-stack">
        <BarbershopForm tenant={tenant} plans={plans.filter(plan => plan.active)} />
        <TenantFeatureOverridesPanel tenantId={tenant.id} planName={tenantFeatures.planName} features={tenantFeatures.features} />
        <TenantDomainsPanel tenantId={tenant.id} tenantSlug={tenant.slug} platformDomain={platformDomain} domains={tenantDomains.items} />
        <LocationManager tenant={tenant} />
        <TenantOperations tenantId={tenant.id} services={services} professionals={professionals} initialSchedule={schedule} />

        <section id="acessos" className="admin-panel">
          <div className="admin-panel-heading">
            <div>
              <h2>Pessoas com acesso & Chaves SDK</h2>
              <p>Contas vinculadas à barbearia e chaves de integração escopadas a este ambiente.</p>
            </div>
            <Link href="/integrations">Emitir chave SDK →</Link>
          </div>
          {tenant.memberships.length ? (
            <ul className="admin-member-list">
              {tenant.memberships.map(member => (
                <li key={member.id}>
                  <div><strong>{member.user.name}</strong><small>{member.user.email}</small></div>
                  <span>{member.role.name} · {member.status === 'ACTIVE' ? 'Ativo' : member.status === 'INVITED' ? 'Convidado' : 'Suspenso'}</span>
                </li>
              ))}
            </ul>
          ) : (
            <p className="admin-empty">Nenhuma conta vinculada.</p>
          )}
          {tenantKeys.items.length > 0 && (
            <div className="admin-panel-body" style={{ borderTop: '1px solid #edf0e9' }}>
              <strong style={{ fontSize: 12 }}>Chaves SDK dedicadas ({tenantKeys.items.length})</strong>
              <div className="admin-pill-row" style={{ marginTop: 10 }}>
                {tenantKeys.items.map(k => (
                  <span key={k.id} className={`admin-pill ${k.active && !k.revokedAt ? '' : 'muted'} admin-mono`}>
                    {k.name} · {k.keyPrefix}… ({k.active && !k.revokedAt ? 'Ativa' : 'Revogada'})
                  </span>
                ))}
              </div>
            </div>
          )}
        </section>
      </div>
    </AdminLayout>
  );
}
