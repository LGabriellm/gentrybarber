import { apiGet } from '@platform/web-kit/server';
import { AdminLayout } from '../../components/admin-layout';
import { InfraControlPlane, type InfraOverviewData } from './control-plane';

export const dynamic = 'force-dynamic';

export default async function InfrastructurePage() {
  const overview = await apiGet<InfraOverviewData>('/v1/admin/infra/overview');
  return (
    <AdminLayout
      activeTab="infrastructure"
      title="Infraestrutura (Vercel & Hostinger VPS)"
      description="Acompanhe em um único painel os frontends na Vercel, os containers Docker da VPS, saúde do Core, backups e ações auditadas."
    >
      <InfraControlPlane initial={overview} />
    </AdminLayout>
  );
}
