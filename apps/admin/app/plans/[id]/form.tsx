'use client';
import { useState } from 'react';
import { useRouter } from 'next/navigation';
import { featureLabels } from '@platform/web-kit';
import { updatePlanAction, deletePlanAction, updatePlanFeaturesAction } from './actions';
import type { AdminPlan } from '../../../components/admin-data';

export interface PlanFeatureItem {
  id: string;
  key: string;
  name: string;
  description: string | null;
  enabled: boolean;
  limit: number | null;
}

export function EditPlanForm({ plan, initialFeatures }: { plan: AdminPlan; initialFeatures: PlanFeatureItem[] }) {
  const router = useRouter();
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [success, setSuccess] = useState<string | null>(null);
  const [confirmDelete, setConfirmDelete] = useState(false);

  const [features, setFeatures] = useState<PlanFeatureItem[]>(initialFeatures);
  const [featuresBusy, setFeaturesBusy] = useState(false);
  const [featuresError, setFeaturesError] = useState<string | null>(null);
  const [featuresSuccess, setFeaturesSuccess] = useState<string | null>(null);

  function toggleFeature(key: string) {
    setFeatures(prev => prev.map(item => item.key === key ? { ...item, enabled: !item.enabled } : item));
  }

  function updateLimit(key: string, raw: string) {
    const parsed = raw.trim() ? Number.parseInt(raw, 10) : null;
    setFeatures(prev => prev.map(item => item.key === key ? { ...item, limit: parsed && Number.isFinite(parsed) ? parsed : null } : item));
  }

  return <div className="admin-editor-stack">
    <form className="admin-form admin-panel" onSubmit={async event => {
      event.preventDefault();
      if (busy) return;
      const formData = new FormData(event.currentTarget);
      setBusy(true); setError(null); setSuccess(null);
      try {
        const result = await updatePlanAction(plan.id, formData);
        if (result.error) setError(result.error);
        else { setSuccess('Plano atualizado.'); router.refresh(); }
      } catch { setError('Não foi possível atualizar o plano. Tente novamente mais tarde.'); }
      finally { setBusy(false); }
    }}>
      <fieldset disabled={busy}><legend>Informações comerciais</legend><div className="admin-form-grid">
        <label>Identificador interno<input value={plan.key} readOnly /><small>O identificador é preservado para manter referências existentes.</small></label>
        <label>Nome do plano<input name="name" required minLength={2} maxLength={120} defaultValue={plan.name} /></label>
        <label style={{ gridColumn: '1 / -1' }}>Descrição<input name="description" maxLength={500} defaultValue={plan.description ?? ''} placeholder="Descrição opcional visível apenas no painel administrativo" /></label>
      </div></fieldset>
      <fieldset disabled={busy}><legend>Valores (em centavos)</legend><div className="admin-form-grid">
        <label>Mensalidade<input type="number" min="0" name="monthlyPriceCents" required defaultValue={plan.monthlyPriceCents} /><small>ex: 9900 para R$ 99,00</small></label>
        <label>Taxa de Implantação<input type="number" min="0" name="setupFeeCents" required defaultValue={plan.setupFeeCents} /></label>
        <label>Design Personalizado<input type="number" min="0" name="customDesignFeeCents" required defaultValue={plan.customDesignFeeCents} /></label>
      </div></fieldset>
      <fieldset disabled={busy}><legend>Disponibilidade</legend><div className="admin-form-grid">
        <label className="admin-checkbox"><input type="checkbox" name="active" defaultChecked={plan.active} />Disponível para novos ambientes<small>Desativar impede que novas barbearias selecionem este plano. Barbearias existentes não são afetadas.</small></label>
      </div></fieldset>
      {error && <p className="admin-feedback" role="alert" aria-label="Erro ao salvar">{error}</p>}
      {success && <p className="admin-save-success" role="status">{success}</p>}
      <div className="admin-form-actions"><a href="/plans">Voltar à lista</a><button className="button" type="submit" disabled={busy}>{busy ? 'Salvando…' : 'Salvar plano'}</button></div>
    </form>

    <section className="admin-panel">
      <div className="admin-panel-heading">
        <div>
          <h2>Matriz de recursos do plano (Feature Engine)</h2>
          <p>Defina exatamente quais módulos este plano libera. Alterações passam a valer para todos os clientes vinculados (salvo overrides individuais).</p>
        </div>
      </div>
      <table className="admin-feature-table">
        <thead>
          <tr>
            <th>Recurso</th>
            <th>Chave</th>
            <th>Liberado</th>
            <th>Limite numérico (opcional)</th>
          </tr>
        </thead>
        <tbody>
          {features.map(item => (
            <tr key={item.key}>
              <td><strong>{featureLabels[item.key] ?? item.name}</strong></td>
              <td className="admin-mono">{item.key}</td>
              <td>
                <input
                  type="checkbox"
                  aria-label={`Habilitar ${item.key}`}
                  checked={item.enabled}
                  disabled={featuresBusy}
                  onChange={() => toggleFeature(item.key)}
                  style={{ width: 20, height: 20 }}
                />
              </td>
              <td>
                <input
                  type="number"
                  min={1}
                  max={100000}
                  disabled={featuresBusy || !item.enabled}
                  value={item.limit ?? ''}
                  onChange={e => updateLimit(item.key, e.target.value)}
                  placeholder="Ilimitado"
                  style={{ width: 120, height: 36 }}
                />
              </td>
            </tr>
          ))}
        </tbody>
      </table>
      {featuresError && <p className="admin-feedback" role="alert" style={{ marginTop: 16 }}>{featuresError}</p>}
      {featuresSuccess && <p className="admin-save-success" role="status" style={{ margin: '16px 24px 0' }}>{featuresSuccess}</p>}
      <div className="admin-form-actions">
        <span>{features.filter(f => f.enabled).length} de {features.length} módulos habilitados</span>
        <button
          type="button"
          className="button"
          disabled={featuresBusy}
          onClick={async () => {
            setFeaturesBusy(true);
            setFeaturesError(null);
            setFeaturesSuccess(null);
            try {
              const res = await updatePlanFeaturesAction(
                plan.id,
                features.map(f => ({ key: f.key, enabled: f.enabled, limit: f.limit })),
              );
              if (res.error) setFeaturesError(res.error);
              else {
                setFeaturesSuccess('Matriz de recursos atualizada com sucesso.');
                router.refresh();
              }
            } finally {
              setFeaturesBusy(false);
            }
          }}
        >
          {featuresBusy ? 'Salvando matriz…' : 'Salvar recursos do plano'}
        </button>
      </div>
    </section>

    <section className="admin-panel">
      <div className="admin-panel-heading"><div><h2>Remover plano</h2><p>Esta ação é irreversível. Somente planos sem barbearias vinculadas podem ser removidos.</p></div></div>
      {!confirmDelete
        ? <div className="admin-form-actions"><button type="button" className="button destructive" disabled={busy} onClick={() => setConfirmDelete(true)}>Remover plano</button></div>
        : <div className="admin-form-actions" style={{ gap: '0.75rem' }}>
            <span>Confirmar a remoção de <strong>{plan.name}</strong>?</span>
            <button type="button" className="button secondary" disabled={busy} onClick={() => setConfirmDelete(false)}>Cancelar</button>
            <button type="button" className="button destructive" disabled={busy} onClick={async () => {
              setBusy(true); setError(null); setSuccess(null);
              try {
                const result = await deletePlanAction(plan.id);
                if (result.error) { setError(result.error); setConfirmDelete(false); }
                else { router.push('/plans'); router.refresh(); }
              } catch { setError('Não foi possível remover o plano.'); setConfirmDelete(false); }
              finally { setBusy(false); }
            }}>{busy ? 'Removendo…' : 'Confirmar remoção'}</button>
          </div>
      }
    </section>
  </div>;
}
