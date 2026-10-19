import { useState } from 'react';
import { Area, AreaChart, Cell, Pie, PieChart, RadialBar, RadialBarChart, PolarAngleAxis, ResponsiveContainer, Tooltip, XAxis } from 'recharts';
import { money } from '../lib/format';

// Paleta categórica validada (claro y oscuro) en el orden fijo: azul, ámbar, turquesa, rosa, violeta.
const PALETTE = ['var(--chart-1)', 'var(--chart-2)', 'var(--chart-3)', 'var(--chart-4)', 'var(--chart-5)'];

const compact = (v: number) => {
  const a = Math.abs(v);
  if (a >= 1_000_000) return `RD$ ${(v / 1_000_000).toFixed(a >= 10_000_000 ? 0 : 1)} M`;
  if (a >= 1_000) return `RD$ ${Math.round(v / 1_000)} mil`;
  return `RD$ ${Math.round(v)}`;
};
const reduced = () => typeof window !== 'undefined' && window.matchMedia('(prefers-reduced-motion: reduce)').matches;
const tipStyle = { background: 'var(--surface)', border: '1px solid var(--line)', borderRadius: 10, boxShadow: 'var(--shadow-lg)', fontSize: 12.5, fontWeight: 600 } as const;

type Ring = { label: string; pct: number; detail: string };

/** Anillos concéntricos: tres indicadores de salud financiera (0–100 %), con leyenda y valor visibles. */
export function HealthRings({ rings, centerLabel, centerValue }: { rings: Ring[]; centerLabel: string; centerValue: number }) {
  const data = rings.map((r, i) => ({ name: r.label, value: Math.max(0, Math.min(100, r.pct)), fill: PALETTE[i] }));
  const table = rings.map((r) => `${r.label}: ${Math.round(r.pct)} %`).join('; ');
  return (
    <div className="dv-rings">
      <div className="dv-ring-chart" role="img" aria-label={`Salud financiera. ${table}`}>
        <ResponsiveContainer width="100%" height="100%">
          <RadialBarChart data={data} innerRadius="46%" outerRadius="100%" startAngle={90} endAngle={-270} barSize={10}>
            <PolarAngleAxis type="number" domain={[0, 100]} tick={false} />
            <RadialBar dataKey="value" background={{ fill: 'var(--slate-100)' }} cornerRadius={8} isAnimationActive={!reduced()} />
          </RadialBarChart>
        </ResponsiveContainer>
        <div className="dv-ring-center">
          <b className="mono">{compact(centerValue)}</b>
          <small>{centerLabel}</small>
        </div>
      </div>
      <ul className="dv-legend dv-legend-bars">
        {rings.map((r, i) => (
          <li key={r.label}>
            <div className="dv-legend-row"><span><i style={{ background: PALETTE[i] }} />{r.label}</span><b>{Math.round(r.pct)} %</b></div>
            <div className="dv-track"><span style={{ width: `${Math.max(0, Math.min(100, r.pct))}%`, background: PALETTE[i] }} /></div>
            <small>{r.detail}</small>
          </li>
        ))}
      </ul>
    </div>
  );
}

type Slice = { name: string; total: number };

/** Dona con el total al centro y leyenda con porcentaje (productos o clientes). */
export function ShareDonut({ tabs, centerLabel }: { tabs: { key: string; label: string; items: Slice[] }[]; centerLabel: string }) {
  const [tab, setTab] = useState(tabs[0]?.key);
  const current = tabs.find((t) => t.key === tab) || tabs[0];
  const items = (current?.items || []).filter((i) => (i.total || 0) > 0).slice(0, 5);
  const sum = items.reduce((s, i) => s + i.total, 0);
  return (
    <div className="dv-donut-wrap">
      {tabs.length > 1 && (
        <div className="dash-chart-tabs dv-tabs" role="tablist" aria-label="Ver por">
          {tabs.map((t) => <button key={t.key} type="button" role="tab" aria-selected={tab === t.key} className={`dash-chart-tab ${tab === t.key ? 'active' : ''}`} onClick={() => setTab(t.key)}>{t.label}</button>)}
        </div>
      )}
      {!sum ? <div className="empty small">Aún no hay ventas para mostrar.</div> : (
        <div className="dv-donut">
          <div className="dv-donut-chart" role="img" aria-label={`Participación de los ${items.length} principales: ${items.map((i) => `${i.name} ${Math.round((i.total / sum) * 100)} %`).join('; ')}`}>
            <ResponsiveContainer width="100%" height="100%">
              <PieChart>
                <Pie data={items} dataKey="total" nameKey="name" innerRadius="62%" outerRadius="100%" paddingAngle={2} stroke="var(--surface)" strokeWidth={2} isAnimationActive={!reduced()}>
                  {items.map((_, i) => <Cell key={i} fill={PALETTE[i]} />)}
                </Pie>
                <Tooltip contentStyle={tipStyle} formatter={(v: number, n: string) => [money(v), n]} />
              </PieChart>
            </ResponsiveContainer>
            <div className="dv-ring-center"><small>{centerLabel}</small><b className="mono">{compact(sum)}</b></div>
          </div>
          <ul className="dv-legend">
            {items.map((i, idx) => (
              <li key={i.name}><span title={i.name}><i style={{ background: PALETTE[idx] }} />{i.name}</span><b>{Math.round((i.total / sum) * 100)} %</b></li>
            ))}
          </ul>
        </div>
      )}
    </div>
  );
}

/** Tarjeta con número grande y área suave (tendencia corta). */
export function TrendTile({ title, value, sub, data, color, emptyText }: { title: string; value: string; sub: string; data: { label: string; v: number }[]; color: string; emptyText: string }) {
  const has = data.some((d) => d.v > 0);
  const id = `dv-grad-${title.replace(/\W/g, '')}`;
  return (
    <div className="dv-trend">
      <div className="dv-trend-head"><small>{title}</small><b className="mono">{value}</b><span>{sub}</span></div>
      {!has ? <div className="muted small dv-trend-empty">{emptyText}</div> : (
        <div className="dv-trend-chart" role="img" aria-label={`${title}: ${value}. ${sub}`}>
          <ResponsiveContainer width="100%" height="100%">
            <AreaChart data={data} margin={{ top: 6, right: 4, left: 4, bottom: 0 }}>
              <defs><linearGradient id={id} x1="0" y1="0" x2="0" y2="1"><stop offset="0%" stopColor={color} stopOpacity={0.35} /><stop offset="100%" stopColor={color} stopOpacity={0.02} /></linearGradient></defs>
              <XAxis dataKey="label" tickLine={false} axisLine={false} fontSize={11} stroke="var(--muted)" interval="preserveStartEnd" />
              <Tooltip contentStyle={tipStyle} formatter={(v: number) => [money(v), title]} labelStyle={{ color: 'var(--muted)', fontWeight: 500 }} />
              <Area type="monotone" dataKey="v" stroke={color} strokeWidth={2} fill={`url(#${id})`} isAnimationActive={!reduced()} />
            </AreaChart>
          </ResponsiveContainer>
        </div>
      )}
    </div>
  );
}
