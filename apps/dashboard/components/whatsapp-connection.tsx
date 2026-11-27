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
  const autoSynced = useRef(false);
  const connectedParam = searchParams.get('connected');

  const syncConnection = useCallback(async (silent = false) => {
    setBusy(true);
    if (!silent) setFeedback(null);
    try {
      const result = await operation<{ connected: boolean; accountId: string | null; phone: string | null; automationPaused?: boolean; templates?: { name: string; status: string }[] }>(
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
      if (result.connected) {
        const failedTemplates = result.templates?.filter(t => t.status.startsWith('FAILED')) ?? [];
        setFeedback({
          text: failedTemplates.length
            ? `WhatsApp Business conectado (${result.phone ?? result.accountId}), mas ${failedTemplates.length} template(s) precisam ser verificados.`
            : `WhatsApp Business conectado (${result.phone ?? result.accountId}) e templates sincronizados.`,
          error: failedTemplates.length > 0,
        });
      } else if (!silent) {
        setFeedback({
          text: 'Nenhuma conta de WhatsApp finalizada ainda neste perfil. Conclua a autorização oficial da Meta e tente novamente.',
          error: true,
        });
      }
      router.refresh();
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
      void syncConnection(false);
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
      const result = await operation<{ connected: boolean; automationPaused: boolean }>(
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
        <span className={`catalog-badge ${connection.connected || (!connection.automationPaused && connection.globalFallbackConfigured) ? 'active' : 'inactive'}`}>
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
        </div>
      )}

      {!connection.platformConfigured && (
        <p>
          A integração de WhatsApp ainda não foi habilitada no servidor. Fale com o suporte da plataforma para ativar o canal.
        </p>
      )}
    </section>
  );
}
