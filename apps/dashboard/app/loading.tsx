export default function DashboardLoading() {
  return (
    <main className="dash-skeleton-shell" aria-busy="true">
      <span className="sr-only" role="status" aria-live="polite">
        Carregando seu espaço de trabalho…
      </span>
      <div className="dash-skeleton dash-skeleton-topbar" aria-hidden="true" />
      <div className="dash-skeleton" style={{ height: 148, borderRadius: 18, marginBottom: 28 }} aria-hidden="true" />
      <div className="dash-skeleton dash-skeleton-subtitle" style={{ width: 'min(360px, 85%)', marginBottom: 20 }} aria-hidden="true" />
      <div className="dash-skeleton-grid" aria-hidden="true">
        <div className="dash-skeleton dash-skeleton-card" />
        <div className="dash-skeleton dash-skeleton-card" />
        <div className="dash-skeleton dash-skeleton-card" />
        <div className="dash-skeleton dash-skeleton-card" />
      </div>
    </main>
  );
}
