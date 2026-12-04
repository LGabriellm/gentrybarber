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

async function apiGetOptional<T>(path: string, fallback: T): Promise<{ data: T; failed: boolean }> {
  try {
    return { data: await apiGet<T>(path), failed: false };
  } catch (error) {
    if (error && typeof error === 'object' && 'digest' in error && String((error as { digest?: unknown }).digest).startsWith('NEXT_REDIRECT')) {
      throw error;
    }
    return { data: fallback, failed: true };
  }
}

export default async function BarbershopPage({ params }: { params: Promise<{ id: string }> }) {
  const { id } = await params;
  const encodedId = encodeURIComponent(id);
  const [tenant, plans, services, professionals, featuresRes, domainsRes, keysRes] = await Promise.all([
    apiGet<BarbershopDetail>(`/v1/admin/tenants/${encodedId}`),
    apiGet<AdminPlan[]>('/v1/admin/plans'),
    apiGet<ServiceCatalog>(`/v1/admin/tenants/${encodedId}/services`),
    apiGet<ProfessionalCatalog>(`/v1/admin/tenants/${encodedId}/professionals`),
    apiGetOptional<{ planName: string; features: TenantFeatureRow[] }>(`/v1/admin/tenants/${encodedId}/features`, { planName: '', features: [] }),
    apiGetOptional<{ items: TenantDomainRow[] }>(`/v1/admin/tenants/${encodedId}/domains`, { items: [] }),
    apiGetOptional<{ items: ApiKeyItem[] }>(`/v1/admin/api-keys?tenantId=${encodedId}`, { items: [] }),
  ]);
  const tenantFeatures = {
    planName: featuresRes.data.planName || tenant.plan.name,
    features: featuresRes.data.features,
  };
  const tenantDomains = domainsRes.data;
  const tenantKeys = keysRes.data;
  const partialFailures = [
    featuresRes.failed ? 'módulos' : null,
    domainsRes.failed ? 'domínios' : null,
    keysRes.failed ? 'chaves SDK' : null,
  ].filter(Boolean) as string[];
  const firstLocation = tenant.locations.find(location => location.active) ?? tenant.locations[0];
  const schedule = firstLocation ? await apiGet<Schedule>(`/v1/admin/tenants/${encodedId}/schedule?locationId=${encodeURIComponent(firstLocation.id)}`) : null;
  const published = tenant.siteConfiguration?.published === true && !!tenant.siteConfiguration.publishedThemeVersionId;
  const platformDomain = process.env.PLATFORM_DOMAIN || 'localhost';
  const isProd = process.env.NODE_ENV === 'production';
  const publicUrl = `${isProd ? 'https' : 'http'}://${tenant.slug}.${platformDomain}${isProd ? '' : ':3000'}`;
  const activeKeyCount = tenantKeys.items.filter(k => k.active && !k.revokedAt).length;
  const deploymentChecklist = [
    { label: 'Ambiente ativo', done: tenant.status === 'ACTIVE', href: '#configuracao' },
    { label: 'Unidade ativa', done: tenant.locations.some(loc => loc.active), href: '#unidades' },
    { label: 'Serviços ativos', done: services.items.some(s => s.active), href: '#servicos' },
    { label: 'Equipe ativa', done: professionals.items.some(p => p.active), href: '#profissionais' },
    { label: 'Site publicado', done: published, href: `/tenants/${tenant.id}/website` },
  ];
  const completedChecks = deploymentChecklist.filter(item => item.done).length;
  const readinessPercent = Math.round((completedChecks / deploymentChecklist.length) * 100);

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

      <section className="admin-panel" aria-label="Progresso de implantação do cliente" style={{ marginBottom: 20 }}>
        <div className="admin-panel-body" style={{ display: 'grid', gap: 12 }}>
          <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', gap: 12, flexWrap: 'wrap' }}>
            <strong style={{ fontSize: 13 }}>Progresso de implantação ({completedChecks}/{deploymentChecklist.length} etapas)</strong>
            <span className="admin-pill">{readinessPercent}% pronto</span>
          </div>
          <div
            className="admin-meter"
            role="progressbar"
            aria-label="Percentual de implantação da barbearia"
            aria-valuenow={readinessPercent}
            aria-valuemin={0}
            aria-valuemax={100}
          >
            <span style={{ width: `${readinessPercent}%` }} />
          </div>
          <div className="admin-pill-row" style={{ flexWrap: 'wrap', gap: 8 }}>
            {deploymentChecklist.map(step => (
              <a
                key={step.label}
                href={step.href}
                className={`admin-pill ${step.done ? '' : 'warning'}`}
                style={{ textDecoration: 'none' }}
              >
                {step.done ? '✓ ' : '○ '}
                {step.label}
              </a>
            ))}
          </div>
        </div>
      </section>

      {partialFailures.length > 0 && (
        <p role="alert" className="admin-feedback" style={{ marginBottom: 16 }}>
          Alguns blocos não puderam ser carregados ({partialFailures.join(', ')}). Recarregue a página antes de alterar configurações sensíveis.
        </p>
      )}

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
            <div className="admin-panel-body" style={{ borderTop: '1px solid rgba(146, 111, 40, 0.16)' }}>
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
