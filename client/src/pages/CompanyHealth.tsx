import { Link, useParams } from 'react-router-dom';
import { ErrorBox, Loading, PageHeader, useFetch } from '../components/ui';
import HealthHeader from '../components/analytics/HealthHeader';
import HealthMissing from '../components/analytics/HealthMissing';
import HealthReasons from '../components/analytics/HealthReasons';
import MilestoneTimeline from '../components/analytics/MilestoneTimeline';
import FollowUpPanel from '../components/analytics/FollowUpPanel';
import ChartFigure from '../components/analytics/ChartFigure';
import { activityStateLabels, plural } from '../lib/analytics';

type Health = {
  identity: { name: string; plan: string; mode: string; registered_at: string };
  lifecycle_stage: string; activity_state: string; days_without_activity: number | null;
  trend: string; median_gap_days: number | null; threshold_days: number | null;
  milestones: { type: string; at: string }[]; activity: { day: string; count: number }[];
  modules: { module: string; count: number; rate: number }[]; reasons: { text: string }[];
  missing: string[]; never_used_modules: string[];
  state_history: { at: string; from: string | null; to: string | null }[];
  state_history_available: boolean;
};

function ActivitySection({ rows }: { rows: Health['activity'] }) {
  return <ChartFigure title="Actividad significativa · últimos 90 días"
    summary={`${plural(rows.length, 'día', 'días')} observados; conteo diario de operaciones significativas.`}
    rows={rows.map((row) => ({ period: row.day, operations: row.count }))} kind="operations" />;
}

function ModuleSection({ data }: { data: Health }) {
  return <section className="card ai-card ai-health-section">
    <h2>Uso por módulo</h2>
    <p>La barra muestra el porcentaje de los últimos 30 días con actividad registrada en cada módulo.</p>
    <div className="ai-health-module-list">{data.modules.map((item) => (
      <div className="ai-health-module" key={item.module}>
      <span>{item.module}</span><span className="ai-track" aria-label={`${item.rate}% de los últimos 30 días`}>
        <i style={{ width: `${Math.min(100, item.rate)}%` }} />
      </span><strong>{item.rate}% · {plural(item.count, 'día', 'días')}</strong>
      </div>
    ))}</div>
    <h3>Módulos sin uso</h3>
    {data.never_used_modules.length ? <div className="ai-health-chips">
      {data.never_used_modules.map((module) => <span className="ai-chip" key={module}>{module}</span>)}
    </div> : <p>Todos los módulos registraron uso durante el período.</p>}
  </section>;
}

export default function CompanyHealth() {
  const { id = '' } = useParams();
  const health = useFetch<Health>(`/platform/analytics/companies/${id}/health`);
  if (health.loading && !health.data) return <main className="page ai-page"><Loading /></main>;
  if (health.error || !health.data) return <main className="page ai-page">
    <ErrorBox error={health.error || 'No se encontró la ficha de salud.'} />
    <Link className="btn" to="/plataforma/inteligencia?tab=En%20riesgo">Volver a empresas en riesgo</Link>
  </main>;
  const data = health.data;
  return <main className="page ai-page ai-health-page">
    <Link className="btn ai-health-back" to="/plataforma/inteligencia?tab=En%20riesgo">
      Volver a empresas en riesgo
    </Link>
    <PageHeader title="Ficha de salud" sub="Actividad y adopción de la empresa." />
    <HealthHeader name={data.identity.name} plan={data.identity.plan} mode={data.identity.mode}
      registeredAt={data.identity.registered_at} state={data.activity_state} stage={data.lifecycle_stage}
      trend={data.trend} daysWithoutActivity={data.days_without_activity} />
    <MilestoneTimeline milestones={data.milestones} />
    <ActivitySection rows={data.activity} />
    <section className="card ai-card ai-health-section ai-health-cadence">
      <h2>Cadencia y umbral de evaluación</h2>
      <p>Cadencia mediana: {data.median_gap_days == null ? 'Sin datos suficientes'
        : `${data.median_gap_days} ${data.median_gap_days === 1 ? 'día' : 'días'}`}.</p>
      <p>Umbral aplicado: {data.threshold_days == null ? 'Sin datos suficientes'
        : `${data.threshold_days} ${data.threshold_days === 1 ? 'día' : 'días'}`}.</p>
    </section>
    <ModuleSection data={data} />
    <HealthReasons reasons={data.reasons} />
    <HealthMissing items={data.missing} />
    <FollowUpPanel companyId={Number(id)} />
    <section className="card ai-card ai-health-section">
      <h2>Cambios de estado</h2>
      {data.state_history_available ? <ul>{data.state_history.map((event, index) => <li key={`${event.at}-${index}`}>
        {new Date(event.at).toLocaleString('es-DO')}: {activityStateLabels[event.from || ''] || 'Estado anterior'}
        {' → '}{activityStateLabels[event.to || ''] || 'Estado nuevo'}
      </li>)}</ul> : <p>No hay historial de cambios de estado disponible.</p>}
    </section>
  </main>;
}
