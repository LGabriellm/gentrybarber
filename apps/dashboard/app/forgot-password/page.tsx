import { companyName, platformName } from '@platform/config';
import { AuthForm } from '@platform/web-kit/auth-form';
export default async function Page({ searchParams }: { searchParams: Promise<{ token?: string }> }) {
  const { token } = await searchParams;
  const hub = companyName();
  const product = platformName();
  return <main className="auth-layout"><section className="auth-story"><a href="/" className="brand"><span className="brand-mark" aria-hidden="true"><img src="/brand/gentry-hub-crest.png" alt="" width={34} height={34} /></span><span className="brand-name">{hub}</span></a><div><span className="eyebrow">{product} · Sua presença. Sua identidade.</span><h1>O seu próximo<br/>capítulo começa<br/>aqui.</h1><p>Um espaço para cuidar da sua marca, da sua operação e dos serviços contratados na {hub}.</p></div><small>Seu sistema é nosso. Sua identidade é sua.</small></section><section className="auth-content"><span className="eyebrow">Painel do cliente</span><h2>Vamos recuperar seu acesso.</h2><p>Enviaremos instruções para seu e-mail.</p><AuthForm mode="forgot" token={token}/></section></main>;
}
