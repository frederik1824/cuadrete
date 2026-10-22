import { StartGuideCard } from '../components/StartGuide';
import { lazy, Suspense } from 'react';
import { Link } from 'react-router-dom';
import { Boxes, CirclePlus, ContactRound, CreditCard, PackagePlus, Receipt, Store } from 'lucide-react';
import { ErrorBox, Skeleton, SkeletonCard, StatusBadge, useFetch } from '../components/ui';
import { useAuth } from '../lib/auth';
import { useCan } from '../lib/permissions';
import { fdate, money, today, monthStart } from '../lib/format';

const SimpleSalesChart = lazy(() => import('./SimpleSalesChart'));
function LoadingDashboard() {
  return <div className="sd-page" aria-busy="true" aria-label="Cargando tablero">
    <div className="sd-heading"><Skeleton width={230} height={30} /><Skeleton width={190} height={16} /></div>
    <div className="sd-kpis">{[1, 2, 3, 4].map((n) => <SkeletonCard key={n} height={112} />)}</div>
    <div className="sd-grid"><SkeletonCard height={270} /><SkeletonCard height={270} /></div>
  </div>;
}

function Section({ title, children, className = '' }: { title: string; children: React.ReactNode; className?: string }) {
  return <section className={`card sd-card ${className}`}><h2>{title}</h2>{children}</section>;
}

export default function SimpleDashboard() {
  const { user } = useAuth();
  const can = useCan();
  const day = today();
  const month = monthStart();
  const sevenDaysAgo = new Date(`${day}T00:00:00Z`);
  sevenDaysAgo.setUTCDate(sevenDaysAgo.getUTCDate() - 6);
  const weekStart = sevenDaysAgo.toISOString().slice(0, 10);
  const monthData = useFetch(`/reports/summary?from=${month}&to=${day}`);
  const todayData = useFetch(`/reports/summary?from=${day}&to=${day}`);
  const weekData = useFetch(`/reports/summary?from=${weekStart}&to=${day}`);
  const extra = useFetch('/reports/dashboard');
  const receivables = useFetch('/reports/receivables');
  const error = monthData.error || todayData.error || extra.error || receivables.error;
  const ready = monthData.data && todayData.data && weekData.data && extra.data && receivables.data;
  if (error) return <ErrorBox error={error} />;
  if (!ready) return <LoadingDashboard />;

  const firstName = user?.name?.trim().split(/\s+/)[0] || 'Usuario';
  const dateLabel = new Intl.DateTimeFormat('es-DO', { weekday: 'long', year: 'numeric', month: 'long', day: 'numeric', timeZone: 'America/Santo_Domingo' }).format(new Date());
  const cutoff = new Date(`${day}T00:00:00Z`);
  cutoff.setUTCDate(cutoff.getUTCDate() + 30);
  const cutoffDate = cutoff.toISOString().slice(0, 10);
  const dueSoon = (receivables.data as any[]).filter((invoice) => invoice.due_date <= cutoffDate).sort((a, b) => a.due_date.localeCompare(b.due_date)).slice(0, 5);
  const sales = (extra.data.recentInvoices || []).slice(0, 5);
  const lowStock = (extra.data.lowStock || []).slice(0, 5);
  const monthSales = Number(monthData.data.salesTotal) || 0;
  const todaySales = Number(todayData.data.salesTotal) || 0;
  const quickActions = [
    { label: 'Nueva venta', to: '/ingresos/facturas/nueva', module: 'sales' as const, icon: <CirclePlus /> },
    { label: 'Registrar cobro', to: '/ingresos/pagos?nuevo=1', module: 'sales' as const, icon: <CreditCard /> },
    { label: 'Registrar gasto', to: '/gastos/pagos?nuevo=1', module: 'purchases' as const, icon: <Receipt /> },
    { label: 'Abrir caja', to: '/pos', module: 'pos' as const, icon: <Store /> },
    { label: 'Agregar cliente', to: '/contactos?nuevo=1', module: 'contacts' as const, icon: <ContactRound /> },
    { label: 'Agregar producto', to: '/inventario/items?nuevo=1', module: 'inventory' as const, icon: <PackagePlus /> },
  ].filter((item) => can(item.module, 'write'));

  return <main className="sd-page">
    <header className="sd-heading"><div><p className="sd-date">{dateLabel}</p><h1>Hola, {firstName}</h1><p>Así va tu negocio.</p></div></header>

    <StartGuideCard />

    <section className="sd-kpis" aria-label="Resumen del negocio">
      <article className="card sd-kpi"><span>Vendido hoy</span><strong>{money(todaySales)}</strong></article>
      <article className="card sd-kpi"><span>Vendido este mes</span><strong>{money(monthSales)}</strong></article>
      <article className="card sd-kpi"><span>Por cobrar</span><strong>{money(extra.data.receivable?.total)}</strong><small>{money(extra.data.receivable?.overdue)} vencido</small></article>
      <article className="card sd-kpi"><span>Gastos del mes</span><strong>{money(extra.data.expensesMonth)}</strong></article>
    </section>

    {quickActions.length > 0 && <section className="sd-actions" aria-label="Acciones rápidas">
      {quickActions.map((action) => <Link key={action.label} to={action.to} className="card sd-action">{action.icon}<span>{action.label}</span></Link>)}
    </section>}

    <div className="sd-grid">
      <Section title="Ventas de los últimos 7 días" className="sd-chart-card"><Suspense fallback={<Skeleton height={220} />}><SimpleSalesChart data={weekData.data.series} /></Suspense></Section>
      <Section title="Últimas ventas">
        {sales.length ? <ul className="sd-list">{sales.map((invoice: any) => <li key={invoice.id}><Link to={`/ingresos/facturas/${invoice.id}`} className="sd-list-main"><b>{invoice.contact_name}</b><span>{invoice.number || `Venta ${invoice.id}`} · {fdate(invoice.date)}</span></Link><span className="sd-list-end"><b>{money(invoice.total)}</b><StatusBadge status={invoice.status} due={invoice.due_date} type="invoice" credited={invoice.credit_total} total={invoice.total} /></span></li>)}</ul> : <div className="sd-empty"><p>Aún no has vendido nada.</p>{can('sales', 'write') && <Link className="btn primary sm" to="/ingresos/facturas/nueva">Crear una venta</Link>}</div>}
      </Section>
      <Section title="Cobros pendientes">
        {dueSoon.length ? <ul className="sd-list">{dueSoon.map((invoice: any) => <li key={invoice.id}><div className="sd-list-main"><b>{invoice.contact_name}</b><span>Vence {fdate(invoice.due_date)} · {invoice.number}</span></div><span className="sd-list-end"><b>{money(invoice.balance)}</b>{can('sales', 'write') && <Link className="btn sm" to="/ingresos/pagos?nuevo=1">Cobrar</Link>}</span></li>)}</ul> : <div className="sd-empty"><p>No tienes cobros pendientes próximos.</p>{can('sales') && <Link to="/ingresos/pagos">Ver cobros</Link>}</div>}
      </Section>
      <Section title="Productos con poco inventario">
        {lowStock.length ? <ul className="sd-list">{lowStock.map((item: any) => <li key={item.id}><Link className="sd-list-main" to="/inventario/items"><b>{item.name}</b><span>{item.reference || 'Producto'}</span></Link><span className="sd-stock"><Boxes size={16} /> {item.quantity} disponibles</span></li>)}</ul> : <div className="sd-empty"><p>Todo bien con tus existencias.</p>{can('inventory') && <Link to="/inventario/items">Ver productos</Link>}</div>}
      </Section>
    </div>
  </main>;
}
