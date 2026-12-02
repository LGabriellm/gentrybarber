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
    title: 'Termos de Uso',
    description:
      'Condições gerais de utilização do site institucional, plataformas web e soluções digitais desenvolvidas pela Gentry Hub.',
    path: '/termos',
  });
}

export default async function TermsOfUsePage() {
  const incoming = await headers();
  const host = resolvePublicHostname(incoming);
  const apexKind = classifyPlatformApexHost(host);

  if (!apexKind) notFound();
  if (apexKind === 'www') {
    const domain = resolvePlatformDomain();
    if (domain) permanentRedirect(`https://${domain}/termos`);
  }

  const config = getHubSiteConfig();

  return (
    <HubLegalLayout title="Termos de Uso" updatedAt="Dezembro de 2026">
      <p>
        Estes Termos de Uso regulam o acesso ao site institucional da <strong>{config.brandName}</strong> (
        <strong>{config.domain}</strong>) e o uso geral das plataformas digitais, sistemas sob medida e serviços
        disponibilizados pela empresa.
      </p>

      <h2>1. Objeto e escopo</h2>
      <p>
        A {config.brandName} desenvolve e opera soluções digitais sob medida, incluindo aplicações web, sistemas de
        gestão empresarial, sites institucionais e integrações oficiais de comunicação. Projetos personalizados e
        assinaturas de plataformas próprias podem contar com propostas comerciais e contratos específicos que
        complementam estes Termos.
      </p>

      <h2>2. Uso adequado e contas de acesso</h2>
      <ul>
        <li>
          O usuário compromete-se a fornecer informações verídicas e utilizar os ambientes digitais de forma lícita,
          ética e compatível com sua finalidade operacional.
        </li>
        <li>
          Credenciais de acesso aos painéis administrativos são pessoais e intransferíveis, cabendo ao titular manter
          sua confidencialidade.
        </li>
        <li>
          É vedada qualquer tentativa de acesso não autorizado, engenharia reversa, sobrecarga intencional ou envio de
          comunicações não solicitadas por meio das nossas integrações.
        </li>
      </ul>

      <h2>3. Propriedade intelectual</h2>
      <p>
        A marca <strong>{config.brandName}</strong>, seu brasão, código-fonte das plataformas proprietárias, textos e
        elementos gráficos deste site são protegidos pela legislação de propriedade intelectual. Nos projetos sob
        medida, a titularidade e o licenciamento seguem o estabelecido no respectivo contrato comercial.
      </p>

      <h2>4. Disponibilidade e suporte</h2>
      <p>
        Empregamos práticas modernas de engenharia, monitoramento e backups para manter elevada disponibilidade dos
        serviços. Eventuais janelas de manutenção preventiva ou atualizações de segurança são conduzidas buscando o
        menor impacto possível à operação dos clientes.
      </p>

      <h2>5. Privacidade e contato</h2>
      <p>
        O tratamento de dados pessoais segue o disposto em nossa{' '}
        <a href="/privacidade">Política de Privacidade</a>. Dúvidas, solicitações comerciais ou suporte técnico podem
        ser direcionados ao e-mail oficial <a href={`mailto:${config.supportEmail}`}>{config.supportEmail}</a>.
      </p>
    </HubLegalLayout>
  );
}
