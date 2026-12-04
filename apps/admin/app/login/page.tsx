import { companyName } from "@platform/config";
import { AuthForm } from "@platform/web-kit/auth-form";
export default async function Page({
  searchParams,
}: {
  searchParams: Promise<{ token?: string }>;
}) {
  const { token } = await searchParams;
  const hub = companyName();
  return (
    <main className="auth-layout">
      <section className="auth-story">
        <a href="/" className="brand">
          <span className="brand-mark" aria-hidden="true">
            <img src="/brand/gentry-hub-crest.png" alt="" width={34} height={34} />
          </span>
          <span className="brand-name">{hub}</span>
        </a>
        <div>
          <span className="eyebrow">Administração global</span>
          <h1>
            O seu próximo
            <br />
            capítulo começa
            <br />
            aqui.
          </h1>
          <p>
            Controle central dos serviços, clientes, planos, operações e sites
            da {hub}.
          </p>
        </div>
        <small>Seu sistema é nosso. Sua identidade é sua.</small>
      </section>
      <section className="auth-content">
        <span className="eyebrow">Acesso administrativo</span>
        <h2>Bem-vindo de volta.</h2>
        <p>Entre com uma conta de administração global.</p>
        <AuthForm mode="login" token={token} allowRegister={false} />
      </section>
    </main>
  );
}
