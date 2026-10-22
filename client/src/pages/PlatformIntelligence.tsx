import { useEffect, useMemo, useState } from 'react';
import { api, qs } from '../lib/api';
import { useLocation } from 'react-router-dom';
import {
  modeLabels,
  plural,
  type AtRiskResponse,
  type Cohort,
  type FunnelStage,
  type ModuleUsage as ModuleRow,
  type Overview,
  type TimePoint,
} from '../lib/analytics';
import { ErrorBox, Loading, PageHeader, useConfirm, useFetch, useToast } from '../components/ui';
import AnalyticsEmpty from '../components/analytics/AnalyticsEmpty';
import AnalyticsFilters from '../components/analytics/AnalyticsFilters';
import AtRiskTable, { type AtRiskFilters } from '../components/analytics/AtRiskTable';
import CohortTable from '../components/analytics/CohortTable';
import DistributionBars from '../components/analytics/DistributionBars';
import FunnelChart from '../components/analytics/FunnelChart';
import HelpTip from '../components/analytics/HelpTip';
import KpiCard from '../components/analytics/KpiCard';
import ModuleUsage from '../components/analytics/ModuleUsage';
import ResourcesPanel from '../components/analytics/ResourcesPanel';
import SettingsPanel from '../components/analytics/SettingsPanel';
import TasksBoard from '../components/analytics/TasksBoard';
import TimeSeriesChart from '../components/analytics/TimeSeriesChart';

const tabs = ['Resumen', 'Actividad', 'Retención', 'En riesgo', 'Seguimiento', 'Recursos', 'Configuración'];
const today = new Date().toISOString().slice(0, 10);
const initialFrom = new Date(Date.now() - 29 * 86400000).toISOString().slice(0, 10);
const emptyRiskFilters: AtRiskFilters = {
  state: '', min_days: '', trend: '', plan: '', mode: '', stage: '',
};

function readFilters() {
  const query = new URLSearchParams(window.location.search);
  return {
    from: query.get('from') || initialFrom,
    to: query.get('to') || today,
    plan: query.get('plan') || '',
    mode: query.get('mode') || '',
  };
}

function errorMessage(error: unknown) {
  return error instanceof Error ? error.message : 'No se pudieron cargar los datos.';
}

function historyAgeDays(historySince: string | null) {
  if (!historySince) return 0;
  const date = Date.parse(historySince);
  if (!Number.isFinite(date)) return 0;
  return Math.max(0, Math.floor((Date.now() - date) / 86400000));
}

function RetentionValue({ value, eligible }: { value: number | null; eligible: number }) {
  if (eligible > 0) return `${value ?? 0}%`;
  return '—';
}

function retentionDescription(eligible: number, windowText: string) {
  if (!eligible) return 'Aún ninguna empresa cumple la ventana completa.';
  return `${plural(eligible, 'empresa elegible', 'empresas elegibles')}; ${windowText}.`;
}

export default function PlatformIntelligence() {
  const routeLocation = useLocation();
  const [filters, setFilters] = useState(readFilters);
  const initialTab = new URLSearchParams(routeLocation.search).get('tab') || 'Resumen';
  const [tab, setTab] = useState(tabs.includes(initialTab) ? initialTab : 'Resumen');
  useEffect(() => {
    const requested = new URLSearchParams(routeLocation.search).get('tab') || 'Resumen';
    if (tabs.includes(requested)) setTab(requested);
  }, [routeLocation.search]);
  const [granularity, setGranularity] = useState('day');
  const [riskFilters, setRiskFilters] = useState(emptyRiskFilters);
  const [riskPage, setRiskPage] = useState(0);
  const [revision, setRevision] = useState(0);
  const [busy, setBusy] = useState(false);
  const [localError, setLocalError] = useState('');
  const query = useMemo(() => qs(filters), [filters]);
  const riskQuery = qs({
    ...filters,
    state: riskFilters.state,
    min_days: riskFilters.min_days,
    trend: riskFilters.trend,
    plan: riskFilters.plan,
    mode: riskFilters.mode,
    stage: riskFilters.stage,
    limit: 25,
    offset: riskPage * 25,
  });
  const overview = useFetch<Overview>(`/platform/analytics/overview${query}`, [revision]);
  const planList = useFetch<{ code: string; name: string }[]>('/platform/plans');
  const funnel = useFetch<{ stages: FunnelStage[] }>(`/platform/analytics/funnel${query}`, [revision]);
  const series = useFetch<TimePoint[]>(`/platform/analytics/timeseries${qs({ ...filters, granularity })}`, [revision]);
  const cohorts = useFetch<Cohort[]>(`/platform/analytics/cohorts${qs({ ...filters, months: 6 })}`, [revision]);
  const modules = useFetch<ModuleRow[]>(`/platform/analytics/modules${query}`, [revision]);
  const risk = useFetch<AtRiskResponse>(`/platform/analytics/at-risk${riskQuery}`, [revision]);
  const toast = useToast();
  const { confirm, dialog } = useConfirm();

  useEffect(() => {
    const params = new URLSearchParams({ ...filters, tab });
    window.history.replaceState(null, '', `${location.pathname}?${params.toString()}`);
  }, [filters, tab]);

  const updateFilter = (key: 'from' | 'to' | 'plan' | 'mode', value: string) => {
    setFilters((current) => ({ ...current, [key]: value }));
    setRiskPage(0);
  };
  const refresh = () => setRevision((value) => value + 1);
  const updateRiskFilter = (key: keyof AtRiskFilters, value: string) => {
    setRiskFilters((current) => ({ ...current, [key]: value }));
    setRiskPage(0);
  };
  const runAdminAction = async (action: 'evaluate' | 'backfill') => {
    const label = action === 'evaluate'
      ? 'reevaluar el estado de las empresas'
      : 'reconstruir el histórico de actividad';
    if (!await confirm(`¿Deseas ${label}? Esta tarea puede tardar unos minutos.`, false)) return;
    setBusy(true);
    setLocalError('');
    try {
      const result = await api.post<{ processed?: number }>(`/platform/analytics/${action}`);
      const verb = action === 'evaluate' ? 'Evaluación' : 'Reconstrucción';
      const count = result.processed === undefined ? '' : ` · ${result.processed} empresas`;
      toast(`${verb} completada${count}`);
      refresh();
    } catch (error) {
      const message = errorMessage(error);
      setLocalError(message);
      toast(message, 'error');
    } finally {
      setBusy(false);
    }
  };

  const data = overview.data;
  const plans = (planList.data || []).map((plan) => ({ code: plan.code, name: plan.name }));
  const activeError = tab === 'Actividad' ? series.error || modules.error
    : tab === 'Retención' ? cohorts.error
      : tab === 'En riesgo' ? risk.error
        : tab === 'Resumen' ? funnel.error : '';
  const error = localError || overview.error || planList.error || activeError;
  const retry = () => {
    setLocalError('');
    refresh();
  };

  return (
    <div className="page ai-page">
      <PageHeader
        title="Inteligencia y retención de clientes"
        sub="Métricas agregadas por empresa para ayudar a orientar la adopción y el seguimiento."
        actions={<>
          <button className="btn" onClick={refresh}>Actualizar</button>
          <button className="btn" disabled={busy} onClick={() => void runAdminAction('evaluate')}>Reevaluar ahora</button>
          <button className="btn" disabled={busy} onClick={() => void runAdminAction('backfill')}>Reconstruir histórico</button>
        </>}
      />
      <AnalyticsFilters {...filters} plans={plans} onChange={updateFilter} />
      <p className="small muted ai-evaluated">
        Evaluado: {data?.last_evaluation_at ? new Date(data.last_evaluation_at).toLocaleString('es-DO') : 'Sin evaluación registrada'}
      </p>
      <nav className="ai-tabs" role="tablist" aria-label="Secciones de inteligencia">
        {tabs.map((item) => <button
          key={item}
          id={`ai-tab-${item}`}
          role="tab"
          aria-selected={tab === item}
          aria-controls="ai-panel"
          tabIndex={tab === item ? 0 : -1}
          className={`btn ${tab === item ? 'primary' : ''}`}
          onClick={() => setTab(item)}
          onKeyDown={(event) => {
            if (!['ArrowLeft', 'ArrowRight', 'Home', 'End'].includes(event.key)) return;
            event.preventDefault();
            const current = tabs.indexOf(item);
            const next = event.key === 'Home' ? 0 : event.key === 'End' ? tabs.length - 1
              : (current + (event.key === 'ArrowRight' ? 1 : -1) + tabs.length) % tabs.length;
            setTab(tabs[next]);
            document.getElementById(`ai-tab-${tabs[next]}`)?.focus();
          }}
        >{item}</button>)}
      </nav>
      {error && <div className="ai-error"><ErrorBox error={error} /><button className="btn" onClick={retry}>Reintentar</button></div>}
      {!data && (overview.loading ? <Loading /> : !error && <ErrorBox error="No se pudieron cargar las métricas." />)}
      {data && <div id="ai-panel" role="tabpanel" aria-labelledby={`ai-tab-${tab}`}>
        {tab === 'Resumen' && <>
          <AnalyticsEmpty {...data.data_sufficiency} historyDays={historyAgeDays(data.free_to_paid.history_since)} />
          <div className="grid ai-kpis">
            <KpiCard title="Empresas" value={data.total_companies} definition="Empresas no internas incluidas en los filtros actuales." />
            <KpiCard title="Nuevas" value={data.new_companies} definition="Empresas registradas dentro del rango seleccionado." />
            <KpiCard
              title="Configuradas"
              value={data.configured}
              definition="Empresas con RNC y al menos un cliente o producto propio."
            />
            <KpiCard title="Activadas" value={data.activated} definition="Empresas con al menos una operación comercial significativa." />
            <KpiCard
              title="Activas 7 d"
              value={data.active_7d}
              definition="Empresas con una o más operaciones significativas en los últimos 7 días."
            />
            <KpiCard
              title="Activas 30 d"
              value={data.active_30d}
              definition="Empresas con una o más operaciones significativas en los últimos 30 días."
            />
            <KpiCard
              title="Inactivas"
              value={data.inactive}
              definition="Empresas clasificadas como inactivas o con inactividad prolongada."
            />
            <KpiCard
              title="En riesgo"
              value={data.at_risk}
              definition="Empresas en riesgo según su actividad y cadencia."
            />
            <KpiCard
              title="Reactivadas"
              value={data.reactivated}
              definition="Regresos a actividad significativa dentro del rango."
            />
            <KpiCard
              title="Registro → activación"
              value={`${data.registration_activation.rate}%`}
              definition="Porcentaje de la cohorte del rango con primera operación significativa."
            />
            <KpiCard
              title="Retención 7 d"
              value={<RetentionValue value={data.retention.day7.rate} eligible={data.retention.day7.eligible} />}
              definition={retentionDescription(
                data.retention.day7.eligible,
                'operaron entre los días 7 y 13 tras el registro',
              )}
              helpText="Empresas registradas en el rango que operaron entre los días 7 y 13 tras registrarse, con ventana completa."
            />
            <KpiCard
              title="Retención 30 d"
              value={<RetentionValue value={data.retention.day30.rate} eligible={data.retention.day30.eligible} />}
              definition={retentionDescription(
                data.retention.day30.eligible,
                'operaron entre los días 30 y 36 tras el registro',
              )}
              helpText="Empresas registradas en el rango que operaron entre los días 30 y 36 tras registrarse, con ventana completa."
            />
            <KpiCard
              title="Gratis → pago"
              value={data.free_to_paid.conversions}
              definition={data.free_to_paid.history_note
                || 'Cambios instrumentados de plan gratis a pago dentro del rango.'}
            />
          </div>
          {data.free_to_paid.history_note && <p className="small muted">{data.free_to_paid.history_note}</p>}
          <FunnelChart stages={funnel.data?.stages || []} />
          <div className="grid ai-distributions">
            <DistributionBars title="Distribución por plan" rows={data.plans.map((item) => ({
              label: item.plan_name || item.name,
              count: item.count,
            }))} />
            <DistributionBars
              title="Distribución por modo"
              rows={data.modes.map((item) => ({
                label: modeLabels[item.mode] || item.mode,
                count: item.count,
              }))}
            />
          </div>
          <section className="card card-pad ai-users">
            <h2>Usuarios registrados <HelpTip
              text="Suma de usuarios de las empresas filtradas; no representa usuarios activos."
            /></h2>
            <strong>{data.registered_users}</strong><p>{data.users_active_note}</p>
          </section>
        </>}
        {tab === 'Actividad' && <>
          <label className="ai-granularity">Período<select className="input sm"
            value={granularity} onChange={(event) => setGranularity(event.target.value)}>
            <option value="day">Día</option><option value="week">Semana</option><option value="month">Mes</option>
          </select></label>
          {series.error ? <ErrorBox error={series.error} />
            : series.loading && !series.data ? <Loading />
              : <TimeSeriesChart rows={series.data || []} />}
          {modules.error ? <ErrorBox error={modules.error} />
            : modules.loading && !modules.data ? <Loading />
              : <ModuleUsage rows={modules.data || []} />}
        </>}
        {tab === 'Retención' && (cohorts.error ? <ErrorBox error={cohorts.error} />
          : cohorts.loading && !cohorts.data ? <Loading /> : <CohortTable rows={cohorts.data || []} />)}
        {tab === 'En riesgo' && (risk.error ? <ErrorBox error={risk.error} />
          : risk.loading && !risk.data ? <Loading /> : <AtRiskTable
            rows={risk.data?.rows || []}
            total={risk.data?.total || 0}
            page={riskPage}
            filters={riskFilters}
            plans={plans}
            onPage={setRiskPage}
            onFilter={(key, value) => updateRiskFilter(key, value)}
          />)}
        {tab === 'Seguimiento' && <TasksBoard />}
        {tab === 'Recursos' && <ResourcesPanel />}
        {tab === 'Configuración' && <SettingsPanel />}
      </div>}
      {dialog}
    </div>
  );
}
