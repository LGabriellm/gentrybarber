export default function CatalogLoading() {
  return (
    <main className="dash-skeleton-shell" aria-busy="true">
      <span className="sr-only" role="status">Carregando os dados da barbearia…</span>
      <div className="dash-skeleton dash-skeleton-topbar" aria-hidden="true" />
      <div className="dash-skeleton dash-skeleton-title" aria-hidden="true" />
      <div className="dash-skeleton dash-skeleton-subtitle" aria-hidden="true" />
      <div className="dash-skeleton-pills" aria-hidden="true">
        <div className="dash-skeleton dash-skeleton-pill" />
        <div className="dash-skeleton dash-skeleton-pill" />
        <div className="dash-skeleton dash-skeleton-pill" />
        <div className="dash-skeleton dash-skeleton-pill" />
      </div>
      <div className="dash-skeleton-grid" aria-hidden="true">
        <div className="dash-skeleton dash-skeleton-card" />
        <div className="dash-skeleton dash-skeleton-card" />
        <div className="dash-skeleton dash-skeleton-card" />
        <div className="dash-skeleton dash-skeleton-card" />
      </div>
    </main>
  );
}
