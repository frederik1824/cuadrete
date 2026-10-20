import { activityStateLabels, lifecycleStageLabels, modeLabels, trendLabels } from '../../lib/analytics';

export default function HealthHeader({
  name, plan, mode, registeredAt, state, stage, trend, daysWithoutActivity,
}: {
  name: string; plan: string; mode: string; registeredAt: string;
  state: string; stage: string; trend: string; daysWithoutActivity: number | null;
}) {
  const formattedDate = registeredAt
    ? new Date(registeredAt).toLocaleDateString('es-DO') : 'Sin fecha disponible';
  return <header className="ai-card ai-health-header">
    <h1>{name}</h1>
    <p>{plan} · {modeLabels[mode] || 'Sin modo'} · Alta: {formattedDate}</p>
    <div className="ai-health-chips" aria-label="Estado de salud de la empresa">
      <span className={`ai-chip ai-state-${state}`}>{activityStateLabels[state] || 'Sin estado'}</span>
      <span className="ai-chip">{lifecycleStageLabels[stage] || 'Sin etapa'}</span>
      <span className="ai-chip">Tendencia: {trendLabels[trend] || trendLabels.insufficient_data}</span>
      <span className="ai-chip">{daysWithoutActivity == null ? 'Sin operaciones registradas'
        : `${daysWithoutActivity} ${daysWithoutActivity === 1 ? 'día' : 'días'} sin operar`}</span>
    </div>
  </header>;
}
