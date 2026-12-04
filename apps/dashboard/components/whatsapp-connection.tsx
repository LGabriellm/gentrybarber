'use client';

import { useCallback, useEffect, useRef, useState } from 'react';
import { useRouter, useSearchParams } from 'next/navigation';
import { operation } from '../lib/booking-client';

export interface WhatsAppConnectionInfo {
  platformConfigured: boolean;
  globalFallbackConfigured: boolean;
  automationPaused: boolean;
  connected: boolean;
  profileId: string | null;
  accountId: string | null;
  phone: string | null;
}

interface TemplateStatusItem {
  key?: string;
  name: string;
  status: string;
  language?: string;
}

type TestTemplateKey = 'booking.confirmation' | 'booking.customer_reminder' | 'booking.barber_reminder' | 'booking.otp';

function describeTemplateStatus(status: string): { label: string; active: boolean } {
  const upper = status.toUpperCase();
  if (upper === 'APPROVED') return { label: 'Aprovado na Meta', active: true };
  if (upper === 'PENDING' || upper === 'IN_APPEAL') return { label: 'Em análise na Meta', active: false };
  if (upper === 'ALREADY_EXISTS') return { label: 'Já cadastrado', active: true };
  if (upper === 'MISSING') return { label: 'Não criado', active: false };
  if (upper === 'REJECTED' || upper === 'PAUSED' || upper === 'DISABLED') return { label: 'Rejeitado / pausado', active: false };
  if (upper.startsWith('FAILED')) return { label: 'Falha ao sincronizar', active: false };
  return { label: status, active: false };
}

export function WhatsAppConnection({
  slug,
  initialConnection,
  canManage,
}: {
  slug: string;
  initialConnection: WhatsAppConnectionInfo;
  canManage: boolean;
}) {
  const router = useRouter();
  const searchParams = useSearchParams();
  const [connection, setConnection] = useState(initialConnection);
  const [mode, setMode] = useState<'coexistence' | 'api'>('coexistence');
  const [busy, setBusy] = useState(false);
  const [feedback, setFeedback] = useState<{ text: string; error: boolean } | null>(null);
  const [templates, setTemplates] = useState<TemplateStatusItem[] | null>(null);
  const [checkingTemplates, setCheckingTemplates] = useState(false);
  const [testPhone, setTestPhone] = useState('');
  const [testTemplateKey, setTestTemplateKey] = useState<TestTemplateKey>('booking.confirmation');
  const [testing, setTesting] = useState(false);
  const [testFeedback, setTestFeedback] = useState<{ text: string; error: boolean } | null>(null);
  const autoSynced = useRef(false);
  const connectedParam = searchParams.get('connected');

  const hasActiveChannel = connection.connected || (!connection.automationPaused && connection.globalFallbackConfigured);

  const syncConnection = useCallback(async (silent = false, clearQuery = false) => {
    setBusy(true);
    if (!silent) setFeedback(null);
    try {
      const result = await operation<{ connected: boolean; accountId: string | null; phone: string | null; automationPaused?: boolean; templates?: TemplateStatusItem[] }>(
        slug,
        'whatsapp/sync',
        'POST',
        {},
      );
      setConnection(prev => ({
        ...prev,
        connected: result.connected,
        accountId: result.accountId,
        phone: result.phone,
        automationPaused: result.automationPaused ?? false,
      }));
      if (result.templates?.length) {
        setTemplates(result.templates);
      }
      if (result.connected) {
        const failedTemplates = result.templates?.filter(t => t.status.startsWith('FAILED') || t.status.toUpperCase() === 'REJECTED') ?? [];
        const pendingTemplates = result.templates?.filter(t => t.status.toUpperCase() === 'PENDING') ?? [];
        setFeedback({
          text: failedTemplates.length
            ? `WhatsApp Business conectado (${result.phone ?? result.accountId}), mas ${failedTemplates.length} template(s) precisam ser verificados.`
            : pendingTemplates.length
              ? `WhatsApp Business conectado (${result.phone ?? result.accountId}). ${pendingTemplates.length} template(s) aguardam aprovação da Meta.`
              : `WhatsApp Business conectado (${result.phone ?? result.accountId}) e templates sincronizados.`,
          error: failedTemplates.length > 0,
        });
      } else if (!silent) {
        setFeedback({
          text: 'Nenhuma conta de WhatsApp ativa encontrada neste perfil. Conclua a autorização oficial da Meta e tente novamente.',
          error: true,
        });
      }
      if (clearQuery) {
        router.replace(`/tenants/${encodeURIComponent(slug)}/whatsapp`);
      } else {
        router.refresh();
      }
    } catch (err) {
      if (!silent) {
        setFeedback({
          text: err instanceof Error ? err.message : 'Não foi possível sincronizar a conexão do WhatsApp.',
          error: true,
        });
      }
    } finally {
      setBusy(false);
    }
  }, [router, slug]);

  useEffect(() => {
    if (autoSynced.current || !canManage) return;
    if (connectedParam === '1' && connection.profileId) {
      autoSynced.current = true;
      void syncConnection(false, true);
    }
  }, [canManage, connectedParam, connection.profileId, syncConnection]);

  async function startConnect() {
    if (busy) return;
    setBusy(true);
    setFeedback(null);
    try {
      const redirectUrl = `${window.location.origin}/tenants/${encodeURIComponent(slug)}/whatsapp?connected=1`;
      const result = await operation<{ authUrl: string; profileId: string }>(
        slug,
        'whatsapp/connect',
        'POST',
        { redirectUrl, mode },
      );
      const parsed = new URL(result.authUrl);
      if (parsed.protocol !== 'https:') {
        throw new Error('URL de autorização inválida.');
      }
      setConnection(prev => ({ ...prev, profileId: result.profileId }));
      window.location.assign(parsed.toString());
    } catch (err) {
      setFeedback({
        text: err instanceof Error ? err.message : 'Não foi possível iniciar a conexão do WhatsApp Business.',
        error: true,
      });
      setBusy(false);
    }
  }

  async function disconnect(behavior: 'pause' | 'fallback') {
    if (busy) return;
    setBusy(true);
    setFeedback(null);
    try {
      const result = await operation<{ connected: boolean; automationPaused: boolean; remoteDisconnected?: boolean }>(
        slug,
        'whatsapp/disconnect',
        'POST',
        { behavior },
      );
      setConnection(prev => ({
        ...prev,
        connected: false,
        accountId: null,
        phone: null,
        automationPaused: result.automationPaused,
      }));
      setTemplates(null);
      setFeedback({
        text: result.automationPaused
          ? 'WhatsApp próprio desconectado e envios automáticos pausados para esta barbearia.'
          : 'WhatsApp próprio desconectado. Os envios voltaram para o canal padrão da plataforma.',
        error: false,
      });
      router.refresh();
    } catch (err) {
      setFeedback({
        text: err instanceof Error ? err.message : 'Não foi possível atualizar a configuração do WhatsApp.',
        error: true,
      });
    } finally {
      setBusy(false);
    }
  }

  async function checkTemplates() {
    if (checkingTemplates) return;
    setCheckingTemplates(true);
    setFeedback(null);
    try {
      const result = await operation<{ source: string; templates: TemplateStatusItem[] }>(
        slug,
        'whatsapp/templates',
        'GET',
      );
      setTemplates(result.templates);
      if (!result.templates.length) {
        setFeedback({
          text: 'Nenhuma conta de WhatsApp ativa configurada para consultar os templates.',
          error: true,
        });
      }
    } catch (err) {
      setFeedback({
        text: err instanceof Error ? err.message : 'Não foi possível consultar os templates na Zernio.',
        error: true,
      });
    } finally {
      setCheckingTemplates(false);
    }
  }

  async function sendTestMessage(event: React.FormEvent<HTMLFormElement>) {
    event.preventDefault();
    if (testing) return;
    const trimmed = testPhone.trim();
    if (!trimmed) {
      setTestFeedback({ text: 'Informe o número de WhatsApp de destino para o teste.', error: true });
      return;
    }
    setTesting(true);
    setTestFeedback(null);
    try {
      const result = await operation<{ sent: boolean; templateName: string; source: string }>(
        slug,
        'whatsapp/test',
        'POST',
        { to: trimmed, templateKey: testTemplateKey },
      );
      setTestFeedback({
        text: `Mensagem de teste enviada pelo template "${result.templateName}" (${result.source === 'tenant' ? 'WhatsApp próprio' : 'canal padrão da plataforma'}).`,
        error: false,
      });
    } catch (err) {
      setTestFeedback({
        text: err instanceof Error ? err.message : 'Não foi possível enviar a mensagem de teste.',
        error: true,
      });
    } finally {
      setTesting(false);
    }
  }

  const badgeLabel = connection.connected
    ? 'WhatsApp próprio ativo'
    : connection.automationPaused
      ? 'Automação pausada'
      : connection.globalFallbackConfigured
        ? 'Canal padrão da plataforma'
        : 'Aguardando conexão';

  return (
    <section className="panel" aria-label="Conexão do WhatsApp Business da barbearia">
      <div className="catalog-card-head">
        <div>
          <h2>WhatsApp Business da barbearia</h2>
          <p>
            {connection.connected
              ? `As confirmações e os lembretes desta barbearia estão saindo pelo seu próprio WhatsApp Business (${connection.phone ?? connection.accountId}).`
              : connection.automationPaused
                ? 'Os envios automáticos de WhatsApp estão pausados para esta barbearia. Conecte seu WhatsApp Business ou reative o canal padrão da plataforma.'
                : connection.globalFallbackConfigured
                  ? 'Esta barbearia envia mensagens automaticamente pelo canal oficial da plataforma. Se preferir, conecte abaixo o próprio WhatsApp Business da sua barbearia.'
                  : 'Conecte o WhatsApp Business da sua barbearia para disparar confirmações imediatas e lembretes pelo seu próprio número.'}
          </p>
        </div>
        <span className={`catalog-badge ${hasActiveChannel ? 'active' : 'inactive'}`}>
          {badgeLabel}
        </span>
      </div>

      {feedback && (
        <p role={feedback.error ? 'alert' : 'status'} aria-live="polite">
          {feedback.text}
        </p>
      )}

      {canManage && connection.platformConfigured && (
        <div className="catalog-actions" style={{ marginTop: '12px', flexWrap: 'wrap', gap: '12px' }}>
          {!connection.connected ? (
            <>
              <label className="catalog-field" style={{ maxWidth: '420px' }}>
                Modo de conexão
                <select
                  name="whatsappConnectMode"
                  value={mode}
                  disabled={busy}
                  onChange={event => setMode(event.target.value === 'api' ? 'api' : 'coexistence')}
                >
                  <option value="coexistence">Coexistência (manter app WhatsApp Business no celular + QR Code)</option>
                  <option value="api">Cloud API exclusiva (número dedicado / número virtual homologado)</option>
                </select>
              </label>
              <button className="button" type="button" disabled={busy} onClick={() => void startConnect()}>
                {busy ? 'Abrindo autorização…' : 'Conectar meu WhatsApp Business'}
              </button>
              {connection.profileId && (
                <button className="button secondary" type="button" disabled={busy} onClick={() => void syncConnection(false)}>
                  {busy ? 'Sincronizando…' : 'Já conectei — Sincronizar conta'}
                </button>
              )}
              {connection.automationPaused && connection.globalFallbackConfigured && (
                <button className="button secondary" type="button" disabled={busy} onClick={() => void disconnect('fallback')}>
                  Reativar canal padrão da plataforma
                </button>
              )}
              {!connection.automationPaused && connection.globalFallbackConfigured && (
                <button className="button secondary" type="button" disabled={busy} onClick={() => void disconnect('pause')}>
                  Pausar envios automáticos
                </button>
              )}
            </>
          ) : (
            <>
              <button className="button secondary" type="button" disabled={busy} onClick={() => void syncConnection(false)}>
                {busy ? 'Sincronizando…' : 'Sincronizar e atualizar templates'}
              </button>
              <button className="button secondary" type="button" disabled={busy} onClick={() => void disconnect('pause')}>
                Desconectar e pausar envios
              </button>
              {connection.globalFallbackConfigured && (
                <button className="button secondary" type="button" disabled={busy} onClick={() => void disconnect('fallback')}>
                  Desconectar e usar canal padrão
                </button>
              )}
            </>
          )}
          {hasActiveChannel && (
            <button className="button secondary" type="button" disabled={checkingTemplates} onClick={() => void checkTemplates()}>
              {checkingTemplates ? 'Consultando templates…' : 'Verificar status dos templates'}
            </button>
          )}
        </div>
      )}

      {templates && templates.length > 0 && (
        <div style={{ marginTop: '16px' }} aria-label="Status dos templates na Zernio">
          <h3>Templates na Zernio / Meta</h3>
          <div className="catalog-list" style={{ marginTop: '8px' }}>
            {templates.map(tpl => {
              const info = describeTemplateStatus(tpl.status);
              return (
                <div className="catalog-card" key={`${tpl.name}:${tpl.language ?? ''}`}>
                  <div className="catalog-card-head">
                    <div>
                      <strong>{tpl.name}</strong>
                      {tpl.language && <p className="catalog-meta"><span>Idioma: {tpl.language}</span></p>}
                    </div>
                    <span className={`catalog-badge ${info.active ? 'active' : 'inactive'}`}>
                      {info.label}
                    </span>
                  </div>
                </div>
              );
            })}
          </div>
        </div>
      )}

      {canManage && connection.platformConfigured && hasActiveChannel && (
        <form noValidate onSubmit={event => void sendTestMessage(event)} style={{ marginTop: '20px', borderTop: '1px solid var(--dash-border, rgba(146, 111, 40, 0.2))', paddingTop: '16px' }}>
          <h3>Enviar mensagem de teste</h3>
          <p className="catalog-meta">
            Valide o disparo real pela Zernio antes de atender clientes. Requer que o template selecionado esteja aprovado pela Meta.
          </p>
          <div className="catalog-actions" style={{ marginTop: '12px', flexWrap: 'wrap', gap: '12px', alignItems: 'flex-end' }}>
            <label className="catalog-field" style={{ maxWidth: '260px' }}>
              WhatsApp de destino
              <input
                type="tel"
                name="testPhone"
                placeholder="(11) 99999-9999 ou +5511999999999"
                value={testPhone}
                disabled={testing}
                maxLength={32}
                onChange={event => setTestPhone(event.target.value)}
              />
            </label>
            <label className="catalog-field" style={{ maxWidth: '300px' }}>
              Template de teste
              <select
                name="testTemplateKey"
                value={testTemplateKey}
                disabled={testing}
                onChange={event => setTestTemplateKey(event.target.value as TestTemplateKey)}
              >
                <option value="booking.confirmation">Confirmação de agendamento (cliente)</option>
                <option value="booking.customer_reminder">Lembrete 1h antes (cliente)</option>
                <option value="booking.barber_reminder">Próximo cliente 15 min antes (barbeiro)</option>
                <option value="booking.otp">Código de verificação OTP (cliente)</option>
              </select>
            </label>
            <button className="button secondary" type="submit" disabled={testing}>
              {testing ? 'Enviando teste…' : 'Enviar teste agora'}
            </button>
          </div>
          {testFeedback && (
            <p role={testFeedback.error ? 'alert' : 'status'} aria-live="polite" style={{ marginTop: '8px' }}>
              {testFeedback.text}
            </p>
          )}
        </form>
      )}

      {!connection.platformConfigured && (
        <p>
          A integração de WhatsApp ainda não foi habilitada no servidor. Fale com o suporte da plataforma para ativar o canal.
        </p>
      )}
    </section>
  );
}
