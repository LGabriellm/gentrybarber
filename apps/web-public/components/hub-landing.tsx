import Link from 'next/link';
import { hubDisplayFont, hubSansFont } from '../lib/hub-fonts';
import { getHubSiteConfig } from '../lib/hub-site';
import {
  HubCopyEmailButton,
  HubFaqAccordion,
  HubHeader,
  HubScrollReveal,
  HubSolutionsExplorer,
  type HubFaqItem,
  type HubSolutionPillar,
} from './hub-site-client';
import './hub-site.css';

const SOLUTION_PILLARS: HubSolutionPillar[] = [
  {
    id: 'plataformas',
    title: 'Plataformas Web e SaaS',
    summary: 'Sistemas completos sob medida para operar vendas, agenda, equipe e clientes em escala.',
    detailLabel: 'Engenharia de produto digital',
    headline: 'A infraestrutura que organiza sua operação de ponta a ponta.',
    description:
      'Projetamos e construímos plataformas web sob medida com controle de acesso por perfil, painéis administrativos intuitivos, isolamento de dados e base preparada para o crescimento contínuo do negócio.',
    deliverables: [
      'Arquitetura multi-tenant e gestão centralizada de unidades, equipes e clientes',
      'Painéis operacionais rápidos, responsivos e pensados para a rotina real',
      'Modelagem segura de dados, auditoria de ações e backups automatizados',
    ],
    outcome: 'Sua empresa deixa de depender de planilhas soltas e passa a operar em um sistema próprio, estável e pronto para escalar.',
  },
  {
    id: 'automacao',
    title: 'Automação e WhatsApp Business',
    summary: 'Comunicação transacional oficial, lembretes inteligentes e fluxos integrados à sua operação.',
    detailLabel: 'Relacionamento e atendimento oficial',
    headline: 'Mensagens certas no momento certo, integradas ao seu sistema.',
    description:
      'Integramos canais oficiais como a API do WhatsApp Business (Meta Cloud API) e e-mail transacional com consentimento explícito, filas confiáveis e controle de entrega em tempo real.',
    deliverables: [
      'Confirmações automáticas, lembretes de atendimento e avisos operacionais',
      'Integração oficial com templates aprovados e respeito rigoroso à LGPD',
      'Rastreabilidade de entregas, reenvio seguro e proteção contra duplicidade',
    ],
    outcome: 'Redução de faltas, atendimento mais ágil e comunicação oficial com a identidade da sua marca.',
  },
  {
    id: 'presenca',
    title: 'Websites e Presença Digital',
    summary: 'Sites institucionais e páginas comerciais com identidade autoral, velocidade e SEO técnico.',
    detailLabel: 'Design editorial e performance',
    headline: 'Presença digital à altura da reputação da sua empresa.',
    description:
      'Cada interface nasce da identidade real da marca — com tipografia cuidada, carregamento imediato, domínio próprio com HTTPS automático e estrutura preparada para mecanismos de busca e conversão.',
    deliverables: [
      'Direção visual exclusiva, design responsivo e micro-interações sutis',
      'SEO técnico completo: metadados, dados estruturados, sitemap e Open Graph',
      'Experiência fluida em celulares e desktops, com acessibilidade desde a base',
    ],
    outcome: 'Uma vitrine confiável que transmite autoridade desde o primeiro acesso e converte visitantes em clientes.',
  },
  {
    id: 'integracoes',
    title: 'Sistemas Sob Medida e Integrações',
    summary: 'Conectamos APIs, meios de pagamento, domínios e fluxos internos em uma arquitetura limpa.',
    detailLabel: 'Arquitetura e nuvem',
    headline: 'Quando sua empresa precisa de algo que o software pronto não resolve.',
    description:
      'Desenvolvemos integrações seguras entre serviços internos e externos, portais dedicados e rotinas em nuvem com monitoramento, proteção contra abusos e evolução contínua sem interromper a operação.',
    deliverables: [
      'APIs documentadas, webhooks assinados e autenticação moderna',
      'Infraestrutura em nuvem de baixa latência no Brasil com deploy automatizado',
      'Acompanhamento técnico contínuo, observabilidade e suporte direto',
    ],
    outcome: 'Tecnologia desenhada exatamente para o processo do seu negócio, sem gambiarras nem travas de plataforma engessada.',
  },
];

const PROCESS_STEPS = [
  {
    num: '01',
    title: 'Diagnóstico',
    description: 'Mapeamos o fluxo real da sua empresa, os gargalos operacionais e o objetivo prático da solução.',
  },
  {
    num: '02',
    title: 'Arquitetura e design',
    description: 'Definimos interface, estrutura de dados, segurança e integrações antes de escrever a primeira linha.',
  },
  {
    num: '03',
    title: 'Engenharia e validação',
    description: 'Construímos com entregas transparentes, testes automatizados e validação ponta a ponta.',
  },
  {
    num: '04',
    title: 'Operação e evolução',
    description: 'Publicamos em ambiente produtivo com monitoramento, suporte direto e melhoria contínua.',
  },
];

const FAQ_ITEMS: HubFaqItem[] = [
  {
    id: 'sob-medida',
    question: 'A Gentry Hub cria apenas plataformas prontas ou também projetos sob medida?',
    answer:
      'Os dois. Mantemos produtos digitais próprios em produção — como o GentryBarber — e desenvolvemos soluções digitais sob medida para empresas que precisam de sistemas web, sites autorais, painéis operacionais e automações específicas para o seu modelo de negócio.',
  },
  {
    id: 'whatsapp',
    question: 'Como funciona a automação de WhatsApp nas soluções da Gentry Hub?',
    answer:
      'Utilizamos integrações oficiais compatíveis com o WhatsApp Business e a Meta Cloud API, sempre com consentimento explícito do cliente (opt-in), modelos de mensagem aprovados e possibilidade de cancelamento de recebimento a qualquer momento.',
  },
  {
    id: 'seguranca',
    question: 'Como a Gentry Hub protege os dados da minha empresa e dos meus clientes?',
    answer:
      'Aplicamos isolamento rigoroso de dados por empresa, criptografia em trânsito (HTTPS/TLS), controle de acesso por permissões, validação estrita de entradas e conformidade com a Lei Geral de Proteção de Dados (LGPD).',
  },
  {
    id: 'como-comecar',
    question: 'Como posso iniciar uma conversa sobre a solução que minha empresa precisa?',
    answer:
      'Basta enviar uma mensagem pelo nosso canal oficial de atendimento informando o segmento da sua empresa e o desafio que deseja resolver. Nossa equipe retorna com uma conversa inicial de diagnóstico técnico e comercial.',
  },
];

export function HubLanding({ nonce }: { nonce?: string }) {
  const config = getHubSiteConfig();
  const currentYear = new Date().getFullYear();

  const organizationLd = {
    '@context': 'https://schema.org',
    '@graph': [
      {
        '@type': 'Organization',
        '@id': `${config.origin}/#organization`,
        name: config.brandName,
        alternateName: 'GentryHub',
        url: `${config.origin}/`,
        logo: `${config.origin}/brand/gentry-hub-logo.png`,
        description:
          'A Gentry Hub é uma empresa de soluções digitais sob medida: desenvolve plataformas web, sistemas de gestão, automação de atendimento via WhatsApp Business e sites institucionais.',
        email: config.supportEmail,
        contactPoint: [
          {
            '@type': 'ContactPoint',
            contactType: 'customer support',
            email: config.supportEmail,
            ...(config.supportWhatsappDigits ? { telephone: `+${config.supportWhatsappDigits}` } : {}),
            areaServed: 'BR',
            availableLanguage: ['Portuguese'],
          },
        ],
      },
      {
        '@type': 'WebSite',
        '@id': `${config.origin}/#website`,
        url: `${config.origin}/`,
        name: config.brandName,
        publisher: { '@id': `${config.origin}/#organization` },
        inLanguage: 'pt-BR',
      },
    ],
  };

  return (
    <div className={`gh-site ${hubDisplayFont.variable} ${hubSansFont.variable}`}>
      <script
        nonce={nonce}
        type="application/ld+json"
        dangerouslySetInnerHTML={{ __html: JSON.stringify(organizationLd).replace(/</g, '\\u003c') }}
      />
      <HubScrollReveal />
      <a className="skip-link" href="#conteudo-principal">Pular para o conteúdo principal</a>

      <HubHeader brandName={config.brandName} dashboardUrl={config.dashboardUrl} isHome />

      <main id="conteudo-principal">
        {/* ── Hero ─────────────────────────────────────────────── */}
        <section className="gh-hero">
          <div className="gh-container gh-hero-grid">
            <div className="gh-hero-copy">
              <span className="gh-hero-kicker">
                <span className="gh-kicker-dot" aria-hidden="true" />
                Gentry Hub · Engenharia e Soluções Digitais
              </span>

              <h1 className="gh-hero-title">
                Criamos a solução digital que a sua empresa precisa.
              </h1>

              <p className="gh-hero-lead">
                Da ideia à operação em produção, desenhamos e construímos plataformas web,
                sistemas de gestão, automações oficiais de atendimento e presenças digitais sob medida
                com precisão técnica e estética atemporal.
              </p>

              <div className="gh-hero-actions">
                <a href="#contato" className="gh-btn gh-btn-primary">
                  Solicitar diagnóstico
                </a>
                <a href="#solucoes" className="gh-btn gh-btn-secondary">
                  Explorar soluções
                </a>
              </div>

              <div className="gh-hero-pillars" aria-label="Pilares da Gentry Hub">
                <div className="gh-pillar-item">
                  <strong>Arquitetura sob medida</strong>
                  <span>Sistemas pensados para o fluxo real do seu negócio.</span>
                </div>
                <div className="gh-pillar-item">
                  <strong>Operação confiável</strong>
                  <span>Segurança, privacidade LGPD e alta disponibilidade.</span>
                </div>
                <div className="gh-pillar-item">
                  <strong>Design autoral</strong>
                  <span>Interfaces limpas que elevam a percepção da sua marca.</span>
                </div>
              </div>
            </div>

            <div className="gh-stage" aria-label="Identidade Gentry Hub">
              <span className="gh-stage-frame" aria-hidden="true" />
              <span className="gh-stage-orbit" aria-hidden="true" />
              <div className="gh-stage-content">
                <img
                  src="/brand/gentry-hub-logo.png"
                  alt="Brasão e marca Gentry Hub"
                  width={300}
                  height={265}
                  className="gh-stage-logo"
                />
                <div className="gh-stage-caption">
                  <p>
                    Tecnologia sob medida, design rigoroso e infraestrutura moderna reunidos em um único parceiro digital.
                  </p>
                  <div className="gh-stage-tags">
                    <span>Plataformas SaaS</span>
                    <span>Sistemas Web</span>
                    <span>Automação WhatsApp</span>
                    <span>Sites Autorais</span>
                  </div>
                </div>
              </div>
            </div>
          </div>
        </section>

        {/* ── Soluções Interativas ─────────────────────────────── */}
        <section id="solucoes" className="gh-section" data-reveal="visible">
          <div className="gh-container">
            <div className="gh-section-head">
              <h2 className="gh-section-title">Soluções construídas para gerar resultado real.</h2>
              <p className="gh-section-desc">
                Selecione uma frente de atuação para ver o que entregamos e como estruturamos cada projeto digital.
              </p>
            </div>
            <HubSolutionsExplorer pillars={SOLUTION_PILLARS} />
          </div>
        </section>

        {/* ── Ecossistema em Produção (GentryBarber) ────────────── */}
        <section id="ecossistema" className="gh-showcase-band" data-reveal="visible">
          <div className="gh-container gh-showcase-grid">
            <div>
              <span className="gh-showcase-badge">Plataforma ativa no ecossistema Gentry Hub</span>
              <h2 className="gh-showcase-title">GentryBarber: tecnologia em produção todos os dias.</h2>
              <p className="gh-showcase-text">
                Além de projetos sob medida para empresas, a Gentry Hub opera plataformas verticais próprias.
                O GentryBarber reúne presença digital exclusiva, agendamento online, gestão de equipe,
                financeiro e comunicações automáticas via WhatsApp Business em uma única infraestrutura.
              </p>
              <div className="gh-hero-actions">
                <a href={config.dashboardUrl} className="gh-btn gh-btn-gold">
                  Acessar painel do cliente
                </a>
                <a href="#contato" className="gh-btn gh-btn-secondary">
                  Quero uma solução para meu segmento
                </a>
              </div>
            </div>

            <div className="gh-showcase-metrics">
              <article className="gh-dark-panel">
                <strong>Agendamento e catálogo</strong>
                <p>Fluxo público simples para clientes reservarem horários com confirmação imediata.</p>
              </article>
              <article className="gh-dark-panel">
                <strong>Mensagens via WhatsApp</strong>
                <p>Confirmações e lembretes transacionais automatizados com consentimento explícito.</p>
              </article>
              <article className="gh-dark-panel">
                <strong>Identidade própria</strong>
                <p>Domínios customizados com HTTPS automático e experiência visual exclusiva por negócio.</p>
              </article>
              <article className="gh-dark-panel">
                <strong>Isolamento e segurança</strong>
                <p>Dados separados por empresa, permissões granulares e conformidade contínua com a LGPD.</p>
              </article>
            </div>
          </div>
        </section>

        {/* ── Processo ─────────────────────────────────────────── */}
        <section id="processo" className="gh-section" data-reveal="visible">
          <div className="gh-container">
            <div className="gh-section-head">
              <h2 className="gh-section-title">Um método claro do primeiro alinhamento à operação.</h2>
              <p className="gh-section-desc">
                Cada entrega segue etapas objetivas, com visibilidade técnica e foco na estabilidade do negócio.
              </p>
            </div>

            <ol className="gh-process-grid" style={{ listStyle: 'none', margin: 0, padding: 0 }}>
              {PROCESS_STEPS.map(step => (
                <li key={step.num} className="gh-process-step">
                  <span className="gh-step-num" aria-hidden="true">{step.num}</span>
                  <h3>{step.title}</h3>
                  <p>{step.description}</p>
                </li>
              ))}
            </ol>
          </div>
        </section>

        {/* ── Perguntas Frequentes ─────────────────────────────── */}
        <section id="perguntas" className="gh-section" data-reveal="visible">
          <div className="gh-container">
            <div className="gh-section-head">
              <h2 className="gh-section-title">Perguntas frequentes</h2>
              <p className="gh-section-desc">
                Transparência sobre como projetamos, integramos e mantemos soluções digitais e canais oficiais.
              </p>
            </div>
            <HubFaqAccordion items={FAQ_ITEMS} />
          </div>
        </section>

        {/* ── Contato Oficial ──────────────────────────────────── */}
        <section id="contato" className="gh-section" data-reveal="visible">
          <div className="gh-container">
            <div className="gh-contact-card">
              <div>
                <h2 className="gh-section-title">Vamos tirar a sua solução digital do papel.</h2>
                <p className="gh-section-desc" style={{ marginTop: 14, marginBottom: 26 }}>
                  Conte qual processo sua empresa precisa estruturar, automatizar ou colocar no ar.
                  Nosso atendimento comercial e técnico responde diretamente pelos canais oficiais da {config.brandName}.
                </p>
                <div className="gh-hero-actions">
                  <a
                    href={`mailto:${config.supportEmail}?subject=${encodeURIComponent('Contato comercial — Gentry Hub')}`}
                    className="gh-btn gh-btn-primary"
                  >
                    Enviar e-mail agora
                  </a>
                  {config.supportWhatsappDigits && (
                    <a
                      href={`https://wa.me/${config.supportWhatsappDigits}?text=${encodeURIComponent('Olá! Gostaria de conversar sobre uma solução digital com a Gentry Hub.')}`}
                      target="_blank"
                      rel="noopener noreferrer"
                      className="gh-btn gh-btn-gold"
                    >
                      Conversar no WhatsApp
                    </a>
                  )}
                  <HubCopyEmailButton email={config.supportEmail} />
                </div>
              </div>

              <aside className="gh-contact-meta" aria-label="Informações institucionais e canais oficiais">
                <div className="gh-contact-row">
                  <span>Empresa</span>
                  <strong>{config.brandName} — Soluções Digitais</strong>
                </div>
                <div className="gh-contact-row">
                  <span>E-mail oficial de atendimento</span>
                  <a href={`mailto:${config.supportEmail}`}>{config.supportEmail}</a>
                </div>
                {config.supportWhatsappDigits && (
                  <div className="gh-contact-row">
                    <span>WhatsApp comercial</span>
                    <a
                      href={`https://wa.me/${config.supportWhatsappDigits}`}
                      target="_blank"
                      rel="noopener noreferrer"
                    >
                      {config.supportWhatsappDisplay ?? `+${config.supportWhatsappDigits}`}
                    </a>
                  </div>
                )}
                <div className="gh-contact-row">
                  <span>Domínio oficial</span>
                  <strong>{config.domain}</strong>
                </div>
                <div className="gh-contact-row">
                  <span>Atuação</span>
                  <strong>Brasil · Atendimento digital</strong>
                </div>
              </aside>
            </div>
          </div>
        </section>
      </main>

      {/* ── Footer ─────────────────────────────────────────────── */}
      <footer className="gh-footer">
        <div className="gh-container">
          <div className="gh-footer-grid">
            <div className="gh-footer-brand">
              <Link href="/" className="gh-brand">
                <img
                  src="/brand/gentry-hub-crest.png"
                  alt=""
                  width={34}
                  height={34}
                  className="gh-brand-crest"
                />
                <span className="gh-brand-text">
                  <span className="gh-brand-name">GENTRY HUB</span>
                  <span className="gh-brand-sub">Soluções Digitais</span>
                </span>
              </Link>
              <p>
                Desenvolvimento de plataformas web, sistemas sob medida, sites autorais e automações de atendimento
                com foco em segurança, performance e clareza operacional.
              </p>
            </div>

            <div className="gh-footer-col">
              <h4>Navegação</h4>
              <ul>
                <li><a href="#solucoes">Soluções</a></li>
                <li><a href="#ecossistema">Ecossistema GentryBarber</a></li>
                <li><a href="#processo">Como trabalhamos</a></li>
                <li><a href={config.dashboardUrl}>Área do cliente</a></li>
              </ul>
            </div>

            <div className="gh-footer-col">
              <h4>Institucional e legal</h4>
              <ul>
                <li><Link href="/privacidade">Política de Privacidade</Link></li>
                <li><Link href="/termos">Termos de Uso</Link></li>
                <li><a href={`mailto:${config.supportEmail}`}>{config.supportEmail}</a></li>
              </ul>
            </div>
          </div>

          <div className="gh-footer-bottom">
            <span>© {currentYear} {config.brandName}. Todos os direitos reservados.</span>
            <span>{config.domain} · Soluções digitais sob medida</span>
          </div>
        </div>
      </footer>
    </div>
  );
}
