import { api, qs } from './api';

export type AnalyticsFilters = { from: string; to: string; plan?: string; mode?: string };
export type CountRate = { count: number; eligible: number; rate: number | null };
export const activityStateLabels: Record<string, string> = {
  new: 'Nueva', active: 'Activa', follow_up: 'Seguimiento', at_risk: 'En riesgo',
  inactive: 'Inactiva', prolonged_inactive: 'Inactividad prolongada',
};
export const lifecycleStageLabels: Record<string, string> = {
  registered: 'Registrada', configured: 'Configurada', activated: 'Activada', recurring: 'Recurrente',
};
export const trendLabels: Record<string, string> = {
  up: 'Al alza', stable: 'Estable', down: 'A la baja', insufficient_data: 'Sin datos suficientes',
};
export const modeLabels: Record<string, string> = { simple: 'Simple', advanced: 'Avanzado' };
export const funnelStageLabels: Record<string, string> = {
  registered: 'Registro', configured: 'Configuración', activated: 'Primera operación',
  recurring: 'Uso recurrente', paid: 'Plan pago',
};
export const milestoneLabels: Record<string, string> = {
  registered: 'Empresa registrada', configured: 'Configuración mínima completada',
  activated: 'Primera operación significativa', recurring: 'Uso recurrente',
  first_sale: 'Primera venta o factura', first_payment: 'Primer cobro o pago',
  first_purchase: 'Primera compra o gasto', first_inventory: 'Primer movimiento de inventario',
  first_pos_sale: 'Primera venta en punto de venta', reactivated: 'Regreso a la actividad',
};
export function plural(n: number, singular: string, plural: string) {
  return `${n} ${n === 1 ? singular : plural}`;
}
export type Overview = {
  total_companies: number; new_companies: number; configured: number; activated: number;
  active_7d: number; active_30d: number; inactive: number; at_risk: number; reactivated: number;
  registration_activation: { cohort: number; activated: number; rate: number; global: number };
  retention: { day7: CountRate; day30: CountRate };
  free_to_paid: { conversions: number; history_note: string | null; history_since: string | null };
  plans: { code: string; name: string; plan_name: string; count: number }[];
  modes: { mode: string; count: number }[]; registered_users: number;
  median_registered_users_per_company: number; users_active: number | null; users_active_note: string;
  data_sufficiency: { enough_companies: boolean; enough_history_days: boolean };
  last_evaluation_at: string | null;
};
export type FunnelStage = { name: string; count: number; step_rate: number; overall_rate: number };
export type TimePoint = { period: string; registrations: number; activations: number; active: number; operations: number };
export type Cohort = { cohort: string; size: number; months: { month: number; active: number; rate: number }[] };
export type ModuleUsage = { module: string; companies: number; active_companies: number; rate: number };
export type AtRiskRow = {
  id: number; name: string; plan: string | null; plan_name: string | null; mode: string; activity_state: string;
  days_without_activity: number | null; trend: string; lifecycle_stage: string; reason: string;
};
export type AtRiskResponse = { rows: AtRiskRow[]; total: number; limit: number; offset: number };

export const analyticsApi = {
  overview: (filters: AnalyticsFilters) => api.get<Overview>(`/platform/analytics/overview${qs(filters)}`),
  funnel: (filters: AnalyticsFilters) => api.get<{ stages: FunnelStage[] }>(`/platform/analytics/funnel${qs(filters)}`),
  timeseries: (filters: AnalyticsFilters, granularity: string) => api.get<TimePoint[]>(
    `/platform/analytics/timeseries${qs({ ...filters, granularity })}`,
  ),
  cohorts: (filters: AnalyticsFilters, months = 6) => api.get<Cohort[]>(`/platform/analytics/cohorts${qs({ ...filters, months })}`),
  modules: (filters: AnalyticsFilters) => api.get<ModuleUsage[]>(`/platform/analytics/modules${qs(filters)}`),
  atRisk: (
    filters: AnalyticsFilters,
    options: {
      state?: string;
      min_days?: number | '';
      trend?: string;
      stage?: string;
      limit: number;
      offset: number;
    },
  ) => api.get<AtRiskResponse>(`/platform/analytics/at-risk${qs({ ...filters, ...options })}`),
  plans: () => api.get<{ code: string; name: string }[]>('/platform/plans'),
};
