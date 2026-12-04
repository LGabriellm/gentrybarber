import Link from 'next/link';
import { Suspense } from 'react';
import { TenantNavigation } from '../../../../components/tenant-navigation';
import { WhatsAppConnection, type WhatsAppConnectionInfo } from '../../../../components/whatsapp-connection';
import { WhatsAppRetry } from '../../../../components/whatsapp-retry';
import '../../../../components/catalog.css';
import { companyName, platformName } from '@platform/config';
import type { WhatsAppNotificationView } from '@platform/types';
import type { ContextView, FeatureView } from '@platform/web-kit';
import { SignOutButton } from '@platform/web-kit/auth-form';
import { apiGet } from '@platform/web-kit/server';

type WhatsAppItem = WhatsAppNotificationView;

const statusLabels: Record<WhatsAppItem['status'], string> = {
  PENDING: 'Na fila',
  PROCESSING: 'Enviando',
  UNKNOWN: 'Aguardando confirmação manual',
  SENT: 'Enviado',
  SKIPPED: 'Não elegível',
  FAILED: 'Falha no envio',
};

const templateLabels: Record<string, string> = {
  'booking.confirmation': 'Confirmação de agendamento (cliente)',
  'booking.customer_reminder': 'Lembrete de corte — 1h antes (cliente)',
  'booking.barber_reminder': 'Próximo cliente — 15 min antes (barbeiro)',
  'booking.otp': 'Código de verificação OTP (cliente)',
};

function describeWhatsAppError(code: string): string {
  if (code.startsWith('PROVIDER_REJECTED')) {
    return 'O provedor de WhatsApp rejeitou o envio. Verifique a conta conectada e a aprovação dos templates.';
  }
  const map: Record<string, string> = {
    NOT_CONFIGURED: 'Nenhuma conta de WhatsApp (própria ou padrão da plataforma) está configurada.',
    INVALID_MESSAGE: 'Os dados da mensagem ou o telefone cadastrado não estão em formato válido.',
    PROVIDER_UNAUTHORIZED: 'A chave da Zernio (ZERNIO_API_KEY) foi recusada. Verifique as credenciais no servidor.',
    PROVIDER_FORBIDDEN: 'A conta conectada na Zernio não possui permissão para enviar esta mensagem na Meta.',
    ACCOUNT_OR_TEMPLATE_NOT_FOUND: 'Conta ou template não encontrado na Zernio. Sincronize a conta e os templates.',
    TEMPLATE_NOT_APPROVED: 'O template ainda não foi aprovado pela Meta ou não está disponível na conta conectada.',
    INVALID_RECIPIENT: 'O telefone de destino não está habilitado para receber mensagens no WhatsApp.',
    DELIVERY_FAILED: 'A entrega falhou no provedor de WhatsApp após o aceite inicial.',
    RATE_LIMITED: 'O provedor limitou temporariamente o envio; a fila aguardará antes de tentar novamente.',
    RESPONSE_UNKNOWN: 'A resposta do provedor foi interrompida; confirme antes de reenviar.',
    WORKER_INTERRUPTED: 'O processamento foi interrompido após iniciar a chamada externa; confirme antes de reenviar.',
    NO_LONGER_ELIGIBLE: 'O agendamento, o consentimento ou a automação mudou antes do horário do envio.',
  };
  return map[code] ?? `Motivo registrado: ${code}`;
}

function formatDateTime(value: string, timeZone: string) {
  return new Intl.DateTimeFormat('pt-BR', { dateStyle: 'short', timeStyle: 'short', timeZone }).format(new Date(value));
}

async function WhatsAppPage({ slug }: { slug: string }) {
  const basePath = `/v1/tenants/${encodeURIComponent(slug)}`;
  const [context, features] = await Promise.all([
    apiGet<ContextView>(`${basePath}/context`),
    apiGet<FeatureView[]>(`${basePath}/features`),
  ]);
  const canonicalBase = `/v1/tenants/${encodeURIComponent(context.tenant.slug)}`;
  const booking = features.some(feature => feature.key === 'booking' && feature.enabled);
  const whatsapp = features.some(feature => feature.key === 'whatsapp_automation' && feature.enabled);
  const permitted = context.permissions.includes('appointments.read') && context.permissions.includes('appointments.manage_all');
  const canRetry = context.permissions.includes('appointments.update');
  const canManageConnection = context.permissions.includes('team.manage');
  const allowed = booking && whatsapp && permitted;
  const data = allowed
    ? await apiGet<{ items: WhatsAppItem[]; timezone?: string; connection?: WhatsAppConnectionInfo }>(`${canonicalBase}/whatsapp`)
    : null;
  const hub = companyName();
  const name = platformName();
  const timeZone = data?.timezone || 'America/Sao_Paulo';

  const connection: WhatsAppConnectionInfo = data?.connection ?? {
    platformConfigured: false,
    globalFallbackConfigured: false,
    automationPaused: false,
    connected: false,
    profileId: null,
    accountId: null,
    phone: null,
  };

  return (
    <div className="shell catalog-shell">
      <header className="topbar">
        <Link className="brand" href="/">
          <span className="brand-mark" aria-hidden="true">
            <img src="/brand/gentry-hub-crest.png" alt="" width={34} height={34} />
          </span>
          <span className="brand-name">{hub}</span>
        </Link>
        <SignOutButton />
      </header>
      <main className="main">
        <Link className="catalog-back" href={`/?tenant=${encodeURIComponent(context.tenant.slug)}`}>
          ← Voltar ao painel
        </Link>
        <div className="intro">
          <span className="eyebrow">{context.tenant.name}</span>
          <h1>Mensagens de WhatsApp</h1>
          <p>
            Conecte o WhatsApp Business da sua barbearia ou utilize o canal padrão da plataforma para confirmações imediatas, lembretes ao cliente (1 hora antes) e avisos ao barbeiro (15 minutos antes).
          </p>
        </div>
        <TenantNavigation context={context} features={features} />
        {!allowed ? (
          <section className="panel">
            <h2>Acesso indisponível</h2>
            <p>
              {!permitted
                ? 'Seu acesso nesta barbearia não permite consultar os envios de WhatsApp.'
                : 'O recurso de automação de WhatsApp ainda não está habilitado para esta barbearia.'}
            </p>
          </section>
        ) : (
          <>
            <Suspense fallback={null}>
              <WhatsAppConnection slug={context.tenant.slug} initialConnection={connection} canManage={canManageConnection} />
            </Suspense>
            {!data?.items.length ? (
              <section className="panel">
                <h2>Nenhuma mensagem registrada</h2>
                <p>
                  As confirmações e os lembretes aparecem aqui quando um agendamento é confirmado ou remarcado. Para o lembrete de próximo cliente ao barbeiro, cadastre o WhatsApp no perfil do profissional.
                </p>
              </section>
            ) : (
              <>
                <p className="catalog-meta" aria-label="Resumo dos últimos envios">
                  <span>Últimos {data.items.length} registros</span>
                  <span>Enviadas: {data.items.filter(item => item.status === 'SENT').length}</span>
                  <span>Na fila: {data.items.filter(item => item.status === 'PENDING' || item.status === 'PROCESSING').length}</span>
                  <span>Falhas: {data.items.filter(item => item.status === 'FAILED').length}</span>
                  <span>Aguardando confirmação: {data.items.filter(item => item.status === 'UNKNOWN').length}</span>
                  <span>Não elegíveis: {data.items.filter(item => item.status === 'SKIPPED').length}</span>
                </p>
                <section className="catalog-list" aria-label="Histórico de mensagens por WhatsApp">
                  {data.items.map(item => (
                    <article className="catalog-card" key={item.id}>
                      <div className="catalog-card-head">
                        <div>
                          <h3>{templateLabels[item.templateKey] ?? item.templateKey}</h3>
                          <p className="catalog-meta">
                            <span>Criada em {formatDateTime(item.createdAt, timeZone)}</span>
                            <span>Programada para {formatDateTime(item.scheduledAt, timeZone)}</span>
                            <span>Tentativas: {item.attempts}</span>
                            {item.sentAt && <span>Enviada em {formatDateTime(item.sentAt, timeZone)}</span>}
                          </p>
                        </div>
                        <span className={`catalog-badge ${item.status === 'SENT' ? 'active' : 'inactive'}`}>
                          {statusLabels[item.status]}
                        </span>
                      </div>
                      {item.lastError && <p>{describeWhatsAppError(item.lastError)}</p>}
                      {item.status === 'FAILED' && canRetry && <WhatsAppRetry slug={context.tenant.slug} id={item.id} />}
                    </article>
                  ))}
                </section>
              </>
            )}
          </>
        )}
      </main>
      <footer className="footer">
        <span>{hub} · {name}</span>
        <span>{context.tenant.name}</span>
      </footer>
    </div>
  );
}

export const dynamic = 'force-dynamic';
export default async function Page({ params }: { params: Promise<{ slug: string }> }) {
  const { slug } = await params;
  return <WhatsAppPage slug={slug} />;
}
