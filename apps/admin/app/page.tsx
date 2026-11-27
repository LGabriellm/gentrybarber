import Link from 'next/link';
import { hubServices } from '@platform/config';
import { apiGet } from '@platform/web-kit/server';
import { AdminLayout } from '../components/admin-layout';
import { count, money, TenantTable, type AdminTenant, type AdminPage } from '../components/admin-data';
import { AdminIcon } from '../components/admin-icon';
import { formatDateTimeBr, getAuditActionMeta } from '../components/audit-meta';

export const dynamic = 'force-dynamic';

interface RecentAuditItem {
  id: string;
  action: string;
  resource: string;
  resourceId: string | null;
  createdAt: string;
  tenant: { name: string; slug: string } | null;
  actor: { name: string; email: string } | null;
}

interface AdminStats {
  tenants: number;
  users: number;
  subscriptions: number;
  totalTenants: number;
  suspendedTenants: number;
  trialTenants?: number;
  canceledTenants?: number;
  verifiedUsers: number;
  publishedSites?: number;
  activeApiKeys?: number;
  estimatedMrrCents?: number;
  recentAudit?: RecentAuditItem[];
  infrastructure?: {
    environment: string;
    platformDomain: string;
    companyName: string;
    smtpConfigured: boolean;
    internalProxySigned: boolean;
  };
}

export default async function Admin() {
  const [stats, tenants] = await Promise.all([
    apiGet<AdminStats>('/v1/admin/stats'),
    apiGet<AdminPage<AdminTenant>>('/v1/admin/tenants'),
  ]);

  const trialTenants = stats.trialTenants ?? 0;
  const publishedSites = stats.publishedSites ?? 0;
  const activeApiKeys = stats.activeApiKeys ?? 0;
  const estimatedMrrCents = stats.estimatedMrrCents ?? 0;
  const recentAudit = Array.isArray(stats.recentAudit) ? stats.recentAudit : [];
  const infrastructure = stats.infrastructure ?? {
    environment: process.env.NODE_ENV || 'production',
    platformDomain: process.env.PLATFORM_DOMAIN || 'gentryhub.com.br',
    companyName: process.env.COMPANY_NAME || 'GentryHub',
    smtpConfigured: false,
    internalProxySigned: Boolean(process.env.INTERNAL_PROXY_SECRET && process.env.INTERNAL_PROXY_SECRET.length >= 32),
  };

  const pendingUsers = Math.max(0, stats.users - stats.verifiedUsers);
  const unpublishedSites = Math.max(0, stats.tenants - publishedSites);
  const radarItems = [
    stats.suspendedTenants > 0 ? `${count(stats.suspendedTenants)} ambiente(s) suspenso(s)` : null,
    trialTenants > 0 ? `${count(trialTenants)} em avaliação (bloqueado até ativação)` : null,
    pendingUsers > 0 ? `${count(pendingUsers)} conta(s) com e-mail pendente` : null,
    unpublishedSites > 0 ? `${count(unpublishedSites)} cliente(s) ativo(s) sem site publicado` : null,
  ].filter(Boolean);

  const metrics = [
    {
      label: 'MRR estimado (planos ativos)',
      value: money(estimatedMrrCents),
      note: `${count(stats.tenants)} ativo(s) · ${count(stats.subscriptions)} assinatura(s) vinculada(s)`,
      icon: 'subscription' as const,
    },
    {
      label: 'Ambientes & Sites',
      value: `${count(stats.tenants)} / ${count(stats.totalTenants)}`,
      note: `${count(publishedSites)} site(s) publicado(s) · ${count(trialTenants)} em avaliação`,
      icon: 'shop' as const,
    },
    {
      label: 'SDK & Integrações',
      value: count(activeApiKeys),
      note: `${count(hubServices.length)} serviço(s) no Hub · chaves ativas`,
      icon: 'key' as const,
    },
    {
      label: 'Contas & Bloqueios',
      value: count(stats.users),
      note: `${count(stats.verifiedUsers)} verificadas · ${count(stats.suspendedTenants)} suspenso(s)`,
      icon: stats.suspendedTenants > 0 ? 'paused' as const : 'users' as const,
    },
  ];

  const activePercent = stats.totalTenants ? Math.round((stats.tenants / stats.totalTenants) * 100) : 0;

  return (
    <AdminLayout
      activeTab="overview"
      title="Visão geral"
      description="Central Master da GentryHub: receita estimada, clientes, Kill Switch, chaves SDK, sites e auditoria em tempo real."
      action={<Link className="button" href="/tenants/new"><AdminIcon name="plus" /> Nova barbearia</Link>}
    >
      {radarItems.length > 0 && (
        <section className="admin-radar" role="region" aria-label="Radar operacional prioritário">
          <div className="admin-radar-body">
            <AdminIcon name="alert" size={18} />
            <span>
              <strong>Radar operacional:</strong> {radarItems.join(' · ')}
            </span>
          </div>
          <div className="admin-radar-actions">
            {stats.suspendedTenants > 0 && <Link href="/tenants?status=SUSPENDED">Ver suspensos</Link>}
            {trialTenants > 0 && <Link href="/tenants?status=TRIAL">Revisar avaliações</Link>}
            {pendingUsers > 0 && <Link href="/users?status=pending">Contas pendentes</Link>}
            <Link href="/events">Abrir auditoria</Link>
          </div>
        </section>
      )}

      <div className="admin-metrics">
        {metrics.map(metric => (
          <article className="admin-metric" key={metric.label}>
            <div className="admin-metric-label">
              <span>{metric.label}</span>
              <span className="admin-metric-icon"><AdminIcon name={metric.icon} /></span>
            </div>
            <strong>{metric.value}</strong>
            <p>{metric.note}</p>
          </article>
        ))}
      </div>

      <section className="admin-panel" style={{ marginBottom: 24 }}>
        <div className="admin-panel-heading">
          <div>
            <h2>Serviços do ecossistema & SDK</h2>
            <p>Produtos conectados à Central Master GentryHub via @gentryhub/sdk.</p>
          </div>
          <Link href="/integrations">Gerenciar chaves SDK →</Link>
        </div>
        <div className="admin-quick-links">
          {hubServices.map(service => (
            <Link key={service.key} href="/tenants">
              <span>
                {service.name} ({service.status === 'ACTIVE' ? 'Ativo' : 'Planejado'})
                <small>{service.tagline} · {count(stats.totalTenants)} {service.entityLabelPlural.toLowerCase()} · {count(activeApiKeys)} chave(s) SDK</small>
              </span>
              <AdminIcon name="arrow" />
            </Link>
          ))}
        </div>
      </section>

      <div className="admin-overview-grid">
        <div>
          <section className="admin-panel">
            <div className="admin-panel-heading">
              <div>
                <h2>Barbearias recentes</h2>
                <p>Últimos ambientes cadastrados no serviço GentryBarber.</p>
              </div>
              <Link href="/tenants">Ver todas →</Link>
            </div>
            <TenantTable items={tenants.items.slice(0, 6)} compact />
          </section>

          <section className="admin-panel" style={{ marginTop: 24 }}>
            <div className="admin-panel-heading">
              <div>
                <h2>Atividades recentes (Auditoria)</h2>
                <p>Trilha imutável de alterações administrativas, Kill Switch e chaves SDK.</p>
              </div>
              <Link href="/events">Ver histórico completo →</Link>
            </div>
            {recentAudit.length === 0 ? (
              <p className="admin-empty">Nenhuma operação registrada até o momento.</p>
            ) : (
              <ul className="admin-audit-list">
                {recentAudit.map(entry => {
                  const meta = getAuditActionMeta(entry.action);
                  return (
                    <li key={entry.id}>
                      <div className="admin-audit-main">
                        <span className={`admin-audit-dot ${meta.tone}`} aria-hidden="true" />
                        <div>
                          <strong>{meta.label}</strong>
                          <small>
                            {entry.tenant ? `${entry.tenant.name} (@${entry.tenant.slug})` : 'Escopo global'}
                            {entry.actor ? ` · por ${entry.actor.email}` : ''}
                          </small>
                        </div>
                      </div>
                      <time className="admin-mono">{formatDateTimeBr(entry.createdAt)}</time>
                    </li>
                  );
                })}
              </ul>
            )}
          </section>
        </div>

        <div>
          <section className="admin-panel">
            <div className="admin-panel-heading">
              <div>
                <h2>Saúde & Distribuição</h2>
                <p>Status dos ambientes e fronteira da plataforma.</p>
              </div>
            </div>
            <div className="admin-panel-body">
              <div className="admin-status-row"><span>Ambientes ativos</span><strong>{count(stats.tenants)} de {count(stats.totalTenants)}</strong></div>
              <div className="admin-meter" role="meter" aria-label="Percentual de ambientes ativos" aria-valuenow={activePercent} aria-valuemin={0} aria-valuemax={100}><span style={{ width: `${activePercent}%` }} /></div>
              <div className="admin-status-row"><span>Suspensos (Kill Switch)</span><strong>{count(stats.suspendedTenants)}</strong></div>
              <div className="admin-status-row"><span>Domínio base</span><strong className="admin-mono">{infrastructure.platformDomain}</strong></div>
              <div className="admin-status-row"><span>E-mail corporativo (SMTP)</span><span className={`admin-pill ${infrastructure.smtpConfigured ? '' : 'warning'}`}>{infrastructure.smtpConfigured ? 'Configurado' : 'Pendente'}</span></div>
              <div className="admin-status-row"><span>Proxy Vercel ↔ VPS (HMAC)</span><span className={`admin-pill ${infrastructure.internalProxySigned ? '' : 'warning'}`}>{infrastructure.internalProxySigned ? 'Assinado' : 'Sem segredo'}</span></div>
              <p className="admin-summary-note">O MRR estimado soma o preço mensal configurado nos planos dos ambientes ativos no banco; recebimentos reais dependem do provedor de cobrança.</p>
            </div>
          </section>

          <section className="admin-panel" style={{ marginTop: 24 }}>
            <div className="admin-panel-heading">
              <div>
                <h2>Acesso rápido</h2>
                <p>Ações administrativas frequentes em um só lugar.</p>
              </div>
            </div>
            <div className="admin-quick-links">
              <Link href="/integrations"><span>Emitir chave SDK<small>Conectar um novo serviço ou site ao GentryHub</small></span><AdminIcon name="key" /></Link>
              <Link href="/events"><span>Auditoria & CSV<small>Consultar eventos e exportar trilha imutável</small></span><AdminIcon name="shield" /></Link>
              <Link href="/users/new"><span>Nova conta<small>Cadastrar um usuário ou administrador</small></span><AdminIcon name="plus" /></Link>
              <Link href="/plans/new"><span>Novo plano<small>Criar plano comercial e matriz de módulos</small></span><AdminIcon name="plus" /></Link>
            </div>
          </section>
        </div>
      </div>
    </AdminLayout>
  );
}
