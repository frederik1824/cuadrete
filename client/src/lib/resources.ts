export type ResourceTotals = {
  companies: number; rows: number; docs: number; attachments_bytes: number; estimated_bytes: number;
};
export type ResourceSummary = {
  day: string | null; estimate_note: string;
  database: { file_bytes: number; free_bytes: number; used_bytes: number };
  totals: ResourceTotals | null;
  by_state: { state: string; companies: number; rows: number; bytes: number }[];
  by_plan: { plan: string; companies: number; bytes: number }[];
  growth: { since: string; bytes: number; change_pct: number } | null;
};
export type TopCompany = {
  company_id: number; name: string; plan: string; state: string; rows_total: number; docs_total: number;
  attachments_bytes: number; db_bytes_estimated: number; ops_30d: number;
};
export type AnalyticsSettings = {
  thresholds: { follow_up: number; at_risk: number; inactive: number; prolonged_inactive: number };
  cadence_factor: number; recurring_min_active_days: number; eval_frequency_hours: number;
  max_contacts_per_90_days: number; storage_policy: string;
  auto_send_enabled: boolean; suspension_review_enabled: boolean; updated_at: string | null;
};

export const DEFAULT_ANALYTICS_SETTINGS: Omit<AnalyticsSettings, 'storage_policy' | 'updated_at'> = {
  thresholds: { follow_up: 7, at_risk: 15, inactive: 30, prolonged_inactive: 60 },
  cadence_factor: 2.5, recurring_min_active_days: 4, eval_frequency_hours: 24, max_contacts_per_90_days: 2,
  auto_send_enabled: false, suspension_review_enabled: false,
};

export function formatBytes(value: number) {
  if (!Number.isFinite(value) || value <= 0) return '0 B';
  const units = ['B', 'KB', 'MB', 'GB', 'TB'];
  const index = Math.min(units.length - 1, Math.floor(Math.log(value) / Math.log(1024)));
  const amount = value / 1024 ** index;
  return `${amount.toLocaleString('es-DO', { maximumFractionDigits: index === 0 ? 0 : 1 })} ${units[index]}`;
}
