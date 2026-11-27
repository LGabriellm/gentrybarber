'use client';

import { useState, type FormEvent } from 'react';
import { useRouter } from 'next/navigation';
import { createSdkKeyAction, revokeSdkKeyAction, type CreatedKeyResult } from './actions';
import { formatDateTimeBr } from '../../components/audit-meta';

export interface ApiKeyItem {
  id: string;
  name: string;
  serviceKey: string;
  tenantId: string | null;
  keyPrefix: string;
  scopes: string[];
  active: boolean;
  lastUsedAt: string | null;
  expiresAt: string | null;
  revokedAt: string | null;
  createdAt: string;
  tenant: { id: string; name: string; slug: string } | null;
  createdBy: { name: string; email: string } | null;
}

export interface TenantOption {
  id: string;
  name: string;
  slug: string;
}

const SCOPE_LABELS: Record<string, { label: string; help: string }> = {
  'tenant:read': { label: 'tenant:read', help: 'Status em tempo real e Kill Switch' },
  'entitlements:read': { label: 'entitlements:read', help: 'Matriz de módulos do Feature Engine' },
  'site:read': { label: 'site:read', help: 'Site público, tema, tokens e canonical' },
  'catalog:read': { label: 'catalog:read', help: 'Unidades, serviços e profissionais ativos' },
  'booking:read': { label: 'booking:read', help: 'Consulta de disponibilidade de agenda' },
  'booking:write': { label: 'booking:write', help: 'Criação de agendamentos via SDK' },
};

export function SdkManager({
  initialKeys,
  tenants,
  availableScopes,
  apiBaseUrl,
}: {
  initialKeys: ApiKeyItem[];
  tenants: TenantOption[];
  availableScopes: string[];
  apiBaseUrl: string;
}) {
  const router = useRouter();
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [created, setCreated] = useState<CreatedKeyResult | null>(null);
  const [copiedId, setCopiedId] = useState<string | null>(null);
  const [confirmRevokeId, setConfirmRevokeId] = useState<string | null>(null);
  const [selectedScopes, setSelectedScopes] = useState<string[]>(['tenant:read', 'entitlements:read', 'site:read']);
  const [activeSnippet, setActiveSnippet] = useState<'service' | 'killswitch' | 'site' | 'hmac'>('service');

  async function copyText(id: string, value: string) {
    try {
      await navigator.clipboard.writeText(value);
      setCopiedId(id);
      window.setTimeout(() => setCopiedId(prev => (prev === id ? null : prev)), 2500);
    } catch {
      setCopiedId(null);
    }
  }

  function toggleScope(scope: string) {
    setSelectedScopes(prev => prev.includes(scope) ? prev.filter(s => s !== scope) : [...prev, scope]);
  }

  async function handleCreate(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    if (busy) return;
    if (selectedScopes.length === 0) {
      setError('Selecione ao menos um escopo para a chave SDK.');
      return;
    }
    const form = new FormData(event.currentTarget);
    const name = String(form.get('name') ?? '').trim();
    const serviceKey = String(form.get('serviceKey') ?? 'gentrybarber').trim();
    const tenantIdRaw = String(form.get('tenantId') ?? '').trim();
    const expiresRaw = String(form.get('expiresInDays') ?? '').trim();
    const expiresInDays = expiresRaw ? Number.parseInt(expiresRaw, 10) : null;

    setBusy(true);
    setError(null);
    setCreated(null);
    try {
      const result = await createSdkKeyAction({
        name,
        serviceKey,
        tenantId: tenantIdRaw || null,
        scopes: selectedScopes,
        expiresInDays: expiresInDays && Number.isFinite(expiresInDays) ? expiresInDays : null,
      });
      if (result.error) {
        setError(result.error);
      } else if (result.data) {
        setCreated(result.data);
        event.currentTarget.reset();
        router.refresh();
      }
    } finally {
      setBusy(false);
    }
  }

  async function handleRevoke(item: ApiKeyItem) {
    setBusy(true);
    setError(null);
    try {
      const result = await revokeSdkKeyAction(item.id, item.tenantId);
      if (result.error) setError(result.error);
      else {
        setConfirmRevokeId(null);
        router.refresh();
      }
    } finally {
      setBusy(false);
    }
  }

  const snippets: Record<typeof activeSnippet, { title: string; code: string }> = {
    service: {
      title: '1. Cliente SDK em Serviço / Next.js Server',
      code: `import { createGentryHubClient } from '@gentryhub/sdk';

export const gentryHub = createGentryHubClient({
  apiUrl: process.env.GENTRYHUB_API_URL || '${apiBaseUrl}',
  apiKey: process.env.GENTRYHUB_API_KEY!, // ghk_live_... (somente server-side!)
});

// Verificar conexão + consultar módulos liberados pelo Feature Engine
const hello = await gentryHub.handshake();
const canUseFinance = await gentryHub.hasFeature('imperial', 'finance');`,
    },
    killswitch: {
      title: '2. Kill Switch Automático (Proxy / Middleware estilo SpecHub)',
      code: `import { createGentryHubClient, createKillSwitchGuard } from '@gentryhub/sdk';

const client = createGentryHubClient({
  apiUrl: '${apiBaseUrl}',
  apiKey: process.env.GENTRYHUB_API_KEY!,
});

export const killSwitch = createKillSwitchGuard({
  client,
  cacheTtlMs: 15_000, // Cache curto de 15s por tenant
  failMode: 'closed', // Fail-closed em caso de indisponibilidade
});

// No middleware/rota protegida do serviço:
const decision = await killSwitch.check(tenantSlug);
if (!decision.allowed) {
  return Response.redirect(new URL('/regularizacao', request.url));
}`,
    },
    site: {
      title: '3. Integração em Site Externo (Vercel / Next.js / Astro)',
      code: `import { createGentryHubClient, buildSiteCssVariables, buildSiteMeta } from '@gentryhub/sdk';

const hub = createGentryHubClient({
  apiUrl: '${apiBaseUrl}',
  apiKey: process.env.GENTRYHUB_SITE_KEY!,
});

const site = await hub.getSite(hostname);
const meta = buildSiteMeta(site);
const cssVars = buildSiteCssVariables(site.data.tokens);
// Aplique cssVars no :root (--gh-primary, --gh-accent, --gh-background...)`,
    },
    hmac: {
      title: '4. Validação de Webhooks com HMAC-SHA256 (Timing-Safe)',
      code: `import { GENTRYHUB_SIGNATURE_HEADER, verifySignature } from '@gentryhub/sdk/hmac';

export async function POST(request: Request) {
  const rawBody = await request.text();
  const signature = request.headers.get(GENTRYHUB_SIGNATURE_HEADER);

  if (!verifySignature(rawBody, signature, process.env.GENTRYHUB_WEBHOOK_SECRET!)) {
    return Response.json({ error: 'INVALID_SIGNATURE' }, { status: 401 });
  }
  const event = JSON.parse(rawBody);
  return Response.json({ received: true, type: event.type });
}`,
    },
  };

  return (
    <div className="admin-editor-stack">
      <section className="admin-panel">
        <div className="admin-panel-heading">
          <div>
            <h2>Emitir nova chave de API (@gentryhub/sdk)</h2>
            <p>A chave secreta é armazenada apenas como hash SHA-256 e exibida uma única vez na criação.</p>
          </div>
        </div>

        <form className="admin-form" onSubmit={handleCreate}>
          <fieldset disabled={busy}>
            <legend>Identificação e escopo de isolamento</legend>
            <div className="admin-form-grid">
              <label>
                Nome da integração
                <input name="name" required minLength={2} maxLength={120} placeholder="ex: Site Imperial (Vercel) ou Serviço Barber" />
              </label>
              <label>
                Serviço do ecossistema
                <input name="serviceKey" required defaultValue="gentrybarber" pattern="[a-z0-9][a-z0-9_-]*" />
                <small>Identificador do serviço/vertical (ex: gentrybarber, gentryhub-site).</small>
              </label>
              <label>
                Escopo de tenant (isolamento)
                <select name="tenantId" defaultValue="">
                  <option value="">Global do serviço (todos os clientes do serviço)</option>
                  {tenants.map(t => (
                    <option key={t.id} value={t.id}>{t.name} (@{t.slug})</option>
                  ))}
                </select>
                <small>Para sites dedicados, vincule sempre ao cliente específico (menor privilégio).</small>
              </label>
              <label>
                Validade em dias (opcional)
                <input type="number" name="expiresInDays" min={1} max={3650} placeholder="Sem expiração" />
              </label>
            </div>

            <fieldset className="admin-check-grid">
              <legend>Permissões da chave (escopos SDK)</legend>
              {availableScopes.map(scope => {
                const info = SCOPE_LABELS[scope] ?? { label: scope, help: '' };
                return (
                  <label key={scope} className="admin-checkbox">
                    <input
                      type="checkbox"
                      checked={selectedScopes.includes(scope)}
                      onChange={() => toggleScope(scope)}
                    />
                    <span>
                      <strong className="admin-mono">{info.label}</strong>
                      <small>{info.help}</small>
                    </span>
                  </label>
                );
              })}
            </fieldset>
          </fieldset>

          {error && <p className="admin-feedback" role="alert">{error}</p>}

          {created && (
            <div className="admin-secret-box" role="status">
              <strong>Chave SDK emitida: {created.name}</strong>
              <p style={{ margin: '6px 0 0', fontSize: 12 }}>
                Copie e salve em uma variável de ambiente segura (ex: <code>GENTRYHUB_API_KEY</code> na Vercel). Por segurança, ela não será exibida novamente.
              </p>
              <code>{created.plainKey}</code>
              <button
                type="button"
                className="button"
                onClick={() => void copyText('created-key', created.plainKey)}
              >
                {copiedId === 'created-key' ? 'Chave copiada!' : 'Copiar chave secreta'}
              </button>
            </div>
          )}

          <div className="admin-form-actions">
            <span>A emissão e revogação são gravadas na trilha de auditoria.</span>
            <button type="submit" className="button" disabled={busy}>
              {busy ? 'Gerando chave…' : 'Gerar chave SDK'}
            </button>
          </div>
        </form>
      </section>

      <section className="admin-panel">
        <div className="admin-panel-heading">
          <div>
            <h2>Chaves SDK emitidas ({initialKeys.length})</h2>
            <p>Revogue imediatamente qualquer credencial comprometida ou em desuso.</p>
          </div>
        </div>
        {initialKeys.length === 0 ? (
          <div className="admin-empty">
            <h2>Nenhuma chave SDK cadastrada</h2>
            <p>Crie a primeira credencial acima para conectar um serviço ou site à API GentryHub.</p>
          </div>
        ) : (
          <table className="admin-table">
            <thead>
              <tr>
                <th>Integração & Prefixo</th>
                <th>Serviço / Escopo</th>
                <th>Permissões</th>
                <th>Último uso</th>
                <th>Status</th>
                <th>Ação</th>
              </tr>
            </thead>
            <tbody>
              {initialKeys.map(item => (
                <tr key={item.id}>
                  <td data-label="Integração">
                    <strong>{item.name}</strong>
                    <small className="admin-mono">{item.keyPrefix}…</small>
                  </td>
                  <td data-label="Escopo">
                    <span className="admin-pill">{item.serviceKey}</span>
                    <small>{item.tenant ? `${item.tenant.name} (@${item.tenant.slug})` : 'Global do serviço'}</small>
                  </td>
                  <td data-label="Permissões">
                    <div className="admin-pill-row">
                      {item.scopes.map(s => <span key={s} className="admin-pill muted admin-mono">{s}</span>)}
                    </div>
                  </td>
                  <td data-label="Último uso">
                    <span className="admin-mono">{item.lastUsedAt ? formatDateTimeBr(item.lastUsedAt) : 'Nunca usada'}</span>
                    {item.expiresAt && <small>Expira em {formatDateTimeBr(item.expiresAt)}</small>}
                  </td>
                  <td data-label="Status">
                    <span className={`admin-status ${item.active && !item.revokedAt ? '' : 'admin-status-muted'}`}>
                      {item.active && !item.revokedAt ? 'Ativa' : 'Revogada'}
                    </span>
                  </td>
                  <td data-label="Ação">
                    {item.active && !item.revokedAt ? (
                      confirmRevokeId === item.id ? (
                        <div className="admin-confirm-buttons">
                          <button type="button" className="button danger" disabled={busy} onClick={() => void handleRevoke(item)}>Confirmar</button>
                          <button type="button" className="button secondary" disabled={busy} onClick={() => setConfirmRevokeId(null)}>Cancelar</button>
                        </div>
                      ) : (
                        <button type="button" className="button secondary" disabled={busy} onClick={() => setConfirmRevokeId(item.id)}>Revogar</button>
                      )
                    ) : (
                      <small>{item.revokedAt ? formatDateTimeBr(item.revokedAt) : '—'}</small>
                    )}
                  </td>
                </tr>
              ))}
            </tbody>
          </table>
        )}
      </section>

      <section className="admin-panel">
        <div className="admin-panel-heading">
          <div>
            <h2>Guia de implementação — @gentryhub/sdk</h2>
            <p>Exemplos prontos para conectar serviços, Kill Switch em middleware e sites externos na Vercel.</p>
          </div>
          <button
            type="button"
            className="button secondary"
            onClick={() => void copyText(`snippet-${activeSnippet}`, snippets[activeSnippet].code)}
          >
            {copiedId === `snippet-${activeSnippet}` ? 'Código copiado!' : 'Copiar snippet'}
          </button>
        </div>
        <div className="admin-panel-body">
          <div className="admin-section-nav" style={{ marginTop: 0 }}>
            <button type="button" className={`button ${activeSnippet === 'service' ? '' : 'secondary'}`} onClick={() => setActiveSnippet('service')}>Cliente de Serviço</button>
            <button type="button" className={`button ${activeSnippet === 'killswitch' ? '' : 'secondary'}`} onClick={() => setActiveSnippet('killswitch')}>Kill Switch Guard</button>
            <button type="button" className={`button ${activeSnippet === 'site' ? '' : 'secondary'}`} onClick={() => setActiveSnippet('site')}>Site Externo</button>
            <button type="button" className={`button ${activeSnippet === 'hmac' ? '' : 'secondary'}`} onClick={() => setActiveSnippet('hmac')}>Webhook HMAC</button>
          </div>
          <p style={{ margin: '0 0 10px', fontSize: 12, fontWeight: 600 }}>{snippets[activeSnippet].title}</p>
          <pre className="admin-code-block">{snippets[activeSnippet].code}</pre>
        </div>
      </section>
    </div>
  );
}
