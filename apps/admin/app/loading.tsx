import '../components/admin.css';

export default function Loading() {
  return (
    <div className="admin-app" aria-busy="true">
      <aside className="admin-sidebar" aria-hidden="true">
        <div className="admin-skeleton admin-skeleton-dark" style={{ height: 42, width: '78%' }} />
        <div style={{ display: 'grid', gap: 10, marginTop: 40 }}>
          <div className="admin-skeleton admin-skeleton-dark" style={{ height: 38 }} />
          <div className="admin-skeleton admin-skeleton-dark" style={{ height: 38 }} />
          <div className="admin-skeleton admin-skeleton-dark" style={{ height: 38 }} />
          <div className="admin-skeleton admin-skeleton-dark" style={{ height: 38 }} />
        </div>
      </aside>
      <div className="admin-workspace">
        <div className="admin-topbar" aria-hidden="true">
          <div className="admin-skeleton" style={{ height: 16, width: 220 }} />
          <div className="admin-skeleton" style={{ height: 16, width: 140 }} />
        </div>
        <main className="admin-content">
          <span className="sr-only" role="status" aria-live="polite">
            Carregando a administração…
          </span>
          <div className="admin-skeleton" style={{ height: 34, width: 260, marginBottom: 12 }} aria-hidden="true" />
          <div className="admin-skeleton" style={{ height: 16, width: 'min(520px, 90%)', marginBottom: 32 }} aria-hidden="true" />
          <div className="admin-metrics" aria-hidden="true">
            <div className="admin-skeleton" style={{ height: 128, borderRadius: 12 }} />
            <div className="admin-skeleton" style={{ height: 128, borderRadius: 12 }} />
            <div className="admin-skeleton" style={{ height: 128, borderRadius: 12 }} />
            <div className="admin-skeleton" style={{ height: 128, borderRadius: 12 }} />
          </div>
          <div className="admin-skeleton" style={{ height: 280, borderRadius: 12 }} aria-hidden="true" />
        </main>
      </div>
    </div>
  );
}
