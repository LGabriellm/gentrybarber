'use client';

import { useState } from 'react';
import { useRouter } from 'next/navigation';
import { formatDateTimeBr } from '../../components/audit-meta';
import {
  fetchVpsLogsAction,
  restartVpsServiceAction,
  triggerVercelRedeployAction,
  triggerVpsBackupAction,
} from './actions';

export interface InfraOverviewData {
  generatedAt: string;
  core: {
    environment: string;
    platformDomain: string;
    database: { ok: boolean; latencyMs: number | null };
    redis: { ok: boolean; latencyMs: number | null };
    smtpConfigured: boolean;
    internalProxySigned: boolean;
    webPublicRevalidationConfigured: boolean;
  };
  vercel: {
    configured: boolean;
    projects: {
      key: 'web-public' | 'dashboard' | 'admin';
      projectId: string | null;
      configured: boolean;
      error?: string;
      deployments: {
        id: string;
        url: string;
        state: string;
        target: string | null;
        createdAt: number;
        commitSha: string | null;
        commitMessage: string | null;
        branch: string | null;
      }[];
      domains: { name: string; verified: boolean }[];
      envVars: { id: string; key: string; target: string[]; type: string; updatedAt: number | null }[];
    }[];
  };
  vps: {
    configured: boolean;
    reachable: boolean;
    error?: string;
    releaseId?: string | null;
    hostname?: string | null;
    uptimeSeconds?: number | null;
    diskUsedPercent?: number | null;
    memoryUsedPercent?: number | null;
    lastBackup?: { filename: string; sizeBytes: number; modifiedAt: string } | null;
    containers: {
      service: string;
      state: string;
      health: string;
      statusText: string;
      imageId: string | null;
      memoryUsage: string | null;
      cpuPercent: string | null;
    }[];
  };
  hostinger: {
    configured: boolean;
    reachable: boolean;
    error?: string;
    vmId?: string;
    hostname?: string | null;
    state?: string | null;
    plan?: string | null;
    cpus?: number | null;
    memoryMb?: number | null;
    diskGb?: number | null;
    ipv4?: string | null;
    datacenter?: string | null;
  };
}

function formatBytes(bytes: number): string {
  if (bytes < 1024) return `${bytes} B`;
  if (bytes < 1024 * 1024) return `${(bytes / 1024).toFixed(1)} KiB`;
  return `${(bytes / (1024 * 1024)).toFixed(2)} MiB`;
}

function formatUptime(seconds: number | null | undefined): string {
  if (!seconds || seconds < 0) return '—';
  const days = Math.floor(seconds / 86400);
  const hours = Math.floor((seconds % 86400) / 3600);
  return days > 0 ? `${days}d ${hours}h` : `${hours}h ${Math.floor((seconds % 3600) / 60)}m`;
}

const projectLabels: Record<'web-public' | 'dashboard' | 'admin', string> = {
  'web-public': 'Site Público (*.gentryhub)',
  dashboard: 'Dashboard do Cliente',
  admin: 'Central Master Admin',
};

export function InfraControlPlane({ initial }: { initial: InfraOverviewData }) {
  const router = useRouter();
  const [busy, setBusy] = useState(false);
  const [reason, setReason] = useState('');
  const [feedback, setFeedback] = useState<{ kind: 'ok' | 'err'; text: string } | null>(null);
  const [logService, setLogService] = useState<'api' | 'worker' | 'postgres' | 'redis'>('api');
  const [logs, setLogs] = useState<string | null>(null);
  const [loadingLogs, setLoadingLogs] = useState(false);

  async function handleRedeploy(project: 'web-public' | 'dashboard' | 'admin') {
    const cleanReason = reason.trim();
    if (cleanReason.length < 5) {
      setFeedback({ kind: 'err', text: 'Informe um motivo auditável (mínimo 5 caracteres) antes de acionar o redeploy.' });
      return;
    }
    setBusy(true);
    setFeedback(null);
    try {
      const res = await triggerVercelRedeployAction(project, cleanReason);
      if (res.error) setFeedback({ kind: 'err', text: res.error });
      else {
        setFeedback({ kind: 'ok', text: `Redeploy iniciado para ${project} (estado: ${res.deployment?.state ?? 'QUEUED'}).` });
        setReason('');
        router.refresh();
      }
    } finally {
      setBusy(false);
    }
  }

  async function handleRestart(service: 'worker' | 'api') {
    const cleanReason = reason.trim();
    if (cleanReason.length < 5) {
      setFeedback({ kind: 'err', text: 'Informe um motivo auditável (mínimo 5 caracteres) antes de reiniciar o container.' });
      return;
    }
    setBusy(true);
    setFeedback(null);
    try {
      const res = await restartVpsServiceAction(service, cleanReason);
      if (res.error) setFeedback({ kind: 'err', text: res.error });
      else {
        setFeedback({
          kind: 'ok',
          text: res.scheduled
            ? `Restart do container "${service}" agendado com segurança (aguarde ~5s e atualize).`
            : `Container "${service}" reiniciado com sucesso.`,
        });
        setReason('');
        router.refresh();
      }
    } finally {
      setBusy(false);
    }
  }

  async function handleBackup() {
    const cleanReason = reason.trim();
    if (cleanReason.length < 5) {
      setFeedback({ kind: 'err', text: 'Informe um motivo auditável (mínimo 5 caracteres) antes de acionar o backup.' });
      return;
    }
    setBusy(true);
    setFeedback(null);
    try {
      const res = await triggerVpsBackupAction(cleanReason);
      if (res.error) setFeedback({ kind: 'err', text: res.error });
      else {
        setFeedback({ kind: 'ok', text: 'Backup validado do PostgreSQL concluído na VPS.' });
        setReason('');
        router.refresh();
      }
    } finally {
      setBusy(false);
    }
  }

  async function handleLoadLogs(service: 'api' | 'worker' | 'postgres' | 'redis') {
    setLogService(service);
    setLoadingLogs(true);
    setFeedback(null);
    try {
      const res = await fetchVpsLogsAction(service, 120);
      if (res.error) {
        setLogs(null);
        setFeedback({ kind: 'err', text: res.error });
      } else {
        setLogs(res.lines ?? '');
      }
    } finally {
      setLoadingLogs(false);
    }
  }

  return (
    <div style={{ display: 'grid', gap: 24 }}>
      {/* Core Health Strip */}
      <section className="admin-panel">
        <div className="admin-panel-heading">
          <div>
            <h2>Core Operacional (API + Banco + Fila)</h2>
            <p>
              Atualizado em {formatDateTimeBr(initial.generatedAt)} · Domínio base: <strong className="admin-mono">{initial.core.platformDomain}</strong>
            </p>
          </div>
          <button type="button" className="button secondary" onClick={() => router.refresh()}>
            Atualizar status
          </button>
        </div>
        <div className="admin-panel-body">
          <div className="admin-pill-row" style={{ flexWrap: 'wrap', gap: 10 }}>
            <span className={`admin-pill ${initial.core.database.ok ? '' : 'danger'}`}>
              PostgreSQL: {initial.core.database.ok ? `OK (${initial.core.database.latencyMs ?? 0} ms)` : 'Indisponível'}
            </span>
            <span className={`admin-pill ${initial.core.redis.ok ? '' : 'danger'}`}>
              Redis: {initial.core.redis.ok ? `OK (${initial.core.redis.latencyMs ?? 0} ms)` : 'Indisponível'}
            </span>
            <span className={`admin-pill ${initial.core.internalProxySigned ? '' : 'warning'}`}>
              Proxy IP HMAC: {initial.core.internalProxySigned ? 'Ativo' : 'Ausente'}
            </span>
            <span className={`admin-pill ${initial.core.smtpConfigured ? '' : 'warning'}`}>
              SMTP: {initial.core.smtpConfigured ? 'Configurado' : 'Pendente'}
            </span>
            <span className={`admin-pill ${initial.core.webPublicRevalidationConfigured ? '' : 'muted'}`}>
              Cache Revalidate (web-public): {initial.core.webPublicRevalidationConfigured ? 'Ativo' : 'Passivo (TTL 60s)'}
            </span>
          </div>
        </div>
      </section>

      {/* Audit Reason Bar for Operational Actions */}
      <section className="admin-panel">
        <div className="admin-panel-heading">
          <div>
            <h2>Governança de Ações Operacionais</h2>
            <p>Toda ação de redeploy, restart de container ou backup exige justificativa gravada no AuditLog imutável e trava distribuída no Redis.</p>
          </div>
        </div>
        <div className="admin-panel-body">
          <label style={{ display: 'grid', gap: 6, fontSize: 12, fontWeight: 600 }}>
            Motivo da operação (obrigatório para ações na Vercel e VPS)
            <input
              type="text"
              value={reason}
              onChange={e => setReason(e.target.value)}
              placeholder="Ex: Aplicar nova configuração de domínio / recuperar fila do worker"
              maxLength={300}
              disabled={busy}
            />
          </label>
          {feedback && (
            <p
              role={feedback.kind === 'err' ? 'alert' : 'status'}
              className={feedback.kind === 'err' ? 'admin-feedback' : 'admin-save-success'}
              style={{ marginTop: 12, marginBottom: 0 }}
            >
              {feedback.text}
            </p>
          )}
        </div>
      </section>

      {/* Vercel Frontends Control */}
      <section className="admin-panel">
        <div className="admin-panel-heading">
          <div>
            <h2>Vercel Edge (Frontends)</h2>
            <p>Monitoramento de deployments, domínios e metadados de variáveis (sem expor valores secretos) dos 3 aplicativos.</p>
          </div>
          <span className={`admin-pill ${initial.vercel.configured ? '' : 'warning'}`}>
            {initial.vercel.configured ? 'Token configurado na API' : 'Integração não configurada'}
          </span>
        </div>
        <div className="admin-panel-body">
          {!initial.vercel.configured ? (
            <p style={{ margin: 0, fontSize: 13 }}>
              Configure <code>VERCEL_API_TOKEN</code>, <code>VERCEL_PROJECT_WEB_PUBLIC</code>, <code>VERCEL_PROJECT_DASHBOARD</code> e <code>VERCEL_PROJECT_ADMIN</code> no <code>.env.production</code> da API (VPS) para ativar o controle da Vercel. Nenhum segredo da Vercel deve ser colocado no frontend.
            </p>
          ) : (
            <div style={{ display: 'grid', gridTemplateColumns: 'repeat(auto-fit, minmax(300px, 1fr))', gap: 16 }}>
              {initial.vercel.projects.map(project => {
                const latest = project.deployments[0];
                return (
                  <article key={project.key} className="admin-location-card" style={{ display: 'grid', gap: 12 }}>
                    <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'flex-start', gap: 8 }}>
                      <div>
                        <h3 style={{ margin: 0 }}>{projectLabels[project.key]}</h3>
                        <small className="admin-mono" style={{ opacity: 0.7 }}>{project.projectId ?? 'Projeto não mapeado'}</small>
                      </div>
                      <span className={`admin-pill ${latest?.state === 'READY' ? '' : latest?.state === 'ERROR' ? 'danger' : 'warning'}`}>
                        {project.error ? 'ERRO' : latest?.state ?? (project.configured ? 'SEM DEPLOYS' : 'NÃO CONFIGURADO')}
                      </span>
                    </div>

                    {project.error && <p className="admin-feedback" style={{ margin: 0 }}>{project.error}</p>}

                    {latest && (
                      <div style={{ fontSize: 12, display: 'grid', gap: 4 }}>
                        <div><strong>URL:</strong> <span className="admin-mono">{latest.url}</span></div>
                        <div><strong>Commit:</strong> <span className="admin-mono">{latest.commitSha ?? '—'}</span> ({latest.branch ?? 'main'})</div>
                        {latest.commitMessage && <div style={{ opacity: 0.8 }}>{latest.commitMessage}</div>}
                        <div><strong>Deploy em:</strong> {latest.createdAt ? formatDateTimeBr(new Date(latest.createdAt).toISOString()) : '—'}</div>
                      </div>
                    )}

                    <div style={{ fontSize: 12 }}>
                      <strong>Domínios ({project.domains.length}):</strong>{' '}
                      {project.domains.length
                        ? project.domains.slice(0, 4).map(d => `${d.name}${d.verified ? ' ✓' : ' (pendente)'}`).join(', ')
                        : '—'}
                    </div>

                    <details style={{ fontSize: 12 }}>
                      <summary>Variáveis configuradas ({project.envVars.length} — somente metadados)</summary>
                      <ul style={{ margin: '8px 0 0', paddingLeft: 18 }}>
                        {project.envVars.map(env => (
                          <li key={env.id} className="admin-mono">
                            {env.key} ({env.target.join(', ')}) [{env.type}]
                          </li>
                        ))}
                      </ul>
                    </details>

                    <div>
                      <button
                        type="button"
                        className="button secondary"
                        disabled={busy || !project.configured}
                        onClick={() => void handleRedeploy(project.key)}
                      >
                        {busy ? 'Executando…' : 'Acionar Redeploy (Produção)'}
                      </button>
                    </div>
                  </article>
                );
              })}
            </div>
          )}
        </div>
      </section>

      {/* Hostinger VPS & Containers Control */}
      <section className="admin-panel">
        <div className="admin-panel-heading">
          <div>
            <h2>Hostinger VPS & Containers Docker</h2>
            <p>
              Comunicação autenticada por HMAC com o VPS Infra Agent local (sem expor <code>docker.sock</code> na API).
            </p>
          </div>
          <div className="admin-pill-row">
            <span className={`admin-pill ${initial.vps.reachable ? '' : initial.vps.configured ? 'danger' : 'warning'}`}>
              VPS Agent: {initial.vps.reachable ? 'Conectado' : initial.vps.configured ? 'Inacessível' : 'Não configurado'}
            </span>
            {initial.hostinger.configured && (
              <span className={`admin-pill ${initial.hostinger.reachable ? '' : 'warning'}`}>
                Hostinger VM: {initial.hostinger.state ?? (initial.hostinger.reachable ? 'OK' : 'Erro')}
              </span>
            )}
          </div>
        </div>

        <div className="admin-panel-body" style={{ display: 'grid', gap: 16 }}>
          {initial.hostinger.reachable && (
            <div className="admin-pill-row" style={{ flexWrap: 'wrap', gap: 10 }}>
              <span className="admin-pill muted">VM: {initial.hostinger.hostname ?? initial.hostinger.vmId}</span>
              {initial.hostinger.plan && <span className="admin-pill muted">Plano: {initial.hostinger.plan}</span>}
              {initial.hostinger.cpus != null && <span className="admin-pill muted">{initial.hostinger.cpus} vCPU</span>}
              {initial.hostinger.memoryMb != null && <span className="admin-pill muted">{Math.round(initial.hostinger.memoryMb / 1024)} GB RAM</span>}
              {initial.hostinger.diskGb != null && <span className="admin-pill muted">{initial.hostinger.diskGb} GB Disco</span>}
            </div>
          )}

          {!initial.vps.configured ? (
            <p style={{ margin: 0, fontSize: 13 }}>
              Para controlar os containers na VPS, habilite o serviço <code>infra/vps/vps-agent.service</code> no host e defina <code>VPS_AGENT_URL</code> (ex.: <code>http://172.18.0.1:4099</code>) e <code>VPS_AGENT_SECRET</code> (&ge; 32 caracteres) no <code>.env.production</code>.
            </p>
          ) : initial.vps.error ? (
            <p className="admin-feedback" style={{ margin: 0 }}>{initial.vps.error}</p>
          ) : (
            <>
              <div className="admin-pill-row" style={{ flexWrap: 'wrap', gap: 10 }}>
                <span className="admin-pill muted admin-mono">Release: {initial.vps.releaseId ?? '—'}</span>
                <span className="admin-pill muted">Uptime: {formatUptime(initial.vps.uptimeSeconds)}</span>
                <span className={`admin-pill ${(initial.vps.memoryUsedPercent ?? 0) > 85 ? 'danger' : 'muted'}`}>
                  RAM Host: {initial.vps.memoryUsedPercent != null ? `${initial.vps.memoryUsedPercent}%` : '—'}
                </span>
                <span className={`admin-pill ${(initial.vps.diskUsedPercent ?? 0) > 85 ? 'danger' : 'muted'}`}>
                  Disco: {initial.vps.diskUsedPercent != null ? `${initial.vps.diskUsedPercent}%` : '—'}
                </span>
                <span className="admin-pill muted">
                  Último backup: {initial.vps.lastBackup ? `${formatBytes(initial.vps.lastBackup.sizeBytes)} (${formatDateTimeBr(initial.vps.lastBackup.modifiedAt)})` : 'Nenhum encontrado'}
                </span>
              </div>

              <div style={{ display: 'grid', gridTemplateColumns: 'repeat(auto-fit, minmax(220px, 1fr))', gap: 12 }}>
                {initial.vps.containers.map(container => {
                  const canRestart = container.service === 'worker' || container.service === 'api';
                  const healthy = container.state === 'running' && (container.health === 'healthy' || container.health === 'none');
                  return (
                    <article key={container.service} className="admin-location-card" style={{ display: 'grid', gap: 8 }}>
                      <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center' }}>
                        <strong className="admin-mono">{container.service}</strong>
                        <span className={`admin-pill ${healthy ? '' : 'danger'}`}>{container.statusText}</span>
                      </div>
                      <div style={{ fontSize: 12, opacity: 0.85 }}>
                        CPU: {container.cpuPercent ?? '—'} · RAM: {container.memoryUsage ?? '—'}
                      </div>
                      <div style={{ display: 'flex', gap: 8, flexWrap: 'wrap' }}>
                        <button
                          type="button"
                          className="button secondary"
                          disabled={loadingLogs}
                          onClick={() => void handleLoadLogs(container.service as 'api' | 'worker' | 'postgres' | 'redis')}
                        >
                          Ver logs
                        </button>
                        {canRestart ? (
                          <button
                            type="button"
                            className="button danger"
                            disabled={busy}
                            onClick={() => void handleRestart(container.service as 'worker' | 'api')}
                          >
                            Reiniciar
                          </button>
                        ) : (
                          <span className="admin-pill muted" title="Protegido contra restart rotineiro via UI">Protegido</span>
                        )}
                      </div>
                    </article>
                  );
                })}
              </div>

              <div>
                <button type="button" className="button secondary" disabled={busy} onClick={() => void handleBackup()}>
                  {busy ? 'Executando…' : 'Executar backup PostgreSQL agora'}
                </button>
              </div>
            </>
          )}

          {logs !== null && (
            <div style={{ display: 'grid', gap: 8 }}>
              <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center' }}>
                <strong className="admin-mono">Logs recentes · {logService} (segredos redigidos)</strong>
                <button type="button" className="button secondary" onClick={() => setLogs(null)}>Fechar</button>
              </div>
              <pre
                style={{
                  margin: 0,
                  padding: 14,
                  borderRadius: 10,
                  background: '#171511',
                  color: '#f4efe3',
                  border: '1px solid rgba(201, 164, 82, 0.24)',
                  fontSize: 11,
                  lineHeight: 1.5,
                  maxHeight: 380,
                  overflow: 'auto',
                  whiteSpace: 'pre-wrap',
                  wordBreak: 'break-word',
                }}
              >
                {logs || '(Sem linhas de log disponíveis)'}
              </pre>
            </div>
          )}
        </div>
      </section>
    </div>
  );
}
