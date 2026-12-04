'use client';

import { formatPrice } from '../lib/catalog-format';
import type { FinanceSummaryView } from '@platform/types';
import './finance.css';

function escapeCsvCell(value: unknown): string {
  const str = String(value ?? '');
  const safe = /^[=+\-@\t\r]/.test(str) ? `'${str}` : str;
  return `"${safe.replace(/"/g, '""')}"`;
}

export function FinanceManager({
  summary,
  timezone,
  monthLabel,
  monthKey,
  tenantName,
}: {
  summary: FinanceSummaryView;
  timezone: string;
  monthLabel?: string;
  monthKey?: string;
  tenantName?: string;
}) {
  const avgTicketCents = summary.monthAppointments > 0
    ? Math.round(summary.monthTotalCents / summary.monthAppointments)
    : 0;

  function exportCsv() {
    const rows: unknown[][] = [
      ['Resumo Financeiro', tenantName || 'Barbearia', monthLabel || monthKey || 'Mês atual'],
      ['Faturamento Hoje (R$)', (summary.todayTotalCents / 100).toFixed(2), `${summary.todayAppointments} atendimento(s)`],
      ['Faturamento do Mês (R$)', (summary.monthTotalCents / 100).toFixed(2), `${summary.monthAppointments} atendimento(s)`],
      ['Ticket Médio do Mês (R$)', (avgTicketCents / 100).toFixed(2), ''],
      [],
      ['Profissional', 'Faturamento no Mês (R$)', 'Participação (%)'],
      ...summary.professionalsRevenue.map(prof => [
        prof.name,
        (prof.totalCents / 100).toFixed(2),
        summary.monthTotalCents > 0 ? `${Math.round((prof.totalCents / summary.monthTotalCents) * 100)}%` : '0%',
      ]),
      [],
      ['Serviço', 'Quantidade', 'Faturamento (R$)'],
      ...summary.topServices.map(service => [
        service.name,
        service.count,
        (service.totalCents / 100).toFixed(2),
      ]),
    ];
    const csv = rows.map(row => row.map(escapeCsvCell).join(',')).join('\r\n');
    const blob = new Blob([`\uFEFF${csv}`], { type: 'text/csv;charset=utf-8;' });
    const url = URL.createObjectURL(blob);
    const link = document.createElement('a');
    link.href = url;
    link.download = `financeiro-${monthKey || new Date().toISOString().slice(0, 7)}.csv`;
    link.click();
    setTimeout(() => URL.revokeObjectURL(url), 1000);
  }

  return (
    <div className="finance-dashboard">
      <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', flexWrap: 'wrap', gap: 12 }}>
        <strong style={{ fontSize: '0.95rem', color: 'var(--dash-ink, #1b1915)', textTransform: 'capitalize' }}>
          Período: {monthLabel || 'Mês atual'}
        </strong>
        <button type="button" className="button secondary" onClick={exportCsv}>
          Exportar CSV do período
        </button>
      </div>

      <div className="finance-summary-cards">
        <div className="finance-card">
          <span className="finance-card-title">Faturamento Hoje</span>
          <p className="finance-card-value">{formatPrice(summary.todayTotalCents)}</p>
          <span className="finance-card-sub">{summary.todayAppointments} {summary.todayAppointments === 1 ? 'atendimento' : 'atendimentos'} concluídos</span>
        </div>
        <div className="finance-card">
          <span className="finance-card-title">Faturamento do Período</span>
          <p className="finance-card-value">{formatPrice(summary.monthTotalCents)}</p>
          <span className="finance-card-sub">{summary.monthAppointments} {summary.monthAppointments === 1 ? 'atendimento' : 'atendimentos'} no período</span>
        </div>
        <div className="finance-card">
          <span className="finance-card-title">Ticket Médio</span>
          <p className="finance-card-value">{formatPrice(avgTicketCents)}</p>
          <span className="finance-card-sub">Valor médio por atendimento concluído</span>
        </div>
      </div>

      <div className="finance-details">
        <section className="finance-panel">
          <h2>Faturamento por Profissional</h2>
          {summary.professionalsRevenue.length > 0 ? (
            <ul className="finance-list">
              {summary.professionalsRevenue.map(prof => {
                const share = summary.monthTotalCents > 0
                  ? Math.round((prof.totalCents / summary.monthTotalCents) * 100)
                  : 0;
                return (
                  <li key={prof.id} style={{ display: 'grid', gap: 6 }}>
                    <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', gap: 12 }}>
                      <span className="finance-item-name">{prof.name}</span>
                      <span className="finance-item-value">{formatPrice(prof.totalCents)} <small style={{ fontWeight: 400, opacity: 0.75 }}>({share}%)</small></span>
                    </div>
                    <div
                      role="meter"
                      aria-label={`Participação de ${prof.name}`}
                      aria-valuenow={share}
                      aria-valuemin={0}
                      aria-valuemax={100}
                      style={{ height: 6, borderRadius: 999, background: 'var(--dash-bg-deep, #ede7d9)', overflow: 'hidden' }}
                    >
                      <span style={{ display: 'block', height: '100%', width: `${share}%`, background: 'linear-gradient(90deg, #8f6b21 0%, #c9a452 100%)' }} />
                    </div>
                  </li>
                );
              })}
            </ul>
          ) : (
            <p className="catalog-empty" style={{ margin: 0, padding: '20px 0', border: 'none' }}>Nenhum atendimento concluído neste mês.</p>
          )}
        </section>

        <section className="finance-panel">
          <h2>Serviços Mais Realizados</h2>
          {summary.topServices.length > 0 ? (
            <ul className="finance-list">
              {summary.topServices.map(service => (
                <li key={service.id}>
                  <div>
                    <span className="finance-item-name">{service.name}</span>
                    <span className="finance-item-meta">{service.count} {service.count === 1 ? 'vez' : 'vezes'}</span>
                  </div>
                  <span className="finance-item-value">{formatPrice(service.totalCents)}</span>
                </li>
              ))}
            </ul>
          ) : (
            <p className="catalog-empty" style={{ margin: 0, padding: '20px 0', border: 'none' }}>Nenhum serviço realizado neste mês.</p>
          )}
        </section>
      </div>
      <p className="notice" style={{ marginTop: '0' }}>
        * O faturamento considera apenas atendimentos com o status <strong>Concluído</strong> de acordo com a data de início registrada na agenda local ({timezone}).
      </p>
    </div>
  );
}
