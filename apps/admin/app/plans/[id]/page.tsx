import Link from 'next/link';
import { apiGet } from '@platform/web-kit/server';
import { AdminLayout } from '../../../components/admin-layout';
import { EditPlanForm, type PlanFeatureItem } from './form';
import { money, type AdminPlan } from '../../../components/admin-data';

export const dynamic = 'force-dynamic';
export default async function EditPlanPage({ params }: { params: Promise<{ id: string }> }) {
  const { id } = await params;
  const plans = await apiGet<AdminPlan[]>('/v1/admin/plans');
  const plan = plans.find(p => p.id === id);
  if (!plan) {
    return <AdminLayout activeTab="plans" title="Plano não encontrado" description="O plano solicitado não existe ou foi removido.">
      <section className="admin-panel admin-empty"><h2>Plano não encontrado</h2><p>Volte à lista de planos para continuar.</p><Link href="/plans" className="button">Ver planos</Link></section>
    </AdminLayout>;
  }
  const featureMatrix = await apiGet<{ features: PlanFeatureItem[] }>(`/v1/admin/plans/${encodeURIComponent(id)}/features`);
  return <AdminLayout activeTab="plans" title={plan.name} description="Edite preços, disponibilidade e a matriz de recursos do Feature Engine." action={<Link href="/plans" className="button secondary">Voltar aos planos</Link>}>
    <div className="admin-detail-summary">
      <span className={`admin-status ${plan.active ? '' : 'admin-status-muted'}`}>{plan.active ? 'Ativo' : 'Inativo'}</span>
      <span>{money(plan.monthlyPriceCents)}/mês</span>
      <span>{featureMatrix.features.filter(f => f.enabled).length} módulos liberados</span>
      <span>Chave: {plan.key}</span>
    </div>
    <EditPlanForm plan={plan} initialFeatures={featureMatrix.features} />
  </AdminLayout>;
}
