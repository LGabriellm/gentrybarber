'use client';

import { useRef, useState } from 'react';
import type { FormEvent } from 'react';
import {
  normalizePhoneToE164,
  normalizeWhatsAppDigits,
  type AppointmentStatusView,
  type CustomerDetailView,
  type CustomerListResponse,
  type CustomerListSummary,
  type CustomerView,
} from '@platform/types';
import { maskPhone, parsePhone } from '@platform/web-kit';
import { formatPrice } from '../lib/catalog-format';
import './catalog.css';

type WhatsAppFilter = 'all' | 'opted_in' | 'opted_out';
type CustomerSort = 'name' | 'recent' | 'updated';
type CustomerInput = {
  name: string;
  phone: string;
  email?: string | null;
  notes?: string | null;
  whatsappOptIn?: boolean;
  expectedVersion?: number;
};
type Feedback = {
  text: string;
  error: boolean;
  conflict?: boolean;
  signIn?: boolean;
  reauthorizeCustomer?: CustomerView;
} | null;

const failureMessages: Record<number, string> = {
  400: 'Revise os campos e tente novamente.',
  401: 'Sua sessão expirou. Entre novamente para continuar.',
  403: 'Seu acesso não permite realizar esta ação. Consulte o responsável pela barbearia.',
  404: 'O registro não está mais disponível nesta barbearia. Recarregue os dados.',
  409: 'Este registro foi alterado por outra pessoa ou o celular informado já pertence a outro cliente. Recarregue os dados antes de editar novamente; seu formulário será descartado.',
  429: 'Muitas tentativas em pouco tempo. Aguarde um momento antes de tentar novamente.',
};

const appointmentStatusLabels: Record<AppointmentStatusView, string> = {
  PENDING: 'Pendente',
  CONFIRMED: 'Confirmado',
  CHECKED_IN: 'Chegou',
  IN_PROGRESS: 'Em atendimento',
  COMPLETED: 'Concluído',
  CANCELED: 'Cancelado',
  NO_SHOW: 'Não compareceu',
};

const whatsappStatusLabels: Record<string, { label: string; active: boolean }> = {
  SENT: { label: 'WhatsApp enviado', active: true },
  PENDING: { label: 'WhatsApp na fila', active: true },
  PROCESSING: { label: 'Enviando WhatsApp', active: true },
  FAILED: { label: 'Falha no WhatsApp', active: false },
  UNKNOWN: { label: 'WhatsApp sem confirmação', active: false },
  SKIPPED: { label: 'WhatsApp não elegível', active: false },
};

const consentActionLabels: Record<string, string> = {
  'customer.whatsapp_opted_in': 'Autorização de WhatsApp registrada',
  'customer.whatsapp_opted_out': 'Autorização de WhatsApp revogada',
  'customer.created': 'Cadastro criado',
  'customer.updated': 'Cadastro atualizado',
};

function formatPhoneDisplay(phone: string): string {
  return maskPhone(phone) || phone;
}

function whatsappHref(phone: string): string | null {
  const digits = normalizeWhatsAppDigits(phone);
  return digits ? `https://wa.me/${digits}` : null;
}

function formatDateTime(value: string, timeZone?: string): string {
  return new Intl.DateTimeFormat('pt-BR', {
    dateStyle: 'short',
    timeStyle: 'short',
    ...(timeZone ? { timeZone } : {}),
  }).format(new Date(value));
}

function formatMonthYear(value: string): string {
  return new Intl.DateTimeFormat('pt-BR', { month: 'short', year: 'numeric' }).format(new Date(value));
}

function escapeCsvCell(value: unknown): string {
  const str = String(value ?? '');
  const safe = /^[=+\-@\t\r]/.test(str) ? `'${str}` : str;
  return `"${safe.replace(/"/g, '""')}"`;
}

function computeFallbackSummary(items: CustomerView[]): CustomerListSummary {
  const optedIn = items.filter(item => Boolean(item.whatsappOptInAt)).length;
  return { total: items.length, optedIn, optedOut: items.length - optedIn };
}

export function CustomerManager({
  slug,
  initialData,
  canUpdate,
}: {
  slug: string;
  initialData: { items: CustomerView[]; page?: number; hasMore?: boolean; summary?: CustomerListSummary };
  canUpdate: boolean;
}) {
  const [data, setData] = useState(initialData.items);
  const [summary, setSummary] = useState<CustomerListSummary>(
    initialData.summary ?? computeFallbackSummary(initialData.items),
  );
  const [search, setSearch] = useState('');
  const [query, setQuery] = useState('');
  const [whatsappFilter, setWhatsappFilter] = useState<WhatsAppFilter>('all');
  const [sort, setSort] = useState<CustomerSort>('name');
  const [page, setPage] = useState(initialData.page ?? 1);
  const [hasMore, setHasMore] = useState(initialData.hasMore ?? false);
  const [editing, setEditing] = useState<CustomerView | 'new' | null>(null);
  const [detail, setDetail] = useState<CustomerDetailView | null>(null);
  const [loadingDetailId, setLoadingDetailId] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);
  const [feedback, setFeedback] = useState<Feedback>(null);
  const feedbackRef = useRef<HTMLDivElement>(null);
  const editorRef = useRef<HTMLElement>(null);
  const detailRef = useRef<HTMLElement>(null);
  const apiPath = `/api/operations/${encodeURIComponent(slug)}/customers`;
  const items = data;
  const optedInRate = summary.total > 0 ? Math.round((summary.optedIn / summary.total) * 100) : 0;

  function announce(value: Feedback) {
    setFeedback(value);
    requestAnimationFrame(() => feedbackRef.current?.focus());
  }

  function openEditor(entry: CustomerView | 'new') {
    setEditing(entry);
    setFeedback(null);
    requestAnimationFrame(() => {
      editorRef.current?.scrollIntoView({ block: 'start', behavior: 'instant' });
      editorRef.current?.querySelector<HTMLInputElement>('input[name="name"]')?.focus();
    });
  }

  async function openDetail(customerId: string) {
    if (busy || loadingDetailId) return;
    setLoadingDetailId(customerId);
    setFeedback(null);
    try {
      const response = await fetch(`${apiPath}/${encodeURIComponent(customerId)}`, {
        cache: 'no-store',
        credentials: 'same-origin',
        signal: AbortSignal.timeout(20_000),
      });
      if (!response.ok) {
        announce({
          text: failureMessages[response.status] || 'Não foi possível carregar a ficha do cliente.',
          error: true,
          signIn: response.status === 401,
        });
        return;
      }
      const loaded = await response.json() as CustomerDetailView;
      setDetail(loaded);
      requestAnimationFrame(() => {
        detailRef.current?.scrollIntoView({ block: 'start', behavior: 'instant' });
        detailRef.current?.focus();
      });
    } catch {
      announce({ text: 'Não foi possível carregar a ficha do cliente. Tente novamente.', error: true });
    } finally {
      setLoadingDetailId(null);
    }
  }

  function applySavedCustomer(saved: CustomerView, previous?: CustomerView) {
    setData(previousList => {
      const filtered = previousList.filter(item => item.id !== saved.id);
      const matchesFilter =
        whatsappFilter === 'all'
        || (whatsappFilter === 'opted_in' && Boolean(saved.whatsappOptInAt))
        || (whatsappFilter === 'opted_out' && !saved.whatsappOptInAt);
      const next = matchesFilter ? [...filtered, saved] : filtered;
      if (sort === 'name') {
        return next.sort((a, b) => a.name.localeCompare(b.name, 'pt-BR'));
      }
      return next;
    });

    setSummary(prev => {
      if (!previous) {
        return {
          total: prev.total + 1,
          optedIn: prev.optedIn + (saved.whatsappOptInAt ? 1 : 0),
          optedOut: prev.optedOut + (saved.whatsappOptInAt ? 0 : 1),
        };
      }
      const wasOptedIn = Boolean(previous.whatsappOptInAt);
      const isOptedIn = Boolean(saved.whatsappOptInAt);
      if (wasOptedIn === isOptedIn) return prev;
      return {
        total: prev.total,
        optedIn: Math.max(0, prev.optedIn + (isOptedIn ? 1 : -1)),
        optedOut: Math.max(0, prev.optedOut + (isOptedIn ? -1 : 1)),
      };
    });

    if (detail?.id === saved.id) {
      setDetail(prev => (prev ? { ...prev, ...saved } : null));
    }
  }

  async function save(input: CustomerInput, entry?: CustomerView) {
    if (busy || feedback?.conflict) return;
    setBusy(true);
    setFeedback(null);
    try {
      const response = await fetch(`${apiPath}${entry ? '/' + encodeURIComponent(entry.id) : ''}`, {
        method: entry ? 'PATCH' : 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify(input),
        credentials: 'same-origin',
        cache: 'no-store',
        signal: AbortSignal.timeout(20_000),
      });
      if (!response.ok) {
        if (!entry && response.status === 409) {
          announce({
            text: 'Já existe um cliente cadastrado com este celular. Use a busca para localizar e editar o cadastro existente.',
            error: true,
          });
          return;
        }
        announce({
          text: failureMessages[response.status] || 'Não foi possível salvar. Tente novamente.',
          error: true,
          conflict: response.status === 409,
          signIn: response.status === 401,
        });
        return;
      }
      const saved = await response.json() as CustomerView;
      const phoneChangedRevoked = Boolean(entry && entry.phone !== saved.phone && !saved.whatsappOptInAt);
      applySavedCustomer(saved, entry);
      setEditing(null);
      if (phoneChangedRevoked) {
        announce({
          text: 'Cliente atualizado com sucesso. Como o celular mudou, a autorização de WhatsApp foi revogada por segurança — confirme abaixo caso o cliente já tenha autorizado o novo número.',
          error: false,
          reauthorizeCustomer: saved,
        });
      } else {
        announce({ text: `Cliente ${entry ? 'atualizado' : 'cadastrado'} com sucesso.`, error: false });
      }
    } catch {
      announce({
        text: 'Não foi possível confirmar o salvamento. Recarregue os dados antes de tentar novamente.',
        error: true,
        conflict: true,
      });
    } finally {
      setBusy(false);
    }
  }

  async function toggleConsent(entry: CustomerView) {
    if (!canUpdate || busy || feedback?.conflict) return;
    setBusy(true);
    setFeedback(null);
    const nextOptIn = !entry.whatsappOptInAt;
    try {
      const response = await fetch(`${apiPath}/${encodeURIComponent(entry.id)}`, {
        method: 'PATCH',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          name: entry.name,
          phone: entry.phone,
          email: entry.email,
          notes: entry.notes,
          expectedVersion: entry.version,
          whatsappOptIn: nextOptIn,
        }),
        credentials: 'same-origin',
        cache: 'no-store',
        signal: AbortSignal.timeout(20_000),
      });
      if (!response.ok) {
        announce({
          text: failureMessages[response.status] || 'Não foi possível atualizar a autorização do WhatsApp.',
          error: true,
          conflict: response.status === 409,
          signIn: response.status === 401,
        });
        return;
      }
      const saved = await response.json() as CustomerView;
      applySavedCustomer(saved, entry);
      announce({
        text: saved.whatsappOptInAt
          ? `Autorização de WhatsApp registrada para ${saved.name}. Confirmações e lembretes serão enviados nos próximos agendamentos.`
          : `Envios de WhatsApp revogados para ${saved.name}.`,
        error: false,
      });
      if (detail?.id === saved.id) {
        void openDetail(saved.id);
      }
    } catch {
      announce({
        text: 'Não foi possível confirmar a alteração de consentimento. Recarregue os dados antes de tentar novamente.',
        error: true,
        conflict: true,
      });
    } finally {
      setBusy(false);
    }
  }

  async function reload(
    nextPage = page,
    nextQuery = query,
    nextWhatsapp = whatsappFilter,
    nextSort = sort,
    silent = false,
  ) {
    if (busy) return;
    setBusy(true);
    try {
      const params = new URLSearchParams({
        q: nextQuery.trim(),
        page: String(nextPage),
        whatsapp: nextWhatsapp,
        sort: nextSort,
      });
      const response = await fetch(`${apiPath}?${params}`, {
        cache: 'no-store',
        credentials: 'same-origin',
        signal: AbortSignal.timeout(20_000),
      });
      if (!response.ok) {
        announce({
          text: failureMessages[response.status] || 'Não foi possível recarregar. Tente novamente.',
          error: true,
          conflict: feedback?.conflict,
          signIn: response.status === 401,
        });
        return;
      }
      const fresh = await response.json() as CustomerListResponse;
      setData(fresh.items);
      setSummary(fresh.summary ?? computeFallbackSummary(fresh.items));
      setPage(fresh.page);
      setHasMore(fresh.hasMore);
      setQuery(nextQuery.trim());
      setWhatsappFilter(nextWhatsapp);
      setSort(nextSort);
      setEditing(null);
      if (!silent) {
        announce({ text: 'Dados atualizados. Você pode abrir o registro para editar novamente.', error: false });
      }
    } catch {
      announce({
        text: 'Não foi possível recarregar os dados. Verifique sua conexão e tente novamente.',
        error: true,
        conflict: feedback?.conflict,
      });
    } finally {
      setBusy(false);
    }
  }

  function exportCsv() {
    const rows: unknown[][] = [
      ['Nome', 'Celular', 'E-mail', 'WhatsApp autorizado', 'Autorizado em', 'Atendimentos', 'Anotações'],
      ...items.map(item => [
        item.name,
        item.phone,
        item.email ?? '',
        item.whatsappOptInAt ? 'Sim' : 'Não',
        item.whatsappOptInAt ? formatDateTime(item.whatsappOptInAt) : '',
        item.appointmentCount ?? 0,
        item.notes ?? '',
      ]),
    ];
    const csv = rows.map(row => row.map(escapeCsvCell).join(',')).join('\r\n');
    const blob = new Blob([`\uFEFF${csv}`], { type: 'text/csv;charset=utf-8;' });
    const url = URL.createObjectURL(blob);
    const link = document.createElement('a');
    link.href = url;
    link.download = `clientes-${slug}-p${page}.csv`;
    link.click();
    setTimeout(() => URL.revokeObjectURL(url), 1000);
  }

  return (
    <div className="catalog-manager" aria-busy={busy || Boolean(loadingDetailId)}>
      <section className="customer-summary-grid" aria-label="Resumo da carteira de clientes">
        <button
          type="button"
          className={`customer-kpi-card ${whatsappFilter === 'all' ? 'active' : ''}`}
          disabled={busy}
          onClick={() => void reload(1, search, 'all', sort, true)}
        >
          <span className="customer-kpi-label">Total na carteira</span>
          <strong className="customer-kpi-value">{summary.total}</strong>
          <small className="customer-kpi-sub">Todos os clientes cadastrados</small>
        </button>
        <button
          type="button"
          className={`customer-kpi-card ${whatsappFilter === 'opted_in' ? 'active' : ''}`}
          disabled={busy}
          onClick={() => void reload(1, search, 'opted_in', sort, true)}
        >
          <span className="customer-kpi-label">WhatsApp autorizado</span>
          <strong className="customer-kpi-value">{summary.optedIn}</strong>
          <small className="customer-kpi-sub">{optedInRate}% aptos a receber confirmações</small>
        </button>
        <button
          type="button"
          className={`customer-kpi-card ${whatsappFilter === 'opted_out' ? 'active' : ''}`}
          disabled={busy}
          onClick={() => void reload(1, search, 'opted_out', sort, true)}
        >
          <span className="customer-kpi-label">Sem autorização WhatsApp</span>
          <strong className="customer-kpi-value">{summary.optedOut}</strong>
          <small className="customer-kpi-sub">Clique para localizar e autorizar</small>
        </button>
      </section>

      <div className="catalog-toolbar">
        <form
          onSubmit={event => {
            event.preventDefault();
            void reload(1, search, whatsappFilter, sort);
          }}
          className="catalog-actions"
        >
          <label className="catalog-filter" style={{ minWidth: 260 }}>
            Buscar cliente
            <input
              type="search"
              value={search}
              maxLength={80}
              onChange={e => setSearch(e.target.value)}
              placeholder="Nome, celular (com ou sem máscara) ou e-mail"
              disabled={busy}
            />
          </label>
          <label className="catalog-filter" style={{ minWidth: 180 }}>
            Status WhatsApp
            <select
              value={whatsappFilter}
              disabled={busy}
              onChange={e => void reload(1, search, e.target.value as WhatsAppFilter, sort, true)}
            >
              <option value="all">Todos os clientes</option>
              <option value="opted_in">WhatsApp autorizado</option>
              <option value="opted_out">Sem autorização</option>
            </select>
          </label>
          <label className="catalog-filter" style={{ minWidth: 170 }}>
            Ordenar por
            <select
              value={sort}
              disabled={busy}
              onChange={e => void reload(1, search, whatsappFilter, e.target.value as CustomerSort, true)}
            >
              <option value="name">Nome (A–Z)</option>
              <option value="recent">Mais recentes</option>
              <option value="updated">Atualizados recentemente</option>
            </select>
          </label>
          <button className="button secondary" disabled={busy}>Buscar</button>
        </form>
        <div className="catalog-actions">
          {items.length > 0 && (
            <button type="button" className="button secondary" disabled={busy} onClick={exportCsv}>
              Exportar CSV
            </button>
          )}
          <button
            type="button"
            className="button secondary"
            disabled={busy}
            onClick={() => void reload(page, query, whatsappFilter, sort)}
          >
            {busy ? 'Aguarde…' : 'Recarregar'}
          </button>
          {canUpdate && (
            <button
              type="button"
              className="button"
              disabled={busy || !!feedback?.conflict}
              onClick={() => openEditor('new')}
            >
              Novo Cliente
            </button>
          )}
        </div>
      </div>

      {feedback && (
        <div
          ref={feedbackRef}
          tabIndex={-1}
          className={`catalog-feedback ${feedback.error ? 'catalog-feedback-error' : ''}`}
          role={feedback.error ? 'alert' : 'status'}
        >
          <p>{feedback.text}</p>
          {feedback.signIn && <a href="/login">Entrar novamente</a>}
          {feedback.reauthorizeCustomer && canUpdate && (
            <button
              className="button secondary"
              type="button"
              disabled={busy}
              onClick={() => void toggleConsent(feedback.reauthorizeCustomer!)}
            >
              Autorizar WhatsApp para {formatPhoneDisplay(feedback.reauthorizeCustomer.phone)}
            </button>
          )}
          {feedback.conflict && (
            <button
              className="button secondary"
              type="button"
              disabled={busy}
              onClick={() => void reload(page, query, whatsappFilter, sort)}
            >
              Recarregar e descartar formulário
            </button>
          )}
        </div>
      )}

      {detail && (
        <section ref={detailRef} tabIndex={-1} className="panel catalog-editor customer-detail" aria-label={`Ficha de ${detail.name}`}>
          <div className="section-heading">
            <div>
              <span className="eyebrow">Ficha do cliente</span>
              <h2>{detail.name}</h2>
            </div>
            <div className="catalog-actions">
              {canUpdate && (
                <button
                  type="button"
                  className="button secondary"
                  disabled={busy || !!feedback?.conflict}
                  onClick={() => void toggleConsent(detail)}
                >
                  {detail.whatsappOptInAt ? 'Revogar WhatsApp' : 'Autorizar WhatsApp'}
                </button>
              )}
              {canUpdate && (
                <button
                  type="button"
                  className="button secondary"
                  disabled={busy || !!feedback?.conflict}
                  onClick={() => openEditor(detail)}
                >
                  Editar dados
                </button>
              )}
              <button type="button" className="button secondary" disabled={busy} onClick={() => setDetail(null)}>
                Fechar ficha
              </button>
            </div>
          </div>

          <div className="customer-detail-meta">
            <span><strong>Celular:</strong> {formatPhoneDisplay(detail.phone)}</span>
            {whatsappHref(detail.phone) && (
              <a href={whatsappHref(detail.phone)!} target="_blank" rel="noopener noreferrer">
                Abrir WhatsApp ↗
              </a>
            )}
            {detail.email && <span><strong>E-mail:</strong> {detail.email}</span>}
            <span className={`catalog-badge ${detail.whatsappOptInAt ? 'active' : 'inactive'}`}>
              {detail.whatsappOptInAt
                ? `WhatsApp autorizado em ${formatDateTime(detail.whatsappOptInAt)}`
                : 'WhatsApp sem autorização'}
            </span>
          </div>

          {detail.notes && (
            <p className="catalog-description" style={{ marginTop: 12 }}>
              <strong>Anotações internas:</strong> {detail.notes}
            </p>
          )}

          <div className="customer-stats-grid" aria-label="Indicadores do cliente">
            <div className="customer-stat-box">
              <span>Concluídos / Total</span>
              <strong>{detail.stats.completedAppointments} / {detail.stats.totalAppointments}</strong>
              <small>
                {detail.stats.lastVisitAt
                  ? `Última visita: ${formatDateTime(detail.stats.lastVisitAt)}`
                  : 'Nenhuma visita concluída'}
              </small>
            </div>
            <div className="customer-stat-box">
              <span>Próximos horários</span>
              <strong>{detail.stats.upcomingAppointments}</strong>
              <small>
                {detail.stats.nextAppointmentAt
                  ? `Próximo: ${formatDateTime(detail.stats.nextAppointmentAt)}`
                  : 'Sem horário futuro'}
              </small>
            </div>
            <div className="customer-stat-box">
              <span>Total investido</span>
              <strong>{formatPrice(detail.stats.totalSpentCents)}</strong>
              <small>Soma dos atendimentos concluídos</small>
            </div>
            <div className="customer-stat-box">
              <span>Cancelamentos / Faltas</span>
              <strong>{detail.stats.canceledAppointments} / {detail.stats.noShowAppointments}</strong>
              <small>Cliente desde {formatMonthYear(detail.createdAt)}</small>
            </div>
          </div>

          <div className="customer-detail-columns">
            <div>
              <h3>Histórico de atendimentos ({detail.appointments.length})</h3>
              {detail.appointments.length === 0 ? (
                <p className="catalog-description">Nenhum atendimento registrado para este cliente.</p>
              ) : (
                <div className="customer-history-list">
                  {detail.appointments.map(apt => {
                    const waBadge = apt.whatsappStatus ? whatsappStatusLabels[apt.whatsappStatus] : null;
                    return (
                      <article className="customer-history-item" key={apt.id}>
                        <div className="customer-history-head">
                          <strong>{formatDateTime(apt.startsAt, apt.timezone)}</strong>
                          <span className="catalog-badge active">
                            {appointmentStatusLabels[apt.status] ?? apt.status}
                          </span>
                        </div>
                        <p className="catalog-card-detail">
                          {apt.services.map(s => s.name).join(', ') || 'Serviço'} · {apt.professionalName} · {apt.locationName}
                        </p>
                        <div className="customer-history-foot">
                          <strong>{formatPrice(apt.totalCents)}</strong>
                          <span className={`catalog-badge ${waBadge?.active ? 'active' : 'inactive'}`}>
                            {waBadge ? waBadge.label : 'Sem disparo WhatsApp'}
                          </span>
                        </div>
                      </article>
                    );
                  })}
                </div>
              )}
            </div>

            <div>
              <h3>Histórico de consentimento (LGPD)</h3>
              {detail.consentHistory.length === 0 ? (
                <p className="catalog-description">Nenhum evento de auditoria registrado.</p>
              ) : (
                <ul className="customer-consent-log">
                  {detail.consentHistory.map(ev => (
                    <li key={ev.id}>
                      <strong>{consentActionLabels[ev.action] ?? ev.action}</strong>
                      <small>
                        {formatDateTime(ev.createdAt)} · {ev.source === 'public_otp' ? 'Validação via WhatsApp (site)' : 'Equipe da barbearia'}
                      </small>
                    </li>
                  ))}
                </ul>
              )}
            </div>
          </div>
        </section>
      )}

      {editing && (
        <section ref={editorRef} className="panel catalog-editor" aria-label={editing === 'new' ? 'Novo Cliente' : 'Editar Cliente'}>
          <div className="section-heading">
            <h2>{editing === 'new' ? 'Novo Cliente' : 'Editar Cliente'}</h2>
            <button type="button" className="button secondary" disabled={busy} onClick={() => setEditing(null)}>
              Cancelar
            </button>
          </div>
          <CustomerEditor
            key={editing === 'new' ? 'new-customer' : `${editing.id}-${editing.version}`}
            entry={editing === 'new' ? undefined : editing}
            disabled={busy || !!feedback?.conflict}
            onInvalid={text => announce({ text, error: true })}
            onSave={save}
          />
        </section>
      )}

      <section className="catalog-list" aria-label="Lista de clientes">
        <div className="catalog-list-heading">
          <h2>Carteira de Clientes</h2>
          <span>
            {items.length} {items.length === 1 ? 'cliente nesta página' : 'clientes nesta página'}
            {whatsappFilter !== 'all' && ` · filtro: ${whatsappFilter === 'opted_in' ? 'WhatsApp autorizado' : 'Sem autorização'}`}
          </span>
        </div>
        {items.length === 0 ? (
          <div className="panel catalog-empty">
            <h3>Nenhum cliente encontrado.</h3>
            <p>
              {query || whatsappFilter !== 'all'
                ? 'Tente buscar com outros termos ou limpe os filtros aplicados.'
                : canUpdate
                  ? 'Use “Novo Cliente” para cadastrar manualmente, ou aguarde novos agendamentos.'
                  : 'Os agendamentos futuros aparecerão aqui.'}
            </p>
            {(query || whatsappFilter !== 'all') && (
              <button
                type="button"
                className="button secondary"
                disabled={busy}
                onClick={() => {
                  setSearch('');
                  void reload(1, '', 'all', sort, true);
                }}
              >
                Limpar filtros
              </button>
            )}
          </div>
        ) : (
          <div className="catalog-cards">
            {items.map(item => {
              const waUrl = whatsappHref(item.phone);
              const count = item.appointmentCount ?? 0;
              return (
                <article className="card catalog-card" key={item.id}>
                  <div className="catalog-card-top">
                    <span className="eyebrow">{formatPhoneDisplay(item.phone)}</span>
                    <span className={`catalog-badge ${item.whatsappOptInAt ? 'active' : 'inactive'}`}>
                      {item.whatsappOptInAt ? 'WhatsApp autorizado' : 'Sem autorização'}
                    </span>
                  </div>
                  <h3>{item.name}</h3>
                  <p className="catalog-card-detail">
                    {count} {count === 1 ? 'atendimento' : 'atendimentos'}
                    {item.createdAt ? ` · desde ${formatMonthYear(item.createdAt)}` : ''}
                    {waUrl && (
                      <>
                        {' · '}
                        <a href={waUrl} target="_blank" rel="noopener noreferrer">
                          WhatsApp ↗
                        </a>
                      </>
                    )}
                  </p>
                  {item.email && <p className="catalog-card-detail">{item.email}</p>}
                  <p className="catalog-card-detail">
                    {item.whatsappOptInAt
                      ? `WhatsApp autorizado (confirmação e lembrete)`
                      : 'WhatsApp sem autorização registrada'}
                  </p>
                  {item.notes ? (
                    <p className="catalog-description">
                      <strong>Anotações:</strong> {item.notes}
                    </p>
                  ) : (
                    <p className="catalog-description" style={{ color: 'var(--color-muted)' }}>
                      Sem anotações.
                    </p>
                  )}

                  <div className="catalog-card-actions">
                    <button
                      type="button"
                      className="button secondary"
                      disabled={busy || loadingDetailId === item.id}
                      onClick={() => void openDetail(item.id)}
                    >
                      {loadingDetailId === item.id ? 'Carregando…' : 'Ver ficha'}
                    </button>
                    {canUpdate && (
                      <button
                        type="button"
                        className="button secondary"
                        disabled={busy || !!feedback?.conflict}
                        onClick={() => void toggleConsent(item)}
                      >
                        {item.whatsappOptInAt ? 'Revogar WhatsApp' : 'Autorizar WhatsApp'}
                      </button>
                    )}
                    {canUpdate && (
                      <button
                        type="button"
                        className="button secondary"
                        aria-label={`Editar ${item.name}`}
                        disabled={busy || !!feedback?.conflict}
                        onClick={() => openEditor(item)}
                      >
                        Editar
                      </button>
                    )}
                  </div>
                </article>
              );
            })}
          </div>
        )}
        <nav className="catalog-actions" aria-label="Páginas de clientes">
          <button
            type="button"
            className="button secondary"
            disabled={busy || page === 1}
            onClick={() => void reload(page - 1, query, whatsappFilter, sort)}
          >
            Anterior
          </button>
          <span>Página {page}</span>
          <button
            type="button"
            className="button secondary"
            disabled={busy || !hasMore}
            onClick={() => void reload(page + 1, query, whatsappFilter, sort)}
          >
            Próxima
          </button>
        </nav>
      </section>
    </div>
  );
}

function CustomerEditor({
  entry,
  disabled,
  onInvalid,
  onSave,
}: {
  entry?: CustomerView;
  disabled: boolean;
  onInvalid: (message: string) => void;
  onSave: (input: CustomerInput, entry?: CustomerView) => Promise<void>;
}) {
  const [phoneInput, setPhoneInput] = useState(entry?.phone ? formatPhoneDisplay(entry.phone) : '');
  const [whatsappOptIn, setWhatsappOptIn] = useState(Boolean(entry?.whatsappOptInAt));

  const normalizedPhone = normalizePhoneToE164(parsePhone(phoneInput));
  const phoneChanged = Boolean(entry && normalizedPhone && normalizedPhone !== entry.phone);

  function handlePhoneChange(rawValue: string) {
    const masked = maskPhone(rawValue);
    setPhoneInput(masked);
    if (entry) {
      const nextNormalized = normalizePhoneToE164(parsePhone(masked));
      if (nextNormalized && nextNormalized !== entry.phone) {
        setWhatsappOptIn(false);
      }
    }
  }

  async function submit(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    if (disabled) return;
    const form = new FormData(event.currentTarget);
    const name = String(form.get('name') || '').trim();
    const phone = normalizePhoneToE164(parsePhone(phoneInput));
    const email = String(form.get('email') || '').trim();
    const notes = String(form.get('notes') || '').trim();

    if (!name || name.length > 120) {
      onInvalid('Informe um nome com até 120 caracteres.');
      return;
    }
    if (!phone) {
      onInvalid('Informe um celular válido com DDD ou use + e o código do país para números internacionais.');
      return;
    }

    await onSave(
      {
        name,
        phone,
        email: email || null,
        notes: notes || null,
        whatsappOptIn: phoneChanged ? false : whatsappOptIn,
        expectedVersion: entry?.version,
      },
      entry,
    );
  }

  return (
    <form className="catalog-form" onSubmit={submit}>
      <fieldset disabled={disabled} className="catalog-fields">
        <div className="catalog-form-grid">
          <label className="catalog-field">
            Nome do cliente
            <input name="name" defaultValue={entry?.name || ''} required maxLength={120} autoComplete="off" />
          </label>
          <label className="catalog-field">
            Celular
            <input
              aria-label="Celular"
              name="phone"
              type="tel"
              value={phoneInput}
              onChange={e => handlePhoneChange(e.target.value)}
              required
              maxLength={30}
              autoComplete="tel"
              placeholder="Ex: (11) 99999-9999"
            />
            <small>Informe o DDD. Para outro país, comece com + e o código do país.</small>
          </label>
          <label className="catalog-field">
            E-mail (opcional)
            <input name="email" type="email" defaultValue={entry?.email || ''} maxLength={254} autoComplete="off" />
          </label>
        </div>
        <label className="catalog-field">
          Anotações internas
          <textarea
            name="notes"
            rows={4}
            maxLength={2000}
            defaultValue={entry?.notes || ''}
            placeholder="Ex: Cliente VIP, prefere corte com tesoura..."
          />
          <small>Visível apenas para a equipe da barbearia.</small>
        </label>
        <label className="catalog-checkbox">
          <input
            type="checkbox"
            name="whatsappOptIn"
            checked={phoneChanged ? false : whatsappOptIn}
            disabled={phoneChanged}
            onChange={e => setWhatsappOptIn(e.target.checked)}
          />
          <span>
            O cliente autorizou receber confirmações e lembretes de agendamento por WhatsApp neste celular.
            {phoneChanged && (
              <small style={{ display: 'block', marginTop: 4, color: '#8f2d1f' }}>
                Ao alterar o celular, a autorização anterior é revogada por segurança. Salve o novo número e confirme a autorização de WhatsApp em seguida.
              </small>
            )}
          </span>
        </label>
        <button className="button" type="submit">
          {disabled ? 'Aguarde…' : 'Salvar Cliente'}
        </button>
      </fieldset>
    </form>
  );
}
