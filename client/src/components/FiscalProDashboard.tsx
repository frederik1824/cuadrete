import React, { useState } from 'react';
import { Link } from 'react-router-dom';
import {
  Area,
  AreaChart,
  Bar,
  BarChart,
  ResponsiveContainer,
  Tooltip,
  XAxis,
  YAxis,
} from 'recharts';
import {
  Activity,
  AlertTriangle,
  ArrowRight,
  ArrowUpRight,
  Building2,
  Calendar,
  CheckCircle2,
  ChevronDown,
  Clock,
  DollarSign,
  FileSpreadsheet,
  FileText,
  Landmark,
  Layers,
  Plus,
  Receipt,
  ShieldCheck,
  Sparkles,
  TrendingDown,
  TrendingUp,
  Users,
  Wallet,
} from 'lucide-react';
import { money, num } from '../lib/format';
import { deriveFiscalProMetrics } from '../lib/fiscalpro-metrics.mjs';

interface FiscalProDashboardProps {
  d: any;
  extra: any;
  period: string;
  setPeriod: (p: string) => void;
  user: any;
  company: any;
  canReturn?: boolean;
  setReturnOpen?: (open: boolean) => void;
}

const PERIOD_LABELS: Record<string, string> = {
  today: 'Hoy',
  week: 'Esta semana',
  month: 'Mes actual',
  prev: 'Mes anterior',
  last30: 'Últimos 30 días',
  year: 'Año actual',
  quarter: 'Este trimestre',
};

const WEEKDAY_NAMES = ['Dom', 'Lun', 'Mar', 'Mié', 'Jue', 'Vie', 'Sáb'];
const MONTHS_SHORT = ['Ene', 'Feb', 'Mar', 'Abr', 'May', 'Jun', 'Jul', 'Ago', 'Sep', 'Oct', 'Nov', 'Dic'];

const shownMoney = (v: number | null | undefined) => (v === null || v === undefined ? '—' : money(v));
const shownNum = (v: number | null | undefined) => (v === null || v === undefined ? '—' : num(v, 0));
const shownPct = (v: number | null | undefined) => (v === null || v === undefined ? '—' : `${v}%`);

const AVATAR_COLORS = [
  { bg: 'rgba(225, 29, 72, 0.12)', ink: '#E11D48' },   // Ruby
  { bg: 'rgba(16, 185, 129, 0.12)', ink: '#059669' },  // Emerald
  { bg: 'rgba(59, 130, 246, 0.12)', ink: '#2563EB' },  // Sky
  { bg: 'rgba(139, 92, 246, 0.12)', ink: '#7C3AED' },  // Purple
  { bg: 'rgba(245, 158, 11, 0.12)', ink: '#D97706' },  // Amber
];

export default function FiscalProDashboard({
  d,
  extra,
  period,
  setPeriod,
  user,
  company,
  canReturn,
  setReturnOpen,
}: FiscalProDashboardProps) {
  const [periodDropdownOpen, setPeriodDropdownOpen] = useState(false);
  const [chartView, setChartView] = useState<'daily' | 'monthly'>('daily');

  const metrics = deriveFiscalProMetrics(d, extra);

  // Daily Chart Series
  const chartData = metrics.series.map((s) => {
    const date = s.date ? new Date(`${s.date}T12:00:00`) : null;
    return {
      date: s.date,
      day: date && !Number.isNaN(date.getTime()) ? WEEKDAY_NAMES[date.getDay()] : '—',
      label: s.date ? `${Number(s.date.slice(8))} ${MONTHS_SHORT[Number(s.date.slice(5, 7)) - 1]}` : '—',
      sales: s.total,
    };
  });
  const hasSalesInSeries = chartData.some((s) => s.sales > 0);
  const previousByDate = new Map(metrics.previousSeries.map((s) => [s.date, s.total]));
  const hasPreviousSeries = chartData.length > 0 && chartData.every((s) => s.date && previousByDate.has(s.date));
  const chartWithPrevious = chartData.map((s) => ({
    ...s,
    previous: hasPreviousSeries ? previousByDate.get(s.date) : undefined,
  }));

  // Peak day and average calculation
  type ChartItem = { date?: string; day: string; label: string; sales: number };
  const peakDay = chartData.reduce<ChartItem | null>(
    (max, cur) => (cur.sales > (max?.sales ?? 0) ? cur : max),
    null
  );
  const activeDaysCount = chartData.filter((c) => c.sales > 0).length;
  const avgDailySales = chartData.length > 0 && metrics.salesTotal ? metrics.salesTotal / chartData.length : 0;

  // Monthly 6-Month Series
  const monthlyData = (extra?.series || []).map((m: any) => {
    const monthIdx = Number((m.month || '').slice(5, 7)) - 1;
    const yearShort = (m.month || '').slice(2, 4);
    return {
      month: m.month,
      label: `${MONTHS_SHORT[monthIdx] || m.month} '${yearShort}`,
      sales: Number(m.sales) || 0,
      expenses: Number(m.expenses) || 0,
    };
  });

  // Receivables & Liquidity Metrics
  const recTotal = Number(d?.receivable?.total) || Number(metrics.recTotal) || 0;
  const recCurrent = Number(d?.receivable?.current) || Number(metrics.recCurrent) || 0;
  const recOverdue = Number(d?.receivable?.overdue) || Number(metrics.recOverdue) || 0;
  const overdueDocs = Number(d?.receivable?.overdue_n) || 0;
  const currentPct = recTotal > 0 ? Math.round((recCurrent / recTotal) * 100) : 100;
  const overduePct = recTotal > 0 ? Math.round((recOverdue / recTotal) * 100) : 0;

  // Treasury & Banks
  const banksList: any[] = extra?.banks || [];
  const totalBankBalance = banksList.reduce((sum: number, b: any) => sum + (Number(b.balance) || 0), 0);
  const bankOnlyBalance = banksList.filter((b) => b.type !== 'cash').reduce((sum: number, b) => sum + (Number(b.balance) || 0), 0);
  const cashOnlyBalance = banksList.filter((b) => b.type === 'cash').reduce((sum: number, b) => sum + (Number(b.balance) || 0), 0);

  // Top Clients
  const topClients = Array.isArray(extra?.topClients) ? extra.topClients.slice(0, 5) : [];
  const topClientsTotalSum = topClients.reduce((acc: number, c: any) => acc + (Number(c.total) || 0), 0) || 1;

  // Recent Invoices
  const recentInvoices = Array.isArray(extra?.recentInvoices) ? extra.recentInvoices.slice(0, 5) : [];

  // NCF Alerts
  const ncfAlerts: any[] = Array.isArray(extra?.ncfAlerts) ? extra.ncfAlerts : [];

  // User Greeting
  const userFirstName = user?.name ? user.name.split(' ')[0] : 'Director';
  const companyName = company?.name || 'Mi Empresa';
  const companyRnc = company?.rnc || null;

  return (
    <div className="fpro-dash-wrapper">
      {/* 1. HERO EJECUTIVO RUBÍ CON ACCIONES Y ESTADO FISCAL DGII */}
      <header className="fpro-hero-banner">
        <div className="fpro-hero-identity">
          <div className="fpro-rubi-badge">
            <span className="fpro-rubi-gem">
              <Sparkles size={16} />
            </span>
            <span className="fpro-rubi-tag">Fiscal Pro</span>
          </div>
          <div className="fpro-hero-text">
            <h1 className="fpro-hero-title">
              Panel Ejecutivo · <span className="fpro-company-highlight">{companyName}</span>
            </h1>
            <p className="fpro-hero-desc">
              Hola {userFirstName}, aquí tienes el resumen de facturación, cobranza e impuestos.
            </p>
          </div>
          <div className="fpro-fiscal-status-strip">
            {companyRnc && (
              <div className="fpro-status-chip">
                <Building2 size={13} />
                <span>RNC: <strong className="mono">{companyRnc}</strong></span>
              </div>
            )}
          </div>
        </div>

        <div className="fpro-hero-controls">
          {/* Selector de Período Estilizado */}
          <div className="fpro-period-pill-wrap">
            <button
              type="button"
              className="fpro-period-pill"
              onClick={() => setPeriodDropdownOpen(!periodDropdownOpen)}
              aria-expanded={periodDropdownOpen}
            >
              <Calendar size={14} />
              <span>{PERIOD_LABELS[period] ?? period}</span>
              <ChevronDown size={14} className={periodDropdownOpen ? 'fpro-rotate-180' : ''} />
            </button>
            {periodDropdownOpen && (
              <>
                <div className="fpro-dropdown-backdrop" onClick={() => setPeriodDropdownOpen(false)} />
                <div className="fpro-period-dropdown" role="menu">
                  <div className="fpro-dropdown-label">Filtrar por período</div>
                  {Object.entries(PERIOD_LABELS).map(([key, label]) => (
                    <button
                      key={key}
                      type="button"
                      className={`fpro-dropdown-item ${period === key ? 'is-active' : ''}`}
                      onClick={() => {
                        setPeriod(key);
                        setPeriodDropdownOpen(false);
                      }}
                    >
                      {label}
                      {period === key && <span className="fpro-item-active-dot" />}
                    </button>
                  ))}
                </div>
              </>
            )}
          </div>

          {/* Botones de Acción Rápida */}
          <div className="fpro-actions-cluster">
            <Link to="/ingresos/facturas/nueva" className="fpro-btn-action-primary">
              <Plus size={15} />
              <span>Nueva factura</span>
            </Link>
            <Link to="/pos" className="fpro-btn-action-secondary" title="Punto de venta y caja rápida">
              <Receipt size={14} />
              <span>Punto de Venta</span>
            </Link>
            <Link to="/reportes/fiscales" className="fpro-btn-action-secondary" title="Formatos 606, 607 e IT-1">
              <FileSpreadsheet size={14} />
              <span>Reportes DGII</span>
            </Link>
          </div>
        </div>
      </header>

      {/* 2. TABLERO DE 5 KPIS EJECUTIVOS ELEVADOS */}
      <section className="fpro-kpi-row" aria-label="Indicadores ejecutivos">
        {/* KPI 1: Facturación Total */}
        <div className="fpro-kpi-card fpro-kpi-glow-emerald">
          <div className="fpro-kpi-card-top">
            <div className="fpro-kpi-icon fpro-icon-emerald">
              <DollarSign size={17} />
            </div>
            {metrics.changePct !== null && (
              <span className={`fpro-trend-pill ${metrics.changePct >= 0 ? 'is-up' : 'is-down'}`}>
                {metrics.changePct >= 0 ? <TrendingUp size={12} /> : <TrendingDown size={12} />}
                {metrics.changePct >= 0 ? `+${metrics.changePct}%` : `${metrics.changePct}%`}
              </span>
            )}
          </div>
          <div className="fpro-kpi-middle">
            <span className="fpro-kpi-label">Ventas Facturadas</span>
            <div className="fpro-kpi-value-wrap">
              <span className={`fpro-kpi-value ${metrics.salesTotal === null ? 'fpro-missing-value' : ''}`}>
                {shownMoney(metrics.salesTotal)}
              </span>
            </div>
          </div>
          <div className="fpro-kpi-footer">
            <span className="fpro-kpi-meta">
              <strong>{shownNum(metrics.invoiceCount)}</strong> comprobantes emitidos en el período
            </span>
          </div>
        </div>

        {/* KPI 2: Ticket Promedio */}
        <div className="fpro-kpi-card fpro-kpi-glow-ruby">
          <div className="fpro-kpi-card-top">
            <div className="fpro-kpi-icon fpro-icon-ruby">
              <Receipt size={17} />
            </div>
            <span className="fpro-neutral-pill">Ticket Medio</span>
          </div>
          <div className="fpro-kpi-middle">
            <span className="fpro-kpi-label">Promedio por Transacción</span>
            <div className="fpro-kpi-value-wrap">
              <span className={`fpro-kpi-value ${metrics.avgTicket === null ? 'fpro-missing-value' : ''}`}>
                {shownMoney(metrics.avgTicket)}
              </span>
            </div>
          </div>
          <div className="fpro-kpi-footer">
            <span className="fpro-kpi-meta">
              <strong>{shownNum(metrics.itemsSold)}</strong> artículos o servicios facturados
            </span>
          </div>
        </div>

        {/* KPI 3: Tasa de Cobranza */}
        <div className="fpro-kpi-card fpro-kpi-glow-sky">
          <div className="fpro-kpi-card-top">
            <div className="fpro-kpi-icon fpro-icon-sky">
              <Wallet size={17} />
            </div>
            <span className="fpro-trend-pill is-up">
              <CheckCircle2 size={12} />
              {shownPct(metrics.collectionRate)} cobrado
            </span>
          </div>
          <div className="fpro-kpi-middle">
            <span className="fpro-kpi-label">Recaudación / Cobro</span>
            <div className="fpro-kpi-value-wrap">
              <span className={`fpro-kpi-value ${recCurrent === 0 && recTotal === 0 ? 'fpro-missing-value' : ''}`}>
                {shownMoney(recCurrent)}
              </span>
            </div>
          </div>
          <div className="fpro-kpi-footer">
            <span className="fpro-kpi-meta">
              Saldo exigible total: <strong>{shownMoney(recTotal)}</strong>
            </span>
          </div>
        </div>

        {/* KPI 4: Cartera Vencida & Morosidad */}
        <div className={`fpro-kpi-card ${recOverdue > 0 ? 'fpro-kpi-glow-amber' : 'fpro-kpi-glow-slate'}`}>
          <div className="fpro-kpi-card-top">
            <div className={`fpro-kpi-icon ${recOverdue > 0 ? 'fpro-icon-amber' : 'fpro-icon-slate'}`}>
              <AlertTriangle size={17} />
            </div>
            <span className={`fpro-trend-pill ${recOverdue > 0 ? 'is-down' : 'is-up'}`}>
              <Clock size={12} />
              {recOverdue > 0 ? `${overdueDocs} doc${overdueDocs === 1 ? '' : 's'} en mora` : 'Cartera al día'}
            </span>
          </div>
          <div className="fpro-kpi-middle">
            <span className="fpro-kpi-label">Cartera Vencida</span>
            <div className="fpro-kpi-value-wrap">
              <span className={`fpro-kpi-value ${recOverdue > 0 ? 'fpro-val-accent-ruby' : ''}`}>
                {shownMoney(recOverdue)}
              </span>
            </div>
          </div>
          <div className="fpro-kpi-footer">
            <span className="fpro-kpi-meta">
              {recTotal > 0 ? `${overduePct}% del total de cartera` : 'Sin retrasos de cobro'}
            </span>
          </div>
        </div>

        {/* KPI 5: Margen Operativo */}
        <div className="fpro-kpi-card fpro-kpi-glow-purple">
          <div className="fpro-kpi-card-top">
            <div className="fpro-kpi-icon fpro-icon-purple">
              <Activity size={17} />
            </div>
            <span className="fpro-neutral-pill">
              {metrics.profitMarginPct !== null ? `${metrics.profitMarginPct}% margen` : 'Mensual'}
            </span>
          </div>
          <div className="fpro-kpi-middle">
            <span className="fpro-kpi-label">Resultado Operativo</span>
            <div className="fpro-kpi-value-wrap">
              <span className={`fpro-kpi-value ${metrics.netOperating === null ? 'fpro-missing-value' : ''}`}>
                {shownMoney(metrics.netOperating)}
              </span>
            </div>
          </div>
          <div className="fpro-kpi-footer">
            <span className="fpro-kpi-meta">
              Ventas netas: <strong>{shownMoney(metrics.netSales)}</strong>
            </span>
          </div>
        </div>
      </section>

      {/* 3. FILA INTERMEDIA: MOTOR GRÁFICO INTERACTIVO + TERMÓMETRO FISCAL DGII */}
      <section className="fpro-mid-row">
        {/* GRÁFICO PRINCIPAL DUAL-VIEW */}
        <div className="fpro-card fpro-chart-card">
          <div className="fpro-card-header">
            <div>
              <div className="fpro-title-with-pill">
                <h2 className="fpro-card-title">Comportamiento Comercial & Facturación</h2>
                <span className="fpro-badge-soft-ruby">Análisis Visual</span>
              </div>
              <p className="fpro-card-subtitle">
                {chartView === 'daily'
                  ? `Facturación diaria del período: ${shownMoney(metrics.salesTotal)} · Devoluciones: ${shownMoney(metrics.returnsTotal)}`
                  : 'Desglose semestral comparativo de facturación frente a costos y gastos operativos.'}
              </p>
            </div>

            {/* Selector de Vista del Gráfico */}
            <div className="fpro-chart-view-toggle">
              <button
                type="button"
                className={`fpro-view-tab ${chartView === 'daily' ? 'is-active' : ''}`}
                onClick={() => setChartView('daily')}
              >
                Evolución Diaria
              </button>
              <button
                type="button"
                className={`fpro-view-tab ${chartView === 'monthly' ? 'is-active' : ''}`}
                onClick={() => setChartView('monthly')}
              >
                Histórico 6 Meses
              </button>
            </div>
          </div>

          {/* Micro Estadísticas de Referencia */}
          <div className="fpro-chart-metrics-bar">
            <div className="fpro-chart-micro-stat">
              <span className="fpro-stat-caption">Total Facturado</span>
              <span className="fpro-stat-amount">{shownMoney(metrics.salesTotal)}</span>
            </div>
            <div className="fpro-stat-divider" />
            <div className="fpro-chart-micro-stat">
              <span className="fpro-stat-caption">Día Pico de Venta</span>
              <span className="fpro-stat-amount">
                {peakDay && peakDay.sales > 0 ? `${shownMoney(peakDay.sales)} (${peakDay.label})` : '—'}
              </span>
            </div>
            <div className="fpro-stat-divider" />
            <div className="fpro-chart-micro-stat">
              <span className="fpro-stat-caption">Promedio Diario</span>
              <span className="fpro-stat-amount">{shownMoney(avgDailySales)}</span>
            </div>
            <div className="fpro-stat-divider" />
            <div className="fpro-chart-micro-stat">
              <span className="fpro-stat-caption">Días con Actividad</span>
              <span className="fpro-stat-amount">{activeDaysCount} días</span>
            </div>
          </div>

          {/* Área de Visualización Gráfica */}
          <div className="fpro-area-chart-container">
            {chartView === 'daily' ? (
              hasSalesInSeries ? (
                <ResponsiveContainer width="100%" height={270}>
                  <AreaChart data={chartWithPrevious} margin={{ top: 15, right: 12, left: -15, bottom: 0 }}>
                    <defs>
                      <linearGradient id="fproRubyEmeraldGrad" x1="0" y1="0" x2="0" y2="1">
                        <stop offset="5%" stopColor="#10B981" stopOpacity={0.3} />
                        <stop offset="60%" stopColor="#E11D48" stopOpacity={0.08} />
                        <stop offset="100%" stopColor="#E11D48" stopOpacity={0.0} />
                      </linearGradient>
                      <linearGradient id="fproPrevGrad" x1="0" y1="0" x2="0" y2="1">
                        <stop offset="5%" stopColor="#94A3B8" stopOpacity={0.15} />
                        <stop offset="100%" stopColor="#94A3B8" stopOpacity={0.0} />
                      </linearGradient>
                    </defs>
                    <XAxis dataKey="day" axisLine={false} tickLine={false} tick={{ fontSize: 11, fill: '#71717A' }} />
                    <YAxis
                      axisLine={false}
                      tickLine={false}
                      tick={{ fontSize: 11, fill: '#71717A' }}
                      tickFormatter={(v) => (v >= 1000 ? `${Math.round(v / 1000)}k` : v)}
                    />
                    <Tooltip
                      content={({ active, payload, label }) => {
                        if (!active || !payload?.length) return null;
                        const item = payload[0]?.payload;
                        return (
                          <div className="fpro-custom-tooltip">
                            <div className="fpro-tooltip-date">
                              <span>{item?.date}</span>
                              <span className="fpro-tooltip-day">({item?.day})</span>
                            </div>
                            <div className="fpro-tooltip-val-row">
                              <span className="fpro-tooltip-val">{money(item?.sales ?? 0)}</span>
                            </div>
                            {item?.previous !== undefined && (
                              <div className="fpro-tooltip-prev-row">
                                <span>Período anterior: {money(item.previous)}</span>
                              </div>
                            )}
                          </div>
                        );
                      }}
                    />
                    {hasPreviousSeries && (
                      <Area
                        type="monotone"
                        dataKey="previous"
                        name="Período anterior"
                        stroke="#94A3B8"
                        strokeWidth={1.8}
                        strokeDasharray="4 4"
                        fill="url(#fproPrevGrad)"
                        dot={false}
                      />
                    )}
                    <Area
                      type="monotone"
                      dataKey="sales"
                      name="Ventas"
                      stroke="#10B981"
                      strokeWidth={3}
                      fill="url(#fproRubyEmeraldGrad)"
                      activeDot={{ r: 6, fill: '#E11D48', stroke: '#FFFFFF', strokeWidth: 2 }}
                    />
                  </AreaChart>
                </ResponsiveContainer>
              ) : (
                <div className="fpro-chart-empty">
                  <Activity size={32} opacity={0.3} />
                  <span>Sin movimientos de venta registrados en este rango temporal</span>
                </div>
              )
            ) : monthlyData.length > 0 ? (
              <ResponsiveContainer width="100%" height={270}>
                <BarChart data={monthlyData} margin={{ top: 15, right: 12, left: -15, bottom: 0 }}>
                  <XAxis dataKey="label" axisLine={false} tickLine={false} tick={{ fontSize: 11, fill: '#71717A' }} />
                  <YAxis
                    axisLine={false}
                    tickLine={false}
                    tick={{ fontSize: 11, fill: '#71717A' }}
                    tickFormatter={(v) => (v >= 1000 ? `${Math.round(v / 1000)}k` : v)}
                  />
                  <Tooltip
                    content={({ active, payload, label }) => {
                      if (!active || !payload?.length) return null;
                      const s = payload.find((p) => p.dataKey === 'sales')?.value ?? 0;
                      const e = payload.find((p) => p.dataKey === 'expenses')?.value ?? 0;
                      return (
                        <div className="fpro-custom-tooltip">
                          <div className="fpro-tooltip-date">{label}</div>
                          <div className="fpro-monthly-tooltip-row">
                            <span className="fpro-legend-dot green" />
                            <span>Ventas: <strong>{money(Number(s))}</strong></span>
                          </div>
                          <div className="fpro-monthly-tooltip-row">
                            <span className="fpro-legend-dot ruby" />
                            <span>Gastos: <strong>{money(Number(e))}</strong></span>
                          </div>
                        </div>
                      );
                    }}
                  />
                  <Bar dataKey="sales" name="Ventas" fill="#10B981" radius={[4, 4, 0, 0]} />
                  <Bar dataKey="expenses" name="Gastos" fill="#E11D48" radius={[4, 4, 0, 0]} />
                </BarChart>
              </ResponsiveContainer>
            ) : (
              <div className="fpro-chart-empty">
                <span>Sin datos históricos disponibles</span>
              </div>
            )}
          </div>

          <div className="fpro-chart-footer-legend">
            {chartView === 'daily' ? (
              <div className="fpro-legend-strip">
                <span className="fpro-legend-chip">
                  <span className="fpro-legend-dot green" /> Ventas del período
                </span>
                {hasPreviousSeries && (
                  <span className="fpro-legend-chip">
                    <span className="fpro-legend-dot slate dashed" /> Período comparativo previo
                  </span>
                )}
              </div>
            ) : (
              <div className="fpro-legend-strip">
                <span className="fpro-legend-chip">
                  <span className="fpro-legend-dot green" /> Facturación
                </span>
                <span className="fpro-legend-chip">
                  <span className="fpro-legend-dot ruby" /> Egresos & Compras
                </span>
              </div>
            )}
          </div>
        </div>

        {/* TERMÓMETRO FISCAL DGII & COMPROBANTES ELECTRÓNICOS */}
        <div className="fpro-card fpro-fiscal-card">
          <div className="fpro-card-header">
            <div>
              <div className="fpro-title-with-pill">
                <h2 className="fpro-card-title">Resumen fiscal</h2>
              </div>
              <p className="fpro-card-subtitle">
                Monitoreo impositivo, ITBIS y disponibilidad de secuencias tributarias.
              </p>
            </div>
            <div className="fpro-icon-stamp-box">
              <ShieldCheck size={22} color="currentColor" />
            </div>
          </div>

          {/* Métricas Impositivas */}
          <div className="fpro-tax-kpi-grid">
            <div className="fpro-tax-box">
              <span className="fpro-tax-label">ITBIS facturado</span>
              <span className="fpro-tax-val">{shownMoney(metrics.taxesTotal)}</span>
              <span className="fpro-tax-sub">Impuesto recaudado</span>
            </div>
            <div className="fpro-tax-box">
              <span className="fpro-tax-label">Ventas Netas Gravables</span>
              <span className="fpro-tax-val">{shownMoney(metrics.netSales)}</span>
              <span className="fpro-tax-sub">Base imponible estimada</span>
            </div>
          </div>

          {/* Alertas de Secuencias NCF */}
          {ncfAlerts.length > 0 ? (
            <div className="fpro-ncf-alert-box">
              <AlertTriangle size={15} color="currentColor" />
              <span>
                Atención: <strong>{ncfAlerts.length}</strong> secuencia(s) NCF requieren renovación próxima.
              </span>
            </div>
          ) : (
            <div className="fpro-ncf-ok-box">
              <CheckCircle2 size={14} color="currentColor" />
              <span>Sin secuencias NCF próximas a agotarse.</span>
            </div>
          )}

          {/* Enlaces a Formatos DGII */}
          <div className="fpro-tax-actions-foot">
            <Link to="/reportes/fiscales" className="fpro-tax-link">
              <span>Generar Formato 607 (Ventas)</span>
              <ArrowRight size={13} />
            </Link>
            <Link to="/reportes/fiscales" className="fpro-tax-link">
              <span>Generar Formato 606 (Compras)</span>
              <ArrowRight size={13} />
            </Link>
          </div>
        </div>
      </section>

      {/* 4. FILA INFERIOR: COBRANZA & MOROSIDAD + TESORERÍA + TOP CLIENTES */}
      <section className="fpro-bottom-row">
        {/* CARD 1: CICLO DE COBRANZA & MOROSIDAD */}
        <div className="fpro-card fpro-aging-card">
          <div className="fpro-card-header">
            <div>
              <h2 className="fpro-card-title">Ciclo de Cartera & Cobranza</h2>
              <p className="fpro-card-subtitle">Antigüedad de saldos exigibles.</p>
            </div>
            <span className="fpro-badge-soft-sky">Gestión de Cobro</span>
          </div>

          <div className="fpro-aging-headline">
            <div className="fpro-aging-total-col">
              <span className="fpro-aging-caption">Total en Cartera</span>
              <span className="fpro-aging-amount">{shownMoney(recTotal)}</span>
            </div>
            <div className="fpro-aging-rate-col">
              <span className="fpro-aging-caption">Efectividad</span>
              <span className="fpro-aging-rate-badge">{shownPct(metrics.collectionRate ?? (recTotal > 0 ? currentPct : null))}</span>
            </div>
          </div>

          {/* Barra Cromática de Antigüedad */}
          <div className="fpro-aging-bar-wrapper">
            <div
              className="fpro-aging-seg is-current"
              style={{ width: `${recTotal > 0 ? Math.max(currentPct, 5) : 0}%` }}
              title={`En plazo: ${money(recCurrent)} (${currentPct}%)`}
            />
            <div
              className="fpro-aging-seg is-overdue"
              style={{ width: `${Math.min(overduePct, 95)}%` }}
              title={`Vencido: ${money(recOverdue)} (${overduePct}%)`}
            />
          </div>

          {/* Detalle Segmentado */}
          <div className="fpro-aging-legend-grid">
            <div className="fpro-aging-stat-row">
              <div className="fpro-aging-label-group">
                <span className="fpro-dot green" />
                <span>En Plazo / Vigente</span>
              </div>
              <span className="fpro-aging-stat-val">{shownMoney(recCurrent)}</span>
            </div>
            <div className="fpro-aging-stat-row">
              <div className="fpro-aging-label-group">
                <span className="fpro-dot red" />
                <span>Vencido / Exigible</span>
              </div>
              <span className={`fpro-aging-stat-val ${recOverdue > 0 ? 'is-danger' : ''}`}>
                {shownMoney(recOverdue)}
              </span>
            </div>
          </div>

          <div className="fpro-card-actions-foot">
            <Link to="/ingresos/facturas?status=open" className="fpro-foot-btn">
              <span>Gestionar facturas abiertas</span>
              <ArrowRight size={13} />
            </Link>
          </div>
        </div>

        {/* CARD 2: LIQUIDEZ Y TESORERÍA INMEDIATA */}
        <div className="fpro-card fpro-liquidity-card">
          <div className="fpro-card-header">
            <div>
              <h2 className="fpro-card-title">Tesorería & Liquidez</h2>
              <p className="fpro-card-subtitle">Disponibilidad en cuentas y caja.</p>
            </div>
            <div className="fpro-icon-stamp-box">
              <Landmark size={18} color="#2563EB" />
            </div>
          </div>

          <div className="fpro-liquidity-headline">
            <span className="fpro-aging-caption">Fondos Inmediatos Totales</span>
            <span className="fpro-liquidity-amount">{shownMoney(totalBankBalance)}</span>
          </div>

          <div className="fpro-accounts-stack">
            {banksList.length > 0 ? (
              banksList.map((acc: any) => (
                <div key={acc.id} className="fpro-account-row">
                  <div className="fpro-account-info">
                    <span className={`fpro-acc-icon-chip ${acc.type === 'cash' ? 'is-cash' : 'is-bank'}`}>
                      {acc.type === 'cash' ? <Wallet size={13} /> : <Building2 size={13} />}
                    </span>
                    <div>
                      <div className="fpro-acc-name">{acc.name}</div>
                      <small className="fpro-acc-type">{acc.type === 'cash' ? 'Efectivo / Caja' : 'Cuenta Bancaria'}</small>
                    </div>
                  </div>
                  <span className="fpro-acc-balance">{shownMoney(Number(acc.balance) || 0)}</span>
                </div>
              ))
            ) : (
              <div className="fpro-table-empty">Sin cuentas bancarias registradas</div>
            )}
          </div>

          <div className="fpro-card-actions-foot">
            <Link to="/bancos" className="fpro-foot-btn">
              <span>Ir a conciliación y cuentas</span>
              <ArrowRight size={13} />
            </Link>
          </div>
        </div>

        {/* CARD 3: TOP CLIENTES VIP CON PARTICIPACIÓN */}
        <div className="fpro-card fpro-clients-table-card">
          <div className="fpro-card-header">
            <div>
              <h2 className="fpro-card-title">Clientes Principales</h2>
              <p className="fpro-card-subtitle">Mayor volumen de facturación.</p>
            </div>
            <Link to="/contactos/clientes" className="fpro-view-all-link">
              <span>Ver todos</span>
              <ArrowUpRight size={13} />
            </Link>
          </div>

          <div className="fpro-clean-table-wrap">
            <table className="fpro-clean-table">
              <thead>
                <tr>
                  <th>Cliente</th>
                  <th style={{ textAlign: 'center' }}>Docs</th>
                  <th style={{ textAlign: 'right' }}>Total facturado</th>
                </tr>
              </thead>
              <tbody>
                {topClients.length ? (
                  topClients.map((c: any, i: number) => {
                    const avatarStyle = AVATAR_COLORS[i % AVATAR_COLORS.length];
                    const sharePct = Math.round(((Number(c.total) || 0) / topClientsTotalSum) * 100);
                    return (
                      <tr key={c.name ?? i}>
                        <td>
                          <div className="fpro-table-client-cell">
                            <span
                              className="fpro-table-avatar"
                              style={{ backgroundColor: avatarStyle.bg, color: avatarStyle.ink }}
                            >
                              {String(c.name ?? '—').charAt(0).toUpperCase()}
                            </span>
                            <div className="fpro-client-text-col">
                              <span className="fpro-table-client-name">{c.name ?? '—'}</span>
                              <div className="fpro-client-share-bar">
                                <div className="fpro-client-share-fill" style={{ width: `${Math.max(sharePct, 6)}%` }} />
                              </div>
                            </div>
                          </div>
                        </td>
                        <td style={{ textAlign: 'center' }}>
                          <span className="fpro-docs-count-chip">{shownNum(c.count == null ? null : Number(c.count))}</span>
                        </td>
                        <td style={{ textAlign: 'right', fontWeight: 700 }}>
                          <span className="fpro-client-total-num">{shownMoney(c.total == null ? null : Number(c.total))}</span>
                          <span className="fpro-client-share-pct">{sharePct}% aportación</span>
                        </td>
                      </tr>
                    );
                  })
                ) : (
                  <tr>
                    <td colSpan={3} className="fpro-table-empty">
                      Sin clientes registrados en este período
                    </td>
                  </tr>
                )}
              </tbody>
            </table>
          </div>

          <div className="fpro-card-actions-foot">
            <Link to="/contactos/clientes/nuevo" className="fpro-foot-btn">
              <span>+ Registrar nuevo cliente</span>
              <ArrowRight size={13} />
            </Link>
          </div>
        </div>
      </section>

      {/* 5. ÚLTIMOS COMPROBANTES EMITIDOS (PULSO OPERATIVO EN VIVO) */}
      {recentInvoices.length > 0 && (
        <section className="fpro-card fpro-recent-invoices-card">
          <div className="fpro-card-header">
            <div>
              <div className="fpro-title-with-pill">
                <h2 className="fpro-card-title">Últimos Comprobantes Fiscales Emitidos</h2>
              </div>
              <p className="fpro-card-subtitle">
                Últimos comprobantes emitidos con su estado de cobro.
              </p>
            </div>
            <Link to="/ingresos/facturas" className="fpro-view-all-link">
              <span>Ver todas las facturas</span>
              <ArrowRight size={13} />
            </Link>
          </div>

          <div className="fpro-recent-grid">
            {recentInvoices.map((inv: any) => {
              const isPaid = inv.status === 'closed' || (Number(inv.paid) >= Number(inv.total) && Number(inv.total) > 0);
              return (
                <div key={inv.id} className="fpro-recent-item-card">
                  <div className="fpro-recent-top">
                    <span className="fpro-recent-ncf mono">{inv.number || `FAC-#${inv.id}`}</span>
                    <span className={`fpro-recent-badge ${isPaid ? 'is-paid' : 'is-open'}`}>
                      {isPaid ? 'Cobrada' : 'Pendiente'}
                    </span>
                  </div>
                  <div className="fpro-recent-client">{inv.contact_name || 'Cliente sin nombre'}</div>
                  <div className="fpro-recent-bottom">
                    <span className="fpro-recent-total">{money(Number(inv.total) || 0)}</span>
                    <span className="fpro-recent-date">{inv.date}</span>
                  </div>
                </div>
              );
            })}
          </div>
        </section>
      )}
    </div>
  );
}
