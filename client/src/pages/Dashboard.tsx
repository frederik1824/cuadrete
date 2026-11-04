import { StartGuideSteps, useStartGuide } from '../components/StartGuide';
import { useEffect, useState } from 'react';
import { HealthRings, ShareDonut, TrendTile } from '../components/DashboardVisuals';
import { ReturnModal } from '../components/ReturnModal';
import FiscalProDashboard from '../components/FiscalProDashboard';
import { Link, useNavigate } from 'react-router-dom';
import {
  Area,
  AreaChart,
  Bar,
  BarChart,
  Cell,
  CartesianGrid,
  ReferenceLine,
  ResponsiveContainer,
  Tooltip,
  XAxis,
  YAxis,
} from 'recharts';
import {
  Activity,
  AlertTriangle,
  ArrowDownRight,
  ArrowRight,
  ArrowUpRight,
  BarChart2,
  Calendar,
  CheckCircle2,
  ChevronDown,
  DollarSign,
  FileSpreadsheet,
  FileText,
  Landmark,
  Layers,
  Package,
  PieChart,
  Plus,
  Receipt,
  ShieldCheck,
  Sparkles,
  TrendingDown,
  TrendingUp,
  Undo2,
  Users,
  Wallet,
} from 'lucide-react';
import { AnimatedMoney } from '../components/AnimatedMoney';
import { ErrorBox, Skeleton, SkeletonCard, StatusBadge, useFetch } from '../components/ui';
import { fdate, money, num, today } from '../lib/format';
import { api, qs } from '../lib/api';
import { useAuth } from '../lib/auth';
import { useSkin } from '../lib/skin-context';
import { useCan } from '../lib/permissions';
import { TOUR_CATALOG } from '../tours/catalog';
import { useTours } from '../tours/TourProvider';

const WEEKDAY = ['D', 'L', 'M', 'M', 'J', 'V', 'S'];
const compact7 = (series: any[]) => money(series.slice(-7).reduce((sum, x) => sum + (x.total || 0), 0));
const MONTHS = ['ene', 'feb', 'mar', 'abr', 'may', 'jun', 'jul', 'ago', 'sep', 'oct', 'nov', 'dic'];
const MONTHS_CAP = ['Ene', 'Feb', 'Mar', 'Abr', 'May', 'Jun', 'Jul', 'Ago', 'Sep', 'Oct', 'Nov', 'Dic'];
const iso = (d: Date) => d.toISOString().slice(0, 10);

function periodRange(p: string): { from: string; to: string } {
  const t = new Date(today() + 'T00:00:00Z');
  const y = t.getUTCFullYear(), m = t.getUTCMonth();
  switch (p) {
    case 'today': return { from: iso(t), to: iso(t) };
    case 'week': { const d = new Date(t); d.setUTCDate(d.getUTCDate() - ((d.getUTCDay() + 6) % 7)); return { from: iso(d), to: iso(t) }; }
    case 'last30': { const d = new Date(t); d.setUTCDate(d.getUTCDate() - 29); return { from: iso(d), to: iso(t) }; }
    case 'prev': return { from: iso(new Date(Date.UTC(y, m - 1, 1))), to: iso(new Date(Date.UTC(y, m, 0))) };
    case 'year': return { from: `${y}-01-01`, to: iso(t) };
    default: return { from: iso(new Date(Date.UTC(y, m, 1))), to: iso(t) };
  }
}

const PERIODS: [string, string][] = [
  ['today', 'Hoy'],
  ['week', 'Esta semana'],
  ['month', 'Mes actual'],
  ['prev', 'Mes anterior'],
  ['last30', 'Últimos 30 días'],
  ['year', 'Año actual'],
];

const PERIOD_LABELS: Record<string, string> = Object.fromEntries(PERIODS);

function DashboardSkeleton() {
  return (
    <div aria-busy="true" aria-label="Cargando tablero">
      <div className="card card-pad" style={{ marginBottom: 20 }}>
        <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center' }}>
          <div>
            <Skeleton width={260} height={28} radius={6} />
            <div style={{ marginTop: 8 }}><Skeleton width={380} height={16} radius={4} /></div>
          </div>
          <Skeleton width={180} height={40} radius={8} />
        </div>
      </div>
      <div className="grid dash-kpis-grid" style={{ marginBottom: 20 }}>
        <SkeletonCard height={165} />
        <SkeletonCard height={165} />
        <SkeletonCard height={165} />
        <SkeletonCard height={165} />
      </div>
      <div className="grid dash-analytics-grid" style={{ marginBottom: 20 }}>
        <SkeletonCard height={360} />
        <SkeletonCard height={360} />
      </div>
      <div className="grid dash-ops-grid-3" style={{ gap: 16 }}>
        <SkeletonCard height={280} />
        <SkeletonCard height={280} />
        <SkeletonCard height={280} />
      </div>
    </div>
  );
}

/** Mini tendencia en SVG (sin ejes): línea fina con el último punto marcado; la tarjeta ya da el valor exacto. */
function Sparkline({ values, label }: { values: number[]; label: string }) {
  if (values.length < 2 || Math.max(...values) <= 0) return null;
  const w = 120, h = 30, pad = 3;
  const max = Math.max(...values);
  const pts = values.map((v, i) => [pad + (i * (w - pad * 2)) / (values.length - 1), h - pad - (v / max) * (h - pad * 2)]);
  const last = pts[pts.length - 1];
  return (
    <svg className="dash-spark" width={w} height={h} viewBox={`0 0 ${w} ${h}`} role="img" aria-label={label}>
      <polyline points={pts.map((q) => q.join(',')).join(' ')} fill="none" stroke="var(--chart-primary)" strokeWidth={1.75} strokeLinecap="round" strokeLinejoin="round" opacity={0.85} />
      <circle cx={last[0]} cy={last[1]} r={3} fill="var(--chart-primary)" stroke="var(--surface)" strokeWidth={1.5} />
    </svg>
  );
}

export default function Dashboard() {
  const nav = useNavigate();
  const { user, company } = useAuth();
  const [period, setPeriod] = useState('month');
  const [chartTab, setChartTab] = useState<'daily' | 'sixMonths'>('daily');
  const [onboarding, setOnboarding] = useState<any>(null);
  const guide = useStartGuide();
  const [dismissedNotices, setDismissedNotices] = useState<string[]>(() => {
    try { return JSON.parse(localStorage.getItem('devs_erp_dashboard_notices') || '[]'); } catch { return []; }
  });
  const [noticeIndex, setNoticeIndex] = useState(0);
  const [returnOpen, setReturnOpen] = useState(false);
  const [actionsMenuOpen, setActionsMenuOpen] = useState(false);
  const canReturn = useCan()('sales', 'write');

  useEffect(() => {
    api.get('/import-center/onboarding').then(setOnboarding).catch(() => {});
  }, []);

  const r = periodRange(period);
  const { data: d, error } = useFetch(`/reports/summary${qs(r)}`);
  const { data: extra } = useFetch('/reports/dashboard');
  const tours = useTours();
  const inProgressTour = tours?.progress.find((item) => item.status === 'in_progress');
  const inProgressDefinition = TOUR_CATALOG.find((item) => item.id === inProgressTour?.id);
  const noticeCandidates = [
    ...(inProgressTour && inProgressDefinition && tours?.activeId !== inProgressTour.id ? [{ key: `tour:${inProgressTour.id}`, type: 'tour' as const }] : []),
    ...(onboarding && !onboarding.completed && !onboarding.dismissed && !guide?.completed ? [{ key: 'setup', type: 'setup' as const }] : []),
  ].filter((item) => !dismissedNotices.includes(item.key));
  const currentNotice = noticeCandidates.length ? noticeCandidates[noticeIndex % noticeCandidates.length] : null;
  const dismissNotice = (key: string) => {
    const next = [...dismissedNotices, key];
    setDismissedNotices(next);
    try { localStorage.setItem('devs_erp_dashboard_notices', JSON.stringify(next)); } catch { /* conserva el aviso en memoria */ }
  };

  if (error) return <ErrorBox error={error} />;
  if (!d) return <DashboardSkeleton />;

  const series = (d.series || []).map((s: any) => ({
    ...s,
    label: `${Number(s.date.slice(8))} ${MONTHS[Number(s.date.slice(5, 7)) - 1]}`,
  }));

  const sixMonthSeries = (extra?.series || []).map((m: any) => {
    const monthIdx = Number((m.month || '').slice(5, 7)) - 1;
    const yearShort = (m.month || '').slice(2, 4);
    return {
      ...m,
      label: `${MONTHS_CAP[monthIdx] || m.month} '${yearShort}`,
    };
  });

  // Estadísticas adicionales de la serie diaria
  const activeDays = series.filter((s: any) => (s.total || 0) > 0);
  const peakDay = series.reduce((best: any, cur: any) => ((cur.total || 0) > (best?.total || 0) ? cur : best), null);
  const avgDaily = series.length > 0 ? (d.salesTotal || 0) / series.length : 0;

  const netSalesPeriod = Math.max(0, (Number(d.salesTotal) || 0) - (Number(d.taxes) || 0));

  const recTotal = Number(d.receivable?.total) || 0;
  const recCurrent = Number(d.receivable?.current) || 0;
  const recOverdue = Number(d.receivable?.overdue) || 0;
  const recDocsCount = (Number(d.receivable?.current_n) || 0) + (Number(d.receivable?.overdue_n) || 0);
  const overdueRecPercent = recTotal > 0 ? Math.round((recOverdue / recTotal) * 100) : 0;

  const payTotal = Number(d.payable?.total) || 0;
  const payCurrent = Number(d.payable?.current) || 0;
  const payOverdue = Number(d.payable?.overdue) || 0;
  const payDocsCount = (Number(d.payable?.current_n) || 0) + (Number(d.payable?.overdue_n) || 0);
  const overduePayPercent = payTotal > 0 ? Math.round((payOverdue / payTotal) * 100) : 0;

  const banksList: any[] = extra?.banks || [];
  const totalBankBalance = banksList.reduce((sum: number, b: any) => sum + (Number(b.balance) || 0), 0);
  const bankOnlyBalance = banksList.filter((b) => b.type !== 'cash').reduce((sum, b) => sum + (Number(b.balance) || 0), 0);
  const cashOnlyBalance = banksList.filter((b) => b.type === 'cash').reduce((sum, b) => sum + (Number(b.balance) || 0), 0);
  const bankSharePercent = totalBankBalance > 0 ? Math.round((Math.max(0, bankOnlyBalance) / totalBankBalance) * 100) : 50;

  // Pulso financiero del mes actual
  const salesMonth = Number(extra?.salesMonth) || 0;
  const expensesMonth = Number(extra?.expensesMonth) || 0;
  const netOperatingMonth = salesMonth - expensesMonth;
  const operatingMarginPct = salesMonth > 0 ? Math.round((netOperatingMonth / salesMonth) * 100) : 0;
  const monthMaxBar = Math.max(salesMonth, expensesMonth, 1);

  // Liquidez neta proyectada
  const liquidAssets = totalBankBalance + recTotal;
  const netLiquidity = liquidAssets - payTotal;

  const topItems = extra?.topItems || [];
  const topItemMax = topItems.length > 0 ? Math.max(...topItems.map((i: any) => i.total || 0), 1) : 1;
  const topItemsSum = topItems.reduce((s: number, i: any) => s + (Number(i.total) || 0), 0) || 1;

  const topClients = extra?.topClients || [];
  const topClientMax = topClients.length > 0 ? Math.max(...topClients.map((c: any) => c.total || 0), 1) : 1;
  const topClientsSum = topClients.reduce((s: number, c: any) => s + (Number(c.total) || 0), 0) || 1;

  const todayFormatted = new Intl.DateTimeFormat('es-DO', {
    weekday: 'long',
    year: 'numeric',
    month: 'long',
    day: 'numeric',
    timeZone: 'America/Santo_Domingo',
  }).format(new Date());

  const userFirstName = user?.name ? user.name.split(' ')[0] : 'Usuario';

  const { appliedSkin } = useSkin();
  const isFiscalProSkin = appliedSkin === 'fiscalpro';
  if (isFiscalProSkin) {
    return (
      <FiscalProDashboard
        d={d}
        extra={extra}
        period={period}
        setPeriod={setPeriod}
        user={user}
        company={company}
        canReturn={canReturn}
        setReturnOpen={setReturnOpen}
      />
    );
  }

  return (
    <div className="dash-page">
      {/* 1. Cabecera Ejecutiva Unificada con Selector de Período y Acciones Rápidas */}
      <header className="card dash-hero-header">
        <div className="dash-hero-top">
          <div className="dash-welcome-copy">
            <div className="dash-welcome-eyebrow">
              <span className="dash-date-badge">
                <Calendar size={13} /> {todayFormatted}
              </span>
              {company?.rnc && (
                <span className="dash-rnc-badge mono">
                  RNC: {company.rnc}
                </span>
              )}
            </div>
            <p className="dash-greeting">Hola, {userFirstName}</p>
            <h1 className="dash-welcome-title">Resumen financiero y operativo</h1>
          </div>

          <div className="dash-quick-actions" role="toolbar" aria-label="Acciones rápidas">
            <Link to="/ingresos/facturas/nueva" className="btn primary sm" title="Emitir nueva factura con NCF">
              <Plus size={15} /> Nueva factura
            </Link>
            <Link to="/ingresos/pagos?nuevo=1" className="btn sm ghost" title="Registrar cobro de cliente">
              <DollarSign size={14} /> Registrar cobro
            </Link>
            <div className="dash-actions-dropdown-wrap">
              <button
                type="button"
                className={`btn sm ghost ${actionsMenuOpen ? 'active' : ''}`}
                onClick={() => setActionsMenuOpen(!actionsMenuOpen)}
                aria-expanded={actionsMenuOpen}
                aria-haspopup="true"
                title="Más acciones operativas"
              >
                <span>Más acciones</span>
                <ChevronDown
                  size={14}
                  style={{
                    transform: actionsMenuOpen ? 'rotate(180deg)' : 'none',
                    transition: 'transform 0.2s ease',
                  }}
                />
              </button>
              {actionsMenuOpen && (
                <>
                  <div className="dash-dropdown-backdrop" onClick={() => setActionsMenuOpen(false)} />
                  <div className="dash-actions-dropdown" role="menu">
                    <Link
                      to="/gastos/facturas/nueva"
                      className="menu-item"
                      role="menuitem"
                      onClick={() => setActionsMenuOpen(false)}
                    >
                      <Receipt size={15} color="var(--brand)" />
                      <div>
                        <div className="font-semibold">Registrar gasto</div>
                        <small>Factura de compra o suplidor</small>
                      </div>
                    </Link>
                    {canReturn && (
                      <button
                        type="button"
                        className="menu-item"
                        role="menuitem"
                        onClick={() => {
                          setActionsMenuOpen(false);
                          setReturnOpen(true);
                        }}
                      >
                        <Undo2 size={15} color="var(--brand)" />
                        <div>
                          <div className="font-semibold">Registrar devolución</div>
                          <small>Emisión de nota de crédito</small>
                        </div>
                      </button>
                    )}
                    <Link
                      to="/pos"
                      className="menu-item"
                      role="menuitem"
                      onClick={() => setActionsMenuOpen(false)}
                    >
                      <Wallet size={15} color="var(--brand)" />
                      <div>
                        <div className="font-semibold">Caja POS</div>
                        <small>Punto de venta y facturación rápida</small>
                      </div>
                    </Link>
                    <div className="menu-divider" />
                    <Link
                      to="/inventario/ajustes"
                      className="menu-item"
                      role="menuitem"
                      onClick={() => setActionsMenuOpen(false)}
                    >
                      <Package size={15} color="var(--brand)" />
                      <div>
                        <div className="font-semibold">Ajuste de inventario</div>
                        <small>Entradas, salidas o mermas</small>
                      </div>
                    </Link>
                  </div>
                </>
              )}
            </div>
          </div>
        </div>

        {/* Barra de Período Integrada */}
        <div className="dash-period-bar">
          <div className="dash-period-info">
            <span className="dash-period-dot" />
            <span>Período analizado: <b>{PERIOD_LABELS[period] || 'Mes actual'}</b></span>
            <span className="dash-period-dates mono">({fdate(r.from)} – {fdate(r.to)})</span>
          </div>

          <div className="dash-period-pills" role="group" aria-label="Filtrar métricas por período">
            {PERIODS.map(([key, label]) => (
              <button
                key={key}
                type="button"
                className={`dash-period-pill ${period === key ? 'active' : ''}`}
                aria-pressed={period === key}
                onClick={() => setPeriod(key)}
              >
                {label}
              </button>
            ))}
          </div>
        </div>
      </header>

      {/* Recorrido Guiado en Progreso */}
      {currentNotice?.type === 'tour' && inProgressTour && inProgressDefinition && (
        <section className="card card-pad tour-dashboard-resume" aria-label="Continúa tu recorrido" style={{ marginBottom: 16 }}>
          <div>
            <strong>Continúa tu recorrido interactivo</strong>
            <p className="muted small" style={{ margin: '4px 0 0' }}>Retoma «{inProgressDefinition.title}» desde el paso guardado.</p>
          </div>
          <div className="dash-notice-actions">
            {noticeCandidates.length > 1 && <button className="dash-notice-more" type="button" onClick={() => setNoticeIndex((noticeIndex + 1) % noticeCandidates.length)}>+{noticeCandidates.length - 1} más</button>}
            <button className="btn primary sm" onClick={() => tours?.start(inProgressTour.id)}>Reanudar recorrido →</button>
            <button className="btn ghost sm" type="button" onClick={() => dismissNotice(currentNotice.key)}>Descartar</button>
          </div>
        </section>
      )}

      {/* Primeros Pasos / Onboarding (Diseño Responsivo Sin Colisión) */}
      {currentNotice?.type === 'setup' && onboarding && !onboarding.completed && !onboarding.dismissed && !guide?.completed && (
        <section className="card dash-onboarding-banner" aria-label="Lista de primeros pasos" data-tour="first-steps">
          <div className="dash-onboarding-left">
            <div className="dash-onboarding-icon">
              <Sparkles size={18} />
            </div>
            <div className="dash-onboarding-text">
              <h2>{guide ? 'Empieza en 3 pasos' : 'Primeros pasos en CUÁDRATE'}</h2>
              {guide
                ? <StartGuideSteps guide={guide} />
                : <p>Completa la configuración esencial de tu empresa (datos fiscales, secuencias NCF y catálogo) para comenzar a registrar operaciones.</p>}
            </div>
          </div>
          <div className="dash-onboarding-actions">
            {noticeCandidates.length > 1 && <button className="dash-notice-more" type="button" onClick={() => setNoticeIndex((noticeIndex + 1) % noticeCandidates.length)}>+{noticeCandidates.length - 1} más</button>}
            <Link className="btn primary sm" to="/primeros-pasos">
              <span>{guide ? 'Ver todos los primeros pasos' : 'Continuar configuración'}</span>
              <ArrowRight size={14} />
            </Link>
            <button
              className="btn sm ghost"
              type="button"
              onClick={async () => {
                const next = { ...onboarding, dismissed: true };
                setOnboarding(next);
                dismissNotice(currentNotice.key);
                try { setOnboarding(await api.put('/import-center/onboarding', next)); } catch { /* conserva */ }
              }}
            >
              Descartar
            </button>
          </div>
        </section>
      )}

      {/* Alertas de Comprobantes Fiscales NCF */}
      {extra?.ncfAlerts?.length > 0 && (
        <div className="alert warn row" style={{ marginBottom: 16, alignItems: 'center' }}>
          <AlertTriangle size={18} style={{ flexShrink: 0 }} />
          <span style={{ fontSize: 13 }}>
            <b>Atención fiscal DGII:</b> Secuencias de comprobantes por agotarse o próximas a vencer:{' '}
            <b>{extra.ncfAlerts.map((n: any) => n.name).join(', ')}</b>.{' '}
            <Link to="/configuracion?tab=numeraciones" style={{ fontWeight: 600, textDecoration: 'underline' }}>
              Gestionar secuencias autorizadas →
            </Link>
          </span>
        </div>
      )}

      {/* 2. Tarjetas Ejecutivas Principales (4 KPIs con Desglose Claro y Container Queries) */}
      <div className="grid dash-kpis-grid" data-tour="dashboard-kpis">
        {/* KPI 1: Ventas del Período */}
        <div className="dash-kpi-card-wrap">
          <article className="card dash-kpi-card">
            <div className="dash-kpi-top">
              <div className="dash-kpi-head">
                <div>
                  <span className="dash-kpi-eyebrow">Facturación</span>
                  <h2 className="dash-kpi-title">{PERIOD_LABELS[period] || 'Mes actual'}</h2>
                </div>
                <div className="dash-kpi-icon icon-navy">
                  <TrendingUp size={20} />
                </div>
              </div>
              <div className="dash-kpi-value mono">
                <AnimatedMoney value={d.salesTotal || 0} />
              </div>
              <Sparkline values={series.map((x: any) => x.total || 0)} label="Tendencia diaria de facturación del período" />
            </div>

            <div className="dash-kpi-breakdown">
              <div className="dash-kpi-subrow">
                <span>Venta neta (sin ITBIS)</span>
                <b className="mono"><AnimatedMoney value={netSalesPeriod} /></b>
              </div>
              <div className="dash-kpi-subrow">
                <span>ITBIS facturado</span>
                <b className="mono"><AnimatedMoney value={d.taxes || 0} /></b>
              </div>
            </div>

            <div className="dash-kpi-foot">
              {d.change !== null ? (
                <span className={`badge ${d.change >= 0 ? 'green' : 'red'} small`}>
                  {d.change >= 0 ? '▲ +' : '▼ '} {num(Math.abs(d.change), 1)}% vs período ant.
                </span>
              ) : (
                <span className="dash-kpi-meta">{num(d.itemsSold || 0, 0)} uds · {d.clients || 0} clientes</span>
              )}
              <Link to="/reportes/ventas-por-cliente" className="dash-kpi-link">
                Reporte <ArrowUpRight size={13} />
              </Link>
            </div>
          </article>
        </div>

        {/* KPI 2: Cuentas por Cobrar */}
        <div className="dash-kpi-card-wrap">
          <article className="card dash-kpi-card">
            <div className="dash-kpi-top">
              <div className="dash-kpi-head">
                <div>
                  <span className="dash-kpi-eyebrow">Cartera pendiente</span>
                  <h2 className="dash-kpi-title">Cuentas por cobrar</h2>
                </div>
                <div className={`dash-kpi-icon ${recOverdue > 0 ? 'icon-amber' : 'icon-emerald'}`}>
                  <ArrowUpRight size={20} />
                </div>
              </div>
              <div className="dash-kpi-value mono">
                <AnimatedMoney value={recTotal} />
              </div>
            </div>

            <div>
              <div className="dash-kpi-bar" aria-label="Proporción vigente vs vencida por cobrar">
                <div
                  className="dash-kpi-bar-fill"
                  style={{
                    width: `${recTotal > 0 ? Math.min(100, Math.max(0, 100 - overdueRecPercent)) : 100}%`,
                    background: '#10B981',
                  }}
                />
                <div
                  className="dash-kpi-bar-fill"
                  style={{
                    width: `${recTotal > 0 ? Math.min(100, Math.max(0, overdueRecPercent)) : 0}%`,
                    background: '#DC2626',
                  }}
                />
              </div>

              <div className="dash-kpi-breakdown">
                <div className="dash-kpi-subrow">
                  <span><i className="status-dot ok" /> Al día ({d.receivable?.current_n || 0} {(d.receivable?.current_n || 0) === 1 ? 'doc' : 'docs'})</span>
                  <b className="mono">{money(recCurrent)}</b>
                </div>
                <div className="dash-kpi-subrow">
                  <span><i className={`status-dot ${recOverdue > 0 ? 'danger' : 'muted'}`} /> Vencido ({d.receivable?.overdue_n || 0} {(d.receivable?.overdue_n || 0) === 1 ? 'doc' : 'docs'})</span>
                  <b className="mono" style={{ color: recOverdue > 0 ? 'var(--dash-danger)' : undefined }}>{money(recOverdue)}</b>
                </div>
              </div>
            </div>

            <div className="dash-kpi-foot">
              <span className={`badge ${recOverdue > 0 ? 'amber' : 'green'} small`}>
                {recOverdue > 0 ? `${overdueRecPercent}% en mora` : `${recDocsCount} doc${recDocsCount === 1 ? '' : 's'} al día`}
              </span>
              <Link to="/reportes/cuentas-por-cobrar" className="dash-kpi-link">
                Cobrar <ArrowRight size={13} />
              </Link>
            </div>
          </article>
        </div>

        {/* KPI 3: Cuentas por Pagar */}
        <div className="dash-kpi-card-wrap">
          <article className="card dash-kpi-card">
            <div className="dash-kpi-top">
              <div className="dash-kpi-head">
                <div>
                  <span className="dash-kpi-eyebrow">Compromisos</span>
                  <h2 className="dash-kpi-title">Cuentas por pagar</h2>
                </div>
                <div className={`dash-kpi-icon ${payOverdue > 0 ? 'icon-red' : 'icon-slate'}`}>
                  <ArrowDownRight size={20} />
                </div>
              </div>
              <div className="dash-kpi-value mono">
                <AnimatedMoney value={payTotal} />
              </div>
            </div>

            <div>
              <div className="dash-kpi-bar" aria-label="Proporción vigente vs vencida por pagar">
                <div
                  className="dash-kpi-bar-fill"
                  style={{
                    width: `${payTotal > 0 ? Math.min(100, Math.max(0, 100 - overduePayPercent)) : 100}%`,
                    background: '#64748B',
                  }}
                />
                <div
                  className="dash-kpi-bar-fill"
                  style={{
                    width: `${payTotal > 0 ? Math.min(100, Math.max(0, overduePayPercent)) : 0}%`,
                    background: '#DC2626',
                  }}
                />
              </div>

              <div className="dash-kpi-breakdown">
                <div className="dash-kpi-subrow">
                  <span><i className="status-dot info" /> Vigente ({d.payable?.current_n || 0} {(d.payable?.current_n || 0) === 1 ? 'doc' : 'docs'})</span>
                  <b className="mono">{money(payCurrent)}</b>
                </div>
                <div className="dash-kpi-subrow">
                  <span><i className={`status-dot ${payOverdue > 0 ? 'danger' : 'muted'}`} /> Vencido ({d.payable?.overdue_n || 0} {(d.payable?.overdue_n || 0) === 1 ? 'doc' : 'docs'})</span>
                  <b className="mono" style={{ color: payOverdue > 0 ? 'var(--dash-danger)' : undefined }}>{money(payOverdue)}</b>
                </div>
              </div>
            </div>

            <div className="dash-kpi-foot">
              <span className={`badge ${payOverdue > 0 ? 'red' : 'green'} small`}>
                {payOverdue > 0 ? `${overduePayPercent}% vencido` : `${payDocsCount} doc${payDocsCount === 1 ? '' : 's'} al día`}
              </span>
              <Link to="/reportes/cuentas-por-pagar" className="dash-kpi-link">
                Pagar <ArrowRight size={13} />
              </Link>
            </div>
          </article>
        </div>

        {/* KPI 4: Disponibilidad en Cajas y Bancos */}
        <div className="dash-kpi-card-wrap">
          <article className="card dash-kpi-card">
            <div className="dash-kpi-top">
              <div className="dash-kpi-head">
                <div>
                  <span className="dash-kpi-eyebrow">Disponibilidad</span>
                  <h2 className="dash-kpi-title">Bancos y efectivo</h2>
                </div>
                <div className="dash-kpi-icon icon-cyan">
                  <Landmark size={20} />
                </div>
              </div>
              <div className="dash-kpi-value mono" style={{ color: totalBankBalance < 0 ? 'var(--dash-danger)' : 'var(--brand)' }}>
                <AnimatedMoney value={totalBankBalance} />
              </div>
            </div>

            <div>
              <div className="dash-kpi-bar" aria-label="Distribución entre bancos y efectivo">
                <div
                  className="dash-kpi-bar-fill"
                  style={{ width: `${bankSharePercent}%`, background: 'var(--bank-share-a)' }}
                />
                <div
                  className="dash-kpi-bar-fill"
                  style={{ width: `${100 - bankSharePercent}%`, background: 'var(--bank-share-b)' }}
                />
              </div>

              <div className="dash-kpi-breakdown">
                <div className="dash-kpi-subrow">
                  <span><i className="status-dot navy" /> Cuentas de banco</span>
                  <b className="mono">{money(bankOnlyBalance)}</b>
                </div>
                <div className="dash-kpi-subrow">
                  <span><i className="status-dot cyan" /> Efectivo en cajas</span>
                  <b className="mono">{money(cashOnlyBalance)}</b>
                </div>
              </div>
            </div>

            <div className="dash-kpi-foot">
              <span className="dash-kpi-meta">{banksList.length} cuenta{banksList.length === 1 ? '' : 's'} activa{banksList.length === 1 ? '' : 's'}</span>
              <Link to="/bancos" className="dash-kpi-link">
                Tesorería <ArrowRight size={13} />
              </Link>
            </div>
          </article>
        </div>
      </div>

      {/* 3. Bloque Central Analítico: Evolución de Ventas + Pulso Financiero delNegocio */}
      <div className="grid dash-analytics-grid">
        {/* Columna Izquierda: Gráfico Interactivo (Diario vs 6 Meses Ingresos/Gastos) */}
        <section className="card card-pad dash-chart-card" aria-label="Análisis gráfico de ingresos y gastos">
          <div className="dash-chart-header">
            <div>
              <div className="row" style={{ gap: 10, alignItems: 'center', flexWrap: 'wrap' }}>
                <h2 style={{ margin: 0, fontSize: 17.5, fontWeight: 800, color: 'var(--brand)' }}>
                  {chartTab === 'daily'
                    ? `Comportamiento de Facturación · ${PERIOD_LABELS[period]}`
                    : 'Comparativa Ingresos vs. Gastos (Últimos 6 Meses)'}
                </h2>
                {chartTab === 'daily' && d.change !== null && (
                  <span className={`badge ${d.change >= 0 ? 'green' : 'red'} small`}>
                    {d.change >= 0 ? '▲ +' : '▼ '} {num(Math.abs(d.change), 1)}%
                  </span>
                )}
              </div>
              <p className="muted small" style={{ margin: '3px 0 0' }}>
                {chartTab === 'daily'
                  ? 'Evolución diaria de facturación bruta emitida con NCF (facturas menos notas de crédito).'
                  : 'Comparación mensual de ventas netas facturadas frente a compras y gastos registrados.'}
              </p>
            </div>

            <div className="dash-chart-controls">
              <div className="dash-chart-tabs" role="tablist" aria-label="Tipo de gráfico">
                <button
                  type="button"
                  role="tab"
                  aria-selected={chartTab === 'daily'}
                  className={`dash-chart-tab ${chartTab === 'daily' ? 'active' : ''}`}
                  onClick={() => setChartTab('daily')}
                >
                  Evolución del período
                </button>
                <button
                  type="button"
                  role="tab"
                  aria-selected={chartTab === 'sixMonths'}
                  className={`dash-chart-tab ${chartTab === 'sixMonths' ? 'active' : ''}`}
                  onClick={() => setChartTab('sixMonths')}
                >
                  Ingresos vs. Gastos (6M)
                </button>
              </div>
            </div>
          </div>

          <div style={{ height: 270, marginTop: 16 }}>
            <ResponsiveContainer width="100%" height="100%">
              {chartTab === 'daily' ? (
                <AreaChart
                  role="img"
                  aria-label={`Facturación diaria del período: total ${money(d.salesTotal || 0)}, pico ${money(peakDay?.total || 0)} el ${peakDay?.label || 'sin ventas'}`}
                  data={series}
                  margin={{ left: 4, right: 8, top: 10, bottom: 0 }}
                >
                  <defs>
                    <linearGradient id="dashSalesGrad" x1="0" y1="0" x2="0" y2="1">
                      <stop offset="5%" stopColor="var(--chart-trend)" stopOpacity={0.32} />
                      <stop offset="95%" stopColor="var(--chart-trend)" stopOpacity={0.0} />
                    </linearGradient>
                  </defs>
                  <CartesianGrid vertical={false} stroke="var(--line)" strokeDasharray="3 3" />
                  <XAxis dataKey="label" tickLine={false} axisLine={false} fontSize={12} stroke="var(--muted)" interval="preserveStartEnd" minTickGap={22} />
                  <YAxis
                    tickLine={false}
                    axisLine={false}
                    fontSize={12}
                    stroke="var(--muted)"
                    width={48}
                    tickFormatter={(v) => (v >= 1000 ? num(v / 1000, 0) + 'k' : num(v, 0))}
                  />
                  <Tooltip
                    contentStyle={{
                      background: 'var(--surface)',
                      border: '1px solid var(--line)',
                      borderRadius: '10px',
                      boxShadow: 'var(--shadow-lg)',
                      fontSize: 12.5,
                      fontWeight: 600,
                    }}
                    formatter={(v: number) => [money(v), 'Facturado en el día']}
                  />
                  {avgDaily > 0 && <ReferenceLine y={avgDaily} stroke="var(--muted)" strokeDasharray="4 4" />}
                  <Area
                    type="monotone"
                    dataKey="total"
                    name="Facturación diaria"
                    stroke="var(--chart-trend)"
                    strokeWidth={2.5}
                    fillOpacity={1}
                    fill="url(#dashSalesGrad)"
                    dot={{ r: 3, fill: 'var(--chart-trend)', stroke: 'var(--surface)', strokeWidth: 1.5 }}
                    activeDot={{ r: 6, fill: 'var(--chart-trend-active)', stroke: '#ffffff', strokeWidth: 2 }}
                    isAnimationActive={!window.matchMedia('(prefers-reduced-motion: reduce)').matches}
                  />
                </AreaChart>
              ) : (
                <BarChart role="img" aria-label="Comparativa de ingresos netos y gastos de los últimos seis meses" data={sixMonthSeries} margin={{ left: 4, right: 8, top: 10, bottom: 0 }} barGap={6}>
                  <CartesianGrid vertical={false} stroke="var(--line)" strokeDasharray="3 3" />
                  <XAxis dataKey="label" tickLine={false} axisLine={false} fontSize={12} stroke="var(--muted)" />
                  <YAxis
                    tickLine={false}
                    axisLine={false}
                    fontSize={12}
                    stroke="var(--muted)"
                    width={80}
                    tickFormatter={(v) => 'RD$' + (v >= 1000 ? num(v / 1000, 0) + 'k' : num(v, 0))}
                  />
                  <Tooltip
                    contentStyle={{
                      background: 'var(--surface)',
                      border: '1px solid var(--line)',
                      borderRadius: '10px',
                      boxShadow: 'var(--shadow-lg)',
                      fontSize: 12.5,
                      fontWeight: 600,
                    }}
                    formatter={(v: number, name: string) => [
                      money(v),
                      name === 'sales' ? 'Ingresos netos' : 'Compras y gastos',
                    ]}
                  />
                  <Bar dataKey="sales" name="sales" fill="var(--chart-primary)" radius={[6, 6, 0, 0]} maxBarSize={34} />
                  <Bar dataKey="expenses" name="expenses" fill="var(--chart-secondary)" radius={[6, 6, 0, 0]} maxBarSize={34} />
                </BarChart>
              )}
            </ResponsiveContainer>
          </div>
          {chartTab === 'daily' && peakDay && (peakDay.total || 0) > 0 && (
            <div className="dash-chart-legend" aria-label="Leyenda del gráfico">
              <span><i className="lg-bar" style={{ background: 'var(--chart-trend)' }} /> Tendencia diaria</span>
              <span><i className="lg-peak" /> Día pico ({peakDay.label})</span>
              {avgDaily > 0 && <span><i className="lg-avg" /> Promedio diario</span>}
            </div>
          )}
          <ul className="visually-hidden" aria-label="Datos del gráfico de facturación diaria">
            {series.map((point: any) => <li key={point.date}>{point.label}: {money(point.total || 0)}</li>)}
          </ul>

          {/* Cinta de Indicadores Clave del Gráfico */}
          <div className="dash-chart-stats">
            <div className="dash-chart-stat-box">
              <span className="stat-box-label">Facturación bruta</span>
              <b className="mono stat-box-val"><AnimatedMoney value={d.salesTotal || 0} /></b>
              <small className="muted">{activeDays.length} de {series.length} días con ventas</small>
            </div>
            <div className="dash-chart-stat-box">
              <span className="stat-box-label">Promedio diario</span>
              <b className="mono stat-box-val"><AnimatedMoney value={avgDaily} /></b>
              <small className="muted">{peakDay && peakDay.total > 0 ? `Pico: ${peakDay.label} (${money(peakDay.total)})` : 'Sin ventas registradas'}</small>
            </div>
            <div className="dash-chart-stat-box">
              <span className="stat-box-label">ITBIS generado</span>
              <b className="mono stat-box-val"><AnimatedMoney value={d.taxes || 0} /></b>
              <small className="muted">Impuesto retenido en ventas</small>
            </div>
            <div className="dash-chart-stat-box">
              <span className="stat-box-label">Devoluciones (NC)</span>
              <b className="mono stat-box-val" style={{ color: d.returns > 0 ? 'var(--dash-danger)' : undefined }}>
                <AnimatedMoney value={d.returns || 0} />
              </b>
              <small className="muted">{d.clients || 0} cliente{d.clients === 1 ? '' : 's'} atendido{d.clients === 1 ? '' : 's'}</small>
            </div>
          </div>
        </section>

        {/* Columna Derecha: Pulso Financiero del Mes y Posición de Liquidez */}
        <aside className="card card-pad dash-health-card" aria-label="Salud financiera y posición de liquidez">
          <div className="dash-health-head">
            <div>
              <h2 style={{ margin: 0, fontSize: 16.5, fontWeight: 800, color: 'var(--brand)' }}>
                Pulso Financiero del Mes
              </h2>
            </div>
            <span className={`badge ${netOperatingMonth >= 0 ? 'green' : 'red'} small`}>
              {netOperatingMonth >= 0 ? `Margen +${operatingMarginPct}%` : 'Déficit mensual'}
            </span>
          </div>

          {/* Bloque 1: Ingresos vs Gastos del Mes */}
          <div className="dash-health-block">
            <div className="dash-health-bar-row">
              <div className="dash-health-bar-label">
                <span><i className="status-dot navy" /> Ventas netas (mes actual)</span>
                <b className="mono">{money(salesMonth)}</b>
              </div>
              <div className="dash-health-track">
                <div
                  className="dash-health-fill fill-navy"
                  style={{ width: `${Math.min(100, Math.round((salesMonth / monthMaxBar) * 100))}%` }}
                />
              </div>
            </div>

            <div className="dash-health-bar-row" style={{ marginTop: 10 }}>
              <div className="dash-health-bar-label">
                <span><i className="status-dot amber" /> Compras y gastos (mes actual)</span>
                <b className="mono">{money(expensesMonth)}</b>
              </div>
              <div className="dash-health-track">
                <div
                  className="dash-health-fill fill-amber"
                  style={{ width: `${Math.min(100, Math.round((expensesMonth / monthMaxBar) * 100))}%` }}
                />
              </div>
            </div>

            <div className="dash-health-net-row">
              <span>Resultado operativo estimado:</span>
              <strong className="mono" style={{ color: netOperatingMonth >= 0 ? 'var(--dash-positive)' : 'var(--dash-danger)' }}>
                {netOperatingMonth >= 0 ? '+' : ''}{money(netOperatingMonth)}
              </strong>
            </div>
          </div>

          {/* Bloque 2: Posición de Liquidez Neta */}
          <div className="dash-health-block">
            <div className="dash-health-subhead">
              <span>Cobertura de Liquidez (Bancos + Cobros vs. Deuda)</span>
            </div>
            <div className="dash-liquidity-grid">
              <div>
                <small>Disponible + Por cobrar</small>
                <b className="mono">{money(liquidAssets)}</b>
              </div>
              <div>
                <small>Total por pagar</small>
                <b className="mono">{money(payTotal)}</b>
              </div>
              <div className="dash-liquidity-net">
                <small>Capital de trabajo neto</small>
                <b className="mono" style={{ color: netLiquidity >= 0 ? 'var(--brand)' : 'var(--dash-danger)' }}>
                  {money(netLiquidity)}
                </b>
              </div>
            </div>
          </div>

          {/* Bloque 3: Accesos Directos DGII y Estado de Resultados */}
          <div className="dash-dgii-shortcuts">
            <span className="dash-dgii-label">
              <FileSpreadsheet size={14} /> Reportes fiscales y estados financieros
            </span>
            <div className="dash-dgii-links">
              <Link to="/reportes/606" className="dash-dgii-chip">606 Compras</Link>
              <Link to="/reportes/607" className="dash-dgii-chip">607 Ventas</Link>
              <Link to="/reportes/estado-resultados" className="dash-dgii-chip">Estado de Resultados</Link>
              <Link to="/reportes/balance-general" className="dash-dgii-chip">Balance General</Link>
            </div>
          </div>
        </aside>
      </div>

      {/* 3b. Panorama visual: anillos de salud financiera, participación y tendencias cortas (datos reales del período) */}
      {extra && (
        <div className="dash-visual-grid" style={{ marginBottom: 20 }}>
          <section className="card dash-visual-card" aria-label="Salud financiera">
            <div className="card-head"><div><h3 className="dv-title">Salud financiera</h3><small className="muted">Cartera, deuda y liquidez</small></div></div>
            <HealthRings
              centerLabel="Capital de trabajo"
              centerValue={netLiquidity}
              rings={[
                { label: 'Por cobrar al día', pct: recTotal > 0 ? (recCurrent / recTotal) * 100 : 100, detail: recTotal > 0 ? `${money(recOverdue)} vencido de ${money(recTotal)}` : 'Sin saldos por cobrar' },
                { label: 'Por pagar al día', pct: payTotal > 0 ? (payCurrent / payTotal) * 100 : 100, detail: payTotal > 0 ? `${money(payOverdue)} vencido de ${money(payTotal)}` : 'Sin deudas con suplidores' },
                { label: 'Liquidez cubre la deuda', pct: payTotal > 0 ? (Math.max(0, totalBankBalance) / payTotal) * 100 : 100, detail: payTotal > 0 ? `${money(totalBankBalance)} en bancos y caja` : 'Sin deuda que cubrir' },
              ]}
            />
          </section>
          <section className="card dash-visual-card" aria-label="Participación en ventas">
            <div className="card-head"><div><h3 className="dv-title">Participación en ventas</h3><small className="muted">Principales del período acumulado</small></div></div>
            <ShareDonut
              centerLabel="Top 5"
              tabs={[
                { key: 'prod', label: 'Productos', items: topItems.map((i: any) => ({ name: i.name, total: Number(i.total) || 0 })) },
                { key: 'cli', label: 'Clientes', items: topClients.map((c: any) => ({ name: c.name, total: Number(c.total) || 0 })) },
              ]}
            />
          </section>
          <div className="dash-visual-stack">
            <section className="card dash-visual-card dash-visual-mini" aria-label="Ventas de los últimos 7 días">
              <TrendTile
                title="Ventas · últimos 7 días"
                value={compact7(series)}
                sub={`${series.slice(-7).filter((x: any) => (x.total || 0) > 0).length} de 7 días con ventas`}
                data={series.slice(-7).map((x: any) => ({ label: WEEKDAY[new Date(x.date + 'T12:00:00').getDay()], v: x.total || 0 }))}
                color="var(--chart-3)"
                emptyText="Sin ventas en los últimos 7 días."
              />
            </section>
            <section className="card dash-visual-card dash-visual-mini" aria-label="Gastos de los últimos seis meses">
              <TrendTile
                title="Compras y gastos · 6 meses"
                value={money(expensesMonth)}
                sub="este mes"
                data={sixMonthSeries.map((m: any) => ({ label: String(m.label).split(' ')[0], v: Number(m.expenses) || 0 }))}
                color="var(--chart-4)"
                emptyText="Aún no hay compras ni gastos registrados."
              />
            </section>
          </div>
        </div>
      )}

      {/* 4. Primera Grilla Operativa: Últimas Facturas, Tesorería e Inventario */}
      {extra && (
        <div className="grid dash-ops-grid-3" style={{ marginBottom: 20 }}>
          {/* Panel 1: Últimas Facturas */}
          <section className="card dash-panel-card" aria-label="Últimas facturas emitidas">
            <div className="card-head">
              <div className="row" style={{ gap: 8 }}>
                <span className="dash-panel-icon"><FileText size={16} /></span>
                <div>
                  <h3 style={{ margin: 0, fontSize: 14.5, fontWeight: 750 }}>Últimas facturas</h3>
                  <small className="muted" style={{ fontSize: 12 }}>Emisiones recientes de venta</small>
                </div>
              </div>
              <Link to="/ingresos/facturas" className="dash-panel-link">
                Ver todas <ArrowUpRight size={13} />
              </Link>
            </div>
            {extra.recentInvoices.length === 0 ? (
              <div className="empty small">Aún no se han emitido facturas en este período.</div>
            ) : (
              <div className="table-wrap dash-table-container">
                <table className="table dash-compact-table">
                  <thead>
                    <tr>
                      <th>Cliente / NCF</th>
                      <th className="num">Total / Estado</th>
                    </tr>
                  </thead>
                  <tbody>
                    {extra.recentInvoices.map((i: any) => (
                      <tr key={i.id} className="click" onClick={() => nav(`/ingresos/facturas/${i.id}`)}>
                        <td>
                          <div className="dash-cell-primary">{i.contact_name}</div>
                          <div className="muted small" style={{ display: 'flex', alignItems: 'center', gap: 6, marginTop: 2 }}>
                            <span className="badge-tag mono" style={{ fontSize: 12 }}>{i.number || 'Borrador'}</span>
                            <span>· {fdate(i.date)}</span>
                          </div>
                        </td>
                        <td className="num" style={{ whiteSpace: 'nowrap' }}>
                          <div className="mono font-semibold" style={{ fontSize: 13.5 }}>{money(i.total)}</div>
                          <div style={{ marginTop: 3 }}><StatusBadge status={i.status} due={i.due_date} type="invoice" credited={i.credit_total} total={i.total} /></div>
                        </td>
                      </tr>
                    ))}
                  </tbody>
                </table>
              </div>
            )}
          </section>

          {/* Panel 2: Cuentas y Bancos */}
          <section className="card dash-panel-card" aria-label="Saldos en cuentas y bancos">
            <div className="card-head">
              <div className="row" style={{ gap: 8 }}>
                <span className="dash-panel-icon"><Landmark size={16} /></span>
                <div>
                  <h3 style={{ margin: 0, fontSize: 14.5, fontWeight: 750 }}>Cuentas y cajas</h3>
                  <small className="muted" style={{ fontSize: 12 }}>Disponibilidad inmediata</small>
                </div>
              </div>
              <Link to="/bancos" className="dash-panel-link">
                Conciliar <ArrowUpRight size={13} />
              </Link>
            </div>
            {extra.banks.length === 0 ? (
              <div className="dash-empty-state">
                <Landmark size={22} aria-hidden="true" focusable="false" />
                <p>No hay cuentas bancarias ni cajas activas todavía.</p>
                <Link to="/bancos" className="dash-panel-link">Crear cuenta bancaria <ArrowRight size={14} aria-hidden="true" focusable="false" /></Link>
              </div>
            ) : (
              <div className="table-wrap dash-table-container">
                <table className="table dash-compact-table">
                  <thead>
                    <tr>
                      <th>Cuenta</th>
                      <th className="num">Saldo disponible</th>
                    </tr>
                  </thead>
                  <tbody>
                    {extra.banks.map((b: any) => {
                      const isCash = b.type === 'cash';
                      const pct = totalBankBalance > 0 ? Math.max(0, Math.min(100, Math.round(((Number(b.balance) || 0) / totalBankBalance) * 100))) : 0;
                      return (
                        <tr key={b.id} className="click" onClick={() => nav(`/bancos/${b.id}`)}>
                          <td>
                            <div className="row" style={{ gap: 9 }}>
                              <span className={`dash-acct-icon ${isCash ? 'cash' : 'bank'}`}>
                                {isCash ? <Wallet size={14} /> : <Landmark size={14} />}
                              </span>
                              <div>
                                <div className="dash-cell-primary">{b.name}</div>
                                <div className="muted small">{isCash ? 'Caja física / Efectivo' : 'Cuenta bancaria'} · {pct}%</div>
                              </div>
                            </div>
                          </td>
                          <td className="num" style={{ whiteSpace: 'nowrap' }}>
                            <span className="mono font-semibold" style={{ color: b.balance < 0 ? 'var(--red)' : 'var(--ink)', fontSize: 13.5 }}>
                              {money(b.balance)}
                            </span>
                          </td>
                        </tr>
                      );
                    })}
                  </tbody>
                </table>
              </div>
            )}
            <div className="dash-panel-footer">
              <span>Liquidez consolidada</span>
              <b className="mono">{money(totalBankBalance)}</b>
            </div>
          </section>

          {/* Panel 3: Inventario Crítico / Salud de Almacén */}
          <section className="card dash-panel-card" aria-label="Estado de existencias e inventario crítico">
            <div className="card-head">
              <div className="row" style={{ gap: 8 }}>
                <span className="dash-panel-icon"><Package size={16} /></span>
                <div>
                  <h3 style={{ margin: 0, fontSize: 14.5, fontWeight: 750 }}>Salud de inventario</h3>
                  <small className="muted" style={{ fontSize: 12 }}>Monitoreo de stock mínimo</small>
                </div>
              </div>
              <Link to="/inventario/items" className="dash-panel-link">
                Catálogo <ArrowUpRight size={13} />
              </Link>
            </div>
            {extra.lowStock.length === 0 ? (
              <div className="dash-inventory-healthy">
                <div className="dash-healthy-badge">
                  <CheckCircle2 size={26} color="#059669" />
                </div>
                <div style={{ fontWeight: 750, fontSize: 14.5, color: 'var(--brand)' }}>
                  Existencias en niveles óptimos
                </div>
                <p className="muted small" style={{ maxWidth: 320, margin: '4px auto 14px', lineHeight: 1.45, fontSize: 12 }}>
                  Ningún artículo inventariable se encuentra por debajo de su punto de reorden mínimo configurado.
                </p>
                <div className="dash-healthy-actions">
                  <Link to="/inventario/items" className="btn sm ghost">Catálogo</Link>
                  <Link to="/inventario/ajustes" className="btn sm ghost">Ajustes</Link>
                </div>
              </div>
            ) : (
              <div className="table-wrap dash-table-container">
                <table className="table dash-compact-table">
                  <thead>
                    <tr>
                      <th>Artículo</th>
                      <th className="num">Disponible / Mínimo</th>
                    </tr>
                  </thead>
                  <tbody>
                    {extra.lowStock.map((i: any) => (
                      <tr key={i.id}>
                        <td>
                          <div className="dash-cell-primary">{i.name}</div>
                          <div className="muted small">Ref: <span className="mono">{i.reference || 'S/R'}</span></div>
                        </td>
                        <td className="num" style={{ whiteSpace: 'nowrap' }}>
                          <span className="badge danger mono small" style={{ fontWeight: 650 }}>
                            {num(i.quantity)} / mín. {num(i.min_quantity)}
                          </span>
                        </td>
                      </tr>
                    ))}
                  </tbody>
                </table>
              </div>
            )}
          </section>
        </div>
      )}

      {/* 5. Segunda Grilla Operativa: Top Productos, Clientes Principales y Cumplimiento DGII */}
      {extra && (
        <div className="grid dash-ops-grid-3">
          {/* Panel 4: Top Productos Más Vendidos */}
          <section className="card dash-panel-card" aria-label="Productos más vendidos">
            <div className="card-head">
              <div className="row" style={{ gap: 8 }}>
                <span className="dash-panel-icon"><Package size={16} /></span>
                <div>
                  <h3 style={{ margin: 0, fontSize: 14.5, fontWeight: 750 }}>Top productos</h3>
                  <small className="muted" style={{ fontSize: 12 }}>Mayor facturación acumulada</small>
                </div>
              </div>
              <Link to="/reportes/ventas-por-item" className="dash-panel-link">
                Ver reporte <ArrowUpRight size={13} />
              </Link>
            </div>
            {topItems.length === 0 ? (
              <div className="empty small">Sin ventas registradas en el período.</div>
            ) : (
              <div className="dash-ranked-list">
                {topItems.slice(0, 5).map((item: any, idx: number) => {
                  const percent = Math.round(((item.total || 0) / topItemMax) * 100);
                  const share = Math.round(((item.total || 0) / topItemsSum) * 100);
                  return (
                    <div key={item.name} className="dash-progress-item">
                      <div className="dash-progress-header">
                        <div className="dash-ranked-title">
                          <span className="dash-rank-badge mono">#{idx + 1}</span>
                          <span className="dash-ranked-name" title={item.name}>{item.name}</span>
                        </div>
                        <span className="mono font-semibold dash-ranked-amount">{money(item.total)}</span>
                      </div>
                      <div className="dash-progress-track">
                        <div className="dash-progress-fill" style={{ width: `${percent}%` }} />
                      </div>
                      <div className="dash-progress-meta">
                        <span>{num(item.qty, 0)} uds vendidas</span>
                        <span>{share}% del top</span>
                      </div>
                    </div>
                  );
                })}
              </div>
            )}
          </section>

          {/* Panel 5: Clientes con Mayor Volumen */}
          <section className="card dash-panel-card" aria-label="Clientes principales por volumen">
            <div className="card-head">
              <div className="row" style={{ gap: 8 }}>
                <span className="dash-panel-icon"><Users size={16} /></span>
                <div>
                  <h3 style={{ margin: 0, fontSize: 14.5, fontWeight: 750 }}>Clientes principales</h3>
                  <small className="muted" style={{ fontSize: 12 }}>Mayor volumen facturado (6M)</small>
                </div>
              </div>
              <Link to="/reportes/ventas-por-cliente" className="dash-panel-link">
                Ver cartera <ArrowUpRight size={13} />
              </Link>
            </div>
            {topClients.length === 0 ? (
              <div className="empty small">Aún no hay ventas asociadas a clientes en el período.</div>
            ) : (
              <div className="dash-ranked-list">
                {topClients.slice(0, 5).map((client: any) => {
                  const percent = Math.round(((client.total || 0) / topClientMax) * 100);
                  const share = Math.round(((client.total || 0) / topClientsSum) * 100);
                  const initial = (client.name || 'C').trim().slice(0, 1).toUpperCase();
                  return (
                    <div key={client.name} className="dash-progress-item">
                      <div className="dash-progress-header">
                        <div className="dash-ranked-title">
                          <span className="dash-avatar">{initial}</span>
                          <span className="dash-ranked-name" title={client.name}>{client.name}</span>
                        </div>
                        <div style={{ display: 'flex', alignItems: 'center', gap: 8, flexShrink: 0 }}>
                          <span className="badge-tag mono" style={{ fontSize: 12 }}>{share}%</span>
                          <span className="mono font-semibold dash-ranked-amount">{money(client.total)}</span>
                        </div>
                      </div>
                      <div className="dash-progress-track">
                        <div
                          className="dash-progress-fill"
                          style={{ width: `${percent}%`, background: 'linear-gradient(90deg, var(--progress-a), var(--progress-b))' }}
                        />
                      </div>
                    </div>
                  );
                })}
              </div>
            )}
          </section>

          {/* Panel 6: Cumplimiento Fiscal DGII y Contabilidad */}
          <section className="card dash-panel-card" aria-label="Cumplimiento fiscal DGII y estados financieros">
            <div className="card-head">
              <div className="row" style={{ gap: 8 }}>
                <span className="dash-panel-icon"><FileSpreadsheet size={16} /></span>
                <div>
                  <h3 style={{ margin: 0, fontSize: 14.5, fontWeight: 750 }}>Cumplimiento fiscal DGII</h3>
                  <small className="muted" style={{ fontSize: 12 }}>Formatos impositivos y estados</small>
                </div>
              </div>
              <Link to="/reportes" className="dash-panel-link">
                Centro fiscal <ArrowUpRight size={13} />
              </Link>
            </div>
            <div className="dash-fiscal-list">
              <Link to="/reportes/606" className="dash-fiscal-row">
                <span className="dash-fiscal-tag">606</span>
                <div className="dash-fiscal-info">
                  <div className="dash-fiscal-title">Formato 606 (Compras)</div>
                  <div className="dash-fiscal-desc">Retenciones y compras a suplidores</div>
                </div>
                <ArrowRight size={14} className="dash-fiscal-arrow" />
              </Link>
              <Link to="/reportes/607" className="dash-fiscal-row">
                <span className="dash-fiscal-tag">607</span>
                <div className="dash-fiscal-info">
                  <div className="dash-fiscal-title">Formato 607 (Ventas)</div>
                  <div className="dash-fiscal-desc">Comprobantes fiscales emitidos con NCF</div>
                </div>
                <ArrowRight size={14} className="dash-fiscal-arrow" />
              </Link>
              <Link to="/reportes/estado-resultados" className="dash-fiscal-row">
                <span className="dash-fiscal-tag blue">P&L</span>
                <div className="dash-fiscal-info">
                  <div className="dash-fiscal-title">Estado de Resultados</div>
                  <div className="dash-fiscal-desc">Margen del mes: {netOperatingMonth >= 0 ? `+${operatingMarginPct}%` : 'Déficit'}</div>
                </div>
                <ArrowRight size={14} className="dash-fiscal-arrow" />
              </Link>
              <Link to="/reportes/balance-general" className="dash-fiscal-row">
                <span className="dash-fiscal-tag blue">BG</span>
                <div className="dash-fiscal-info">
                  <div className="dash-fiscal-title">Balance General</div>
                  <div className="dash-fiscal-desc">Activos, pasivos y patrimonio</div>
                </div>
                <ArrowRight size={14} className="dash-fiscal-arrow" />
              </Link>
            </div>
            <div className="dash-fiscal-footer">
              {extra.ncfAlerts?.length > 0 ? (
                <span className="badge amber small" style={{ display: 'inline-flex', alignItems: 'center', gap: 4 }}>
                  <AlertTriangle size={12} /> {extra.ncfAlerts.length} secuencia{extra.ncfAlerts.length === 1 ? '' : 's'} por vencer
                </span>
              ) : (
                <span className="badge green small" style={{ display: 'inline-flex', alignItems: 'center', gap: 4 }}>
                  <ShieldCheck size={12} /> Secuencias NCF al día
                </span>
              )}
              <Link to="/configuracion?tab=numeraciones" className="dash-panel-link">
                Secuencias <ArrowRight size={13} />
              </Link>
            </div>
          </section>
        </div>
      )}
      {returnOpen && <ReturnModal onClose={() => setReturnOpen(false)} />}
    </div>
  );
}

