import {
  activityStateLabels,
  lifecycleStageLabels,
  modeLabels,
  plural,
  trendLabels,
  type AtRiskRow,
} from '../../lib/analytics';

export type AtRiskFilters = {
  state: string;
  min_days: string;
  trend: string;
  plan: string;
  mode: string;
  stage: string;
};

export default function AtRiskTable({
  rows,
  total,
  page,
  filters,
  plans,
  onPage,
  onFilter,
}: {
  rows: AtRiskRow[];
  total: number;
  page: number;
  filters: AtRiskFilters;
  plans: { code: string; name: string }[];
  onPage: (page: number) => void;
  onFilter: (key: keyof AtRiskFilters, value: string) => void;
}) {
  return (
    <section className="card ai-risk-card">
      <h2>Empresas para revisión</h2>
      <div className="ai-risk-filters">
        <label>Estado<select className="input sm" value={filters.state} onChange={(event) => onFilter('state', event.target.value)}>
          <option value="">Todos los estados</option>
          {Object.entries(activityStateLabels)
            .filter(([code]) => code !== 'new' && code !== 'active')
            .map(([code, label]) => <option key={code} value={code}>{label}</option>)}
        </select></label>
        <label>Mínimo de días sin operar
          <input className="input sm" type="number" min="0" max="36500"
            value={filters.min_days}
            onChange={(event) => onFilter('min_days', event.target.value)} />
        </label>
        <label>Tendencia<select className="input sm" value={filters.trend} onChange={(event) => onFilter('trend', event.target.value)}>
          <option value="">Todas</option>
          {Object.entries(trendLabels).map(([code, label]) => (
            <option key={code} value={code}>{label}</option>
          ))}
        </select></label>
        <label>Plan<select className="input sm" value={filters.plan} onChange={(event) => onFilter('plan', event.target.value)}>
          <option value="">Todos</option>{plans.map((plan) => <option key={plan.code} value={plan.code}>{plan.name}</option>)}
        </select></label>
        <label>Modo<select className="input sm" value={filters.mode} onChange={(event) => onFilter('mode', event.target.value)}>
          <option value="">Todos</option>
          {Object.entries(modeLabels).map(([code, label]) => (
            <option key={code} value={code}>{label}</option>
          ))}
        </select></label>
        <label>Etapa<select className="input sm" value={filters.stage} onChange={(event) => onFilter('stage', event.target.value)}>
          <option value="">Todas</option>
          {Object.entries(lifecycleStageLabels).map(([code, label]) => (
            <option key={code} value={code}>{label}</option>
          ))}
        </select></label>
      </div>
      <div className="ai-scroll"><table className="table">
        <thead><tr>{[
          'Empresa', 'Estado', 'Días sin operar', 'Tendencia', 'Plan', 'Modo', 'Etapa', 'Razón principal',
        ].map((label) => <th key={label}>{label}</th>)}</tr></thead>
        <tbody>{rows.map((row) => <tr key={row.id}>
          <td><a href={`/plataforma/inteligencia/empresas/${row.id}`}>{row.name}</a></td><td>{activityStateLabels[row.activity_state] || row.activity_state}</td>
          <td>{row.days_without_activity ?? '—'}</td><td>{trendLabels[row.trend] || row.trend}</td>
          <td>{row.plan_name || 'Sin plan'}</td><td>{modeLabels[row.mode] || row.mode || 'Sin modo'}</td>
          <td>{lifecycleStageLabels[row.lifecycle_stage] || row.lifecycle_stage}</td><td>{row.reason}</td>
        </tr>)}</tbody>
      </table></div>
      <div className="ai-pagination">
        <button className="btn" disabled={page === 0} onClick={() => onPage(page - 1)}>Anterior</button>
        <span>{total ? `${page * 25 + 1}–${Math.min((page + 1) * 25, total)} de ${total}` : '0 empresas'}</span>
        <button className="btn" disabled={(page + 1) * 25 >= total} onClick={() => onPage(page + 1)}>Siguiente</button>
      </div>
      <span className="ai-visually-hidden">{plural(total, 'empresa', 'empresas')} en el resultado filtrado.</span>
    </section>
  );
}
