export default function PublicLoading() {
  return (
    <main role="status" aria-live="polite" style={{ minHeight: '60vh', display: 'grid', placeItems: 'center', fontFamily: 'system-ui, sans-serif' }}>
      <p style={{ margin: 0, fontSize: 14, opacity: 0.65 }}>Carregando site…</p>
    </main>
  );
}
