import Link from 'next/link';
import { apiGet } from '@platform/web-kit/server';
import { AdminLayout } from '../../components/admin-layout';
import { EventsExplorer, type AuditLogRow } from './explorer';

export const dynamic = 'force-dynamic';

interface AuditLogsPageResponse {
  items: AuditLogRow[];
  total: number;
  page: number;
  pageSize: number;
}

export default async function EventsPage({ searchParams }: { searchParams: Promise<{ page?: string; tenantId?: string }> }) {
  const params = await searchParams;
  const page = Math.max(1, Number.parseInt(params.page ?? '1', 10) || 1);
  const qs = new URLSearchParams({ page: String(page) });
  if (params.tenantId) qs.set('tenantId', params.tenantId);

  const data = await apiGet<AuditLogsPageResponse>(`/v1/admin/audit-logs?${qs.toString()}`);
  const totalPages = Math.max(1, Math.ceil(data.total / data.pageSize));

  return (
    <AdminLayout
      activeTab="events"
      title="Auditoria & Eventos"
      description="Trilha imutável de ações administrativas, acionamentos de Kill Switch, overrides de módulos, domínios e chaves SDK."
      action={<Link className="button secondary" href="/">Voltar à visão geral</Link>}
    >
      <EventsExplorer items={data.items} />
      {totalPages > 1 && (
        <div className="admin-panel" style={{ marginTop: 16 }}>
          <div className="admin-pagination">
            <span>Página {data.page} de {totalPages} · {data.total} registros</span>
            <nav aria-label="Paginação de auditoria">
              {data.page > 1 && <Link href={`/events?page=${data.page - 1}${params.tenantId ? `&tenantId=${encodeURIComponent(params.tenantId)}` : ''}`}>Anterior</Link>}
              {data.page < totalPages && <Link href={`/events?page=${data.page + 1}${params.tenantId ? `&tenantId=${encodeURIComponent(params.tenantId)}` : ''}`}>Próxima</Link>}
            </nav>
          </div>
        </div>
      )}
    </AdminLayout>
  );
}
