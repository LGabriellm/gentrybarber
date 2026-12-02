import type { Metadata } from 'next';
import { headers } from 'next/headers';
import { notFound, permanentRedirect } from 'next/navigation';
import { HubLegalLayout } from '../../components/hub-legal-layout';
import { classifyPlatformApexHost, resolvePlatformDomain, resolvePublicHostname } from '../../lib/hostname';
import { buildHubMetadata, getHubSiteConfig } from '../../lib/hub-site';

export const dynamic = 'force-dynamic';

export async function generateMetadata(): Promise<Metadata> {
  const incoming = await headers();
  const host = resolvePublicHostname(incoming);
  if (!classifyPlatformApexHost(host)) {
    return { title: 'Página não encontrada', robots: { index: false, follow: false } };
  }
  return buildHubMetadata({
    title: 'Política de Privacidade',
    description:
      'Como a Gentry Hub coleta, utiliza, protege e exclui dados pessoais em suas soluções digitais e comunicações oficiais via WhatsApp Business, em conformidade com a LGPD.',
    path: '/privacidade',
  });
}

export default async function PrivacyPolicyPage() {
  const incoming = await headers();
  const host = resolvePublicHostname(incoming);
  const apexKind = classifyPlatformApexHost(host);

  if (!apexKind) notFound();
  if (apexKind === 'www') {
    const domain = resolvePlatformDomain();
    if (domain) permanentRedirect(`https://${domain}/privacidade`);
  }

  const config = getHubSiteConfig();

  return (
    <HubLegalLayout title="Política de Privacidade" updatedAt="Dezembro de 2026">
      <p>
        A <strong>{config.brandName}</strong> (<strong>{config.domain}</strong>) é uma empresa de soluções digitais
        dedicada ao desenvolvimento e operação de plataformas web, sistemas sob medida, sites institucionais e
        automações de atendimento. Esta Política de Privacidade descreve como tratamos dados pessoais em conformidade
        com a Lei Geral de Proteção de Dados Pessoais (LGPD — Lei nº 13.709/2018).
      </p>

      <h2>1. Dados que coletamos e finalidades</h2>
      <p>Coletamos apenas os dados estritamente necessários para a prestação dos nossos serviços digitais:</p>
      <ul>
        <li>
          <strong>Contato comercial e suporte:</strong> nome, e-mail, telefone e informações enviadas voluntariamente
          quando você entra em contato com nossa equipe.
        </li>
        <li>
          <strong>Operação de plataformas gerenciadas (como o GentryBarber):</strong> dados cadastrais de contas
          administrativas, profissionais e agendamentos realizados pelos usuários finais das empresas contratantes.
        </li>
        <li>
          <strong>Registros técnicos de segurança:</strong> endereço IP, data/hora de acesso e cabeçalhos técnicos
          necessários para proteção contra abusos, prevenção a fraudes e estabilidade do serviço.
        </li>
      </ul>

      <h2>2. Comunicações via WhatsApp Business (Meta Cloud API)</h2>
      <p>
        Utilizamos canais oficiais compatíveis com a plataforma WhatsApp Business da Meta para atendimento solicitado
        e envio de mensagens transacionais (como confirmações de agendamento, lembretes de horário e avisos
        operacionais):
      </p>
      <ul>
        <li>
          As notificações automatizadas por WhatsApp dependem de <strong>consentimento explícito prévio (opt-in)</strong>{' '}
          do titular.
        </li>
        <li>
          Não enviamos mensagens em massa não solicitadas nem comercializamos listas de contatos.
        </li>
        <li>
          Você pode revogar o consentimento (opt-out) a qualquer momento respondendo à conversa ou solicitando pelo
          e-mail <a href={`mailto:${config.supportEmail}`}>{config.supportEmail}</a>.
        </li>
      </ul>

      <h2>3. Compartilhamento e operadores de infraestrutura</h2>
      <p>
        Não vendemos dados pessoais. O compartilhamento ocorre exclusivamente com provedores estritamente necessários
        para operar nossas soluções digitais — como hospedagem em nuvem, banco de dados, e-mail transacional e API
        oficial de mensageria — sempre sob obrigações contratuais de confidencialidade e segurança.
      </p>

      <h2>4. Isolamento, segurança e retenção</h2>
      <p>
        Adotamos isolamento lógico rigoroso entre empresas contratantes (multi-tenancy), criptografia em trânsito via
        HTTPS/TLS, autenticação segura, controle de acesso baseado em permissões e auditoria de operações críticas.
        Os dados são mantidos apenas pelo tempo necessário para cumprir suas finalidades legítimas e obrigações legais.
      </p>

      <h2>5. Direitos do titular e solicitação de exclusão de dados</h2>
      <p>
        Nos termos da LGPD, você pode solicitar a qualquer momento a confirmação da existência de tratamento, o acesso,
        a correção, a portabilidade, a revogação de consentimento ou a <strong>exclusão definitiva dos seus dados
        pessoais</strong>.
      </p>
      <p>
        Para exercer qualquer um desses direitos ou solicitar exclusão de dados, envie uma mensagem para o nosso canal
        oficial de privacidade: <a href={`mailto:${config.supportEmail}`}>{config.supportEmail}</a>. Respondemos às
        solicitações dentro dos prazos previstos em lei.
      </p>
    </HubLegalLayout>
  );
}
