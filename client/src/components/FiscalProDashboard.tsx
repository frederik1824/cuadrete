import React, { useState } from 'react';
import { Link } from 'react-router-dom';
import { Area, AreaChart, ResponsiveContainer, Tooltip, XAxis, YAxis } from 'recharts';
import { Calendar, ChevronDown, Plus, Users } from 'lucide-react';
import { money, num } from '../lib/format';
import { deriveFiscalProMetrics } from '../lib/fiscalpro-metrics.mjs';

interface FiscalProDashboardProps {
  d: any; extra: any; period: string; setPeriod: (p: string) => void;
  user: any; company: any; canReturn?: boolean; setReturnOpen?: (open: boolean) => void;
}
const PERIOD_LABELS: Record<string, string> = { today: 'Hoy', week: 'Últimos 7 días', last30: 'Últimos 30 días', month: 'Este mes', quarter: 'Este trimestre', year: 'Este año' };
const WEEKDAY_NAMES = ['Dom', 'Lun', 'Mar', 'Mié', 'Jue', 'Vie', 'Sáb'];
const shownMoney = (v: number | null) => v === null ? '—' : money(v);
const shownNum = (v: number | null) => v === null ? '—' : num(v, 0);
const shownPct = (v: number | null) => v === null ? '—' : `${v}%`;

export default function FiscalProDashboard({ d, extra, period, setPeriod }: FiscalProDashboardProps) {
  const [periodDropdownOpen, setPeriodDropdownOpen] = useState(false);
  const metrics = deriveFiscalProMetrics(d, extra);
  const chartData = metrics.series.map((s) => {
    const date = s.date ? new Date(`${s.date}T12:00:00`) : null;
    return { date: s.date, day: date && !Number.isNaN(date.getTime()) ? WEEKDAY_NAMES[date.getDay()] : '—', sales: s.total };
  });
  const hasSalesInSeries = chartData.some((s) => s.sales > 0);
  const previousByDate = new Map(metrics.previousSeries.map((s) => [s.date, s.total]));
  const hasPreviousSeries = chartData.length > 0 && chartData.every((s) => s.date && previousByDate.has(s.date));
  const chartWithPrevious = chartData.map((s) => ({ ...s, previous: hasPreviousSeries ? previousByDate.get(s.date) : undefined }));
  const topClients = Array.isArray(extra?.topClients) ? extra.topClients.slice(0, 5) : [];

  return <div className="fpro-dash-wrapper">
    <header className="fpro-dash-header">
      <div><h1 className="fpro-dash-title">Métricas generales</h1><p className="fpro-dash-subtitle">Resumen de facturación, márgenes operativos y ciclo de cobro.</p></div>
      <div className="fpro-dash-header-actions">
        <div className="fpro-period-pill-wrap">
          <button type="button" className="fpro-period-pill" onClick={() => setPeriodDropdownOpen(!periodDropdownOpen)} aria-expanded={periodDropdownOpen}><Calendar size={14} /><span>{PERIOD_LABELS[period] ?? '—'}</span><ChevronDown size={14} /></button>
          {periodDropdownOpen && <><div className="fpro-dropdown-backdrop" onClick={() => setPeriodDropdownOpen(false)} /><div className="fpro-period-dropdown" role="menu">{Object.entries(PERIOD_LABELS).map(([key, label]) => <button key={key} type="button" className={`fpro-dropdown-item ${period === key ? 'is-active' : ''}`} onClick={() => { setPeriod(key); setPeriodDropdownOpen(false); }}>{label}</button>)}</div></>}
        </div>
        <Link to="/ingresos/facturas/nueva" className="fpro-btn-action-pill"><Plus size={15} /><span>Nueva factura</span></Link>
      </div>
    </header>

    <section className="fpro-kpi-row" aria-label="Indicadores principales">
      <Kpi label="Ventas" value={shownMoney(metrics.salesTotal)} />
      <Kpi label="Facturas emitidas" value={shownNum(metrics.invoiceCount)} />
      <Kpi label="Ticket promedio" value={shownMoney(metrics.avgTicket)} />
      <Kpi label="Artículos vendidos" value={shownNum(metrics.itemsSold)} />
      <Kpi label="Cartera vencida" value={shownMoney(metrics.recOverdue)} />
    </section>

    <section className="fpro-mid-row">
      <div className="fpro-card fpro-chart-card">
        <div className="fpro-card-header"><div><h2 className="fpro-card-title">Ventas y devoluciones</h2><p className="fpro-card-subtitle">Ventas del período: {shownMoney(metrics.salesTotal)} · Devoluciones: {shownMoney(metrics.returnsTotal)}</p></div>
          <div className="fpro-chart-stats-wrap"><Callout label="Total ventas" value={shownMoney(metrics.salesTotal)} /><Callout label="Devoluciones" value={shownMoney(metrics.returnsTotal)} /></div>
        </div>
        {hasSalesInSeries ? <><div className="fpro-area-chart-container"><ResponsiveContainer width="100%" height={260}><AreaChart data={chartWithPrevious} margin={{ top: 15, right: 10, left: -20, bottom: 0 }}>
          <defs><linearGradient id="fproSalesGrad" x1="0" y1="0" x2="0" y2="1"><stop offset="5%" stopColor="#10B981" stopOpacity={0.25} /><stop offset="95%" stopColor="#10B981" stopOpacity={0} /></linearGradient></defs>
          <XAxis dataKey="day" /><YAxis axisLine={false} tickLine={false} tickFormatter={(v) => v >= 1000 ? `${Math.round(v / 1000)}k` : v} />
          <Tooltip formatter={(value: number) => money(value)} labelFormatter={(_, payload) => payload?.[0]?.payload?.date ?? ''} />
          {hasPreviousSeries && <Area type="monotone" dataKey="previous" name="Período anterior" stroke="#A1A1AA" strokeWidth={2} fill="transparent" dot={false} />}
          <Area type="monotone" dataKey="sales" name="Ventas" stroke="#10B981" strokeWidth={2.8} fill="url(#fproSalesGrad)" />
        </AreaChart></ResponsiveContainer></div>
          {hasPreviousSeries && <div className="fpro-chart-legend">Ventas · Período anterior</div>}
        </> : <div className="fpro-chart-empty">Sin ventas en este período</div>}
      </div>
      <div className="fpro-card fpro-funnel-card"><div className="fpro-card-header"><div><h2 className="fpro-card-title">Ciclo de cobranza</h2><p className="fpro-card-subtitle">Saldos de cuentas por cobrar.</p></div></div>
        <div className="fpro-receivable-summary"><Metric label="Tasa de cobro" value={shownPct(metrics.collectionRate)} /><Metric label="Saldo pendiente" value={shownMoney(metrics.recTotal)} /><Metric label="En plazo" value={shownMoney(metrics.recCurrent)} /><Metric label="Vencido" value={shownMoney(metrics.recOverdue)} /></div>
      </div>
    </section>

    <section className="fpro-bottom-row">
      <div className="fpro-card fpro-gauge-card">
        <div className="fpro-card-header"><h2 className="fpro-card-title">Clientes activos</h2></div>
        <div className="fpro-gauge-body">
          <div className="fpro-gauge-center-text">
            <span className="fpro-gauge-num">{shownNum(metrics.clientsCount)}</span>
            <span className="fpro-gauge-label">Clientes en cartera</span>
          </div>
          <div className="fpro-gauge-badge">
            <Users size={13} />
            <span>Base comercial activa</span>
          </div>
        </div>
      </div>
      <div className="fpro-card fpro-sources-card"><div className="fpro-card-header"><h2 className="fpro-card-title">Pulso financiero</h2></div><div className="fpro-sources-metrics-row"><Metric label="Resultado operativo" value={shownMoney(metrics.netOperating)} /><Metric label="Margen operativo" value={shownPct(metrics.profitMarginPct)} /><Metric label="Impuestos" value={shownMoney(metrics.taxesTotal)} /><Metric label="Ventas netas" value={shownMoney(metrics.netSales)} /></div></div>
      <div className="fpro-card fpro-clients-table-card"><div className="fpro-card-header"><h2 className="fpro-card-title">Principales clientes</h2></div><div className="fpro-clean-table-wrap"><table className="fpro-clean-table"><thead><tr><th>Cliente</th><th style={{ textAlign: 'center' }}>Docs</th><th style={{ textAlign: 'right' }}>Total facturado</th></tr></thead><tbody>{topClients.length ? topClients.map((c: any, i: number) => <tr key={c.name ?? i}><td><div className="fpro-table-client-cell"><span className="fpro-table-avatar">{String(c.name ?? '—').charAt(0).toUpperCase()}</span><span className="fpro-table-client-name">{c.name ?? '—'}</span></div></td><td style={{ textAlign: 'center' }}><span className="fpro-docs-count-chip">{shownNum(c.count == null ? null : Number(c.count))}</span></td><td style={{ textAlign: 'right', fontWeight: 650 }}>{shownMoney(c.total == null ? null : Number(c.total))}</td></tr>) : <tr><td colSpan={3} className="fpro-table-empty">Sin datos de clientes</td></tr>}</tbody></table></div></div>
    </section>
  </div>;
}

function Kpi({ label, value }: { label: string; value: string }) { return <div className="fpro-kpi-card"><div className="fpro-kpi-card-top"><span className="fpro-kpi-label">{label}</span></div><div className="fpro-kpi-value-wrap"><span className={`fpro-kpi-value ${value === '—' ? 'fpro-missing-value' : ''}`}>{value}</span></div></div>; }
function Callout({ label, value }: { label: string; value: string }) { return <div className="fpro-stat-callout"><div className="fpro-callout-top"><span className="fpro-callout-label">{label}</span></div><div className="fpro-callout-val-row"><span className={`fpro-callout-num ${value === '—' ? 'fpro-missing-value' : ''}`}>{value}</span></div></div>; }
function Metric({ label, value }: { label: string; value: string }) { return <div className="fpro-src-stat"><span className="fpro-src-stat-label">{label}</span><span className={`fpro-src-stat-val ${value === '—' ? 'fpro-missing-value' : ''}`}>{value}</span></div>; }
