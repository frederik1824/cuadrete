import { FormEvent, useEffect, useState } from 'react';
import { api } from '../../lib/api';
import {
  DEFAULT_ANALYTICS_SETTINGS, type AnalyticsSettings,
} from '../../lib/resources';
import { ErrorBox, Loading, useFetch } from '../ui';

const thresholdFields: [keyof AnalyticsSettings['thresholds'], string][] = [
  ['follow_up', 'Seguimiento (días sin operar)'], ['at_risk', 'En riesgo (días)'],
  ['inactive', 'Inactiva (días)'], ['prolonged_inactive', 'Inactividad prolongada (días)'],
];

function NumberField({ label, value, onChange, step = 1 }: {
  label: string; value: number; onChange: (value: number) => void; step?: number;
}) {
  return <label>{label}
    <input className="input" type="number" step={step} value={value}
      onChange={(event) => onChange(Number(event.target.value))} />
  </label>;
}

export default function SettingsPanel() {
  const loaded = useFetch<AnalyticsSettings>('/platform/analytics/settings');
  const [form, setForm] = useState<AnalyticsSettings | null>(null);
  const [notice, setNotice] = useState('');
  const [error, setError] = useState('');
  useEffect(() => { if (loaded.data) setForm(loaded.data); }, [loaded.data]);

  async function save(event: FormEvent) {
    event.preventDefault();
    if (!form) return;
    setNotice('');
    setError('');
    try {
      const { thresholds, cadence_factor, recurring_min_active_days, eval_frequency_hours,
        max_contacts_per_90_days, storage_policy } = form;
      const result = await api.put<{ settings: AnalyticsSettings; reevaluate_recommended: boolean }>(
        '/platform/analytics/settings',
        { thresholds, cadence_factor, recurring_min_active_days, eval_frequency_hours,
          max_contacts_per_90_days, storage_policy },
      );
      setForm(result.settings);
      setNotice(result.reevaluate_recommended
        ? 'Configuración guardada. Pulsa «Reevaluar ahora» arriba para aplicar los nuevos umbrales.'
        : 'Configuración guardada.');
    } catch (failure: any) {
      setError(failure.message || 'No se pudo guardar la configuración.');
    }
  }

  if (loaded.loading && !form) return <Loading />;
  if (loaded.error || !form) return <ErrorBox error={loaded.error || 'No se pudo cargar la configuración.'} />;
  const set = (patch: Partial<AnalyticsSettings>) => setForm({ ...form, ...patch });
  return <form className="card ai-card ai-health-section ai-fu" onSubmit={save}>
    <h2>Configuración de inteligencia y retención</h2>
    <p className="ai-fu-hint">Cada cambio queda registrado en la bitácora de plataforma.</p>
    <h3>Umbrales de inactividad</h3>
    <div className="ai-fu-form">{thresholdFields.map(([key, label]) => <NumberField key={key} label={label}
      value={form.thresholds[key]}
      onChange={(value) => set({ thresholds: { ...form.thresholds, [key]: value } })} />)}</div>
    <h3>Evaluación</h3>
    <div className="ai-fu-form">
      <NumberField label="Factor de cadencia" step={0.5} value={form.cadence_factor}
        onChange={(value) => set({ cadence_factor: value })} />
      <NumberField label="Días activos para uso recurrente (30 días)" value={form.recurring_min_active_days}
        onChange={(value) => set({ recurring_min_active_days: value })} />
      <NumberField label="Frecuencia de evaluación (horas)" value={form.eval_frequency_hours}
        onChange={(value) => set({ eval_frequency_hours: value })} />
    </div>
    <h3>Comunicación</h3>
    <div className="ai-fu-form">
      <NumberField label="Máximo de contactos por empresa en 90 días" value={form.max_contacts_per_90_days}
        onChange={(value) => set({ max_contacts_per_90_days: value })} />
      <label className="ai-fu-confirm"><input type="checkbox" checked={false} disabled readOnly />
        Envío automático (no disponible: los mensajes siempre se envían manualmente)</label>
    </div>
    <h3>Cuentas inactivas</h3>
    <div className="ai-fu-form">
      <label className="ai-fu-confirm"><input type="checkbox" checked={false} disabled readOnly />
        Suspensión automática (no disponible: nunca se suspende ni elimina una cuenta por inactividad)</label>
      <label className="ai-fu-wide">Política interna de almacenamiento (texto informativo)
        <textarea className="input" rows={3} maxLength={500} value={form.storage_policy}
          onChange={(event) => set({ storage_policy: event.target.value })} />
      </label>
    </div>
    <div className="ai-fu-row">
      <button className="btn primary" type="submit">Guardar configuración</button>
      <button className="btn ghost" type="button"
        onClick={() => set({ ...DEFAULT_ANALYTICS_SETTINGS })}>Restaurar valores por defecto</button>
    </div>
    {notice && <p className="ai-fu-ok" role="status">{notice}</p>}
    {error && <p className="ai-fu-error" role="alert">{error}</p>}
  </form>;
}
