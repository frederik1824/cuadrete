import type { AnalyticsFilters as FilterValues } from '../../lib/analytics';

export default function AnalyticsFilters(props: FilterValues & {
  plans: { code: string; name: string }[];
  onChange: (key: 'from' | 'to' | 'plan' | 'mode', value: string) => void;
}) {
  const quick = (days: number) => {
    const end = new Date();
    props.onChange('to', end.toISOString().slice(0, 10));
    end.setUTCDate(end.getUTCDate() - days + 1);
    props.onChange('from', end.toISOString().slice(0, 10));
  };
  return (
    <div className="card ai-filters">
      <div className="ai-filter-group">
        <label>Desde
          <input className="input sm" type="date" value={props.from}
            onChange={(event) => props.onChange('from', event.target.value)} />
        </label>
        <label>Hasta
          <input className="input sm" type="date" value={props.to}
            onChange={(event) => props.onChange('to', event.target.value)} />
        </label>
        <div className="ai-shortcuts" aria-label="Atajos de rango">
          {[7, 30, 90].map((days) => <button className="btn" key={days} onClick={() => quick(days)}>{days} días</button>)}
        </div>
      </div>
      <div className="ai-filter-group">
        <label>Plan<select className="input sm" value={props.plan || ''} onChange={(event) => props.onChange('plan', event.target.value)}>
          <option value="">Todos los planes</option>
          {props.plans.map((plan) => <option key={plan.code} value={plan.code}>{plan.name}</option>)}
        </select></label>
        <label>Modo<select className="input sm" value={props.mode || ''} onChange={(event) => props.onChange('mode', event.target.value)}>
          <option value="">Todos los modos</option><option value="simple">Simple</option><option value="advanced">Avanzado</option>
        </select></label>
      </div>
    </div>
  );
}
