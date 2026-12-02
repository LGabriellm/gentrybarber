'use client';
import Link from 'next/link';
import { SignOutButton } from '@platform/web-kit/auth-form';

export default function ErrorPage({ reset }: { reset: () => void }) {
  return (
    <main className="error-page">
      <span className="eyebrow">Não foi possível carregar</span>
      <h1>Vamos tentar novamente.</h1>
      <p>O serviço pode estar temporariamente indisponível ou sua conta pode não ter acesso a este recurso.</p>
      <div className="error-actions" style={{ display: 'flex', gap: 12, flexWrap: 'wrap', alignItems: 'center', marginTop: 16 }}>
        <button className="button" onClick={reset}>Tentar novamente</button>
        <Link href="/">Voltar ao início</Link>
        <SignOutButton />
      </div>
    </main>
  );
}
