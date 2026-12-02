'use client';

import { useEffect } from 'react';

export default function ErrorPage({ error, reset }: { error: Error & { digest?: string }; reset: () => void }) {
  useEffect(() => {
    if (error?.digest) {
      console.error('Public site render error', { digest: error.digest });
    }
  }, [error]);

  return (
    <main className="error-page">
      <span className="eyebrow">Instabilidade temporária</span>
      <h1>Não foi possível carregar este site agora.</h1>
      <p>O serviço está passando por uma instabilidade momentânea. Tente novamente em alguns segundos.</p>
      <button className="button" onClick={reset}>Tentar novamente</button>
    </main>
  );
}

