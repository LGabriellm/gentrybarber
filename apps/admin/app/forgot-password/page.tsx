import { companyName } from '@platform/config';
import { AuthForm } from '@platform/web-kit/auth-form';
export default async function Page({ searchParams }: { searchParams: Promise<{ token?: string }> }) {
  const { token } = await searchParams;
  const hub = companyName();
  return <main className="auth-layout"><section className="auth-story"><a href="/" className="brand"><span className="brand-mark">{hub[0]}</span>{hub}</a><div><span className="eyebrow">Administração global</span><h1>O seu próximo<br/>capítulo começa<br/>aqui.</h1><p>Controle central dos serviços, clientes, planos, operações e sites da {hub}.</p></div><small>Seu sistema é nosso. Sua identidade é sua.</small></section><section className="auth-content"><span className="eyebrow">Acesso administrativo</span><h2>Vamos recuperar seu acesso.</h2><p>Enviaremos instruções para seu e-mail.</p><AuthForm mode="forgot" token={token} allowRegister={false}/></section></main>;
}
