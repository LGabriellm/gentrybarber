'use client';

import { useMemo, useState } from 'react';
import { formatDateTimeBr, getAuditActionMeta } from '../../components/audit-meta';

export interface AuditLogRow {
  id: string;
  tenantId: string | null;
  actorUserId: string | null;
  action: string;
  resource: string;
  resourceId: string | null;
  metadata: Record<string, unknown>;
  createdAt: string;
  tenant: { id: string; name: string; slug: string } | null;
  actor: { id: string; name: string; email: string } | null;
}

function escapeCsvCell(value: unknown): string {
  const str = String(value ?? '');
  // Neutralize spreadsheet formula injection (=, +, -, @, tab, CR)
  const safe = /^[=+\-@\t\r]/.test(str) ? `'${str}` : str;
  return `"${safe.replace(/"/g, '""')}"`;
}

function summarizeMetadata(metadata: Record<string, unknown>): string {
  const entries = Object.entries(metadata ?? {}).slice(0, 3);
  if (entries.length === 0) return 'Sem detalhes adicionais';
  return entries.map(([k, v]) => `${k}: ${typeof v === 'object' ? JSON.stringify(v) : String(v)}`).join(' · ');
}

export function EventsExplorer({ items }: { items: AuditLogRow[] }) {
  const [query, setQuery] = useState('');
  const [toneFilter, setToneFilter] = useState<'all' | 'rose' | 'amber' | 'emerald' | 'cyan' | 'slate'>('all');

  const filtered = useMemo(() => {
    const q = query.trim().toLowerCase();
    return items.filter(item => {
      const meta = getAuditActionMeta(item.action);
      if (toneFilter !== 'all' && meta.tone !== toneFilter) return false;
      if (!q) return true;
      return (
        meta.label.toLowerCase().includes(q)
        || item.action.toLowerCase().includes(q)
        || item.resource.toLowerCase().includes(q)
        || (item.tenant?.name ?? '').toLowerCase().includes(q)
        || (item.tenant?.slug ?? '').toLowerCase().includes(q)
        || (item.actor?.email ?? '').toLowerCase().includes(q)
        || JSON.stringify(item.metadata).toLowerCase().includes(q)
      );
    });
  }, [items, query, toneFilter]);

  function exportCsv() {
    const headers = ['Horário', 'Ação', 'Código', 'Recurso', 'Cliente', 'Responsável', 'Metadados'];
    const rows = filtered.map(item => [
      formatDateTimeBr(item.createdAt),
      getAuditActionMeta(item.action).label,
      item.action,
      `${item.resource}${item.resourceId ? ` (${item.resourceId})` : ''}`,
      item.tenant ? `${item.tenant.name} (@${item.tenant.slug})` : 'Global',
      item.actor?.email ?? 'Sistema',
      JSON.stringify(item.metadata ?? {}),
    ]);
    const csv = [headers, ...rows].map(row => row.map(escapeCsvCell).join(',')).join('\r\n');
    const blob = new Blob([`\uFEFF${csv}`], { type: 'text/csv;charset=utf-8;' });
    const url = URL.createObjectURL(blob);
    const link = document.createElement('a');
    link.href = url;
    link.download = `auditoria-gentryhub-${new Date().toISOString().slice(0, 10)}.csv`;
    link.click();
    URL.revokeObjectURL(url);
  }

  return (
    <section className="admin-panel">
      <div className="admin-filters">
        <label className="admin-filter-field">
          Buscar eventos
          <input
            type="search"
            value={query}
            onChange={e => setQuery(e.target.value)}
            placeholder="Ação, cliente, e-mail, recurso ou metadado…"
          />
        </label>
        <label className="admin-filter-field">
          Criticidade
          <select value={toneFilter} onChange={e => setToneFilter(e.target.value as typeof toneFilter)}>
            <option value="all">Todas ({items.length})</option>
            <option value="rose">Críticas / Kill Switch / Revogações</option>
            <option value="amber">Atenção / Overrides / Status</option>
            <option value="emerald">Criações / Publicações</option>
            <option value="cyan">Configurações & Planos</option>
          </select>
        </label>
        <button type="button" className="button secondary" disabled={filtered.length === 0} onClick={exportCsv}>
          Exportar CSV ({filtered.length})
        </button>
      </div>

      {filtered.length === 0 ? (
        <div className="admin-empty">
          <h2>Nenhum evento encontrado</h2>
          <p>Ajuste os filtros acima para inspecionar a trilha de auditoria.</p>
        </div>
      ) : (
        <table className="admin-table">
          <thead>
            <tr>
              <th>Ação</th>
              <th>Escopo / Cliente</th>
              <th>Responsável</th>
              <th>Detalhes</th>
              <th>Horário</th>
            </tr>
          </thead>
          <tbody>
            {filtered.map(log => {
              const meta = getAuditActionMeta(log.action);
              return (
                <tr key={log.id}>
                  <td data-label="Ação">
                    <div className="admin-audit-main">
                      <span className={`admin-audit-dot ${meta.tone}`} aria-hidden="true" />
                      <div>
                        <strong>{meta.label}</strong>
                        <small className="admin-mono">{log.action}</small>
                      </div>
                    </div>
                  </td>
                  <td data-label="Cliente">
                    <strong>{log.tenant ? log.tenant.name : 'Global GentryHub'}</strong>
                    <small className="admin-mono">{log.tenant ? `@${log.tenant.slug}` : log.resource}</small>
                  </td>
                  <td data-label="Responsável">
                    <strong>{log.actor?.name ?? 'Sistema'}</strong>
                    <small>{log.actor?.email ?? '—'}</small>
                  </td>
                  <td data-label="Detalhes">
                    {log.metadata && Object.keys(log.metadata).length > 0 ? (
                      <details>
                        <summary style={{ cursor: 'pointer', fontSize: 11 }}>{summarizeMetadata(log.metadata)}</summary>
                        <pre className="admin-code-block" style={{ marginTop: 8, padding: 10, fontSize: 10.5 }}>
                          {JSON.stringify(log.metadata, null, 2)}
                        </pre>
                      </details>
                    ) : (
                      <small>—</small>
                    )}
                  </td>
                  <td data-label="Horário">
                    <time className="admin-mono">{formatDateTimeBr(log.createdAt)}</time>
                  </td>
                </tr>
              );
            })}
          </tbody>
        </table>
      )}
    </section>
  );
}
