'use client';

import { useState, type FormEvent } from 'react';
import { useRouter } from 'next/navigation';
import { featureLabels } from '@platform/web-kit';
import {
  addTenantDomainAction,
  deleteTenantDomainAction,
  removeTenantFeatureOverrideAction,
  setTenantFeatureOverrideAction,
  setTenantStatusAction,
  updateTenantDomainAction,
} from './actions';
import { syncTenantVercelDomainAction } from '../../infrastructure/actions';

export interface TenantFeatureRow {
  key: string;
  planEnabled: boolean;
  planLimit: number | null;
  override: {
    enabled: boolean;
    limit: number | null;
    reason: string;
    expiresAt: string | null;
    active: boolean;
  } | null;
  effectiveEnabled: boolean;
  effectiveLimit: number | null;
}

export interface TenantDomainRow {
  id: string;
  hostname: string;
  status: 'PENDING' | 'WAITING_DNS' | 'VERIFYING' | 'ACTIVE' | 'FAILED' | 'SUSPENDED';
  isPrimary: boolean;
  lastError: string | null;
  verifiedAt: string | null;
  verifications: { id: string; recordType: string; recordName: string; recordValue: string; verifiedAt: string | null }[];
}

export function KillSwitchBar({
  tenantId,
  tenantName,
  status,
}: {
  tenantId: string;
  tenantName: string;
  status: string;
}) {
  const router = useRouter();
  const [busy, setBusy] = useState(false);
  const [confirmSuspend, setConfirmSuspend] = useState(false);
  const [reason, setReason] = useState('');
  const [feedback, setFeedback] = useState<{ ok: boolean; text: string } | null>(null);

  const isSuspended = status === 'SUSPENDED';
  const isActive = status === 'ACTIVE';

  async function changeStatus(nextStatus: 'ACTIVE' | 'SUSPENDED') {
    setBusy(true);
    setFeedback(null);
    try {
      const result = await setTenantStatusAction(
        tenantId,
        nextStatus,
        nextStatus === 'SUSPENDED'
          ? (reason.trim() || `Kill Switch manual via Central Master (${tenantName})`)
          : `Reativação via Central Master (${tenantName})`,
      );
      if (result.error) {
        setFeedback({ ok: false, text: result.error });
      } else {
        setFeedback({
          ok: true,
          text: nextStatus === 'SUSPENDED'
            ? 'Kill Switch acionado: acesso operacional, painel e SDK bloqueados imediatamente.'
            : 'Ambiente reativado com sucesso.',
        });
        setConfirmSuspend(false);
        setReason('');
        router.refresh();
      }
    } finally {
      setBusy(false);
    }
  }

  return (
    <section className={`admin-kill-switch-bar ${isSuspended ? 'is-suspended' : ''}`} aria-label="Kill Switch operacional">
      <div className="admin-kill-switch-info">
        <strong>
          Kill Switch operacional · {isActive ? 'Ambiente liberado' : isSuspended ? 'Acesso suspenso' : `Status: ${status}`}
        </strong>
        <p>
          {isActive
            ? 'Suspender bloqueia imediatamente o painel, agendamentos públicos e consultas do @gentryhub/sdk preservando todos os dados.'
            : 'Reative para restaurar o acesso ao dashboard, site público e SDK instantaneamente.'}
        </p>
        {feedback && (
          <p role="status" style={{ marginTop: 6, fontWeight: 600, color: feedback.ok ? '#2e5932' : '#8f2d1f' }}>
            {feedback.text}
          </p>
        )}
      </div>

      <div className="admin-kill-switch">
        {!isActive ? (
          <button type="button" className="button" disabled={busy} onClick={() => void changeStatus('ACTIVE')}>
            {busy ? 'Reativando…' : 'Reativar acesso agora'}
          </button>
        ) : confirmSuspend ? (
          <>
            <input
              type="text"
              value={reason}
              onChange={e => setReason(e.target.value)}
              placeholder="Motivo (ex: fatura em atraso)"
              style={{ width: 220, height: 40 }}
              disabled={busy}
            />
            <button type="button" className="button danger" disabled={busy} onClick={() => void changeStatus('SUSPENDED')}>
              {busy ? 'Suspendendo…' : 'Confirmar Kill Switch'}
            </button>
            <button type="button" className="button secondary" disabled={busy} onClick={() => setConfirmSuspend(false)}>
              Cancelar
            </button>
          </>
        ) : (
          <button type="button" className="button danger" disabled={busy} onClick={() => setConfirmSuspend(true)}>
            Acionar Kill Switch (Suspender)
          </button>
        )}
      </div>
    </section>
  );
}

export function TenantFeatureOverridesPanel({
  tenantId,
  planName,
  features,
}: {
  tenantId: string;
  planName: string;
  features: TenantFeatureRow[];
}) {
  const router = useRouter();
  const [editingKey, setEditingKey] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [success, setSuccess] = useState<string | null>(null);

  async function applyOverride(event: FormEvent<HTMLFormElement>, row: TenantFeatureRow) {
    event.preventDefault();
    if (busy) return;
    const form = new FormData(event.currentTarget);
    const enabled = form.get('enabled') === 'true';
    const reason = String(form.get('reason') ?? '').trim();
    const limitRaw = String(form.get('limit') ?? '').trim();
    const limit = limitRaw ? Number.parseInt(limitRaw, 10) : null;

    setBusy(true);
    setError(null);
    setSuccess(null);
    try {
      const result = await setTenantFeatureOverrideAction(tenantId, row.key, {
        enabled,
        reason,
        limit: limit && Number.isFinite(limit) ? limit : null,
      });
      if (result.error) setError(result.error);
      else {
        setSuccess(`Override aplicado ao módulo ${featureLabels[row.key] ?? row.key}.`);
        setEditingKey(null);
        router.refresh();
      }
    } finally {
      setBusy(false);
    }
  }

  async function clearOverride(key: string) {
    setBusy(true);
    setError(null);
    setSuccess(null);
    try {
      const result = await removeTenantFeatureOverrideAction(tenantId, key);
      if (result.error) setError(result.error);
      else {
        setSuccess(`Override removido — módulo voltou ao padrão do plano ${planName}.`);
        router.refresh();
      }
    } finally {
      setBusy(false);
    }
  }

  return (
    <section id="modulos" className="admin-panel">
      <div className="admin-panel-heading">
        <div>
          <h2>Módulos & Feature Overrides</h2>
          <p>Entitlements efetivos resolvidos pelo Feature Engine para o plano <strong>{planName}</strong> e exceções individuais.</p>
        </div>
      </div>

      {error && <p className="admin-feedback" role="alert" style={{ marginTop: 16 }}>{error}</p>}
      {success && <p className="admin-save-success" role="status" style={{ margin: '16px 24px 0' }}>{success}</p>}

      <table className="admin-feature-table">
        <thead>
          <tr>
            <th>Módulo</th>
            <th>Padrão do plano</th>
            <th>Status efetivo</th>
            <th>Origem / Motivo</th>
            <th>Ação</th>
          </tr>
        </thead>
        <tbody>
          {features.map(row => (
            <tr key={row.key}>
              <td>
                <strong>{featureLabels[row.key] ?? row.key}</strong>
                <div className="admin-mono" style={{ color: 'var(--admin-muted)', marginTop: 2 }}>{row.key}</div>
              </td>
              <td>
                <span className={`admin-pill ${row.planEnabled ? '' : 'muted'}`}>
                  {row.planEnabled ? `Sim${row.planLimit ? ` (lim. ${row.planLimit})` : ''}` : 'Não'}
                </span>
              </td>
              <td>
                <span className={`admin-pill ${row.effectiveEnabled ? '' : 'danger'}`}>
                  {row.effectiveEnabled ? `Ativo${row.effectiveLimit ? ` · lim. ${row.effectiveLimit}` : ''}` : 'Bloqueado'}
                </span>
              </td>
              <td>
                {row.override ? (
                  <div>
                    <span className="admin-pill warning">Override {row.override.active ? 'ativo' : 'expirado'}</span>
                    <div style={{ fontSize: 11, color: 'var(--admin-muted)', marginTop: 4 }}>{row.override.reason}</div>
                  </div>
                ) : (
                  <span style={{ fontSize: 11, color: 'var(--admin-muted)' }}>Herdado do plano</span>
                )}
              </td>
              <td>
                {editingKey === row.key ? (
                  <form onSubmit={e => void applyOverride(e, row)} style={{ display: 'grid', gap: 8, minWidth: 220 }}>
                    <select name="enabled" defaultValue={String(!row.effectiveEnabled)} disabled={busy}>
                      <option value="true">Liberar módulo (override)</option>
                      <option value="false">Bloquear módulo (override)</option>
                    </select>
                    <input name="reason" required minLength={3} maxLength={300} placeholder="Motivo obrigatório" disabled={busy} defaultValue={row.override?.reason ?? ''} />
                    {row.key === 'multi_location' && (
                      <input type="number" name="limit" min={1} max={1000} placeholder="Limite de unidades" disabled={busy} defaultValue={row.effectiveLimit ?? ''} />
                    )}
                    <div className="admin-confirm-buttons">
                      <button type="submit" className="button" disabled={busy}>Aplicar</button>
                      <button type="button" className="button secondary" disabled={busy} onClick={() => setEditingKey(null)}>Cancelar</button>
                    </div>
                  </form>
                ) : (
                  <div className="admin-confirm-buttons">
                    <button type="button" className="button secondary" disabled={busy} onClick={() => setEditingKey(row.key)}>
                      {row.override ? 'Editar override' : 'Override'}
                    </button>
                    {row.override && (
                      <button type="button" className="button secondary" disabled={busy} onClick={() => void clearOverride(row.key)}>
                        Restaurar plano
                      </button>
                    )}
                  </div>
                )}
              </td>
            </tr>
          ))}
        </tbody>
      </table>
    </section>
  );
}

export function TenantDomainsPanel({
  tenantId,
  tenantSlug,
  platformDomain,
  domains,
}: {
  tenantId: string;
  tenantSlug: string;
  platformDomain: string;
  domains: TenantDomainRow[];
}) {
  const router = useRouter();
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [success, setSuccess] = useState<string | null>(null);

  async function handleAdd(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    if (busy) return;
    const form = new FormData(event.currentTarget);
    const hostname = String(form.get('hostname') ?? '').trim();
    const isPrimary = form.get('isPrimary') === 'on';
    setBusy(true);
    setError(null);
    setSuccess(null);
    try {
      const res = await addTenantDomainAction(tenantId, hostname, isPrimary);
      if (res.error) setError(res.error);
      else {
        setSuccess(`Domínio ${hostname} adicionado. Aponte o CNAME para cname.vercel-dns.com.`);
        event.currentTarget.reset();
        router.refresh();
      }
    } finally {
      setBusy(false);
    }
  }

  async function handleStatus(domainId: string, body: { status?: TenantDomainRow['status']; isPrimary?: boolean }) {
    setBusy(true);
    setError(null);
    setSuccess(null);
    try {
      const res = await updateTenantDomainAction(tenantId, domainId, body);
      if (res.error) setError(res.error);
      else {
        setSuccess('Domínio atualizado.');
        router.refresh();
      }
    } finally {
      setBusy(false);
    }
  }

  async function handleDelete(domainId: string) {
    setBusy(true);
    setError(null);
    setSuccess(null);
    try {
      const res = await deleteTenantDomainAction(tenantId, domainId);
      if (res.error) setError(res.error);
      else {
        setSuccess('Domínio removido.');
        router.refresh();
      }
    } finally {
      setBusy(false);
    }
  }

  async function handleVercelSync(domainId: string, action: 'add' | 'verify') {
    setBusy(true);
    setError(null);
    setSuccess(null);
    try {
      const res = await syncTenantVercelDomainAction(tenantId, domainId, action);
      if (res.error) setError(res.error);
      else {
        setSuccess(
          res.verified
            ? 'Domínio verificado e ativo na Vercel!'
            : 'Domínio sincronizado na Vercel. Aguardando propagação DNS.',
        );
        router.refresh();
      }
    } finally {
      setBusy(false);
    }
  }

  return (
    <section id="dominios" className="admin-panel">
      <div className="admin-panel-heading">
        <div>
          <h2>Domínios & DNS (Vercel)</h2>
          <p>
            Subdomínio padrão ativo: <strong className="admin-mono">{tenantSlug}.{platformDomain}</strong>. Adicione domínios próprios para clientes com o módulo <code>custom_domain</code>.
          </p>
        </div>
      </div>

      <div className="admin-panel-body">
        <form onSubmit={handleAdd} style={{ display: 'flex', flexWrap: 'wrap', gap: 12, alignItems: 'end', marginBottom: 20 }}>
          <label style={{ flex: 1, minWidth: 240, display: 'grid', gap: 6, fontSize: 11, fontWeight: 600 }}>
            Novo domínio próprio
            <input name="hostname" required placeholder="www.suabarbearia.com.br" disabled={busy} />
          </label>
          <label className="admin-checkbox" style={{ display: 'flex', alignItems: 'center', gap: 8, fontSize: 12, height: 44 }}>
            <input type="checkbox" name="isPrimary" disabled={busy} style={{ width: 18, height: 18 }} />
            Definir como canonical principal
          </label>
          <button type="submit" className="button" disabled={busy}>{busy ? 'Adicionando…' : 'Adicionar domínio'}</button>
        </form>

        {error && <p className="admin-feedback" role="alert" style={{ margin: '0 0 16px' }}>{error}</p>}
        {success && <p className="admin-save-success" role="status" style={{ margin: '0 0 16px' }}>{success}</p>}

        {domains.length === 0 ? (
          <p style={{ margin: 0, fontSize: 12, color: 'var(--admin-muted)' }}>Nenhum domínio customizado cadastrado. O site responde no subdomínio padrão da GentryHub.</p>
        ) : (
          <div style={{ display: 'grid', gap: 14 }}>
            {domains.map(domain => (
              <article key={domain.id} className="admin-location-card">
                <div>
                  <div>
                    <h3 className="admin-mono">{domain.hostname}</h3>
                    <div className="admin-pill-row" style={{ marginTop: 6 }}>
                      <span className={`admin-pill ${domain.status === 'ACTIVE' ? '' : domain.status === 'FAILED' || domain.status === 'SUSPENDED' ? 'danger' : 'warning'}`}>
                        {domain.status}
                      </span>
                      {domain.isPrimary && <span className="admin-pill">Canonical principal</span>}
                    </div>
                  </div>
                  <div className="admin-confirm-buttons">
                    <button type="button" className="button secondary" disabled={busy} onClick={() => void handleVercelSync(domain.id, 'add')}>
                      Registrar na Vercel
                    </button>
                    <button type="button" className="button secondary" disabled={busy} onClick={() => void handleVercelSync(domain.id, 'verify')}>
                      Verificar DNS Vercel
                    </button>
                    {domain.status !== 'ACTIVE' && (
                      <button type="button" className="button" disabled={busy} onClick={() => void handleStatus(domain.id, { status: 'ACTIVE' })}>
                        Marcar ativo
                      </button>
                    )}
                    {!domain.isPrimary && domain.status === 'ACTIVE' && (
                      <button type="button" className="button secondary" disabled={busy} onClick={() => void handleStatus(domain.id, { isPrimary: true })}>
                        Tornar principal
                      </button>
                    )}
                    <button type="button" className="button danger" disabled={busy} onClick={() => void handleDelete(domain.id)}>
                      Remover
                    </button>
                  </div>
                </div>

                {domain.verifications.length > 0 && (
                  <div className="admin-dns-records">
                    {domain.verifications.map(record => (
                      <div key={record.id} className="admin-dns-record">
                        <span className="admin-pill muted admin-mono">{record.recordType}</span>
                        <span className="admin-mono" style={{ overflowWrap: 'anywhere' }}>{record.recordName}</span>
                        <span className="admin-mono" style={{ overflowWrap: 'anywhere' }}>→ {record.recordValue}</span>
                      </div>
                    ))}
                  </div>
                )}
              </article>
            ))}
          </div>
        )}
      </div>
    </section>
  );
}
