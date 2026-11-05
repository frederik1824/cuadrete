import { ReactNode, useState } from 'react';
import { Link, useNavigate, useParams, useSearchParams } from 'react-router-dom';
import { Bar, BarChart, CartesianGrid, Cell, ResponsiveContainer, Tooltip, XAxis, YAxis } from 'recharts';
import {
  ArrowRight, BarChart2, BarChart3, ChevronRight, CircleDollarSign, Download, Eye, EyeOff, FileSpreadsheet, FileText,
  Printer, Receipt, Search, TrendingUp, X,
} from 'lucide-react';
import { BalanceSheet, LedgerIncomeStatement, TrialBalance } from './Accounting';
import { FiscalExcelExport, It1Report, Ir17Report, RetentionLetters, TaxDetailReport, TaxesRetentionsReport } from './TaxReports';
import { qs } from '../lib/api';
import { downloadText, EXPENSE_TYPES, fdate, money, monthStart, num, round2, toCSV, today } from '../lib/format';
import { useAuth } from '../lib/auth';
import { DateRangePicker, ErrorBox, Loading, PageHeader, useFetch } from '../components/ui';
import type { Col, ReportDef } from './reports/types';
import { customComponents, customEntries, extraReports } from './reports/registry';
import { useUiMode } from '../lib/mode';

const REPORTS: Record<string, ReportDef> = {
  'ventas-por-cliente': {
    title: 'Ventas por cliente', group: 'Ventas', desc: 'Ventas netas agrupadas por cliente.', endpoint: 'sales-by-client', dates: true,
    columns: [
      { key: 'name', label: 'Cliente' }, { key: 'identification', label: 'Identificación' }, { key: 'docs', label: 'Facturas', num: true },
      { key: 'subtotal', label: 'Subtotal', money: true, total: true }, { key: 'tax', label: 'Impuestos', money: true, total: true },
      { key: 'total', label: 'Total', money: true, total: true },
    ],
  },
  'ventas-por-item': {
    title: 'Ventas por producto', group: 'Ventas', desc: 'Cantidades vendidas, ingresos y margen por ítem.', endpoint: 'sales-by-item', dates: true,
    columns: [
      { key: 'name', label: 'Ítem' }, { key: 'reference', label: 'Referencia' }, { key: 'qty', label: 'Cantidad', num: true, total: true },
      { key: 'subtotal', label: 'Ventas netas', money: true, total: true }, { key: 'cost', label: 'Costo', money: true, total: true },
      { key: 'margin', label: 'Margen', money: true, total: true, render: (r) => money(r.subtotal - r.cost) },
    ],
  },
  'cuentas-por-cobrar': {
    title: 'Cuentas por cobrar', group: 'Administrativos', desc: 'Facturas pendientes con antigüedad de saldos.', endpoint: 'receivables',
    link: (r) => `/ingresos/facturas/${r.id}`,
    columns: [
      { key: 'contact_name', label: 'Cliente' }, { key: 'number', label: 'Factura' }, { key: 'date', label: 'Fecha', date: true },
      { key: 'due_date', label: 'Vence', date: true },
      { key: 'days_overdue', label: 'Días vencida', render: (r) => (r.days_overdue > 0 ? <span style={{ color: 'var(--red)', fontWeight: 600 }}>{r.days_overdue}</span> : '—') },
      { key: 'total', label: 'Total', money: true, total: true }, { key: 'balance', label: 'Saldo', money: true, total: true },
    ],
  },
  'cuentas-por-pagar': {
    title: 'Cuentas por pagar', group: 'Administrativos', desc: 'Facturas de proveedores pendientes de pago.', endpoint: 'payables',
    link: (r) => `/gastos/facturas/${r.id}`,
    columns: [
      { key: 'contact_name', label: 'Proveedor' }, { key: 'ncf', label: 'NCF' }, { key: 'date', label: 'Fecha', date: true },
      { key: 'due_date', label: 'Vence', date: true },
      { key: 'days_overdue', label: 'Días vencida', render: (r) => (r.days_overdue > 0 ? <span style={{ color: 'var(--red)', fontWeight: 600 }}>{r.days_overdue}</span> : '—') },
      { key: 'total', label: 'Total', money: true, total: true }, { key: 'balance', label: 'Saldo', money: true, total: true },
    ],
  },
  'valor-inventario': {
    title: 'Valor del inventario', group: 'Administrativos', desc: 'Existencias valoradas a costo promedio.', endpoint: 'inventory-value', warehouseFilter: true,
    columns: [
      { key: 'name', label: 'Producto' }, { key: 'reference', label: 'Referencia' }, { key: 'category', label: 'Categoría' },
      { key: 'quantity', label: 'Cantidad', num: true }, { key: 'cost', label: 'Costo promedio', money: true },
      { key: 'value', label: 'Valor total', money: true, total: true },
    ],
  },
  '607': {
    title: 'Formato 607 · Ventas', group: 'Fiscales', desc: 'Ventas de bienes y servicios con comprobante fiscal.', endpoint: 'dgii-607', dates: true, dgii: '607',
    columns: [
      { key: 'rnc', label: 'RNC/Cédula' }, { key: 'id_type', label: 'Tipo ID' }, { key: 'ncf', label: 'NCF' },
      { key: 'ncf_modified', label: 'NCF modificado' }, { key: 'income_type', label: 'Tipo ingreso' }, { key: 'date', label: 'Fecha' },
      { key: 'amount', label: 'Monto facturado', money: true, total: true }, { key: 'itbis', label: 'ITBIS facturado', money: true, total: true },
      { key: 'itbis_withheld', label: 'ITBIS ret. terceros', money: true, total: true }, { key: 'isc', label: 'ISC', money: true, total: true },
      { key: 'tip', label: 'Propina', money: true, total: true }, { key: 'other_tax', label: 'Otros imp.', money: true, total: true },
    ],
  },
  '606': {
    title: 'Formato 606 · Compras', group: 'Fiscales', desc: 'Compras de bienes y servicios con NCF del proveedor.', endpoint: 'dgii-606', dates: true, dgii: '606',
    columns: [
      { key: 'rnc', label: 'RNC/Cédula' }, { key: 'id_type', label: 'Tipo ID' },
      { key: 'expense_type', label: 'Tipo gasto', render: (r) => <span title={EXPENSE_TYPES[r.expense_type]}>{r.expense_type}</span> },
      { key: 'ncf', label: 'NCF' }, { key: 'ncf_modified', label: 'NCF modificado' }, { key: 'date', label: 'Fecha' }, { key: 'payment_date', label: 'Fecha pago' },
      { key: 'services', label: 'Servicios', money: true, total: true }, { key: 'goods', label: 'Bienes', money: true, total: true },
      { key: 'total', label: 'Total', money: true, total: true }, { key: 'itbis', label: 'ITBIS', money: true, total: true },
      { key: 'itbis_to_cost', label: 'ITBIS al costo', money: true, total: true },
      { key: 'itbis_withheld', label: 'ITBIS ret.', money: true, total: true }, { key: 'isr_type', label: 'Tipo ret. ISR' },
      { key: 'isr_withheld', label: 'ISR ret.', money: true, total: true },
      { key: 'isc', label: 'ISC', money: true, total: true }, { key: 'tip', label: 'Propina', money: true, total: true }, { key: 'other_tax', label: 'Otros imp.', money: true, total: true },
    ],
  },
  '608': {
    title: 'Formato 608 · Anulados', group: 'Fiscales', desc: 'Comprobantes fiscales anulados en el período.', endpoint: 'dgii-608', dates: true, dgii: '608',
    columns: [{ key: 'ncf', label: 'NCF' }, { key: 'date', label: 'Fecha' }, { key: 'void_type', label: 'Tipo anulación' }, { key: 'void_reason', label: 'Motivo' }],
  },
};

const pad = (n: number) => n.toFixed(2);

function dgiiTxt(kind: '606' | '607' | '608', rows: any[], rnc: string, period: string) {
  const head = `${kind}|${rnc}|${period}|${rows.length}`;
  const body = rows.map((r) => {
    const opt = (v: number) => (v ? pad(v) : '');
    if (kind === '607')
      return [r.rnc, r.id_type, r.ncf, r.ncf_modified, r.income_type, r.date, r.itbis_withheld || r.isr_withheld ? r.date : '', pad(r.amount), pad(r.itbis),
        opt(r.itbis_withheld), '', opt(r.isr_withheld), '', opt(r.isc), opt(r.other_tax), opt(r.tip),
        opt(r.cash), '', '', opt(r.credit), '', '', ''].join('|');
    if (kind === '606')
      return [r.rnc, r.id_type, r.expense_type, r.ncf, r.ncf_modified, r.date, r.payment_date, pad(r.services), pad(r.goods), pad(r.total),
        pad(r.itbis), opt(r.itbis_withheld), '', opt(r.itbis_to_cost), pad(r.itbis - (r.itbis_to_cost || 0)), '', r.isr_type || '', opt(r.isr_withheld), '',
        opt(r.isc), opt(r.other_tax), opt(r.tip), ''].join('|');
    return [r.ncf, r.date, r.void_type].join('|');
  });
  return [head, ...body].join('\r\n');
}

interface ReportCategory {
  key: string;
  title: string;
  badge: string;
  desc: string;
  icon: ReactNode;
}

const CATEGORIES: ReportCategory[] = [
  {
    key: 'Fiscales',
    title: 'Fiscales DGII',
    badge: 'DGII · Rep. Dom.',
    desc: 'Formatos 606, 607, 608, liquidación de IT-1, IR-17 y retenciones.',
    icon: <Receipt size={20} />,
  },
  {
    key: 'Ventas',
    title: 'Ventas y Facturación',
    badge: 'Comercial',
    desc: 'Facturación neta, márgenes por producto, ventas por cliente, almacén, vendedor y comisiones (administradores).',
    icon: <CircleDollarSign size={20} />,
  },
  {
    key: 'Contables',
    title: 'Contabilidad y Libros',
    badge: 'Estados financieros',
    desc: 'Balance general, estado de resultados, balanza de comprobación, libro diario, libro mayor y movimientos por tercero.',
    icon: <FileText size={20} />,
  },
  {
    key: 'Financieros',
    title: 'Finanzas y Tesorería',
    badge: 'Flujo y Bancos',
    desc: 'Flujo de caja: entradas, salidas y saldos mensuales de caja y bancos.',
    icon: <TrendingUp size={20} />,
  },
  {
    key: 'Administrativos',
    title: 'Gestión y Cartera',
    badge: 'Operativo',
    desc: 'Antigüedad de cuentas por cobrar (CxC), cuentas por pagar a proveedores y valor del inventario.',
    icon: <BarChart3 size={20} />,
  },
  {
    key: 'Para trabajar',
    title: 'Auditoría y Cierres',
    badge: 'Exportación',
    desc: 'Exportación de facturas en CSV e informe para el contador con resumen de cierre y archivos del período.',
    icon: <FileSpreadsheet size={20} />,
  },
];

const EXTRA: { group: string; key: string; title: string; desc: string; to?: string }[] = [
  { group: 'Contables', key: 'balance-general', title: 'Balance general', desc: 'Activos, pasivos y patrimonio a una fecha.' },
  { group: 'Contables', key: 'estado-de-resultados', title: 'Estado de resultados', desc: 'Ingresos, costos, gastos y utilidad del período.' },
  { group: 'Contables', key: 'balance-comprobacion', title: 'Balance de comprobación', desc: 'Débitos, créditos y saldos por cuenta.' },
  { group: 'Contables', key: 'libro-diario', title: 'Libro diario', desc: 'Todos los asientos en orden cronológico.', to: '/contabilidad/libro-diario' },
  { group: 'Contables', key: 'catalogo', title: 'Libro mayor', desc: 'Movimientos por cuenta desde el catálogo.', to: '/contabilidad/catalogo' },
  { group: 'Fiscales', key: 'it1', title: 'Reporte IT-1', desc: 'Declaración del ITBIS con su liquidación y anexo de compras.' },
  { group: 'Fiscales', key: 'ir17', title: 'Reporte IR-17', desc: 'Retenciones de ISR e ITBIS practicadas a proveedores.' },
  { group: 'Fiscales', key: 'impuestos-retenciones', title: 'Impuestos y retenciones', desc: 'Impuestos y retenciones asociados a tus ventas y compras.' },
  { group: 'Fiscales', key: 'impuestos-detallado', title: 'Reporte detallado de impuestos', desc: 'Detalle de impuestos generados por cada transacción.' },
  { group: 'Fiscales', key: 'cartas-retencion', title: 'Cartas de retención', desc: 'Constancias de retención para enviar a tus proveedores.' },
  { group: 'Fiscales', key: 'itbis', title: 'Resumen de ITBIS', desc: 'ITBIS cobrado vs. pagado en el período.' },
];

const MONTH_ABBR = ['Ene', 'Feb', 'Mar', 'Abr', 'May', 'Jun', 'Jul', 'Ago', 'Sep', 'Oct', 'Nov', 'Dic'];

function ReportsExecutiveAnalytics() {
  const { data: d, loading } = useFetch<any>('/reports/dashboard');
  const [showChart, setShowChart] = useState(true);

  if (loading || !d) return null;

  const series = (d.series || []).map((s: any) => ({
    ...s,
    monthLabel: s.month ? `${MONTH_ABBR[Number(s.month.slice(5, 7)) - 1]} ${s.month.slice(0, 4)}` : s.month,
  }));

  return (
    <div className="card card-pad" style={{ marginBottom: 24, borderLeft: '4px solid var(--brand)' }}>
      <div className="row" style={{ justifyContent: 'space-between', alignItems: 'center', marginBottom: 16 }}>
        <div>
          <div style={{ display: 'flex', alignItems: 'center', gap: 8 }}>
            <BarChart2 size={20} color="var(--primary)" />
            <h3 style={{ margin: 0, fontSize: 16, fontWeight: 700 }}>Resumen Analítico del Negocio</h3>
          </div>
          <div className="muted small" style={{ marginTop: 2 }}>
            Indicadores financieros y comportamiento comparativo de ventas vs. gastos
          </div>
        </div>
        <button className="btn sm ghost" onClick={() => setShowChart(!showChart)}>
          {showChart ? <><EyeOff size={14} /> Ocultar gráfico</> : <><Eye size={14} /> Ver gráfico</>}
        </button>
      </div>

      <div className="doc-kpis-bar" style={{ marginBottom: showChart ? 20 : 0 }}>
        <div className="card doc-kpi-card" style={{ borderLeftColor: 'var(--brand)' }}>
          <div className="doc-kpi-label">Ventas del Mes</div>
          <div className="doc-kpi-value mono">{money(d.salesMonth)}</div>
          <div className="doc-kpi-sub muted">Facturación neta acumulada</div>
        </div>
        <div className="card doc-kpi-card" style={{ borderLeftColor: 'var(--kpi-amber)' }}>
          <div className="doc-kpi-label">Gastos del Mes</div>
          <div className="doc-kpi-value mono" style={{ color: 'var(--kpi-amber)' }}>{money(d.expensesMonth)}</div>
          <div className="doc-kpi-sub muted">Compras y egresos operativos</div>
        </div>
        <div className="card doc-kpi-card" style={{ borderLeftColor: 'var(--kpi-blue)' }}>
          <div className="doc-kpi-label">Cartera por Cobrar</div>
          <div className="doc-kpi-value mono" style={{ color: 'var(--kpi-blue)' }}>{money(d.receivable?.total)}</div>
          <div className="doc-kpi-sub muted">{money(d.receivable?.overdue)} vencidos</div>
        </div>
        <div className="card doc-kpi-card" style={{ borderLeftColor: 'var(--kpi-violet)' }}>
          <div className="doc-kpi-label">Cuentas por Pagar</div>
          <div className="doc-kpi-value mono" style={{ color: 'var(--kpi-violet)' }}>{money(d.payable?.total)}</div>
          <div className="doc-kpi-sub muted">{money(d.payable?.overdue)} a proveedores</div>
        </div>
      </div>

      {showChart && series.length > 0 && (
        <div style={{ marginTop: 16, paddingTop: 16, borderTop: '1px solid var(--slate-100)' }}>
          <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', marginBottom: 12 }}>
            <span style={{ fontSize: 13, fontWeight: 650, color: 'var(--slate-700)' }}>
              Evolución Comparativa: Ventas vs. Gastos (Últimos 6 Meses)
            </span>
            <div style={{ display: 'flex', gap: 16, fontSize: 12 }}>
              <span style={{ display: 'flex', alignItems: 'center', gap: 6 }}>
                <span style={{ width: 10, height: 10, borderRadius: 2, background: 'var(--brand)' }} />
                Ventas Netas
              </span>
              <span style={{ display: 'flex', alignItems: 'center', gap: 6 }}>
                <span style={{ width: 10, height: 10, borderRadius: 2, background: 'var(--kpi-amber)' }} />
                Gastos Operativos
              </span>
            </div>
          </div>
          <div style={{ height: 230, width: '100%' }}>
            <ResponsiveContainer>
              <BarChart data={series} margin={{ top: 10, right: 10, left: 0, bottom: 0 }}>
                <CartesianGrid strokeDasharray="3 3" vertical={false} stroke="var(--line)" />
                <XAxis dataKey="monthLabel" tickLine={false} axisLine={false} fontSize={12} stroke="var(--muted)" />
                <YAxis
                  tickLine={false}
                  axisLine={false}
                  fontSize={12}
                  stroke="var(--muted)"
                  tickFormatter={(v) => (v >= 1000 ? `${round2(v / 1000)}k` : v)}
                  width={46}
                />
                <Tooltip
                  contentStyle={{
                    background: 'var(--card)',
                    border: '1px solid var(--line)',
                    borderRadius: 'var(--radius-md)',
                    boxShadow: 'var(--shadow-lg)',
                    fontSize: 12.5,
                    fontWeight: 600,
                  }}
                  formatter={(val: number) => [money(val), '']}
                />
                <Bar dataKey="sales" name="Ventas" fill="var(--brand)" radius={[4, 4, 0, 0]} maxBarSize={38} />
                <Bar dataKey="expenses" name="Gastos" fill="var(--kpi-amber)" radius={[4, 4, 0, 0]} maxBarSize={38} />
              </BarChart>
            </ResponsiveContainer>
          </div>
        </div>
      )}
    </div>
  );
}

const hasChart = (ep: string) =>
  ['sales-by-client', 'sales-by-item', 'receivables', 'payables', 'inventory-value', 'dgii-607', 'dgii-606'].includes(ep);

function ReportChart({ def, rows }: { def: ReportDef; rows: any[] }) {
  if (!rows || rows.length === 0) return null;

  // 1. Reporte de Ventas por Cliente
  if (def.endpoint === 'sales-by-client') {
    const topClients = [...rows]
      .sort((a, b) => (Number(b.total) || 0) - (Number(a.total) || 0))
      .slice(0, 6)
      .map((c) => ({
        name: c.name?.length > 16 ? c.name.slice(0, 15) + '…' : c.name || 'Cliente',
        fullName: c.name,
        total: Number(c.total) || 0,
        subtotal: Number(c.subtotal) || 0,
      }));

    const grandTotal = rows.reduce((s, r) => s + (Number(r.total) || 0), 0);
    const topClientShare = topClients[0] && grandTotal > 0 ? ((topClients[0].total / grandTotal) * 100).toFixed(1) : '0';

    return (
      <div className="card card-pad" style={{ marginBottom: 20 }}>
        <div className="doc-kpis-bar" style={{ marginBottom: 16 }}>
          <div className="card doc-kpi-card" style={{ borderLeftColor: 'var(--brand)' }}>
            <div className="doc-kpi-label">Volumen Facturado</div>
            <div className="doc-kpi-value mono">{money(grandTotal)}</div>
            <div className="doc-kpi-sub muted">{rows.length} cliente(s) con compras</div>
          </div>
          <div className="card doc-kpi-card" style={{ borderLeftColor: 'var(--kpi-green)' }}>
            <div className="doc-kpi-label">Cliente Principal</div>
            <div className="doc-kpi-value" style={{ fontSize: 16, whiteSpace: 'nowrap', overflow: 'hidden', textOverflow: 'ellipsis' }}>
              {topClients[0]?.fullName || '—'}
            </div>
            <div className="doc-kpi-sub muted">{topClientShare}% de la facturación</div>
          </div>
          <div className="card doc-kpi-card" style={{ borderLeftColor: 'var(--kpi-blue)' }}>
            <div className="doc-kpi-label">Promedio por Cliente</div>
            <div className="doc-kpi-value mono" style={{ color: 'var(--kpi-blue)' }}>
              {money(rows.length ? grandTotal / rows.length : 0)}
            </div>
            <div className="doc-kpi-sub muted">Ticket medio de cartera</div>
          </div>
        </div>

        <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', marginBottom: 10 }}>
          <div style={{ fontSize: 13.5, fontWeight: 650, color: 'var(--ink)' }}>
            Top Clientes por Facturación Total
          </div>
          <span className="muted small">Montos en RD$</span>
        </div>
        <div style={{ height: 230, width: '100%' }}>
          <ResponsiveContainer>
            <BarChart data={topClients} margin={{ top: 10, right: 10, left: 0, bottom: 20 }}>
              <CartesianGrid strokeDasharray="3 3" vertical={false} stroke="var(--line)" />
              <XAxis dataKey="name" tickLine={false} axisLine={false} fontSize={12} stroke="var(--muted)" angle={-15} textAnchor="end" />
              <YAxis
                tickLine={false}
                axisLine={false}
                fontSize={12}
                stroke="var(--muted)"
                tickFormatter={(v) => (v >= 1000 ? `${round2(v / 1000)}k` : v)}
                width={46}
              />
              <Tooltip
                contentStyle={{
                  background: 'var(--card)',
                  border: '1px solid var(--line)',
                  borderRadius: 'var(--radius-md)',
                  boxShadow: 'var(--shadow-lg)',
                  fontSize: 12.5,
                  fontWeight: 600,
                }}
                formatter={(val: any) => [money(val), 'Total Facturado']}
                labelFormatter={(_: any, payload: any) => payload?.[0]?.payload?.fullName || ''}
              />
              <Bar dataKey="total" fill="var(--brand)" radius={[4, 4, 0, 0]} maxBarSize={44} />
            </BarChart>
          </ResponsiveContainer>
        </div>
      </div>
    );
  }

  // 2. Reporte de Ventas por Producto / Ítem
  if (def.endpoint === 'sales-by-item') {
    const topItems = [...rows]
      .sort((a, b) => (Number(b.subtotal) || 0) - (Number(a.subtotal) || 0))
      .slice(0, 6)
      .map((i) => ({
        name: i.name?.length > 16 ? i.name.slice(0, 15) + '…' : i.name || 'Ítem',
        fullName: i.name,
        subtotal: Number(i.subtotal) || 0,
        cost: Number(i.cost) || 0,
        margin: (Number(i.subtotal) || 0) - (Number(i.cost) || 0),
      }));

    const totalSales = rows.reduce((s, r) => s + (Number(r.subtotal) || 0), 0);
    const totalCost = rows.reduce((s, r) => s + (Number(r.cost) || 0), 0);
    const grossMargin = totalSales - totalCost;
    const marginPct = totalSales > 0 ? ((grossMargin / totalSales) * 100).toFixed(1) : '0';

    return (
      <div className="card card-pad" style={{ marginBottom: 20 }}>
        <div className="doc-kpis-bar" style={{ marginBottom: 16 }}>
          <div className="card doc-kpi-card" style={{ borderLeftColor: 'var(--brand)' }}>
            <div className="doc-kpi-label">Ventas Netas Totales</div>
            <div className="doc-kpi-value mono">{money(totalSales)}</div>
            <div className="doc-kpi-sub muted">{rows.length} producto(s) comercializados</div>
          </div>
          <div className="card doc-kpi-card" style={{ borderLeftColor: 'var(--kpi-amber)' }}>
            <div className="doc-kpi-label">Costo Mercancía Vendida</div>
            <div className="doc-kpi-value mono" style={{ color: 'var(--kpi-amber)' }}>{money(totalCost)}</div>
            <div className="doc-kpi-sub muted">Costo promedio de inventario</div>
          </div>
          <div className="card doc-kpi-card" style={{ borderLeftColor: 'var(--kpi-green)' }}>
            <div className="doc-kpi-label">Margen Bruto Total</div>
            <div className="doc-kpi-value mono" style={{ color: 'var(--kpi-green)' }}>{money(grossMargin)}</div>
            <div className="doc-kpi-sub muted">{marginPct}% margen de beneficio</div>
          </div>
        </div>

        <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', marginBottom: 10 }}>
          <div style={{ fontSize: 13.5, fontWeight: 650, color: 'var(--ink)' }}>
            Top Productos por Ingreso y Margen
          </div>
          <div style={{ display: 'flex', gap: 14, fontSize: 12 }}>
            <span style={{ display: 'flex', alignItems: 'center', gap: 6 }}>
              <span style={{ width: 10, height: 10, borderRadius: 2, background: 'var(--brand)' }} /> Ventas
            </span>
            <span style={{ display: 'flex', alignItems: 'center', gap: 6 }}>
              <span style={{ width: 10, height: 10, borderRadius: 2, background: 'var(--kpi-green)' }} /> Margen
            </span>
          </div>
        </div>
        <div style={{ height: 230, width: '100%' }}>
          <ResponsiveContainer>
            <BarChart data={topItems} margin={{ top: 10, right: 10, left: 0, bottom: 20 }}>
              <CartesianGrid strokeDasharray="3 3" vertical={false} stroke="var(--line)" />
              <XAxis dataKey="name" tickLine={false} axisLine={false} fontSize={12} stroke="var(--muted)" angle={-15} textAnchor="end" />
              <YAxis
                tickLine={false}
                axisLine={false}
                fontSize={12}
                stroke="var(--muted)"
                tickFormatter={(v) => (v >= 1000 ? `${round2(v / 1000)}k` : v)}
                width={46}
              />
              <Tooltip
                contentStyle={{
                  background: 'var(--card)',
                  border: '1px solid var(--line)',
                  borderRadius: 'var(--radius-md)',
                  boxShadow: 'var(--shadow-lg)',
                  fontSize: 12.5,
                  fontWeight: 600,
                }}
                formatter={(val: any, name: any) => [money(val), name === 'subtotal' ? 'Ventas' : 'Margen']}
                labelFormatter={(_: any, payload: any) => payload?.[0]?.payload?.fullName || ''}
              />
              <Bar dataKey="subtotal" name="subtotal" fill="var(--brand)" radius={[4, 4, 0, 0]} maxBarSize={32} />
              <Bar dataKey="margin" name="margin" fill="var(--kpi-green)" radius={[4, 4, 0, 0]} maxBarSize={32} />
            </BarChart>
          </ResponsiveContainer>
        </div>
      </div>
    );
  }

  // 3. Reporte de Cuentas por Cobrar (Aging)
  if (def.endpoint === 'receivables') {
    const totalBalance = rows.reduce((s, r) => s + (Number(r.balance) || 0), 0);
    const current = rows.filter((r) => (Number(r.days_overdue) || 0) <= 0).reduce((s, r) => s + (Number(r.balance) || 0), 0);
    const d1_30 = rows.filter((r) => r.days_overdue > 0 && r.days_overdue <= 30).reduce((s, r) => s + (Number(r.balance) || 0), 0);
    const d31_60 = rows.filter((r) => r.days_overdue > 30 && r.days_overdue <= 60).reduce((s, r) => s + (Number(r.balance) || 0), 0);
    const d60_plus = rows.filter((r) => r.days_overdue > 60).reduce((s, r) => s + (Number(r.balance) || 0), 0);
    const overdueTotal = d1_30 + d31_60 + d60_plus;

    const agingData = [
      { range: 'Al día (vigente)', balance: current, fill: 'var(--kpi-green)' },
      { range: '1 a 30 días', balance: d1_30, fill: 'var(--kpi-amber)' },
      { range: '31 a 60 días', balance: d31_60, fill: 'var(--kpi-amber)' },
      { range: '+60 días (crítico)', balance: d60_plus, fill: 'var(--kpi-red)' },
    ];

    return (
      <div className="card card-pad" style={{ marginBottom: 20 }}>
        <div className="doc-kpis-bar" style={{ marginBottom: 16 }}>
          <div className="card doc-kpi-card" style={{ borderLeftColor: 'var(--brand)' }}>
            <div className="doc-kpi-label">Cartera Total por Cobrar</div>
            <div className="doc-kpi-value mono">{money(totalBalance)}</div>
            <div className="doc-kpi-sub muted">{rows.length} comprobante(s) abiertos</div>
          </div>
          <div className="card doc-kpi-card" style={{ borderLeftColor: 'var(--kpi-green)' }}>
            <div className="doc-kpi-label">Al Día (Sin Vencer)</div>
            <div className="doc-kpi-value mono" style={{ color: 'var(--kpi-green)' }}>{money(current)}</div>
            <div className="doc-kpi-sub muted">{totalBalance > 0 ? ((current / totalBalance) * 100).toFixed(1) : 0}% de la cartera</div>
          </div>
          <div className="card doc-kpi-card" style={{ borderLeftColor: overdueTotal > 0 ? 'var(--kpi-red)' : 'var(--muted)' }}>
            <div className="doc-kpi-label">Balance Vencido</div>
            <div className="doc-kpi-value mono" style={{ color: overdueTotal > 0 ? 'var(--kpi-red)' : 'var(--ink)' }}>{money(overdueTotal)}</div>
            <div className="doc-kpi-sub muted">{totalBalance > 0 ? ((overdueTotal / totalBalance) * 100).toFixed(1) : 0}% en mora</div>
          </div>
        </div>

        <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', marginBottom: 10 }}>
          <div style={{ fontSize: 13.5, fontWeight: 650, color: 'var(--ink)' }}>
            Distribución de Antigüedad de Saldos por Cobrar
          </div>
          <span className="muted small">Montos pendientes</span>
        </div>
        <div style={{ height: 210, width: '100%' }}>
          <ResponsiveContainer>
            <BarChart data={agingData} margin={{ top: 10, right: 10, left: 0, bottom: 5 }}>
              <CartesianGrid strokeDasharray="3 3" vertical={false} stroke="var(--line)" />
              <XAxis dataKey="range" tickLine={false} axisLine={false} fontSize={12} stroke="var(--muted)" />
              <YAxis
                tickLine={false}
                axisLine={false}
                fontSize={12}
                stroke="var(--muted)"
                tickFormatter={(v) => (v >= 1000 ? `${round2(v / 1000)}k` : v)}
                width={46}
              />
              <Tooltip
                contentStyle={{
                  background: 'var(--card)',
                  border: '1px solid var(--line)',
                  borderRadius: 'var(--radius-md)',
                  boxShadow: 'var(--shadow-lg)',
                  fontSize: 12.5,
                  fontWeight: 600,
                }}
                formatter={(val: number) => [money(val), 'Saldo pendiente']}
              />
              <Bar dataKey="balance" radius={[4, 4, 0, 0]} maxBarSize={48}>
                {agingData.map((entry, index) => (
                  <Cell key={`cell-${index}`} fill={entry.fill} />
                ))}
              </Bar>
            </BarChart>
          </ResponsiveContainer>
        </div>
      </div>
    );
  }

  // 4. Reporte de Cuentas por Pagar (Aging a Proveedores)
  if (def.endpoint === 'payables') {
    const totalBalance = rows.reduce((s, r) => s + (Number(r.balance) || 0), 0);
    const current = rows.filter((r) => (Number(r.days_overdue) || 0) <= 0).reduce((s, r) => s + (Number(r.balance) || 0), 0);
    const d1_30 = rows.filter((r) => r.days_overdue > 0 && r.days_overdue <= 30).reduce((s, r) => s + (Number(r.balance) || 0), 0);
    const d31_60 = rows.filter((r) => r.days_overdue > 30 && r.days_overdue <= 60).reduce((s, r) => s + (Number(r.balance) || 0), 0);
    const d60_plus = rows.filter((r) => r.days_overdue > 60).reduce((s, r) => s + (Number(r.balance) || 0), 0);
    const overdueTotal = d1_30 + d31_60 + d60_plus;

    const agingData = [
      { range: 'Al día (vigente)', balance: current, fill: 'var(--kpi-green)' },
      { range: '1 a 30 días', balance: d1_30, fill: 'var(--kpi-amber)' },
      { range: '31 a 60 días', balance: d31_60, fill: 'var(--kpi-amber)' },
      { range: '+60 días (crítico)', balance: d60_plus, fill: 'var(--kpi-red)' },
    ];

    return (
      <div className="card card-pad" style={{ marginBottom: 20 }}>
        <div className="doc-kpis-bar" style={{ marginBottom: 16 }}>
          <div className="card doc-kpi-card" style={{ borderLeftColor: 'var(--brand)' }}>
            <div className="doc-kpi-label">Compromisos con Proveedores</div>
            <div className="doc-kpi-value mono">{money(totalBalance)}</div>
            <div className="doc-kpi-sub muted">{rows.length} factura(s) por pagar</div>
          </div>
          <div className="card doc-kpi-card" style={{ borderLeftColor: 'var(--kpi-green)' }}>
            <div className="doc-kpi-label">En Plazo Normal</div>
            <div className="doc-kpi-value mono" style={{ color: 'var(--kpi-green)' }}>{money(current)}</div>
            <div className="doc-kpi-sub muted">Sin fecha vencida</div>
          </div>
          <div className="card doc-kpi-card" style={{ borderLeftColor: overdueTotal > 0 ? 'var(--kpi-red)' : 'var(--muted)' }}>
            <div className="doc-kpi-label">Vencido a Proveedores</div>
            <div className="doc-kpi-value mono" style={{ color: overdueTotal > 0 ? 'var(--kpi-red)' : 'var(--ink)' }}>{money(overdueTotal)}</div>
            <div className="doc-kpi-sub muted">Requiere programación de pago</div>
          </div>
        </div>

        <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', marginBottom: 10 }}>
          <div style={{ fontSize: 13.5, fontWeight: 650, color: 'var(--ink)' }}>
            Vencimientos de Cuentas por Pagar
          </div>
          <span className="muted small">Montos a liquidar</span>
        </div>
        <div style={{ height: 210, width: '100%' }}>
          <ResponsiveContainer>
            <BarChart data={agingData} margin={{ top: 10, right: 10, left: 0, bottom: 5 }}>
              <CartesianGrid strokeDasharray="3 3" vertical={false} stroke="var(--line)" />
              <XAxis dataKey="range" tickLine={false} axisLine={false} fontSize={12} stroke="var(--muted)" />
              <YAxis
                tickLine={false}
                axisLine={false}
                fontSize={12}
                stroke="var(--muted)"
                tickFormatter={(v) => (v >= 1000 ? `${round2(v / 1000)}k` : v)}
                width={46}
              />
              <Tooltip
                contentStyle={{
                  background: 'var(--card)',
                  border: '1px solid var(--line)',
                  borderRadius: 'var(--radius-md)',
                  boxShadow: 'var(--shadow-lg)',
                  fontSize: 12.5,
                  fontWeight: 600,
                }}
                formatter={(val: number) => [money(val), 'Saldo a pagar']}
              />
              <Bar dataKey="balance" radius={[4, 4, 0, 0]} maxBarSize={48}>
                {agingData.map((entry, index) => (
                  <Cell key={`cell-${index}`} fill={entry.fill} />
                ))}
              </Bar>
            </BarChart>
          </ResponsiveContainer>
        </div>
      </div>
    );
  }

  // 5. Reporte de Valor de Inventario
  if (def.endpoint === 'inventory-value') {
    const totalVal = rows.reduce((s, r) => s + (Number(r.value) || 0), 0);
    const catMap: Record<string, number> = {};
    for (const r of rows) {
      const c = r.category || 'General';
      catMap[c] = (catMap[c] || 0) + (Number(r.value) || 0);
    }
    const catList = Object.entries(catMap)
      .map(([category, value]) => ({ category: category.length > 16 ? category.slice(0, 15) + '…' : category, fullName: category, value }))
      .sort((a, b) => b.value - a.value)
      .slice(0, 6);

    return (
      <div className="card card-pad" style={{ marginBottom: 20 }}>
        <div className="doc-kpis-bar" style={{ marginBottom: 16 }}>
          <div className="card doc-kpi-card" style={{ borderLeftColor: 'var(--brand)' }}>
            <div className="doc-kpi-label">Valorización Total</div>
            <div className="doc-kpi-value mono">{money(totalVal)}</div>
            <div className="doc-kpi-sub muted">{rows.length} producto(s) en catálogo</div>
          </div>
          <div className="card doc-kpi-card" style={{ borderLeftColor: 'var(--kpi-green)' }}>
            <div className="doc-kpi-label">Categoría Principal</div>
            <div className="doc-kpi-value" style={{ fontSize: 16, whiteSpace: 'nowrap', overflow: 'hidden', textOverflow: 'ellipsis' }}>
              {catList[0]?.fullName || '—'}
            </div>
            <div className="doc-kpi-sub muted">{totalVal > 0 && catList[0] ? ((catList[0].value / totalVal) * 100).toFixed(1) : 0}% del inventario</div>
          </div>
          <div className="card doc-kpi-card" style={{ borderLeftColor: 'var(--kpi-amber)' }}>
            <div className="doc-kpi-label">Costo Medio por Ítem</div>
            <div className="doc-kpi-value mono" style={{ color: 'var(--kpi-amber)' }}>
              {money(rows.length ? totalVal / rows.length : 0)}
            </div>
            <div className="doc-kpi-sub muted">Valor medio por referencia</div>
          </div>
        </div>

        <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', marginBottom: 10 }}>
          <div style={{ fontSize: 13.5, fontWeight: 650, color: 'var(--ink)' }}>
            Valor de Inventario por Categoría
          </div>
          <span className="muted small">A costo promedio ponderado</span>
        </div>
        <div style={{ height: 210, width: '100%' }}>
          <ResponsiveContainer>
            <BarChart data={catList} margin={{ top: 10, right: 10, left: 0, bottom: 5 }}>
              <CartesianGrid strokeDasharray="3 3" vertical={false} stroke="var(--line)" />
              <XAxis dataKey="category" tickLine={false} axisLine={false} fontSize={12} stroke="var(--muted)" />
              <YAxis
                tickLine={false}
                axisLine={false}
                fontSize={12}
                stroke="var(--muted)"
                tickFormatter={(v) => (v >= 1000 ? `${round2(v / 1000)}k` : v)}
                width={46}
              />
              <Tooltip
                contentStyle={{
                  background: 'var(--card)',
                  border: '1px solid var(--line)',
                  borderRadius: 'var(--radius-md)',
                  boxShadow: 'var(--shadow-lg)',
                  fontSize: 12.5,
                  fontWeight: 600,
                }}
                formatter={(val: any) => [money(val), 'Valor de existencias']}
                labelFormatter={(_: any, payload: any) => payload?.[0]?.payload?.fullName || ''}
              />
              <Bar dataKey="value" fill="var(--identity-teal)" radius={[4, 4, 0, 0]} maxBarSize={48} />
            </BarChart>
          </ResponsiveContainer>
        </div>
      </div>
    );
  }

  // 6. Formatos 606 y 607 (Fiscales)
  if (def.endpoint === 'dgii-607' || def.endpoint === 'dgii-606') {
    const is607 = def.endpoint === 'dgii-607';
    const totalAmount = rows.reduce((s, r) => s + (Number(is607 ? r.amount : r.total) || 0), 0);
    const totalItbis = rows.reduce((s, r) => s + (Number(r.itbis) || 0), 0);
    const totalWithheld = rows.reduce((s, r) => s + (Number(r.itbis_withheld) || 0) + (Number(r.isr_withheld) || 0), 0);

    const fiscalSummary = [
      { concept: is607 ? 'Monto Facturado' : 'Total Compras', amount: totalAmount, fill: 'var(--brand)' },
      { concept: 'Total ITBIS', amount: totalItbis, fill: 'var(--kpi-cyan)' },
      { concept: 'Retenciones', amount: totalWithheld, fill: 'var(--kpi-amber)' },
    ];

    return (
      <div className="card card-pad" style={{ marginBottom: 20 }}>
        <div className="doc-kpis-bar" style={{ marginBottom: 16 }}>
          <div className="card doc-kpi-card" style={{ borderLeftColor: 'var(--brand)' }}>
            <div className="doc-kpi-label">{is607 ? 'Ventas Reportadas' : 'Compras Reportadas'}</div>
            <div className="doc-kpi-value mono">{money(totalAmount)}</div>
            <div className="doc-kpi-sub muted">{rows.length} comprobante(s) en período</div>
          </div>
          <div className="card doc-kpi-card" style={{ borderLeftColor: 'var(--kpi-cyan)' }}>
            <div className="doc-kpi-label">ITBIS del Período</div>
            <div className="doc-kpi-value mono" style={{ color: 'var(--kpi-cyan)' }}>{money(totalItbis)}</div>
            <div className="doc-kpi-sub muted">{is607 ? 'ITBIS generado' : 'ITBIS deducible'}</div>
          </div>
          <div className="card doc-kpi-card" style={{ borderLeftColor: 'var(--kpi-amber)' }}>
            <div className="doc-kpi-label">Retenciones Totales</div>
            <div className="doc-kpi-value mono" style={{ color: 'var(--kpi-amber)' }}>{money(totalWithheld)}</div>
            <div className="doc-kpi-sub muted">ITBIS e ISR retenido</div>
          </div>
        </div>

        <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', marginBottom: 10 }}>
          <div style={{ fontSize: 13.5, fontWeight: 650, color: 'var(--ink)' }}>
            Composición Fiscal del Formato {def.dgii}
          </div>
          <span className="muted small">DGII República Dominicana</span>
        </div>
        <div style={{ height: 200, width: '100%' }}>
          <ResponsiveContainer>
            <BarChart data={fiscalSummary} margin={{ top: 10, right: 10, left: 0, bottom: 5 }}>
              <CartesianGrid strokeDasharray="3 3" vertical={false} stroke="var(--line)" />
              <XAxis dataKey="concept" tickLine={false} axisLine={false} fontSize={12} stroke="var(--muted)" />
              <YAxis
                tickLine={false}
                axisLine={false}
                fontSize={12}
                stroke="var(--muted)"
                tickFormatter={(v) => (v >= 1000 ? `${round2(v / 1000)}k` : v)}
                width={46}
              />
              <Tooltip
                contentStyle={{
                  background: 'var(--card)',
                  border: '1px solid var(--line)',
                  borderRadius: 'var(--radius-md)',
                  boxShadow: 'var(--shadow-lg)',
                  fontSize: 12.5,
                  fontWeight: 600,
                }}
                formatter={(val: number) => [money(val), 'Monto']}
              />
              <Bar dataKey="amount" radius={[4, 4, 0, 0]} maxBarSize={52}>
                {fiscalSummary.map((entry, index) => (
                  <Cell key={`cell-${index}`} fill={entry.fill} />
                ))}
              </Bar>
            </BarChart>
          </ResponsiveContainer>
        </div>
      </div>
    );
  }

  return null;
}

export function ReportsIndex() {
  const { user } = useAuth();
  const { isSimple } = useUiMode();
  const [sp] = useSearchParams();
  const [cat, setCat] = useState<string | null>(sp.get('cat'));
  const [q, setQ] = useState('');
  const [showAllSimple, setShowAllSimple] = useState(false);
  const all = [
    ...Object.entries({ ...REPORTS, ...extraReports }).map(([key, r]) => ({ group: r.group, key, title: r.title, desc: r.desc, to: undefined as string | undefined })),
    ...EXTRA,
    ...customEntries.map((e) => ({ ...e, to: undefined as string | undefined })),
  ];
  const visible = all.filter((r) => !['comisiones', 'liquidacion-comisiones'].includes(r.key) || user?.role === 'admin');
  const activeCategory = CATEGORIES.find((c) => c.key === cat);
  const list = visible.filter((r) => (q ? `${r.title} ${r.desc} ${r.group}`.toLowerCase().includes(q.toLowerCase()) : r.group === cat));
  const essentials = [
    ['ventas-por-cliente', 'Ventas'], ['cuentas-por-cobrar', 'Cuentas por cobrar'], ['ingresos-y-compras', 'Gastos y compras'],
    ['valor-inventario', 'Valor del inventario'], ['flujo-de-caja', 'Flujo de caja'],
  ].map(([key, fallback]) => all.find((r) => r.key === key) || { key, title: fallback, desc: 'Consulta la información de este período.', to: undefined as string | undefined });
  return (
    <>
      <PageHeader title="Reportes" sub="Obtén una visión completa de la información contable, administrativa y fiscal de tu empresa." />
      {isSimple && !cat && !q && !showAllSimple ? <>
        <div className="grid g3">
          {essentials.map((r) => <Link key={r.key} to={r.to || `/reportes/${r.key}`} className="card card-pad reports-index-essential"><b>{r.title}</b><div className="muted small reports-index-essential-desc">{r.desc}</div><div className="small reports-index-essential-action">Consultar reporte →</div></Link>)}
        </div>
        <button className="btn reports-index-show-all" onClick={() => setShowAllSimple(true)}>Ver todos los reportes</button>
      </> : null}
      {isSimple && !cat && !q && showAllSimple && <button className="btn sm reports-index-show-essential" onClick={() => setShowAllSimple(false)}>← Reportes esenciales</button>}
      {!cat && !q && (!isSimple || showAllSimple) && <ReportsExecutiveAnalytics />}

      {(!isSimple || showAllSimple || Boolean(cat) || Boolean(q)) && (
        <div className="reports-index-toolbar">
          {/* Main Title & Search Bar */}
          <div className="reports-index-header" data-tour="reports-center">
            <div>
              <h3 className="reports-index-heading">
                {cat && !q ? (
                  <span className="reports-index-breadcrumb">
                    <button
                      type="button"
                      className="btn sm reports-index-back"
                      onClick={() => setCat(null)}>
                      ← Todos los reportes
                    </button>
                    <span className="muted reports-index-separator">/</span>
                    <span>{activeCategory?.title || cat}</span>
                  </span>
                ) : q ? (
                  `Resultados de búsqueda (${list.length})`
                ) : (
                  'Catálogo Ejecutivo de Reportes'
                )}
              </h3>
              <p className="muted small reports-index-subtitle">
                {cat && !q && activeCategory
                  ? activeCategory.desc
                  : 'Directorio centralizado de informes fiscales DGII, estados financieros y analítica operativa.'}
              </p>
            </div>

            {/* Search Input with Icon */}
            <div className="reports-index-search">
              <Search className="reports-index-search-icon" size={16} />
              <input
                className={q ? "input reports-index-search-input reports-index-search-input-filled" : "input reports-index-search-input"}
                placeholder="Buscar reporte por nombre o concepto…"
                aria-label="Buscar reporte"
                data-tour="reports-search"
                value={q}
                onChange={(e) => setQ(e.target.value)}
              />
              {q && (
                <button className="reports-index-clear"
                  type="button"
                  onClick={() => setQ('')}
                  aria-label="Limpiar búsqueda">
                  <X size={14} />
                </button>
              )}
            </div>
          </div>

          {/* Category Filter Pills */}
          {!q && (
            <div className="reports-index-filters">
              <button
                type="button"
                className={cat === null ? "btn sm reports-index-filter reports-index-filter-selected" : "btn sm reports-index-filter"}
                onClick={() => setCat(null)}>
                Todos ({visible.length})
              </button>

              {CATEGORIES.map((c) => {
                const isSelected = cat === c.key;
                const count = visible.filter((r) => r.group === c.key).length;
                return (
                  <button
                    key={c.key}
                    type="button"
                    data-tour={c.key === 'Fiscales' ? 'reports-fiscal' : undefined}
                    className={isSelected ? "btn sm reports-index-filter reports-index-filter-selected" : "btn sm reports-index-filter"}
                    onClick={() => setCat(c.key)}>
                    <span>{c.title}</span>
                    <span className="reports-index-count">
                      {count}
                    </span>
                  </button>
                );
              })}
            </div>
          )}
        </div>
      )}

      {!cat && !q && (!isSimple || showAllSimple) ? (
        <div className="grid g3 reports-index-categories">
          {CATEGORIES.map((c) => {
            const categoryReports = visible.filter((r) => r.group === c.key);
            return (
              <div
                key={c.key}
                className="card card-pad reports-index-category">
                <div>
                  <div className="reports-index-category-top">
                    <div className="reports-index-category-icon">
                      {c.icon}
                    </div>
                    <span className="badge sm reports-index-category-badge">
                      {c.badge}
                    </span>
                  </div>

                  <div className="reports-index-category-title">
                    {c.title}
                  </div>
                  <div className="muted small reports-index-category-desc">
                    {c.desc}
                  </div>

                  {/* Direct access to top 3 reports */}
                  <div className="reports-index-previews">
                    <div className="muted small reports-index-previews-label">
                      Reportes principales:
                    </div>
                    <div className="reports-index-preview-list">
                      {categoryReports.slice(0, 3).map((r) => (
                        <Link
                          key={r.key}
                          to={r.to || `/reportes/${r.key}`}
                          className="hover-underline reports-index-preview-link">
                          <span className="reports-index-bullet">•</span>
                          <span className="reports-index-preview-title">{r.title}</span>
                        </Link>
                      ))}
                    </div>
                  </div>
                </div>

                <div className="reports-index-category-footer">
                  <span className="muted small reports-index-total">
                    {categoryReports.length} {categoryReports.length === 1 ? 'reporte' : 'reportes'}
                  </span>
                  <button
                    type="button"
                    className="btn sm reports-index-view-all"
                    onClick={() => setCat(c.key)}>
                    Ver todos ({categoryReports.length}) →
                  </button>
                </div>
              </div>
            );
          })}
        </div>
      ) : (!cat && !q ? null : (
        <div className="grid g3 reports-index-results">
          {list.map((r) => {
            const parentCat = CATEGORIES.find((c) => c.key === r.group);
            return (
              <Link
                key={r.key}
                to={r.to || `/reportes/${r.key}`}
                className="card card-pad reports-index-result">
                <div>
                  <div className="reports-index-result-top">
                    <div className="reports-index-result-icon">
                      {parentCat?.icon || <FileSpreadsheet size={18} />}
                    </div>
                    <span className="badge sm reports-index-result-badge">
                      {parentCat?.title || r.group}
                    </span>
                  </div>
                  <b className="reports-index-result-title">
                    {r.title}
                  </b>
                  <div className="muted small reports-index-result-desc">
                    {r.desc}
                  </div>
                </div>

                <div className="reports-index-result-footer">
                  <span className="reports-index-generate">
                    Generar reporte <ChevronRight size={14} />
                  </span>
                  <span className="muted small reports-index-online">En línea</span>
                </div>
              </Link>
            );
          })}
          {!list.length && (
            <div className="empty reports-index-empty">
              <p className="reports-index-empty-message">No se encontraron reportes que coincidan con la búsqueda.</p>
              <button className="btn sm reports-index-reset" onClick={() => { setQ(''); setCat(null); }}>
                Restablecer catálogo
              </button>
            </div>
          )}
        </div>
      ))}
    </>
  );
}

function DateRange({ from, to, setFrom, setTo }: { from: string; to: string; setFrom: (v: string) => void; setTo: (v: string) => void }) {
  return <DateRangePicker from={from} to={to} onFromChange={setFrom} onToChange={setTo} />;
}

export function ReportView() {
  const { key } = useParams();
  if (key === 'estado-de-resultados') return <LedgerIncomeStatement />;
  if (key === 'balance-general') return <BalanceSheet />;
  if (key === 'it1') return <It1Report />;
  if (key === 'ir17') return <Ir17Report />;
  if (key === 'impuestos-retenciones') return <TaxesRetentionsReport />;
  if (key === 'impuestos-detallado') return <TaxDetailReport />;
  if (key === 'cartas-retencion') return <RetentionLetters />;
  if (key === 'balance-comprobacion') return <TrialBalance />;
  if (key === 'itbis') return <ItbisSummary />;
  const Custom = customComponents[key || ''];
  if (Custom) return <Custom />;
  const def = { ...REPORTS, ...extraReports }[key || ''];
  if (!def) return <ErrorBox error="Reporte no encontrado." />;
  return <TableReport key={key} def={def} />;
}

function TableReport({ def }: { def: ReportDef }) {
  const nav = useNavigate();
  const { company } = useAuth();
  const [from, setFrom] = useState(monthStart());
  const [to, setTo] = useState(today());
  const [sp] = useSearchParams();
  const [warehouse, setWarehouse] = useState(sp.get('warehouse') || '');
  const { data: warehouses } = useFetch<any[]>(def.warehouseFilter ? '/warehouses' : null);
  const { data, loading, error } = useFetch<any[]>(`/reports/${def.endpoint}${def.dates ? qs({ from, to }) : qs({ warehouse_id: warehouse })}`);
  const [showChart, setShowChart] = useState(true);
  const rows = data || [];
  const cell = (c: Col, r: any) => (c.render ? c.render(r) : c.money ? money(r[c.key]) : c.num ? num(r[c.key]) : c.date ? fdate(r[c.key]) : r[c.key] ?? '—');
  const csv = () => downloadText(`${def.endpoint}_${from}_${to}.csv`, toCSV(rows.map((r) => ({ ...r, margin: r.subtotal - r.cost })), def.columns), 'text/csv');
  const txt = () => {
    const rnc = (company?.rnc || '').replace(/\D/g, '');
    downloadText(`DGII_F_${def.dgii}_${rnc}_${from.slice(0, 7).replace('-', '')}.txt`, dgiiTxt(def.dgii!, rows, rnc, from.slice(0, 7).replace('-', '')));
  };
  return (
    <>
      <PageHeader title={def.title} sub={<><Link to="/reportes">Reportes</Link> · {def.desc}</>}
        actions={<>
          {def.dates && <DateRange from={from} to={to} setFrom={setFrom} setTo={setTo} />}
          {def.warehouseFilter && (warehouses?.length || 0) > 1 && (
            <select className="input" style={{ width: 200 }} value={warehouse} onChange={(e) => setWarehouse(e.target.value)} aria-label="Almacén">
              <option value="">Todos los almacenes</option>
              {(warehouses || []).map((w) => <option key={w.id} value={w.id}>{w.name}</option>)}
            </select>
          )}
          {hasChart(def.endpoint) && (
            <button className={`btn sm ${showChart ? 'primary' : 'outline'}`} onClick={() => setShowChart(!showChart)}>
              <BarChart3 size={15} /> {showChart ? 'Ocultar gráfico' : 'Ver gráfico'}
            </button>
          )}
          <button className="btn" onClick={() => window.print()} data-tour="reports-export"><Printer size={15} /> Imprimir</button>
          <button className="btn" onClick={csv} disabled={!rows.length}><Download size={15} /> CSV</button>
          {def.dgii && <button className="btn primary" onClick={txt} disabled={!rows.length}><Download size={15} /> TXT DGII</button>}
          {(def.dgii === '606' || def.dgii === '607') && <FiscalExcelExport kind={def.dgii} period={from.slice(0, 7).replace('-', '')} />}
        </>} />
      {def.dgii && !company?.rnc && <div className="alert warn" style={{ marginBottom: 12 }}>Configura el RNC de tu empresa para generar el archivo de la DGII.</div>}
      {def.dgii && <div className="alert info no-print" style={{ marginBottom: 12 }}>El archivo TXT sigue la estructura de los formatos de envío de datos. Valídalo con la herramienta de pre-validación de la DGII antes de enviarlo.</div>}
      <ErrorBox error={error} />
      {showChart && <ReportChart def={def} rows={rows} />}
      <div className="card">
        {loading && !data ? <Loading /> : !rows.length ? <div className="empty">No hay datos para este período.</div> : (
          <div className="table-wrap">
            <table className="table">
              <thead><tr>{def.columns.map((c) => <th key={c.key} className={c.money || c.num ? 'num' : ''}>{c.label}</th>)}</tr></thead>
              <tbody>
                {rows.map((r, i) => {
                  const link = def.link?.(r);
                  return (
                    <tr key={i} className={link ? 'click' : ''} onClick={() => link && nav(link)}>
                      {def.columns.map((c) => <td key={c.key} className={c.money || c.num ? 'num' : ''}>{cell(c, r)}</td>)}
                    </tr>
                  );
                })}
              </tbody>
              {def.columns.some((c) => c.total) && (
                <tfoot>
                  <tr>
                    {def.columns.map((c, i) => (
                      <td key={c.key} className={c.money || c.num ? 'num' : ''}>
                        {i === 0 ? 'Total' : c.total ? (() => {
                          const t = rows.reduce((s, r) => s + (c.key === 'margin' ? r.subtotal - r.cost : Number(r[c.key]) || 0), 0);
                          return c.money ? money(t) : num(t);
                        })() : ''}
                      </td>
                    ))}
                  </tr>
                </tfoot>
              )}
            </table>
          </div>
        )}
      </div>
    </>
  );
}

function IncomeStatement() {
  const [from, setFrom] = useState(today().slice(0, 4) + '-01-01');
  const [to, setTo] = useState(today());
  const { data: d } = useFetch<any>(`/reports/income-statement${qs({ from, to })}`);
  const Line = ({ label, value, bold, indent }: { label: string; value: number; bold?: boolean; indent?: boolean }) => (
    <tr><td style={{ paddingLeft: indent ? 32 : 14, fontWeight: bold ? 700 : 400 }}>{label}</td>
      <td className="num" style={{ fontWeight: bold ? 700 : 400, color: value < 0 ? 'var(--red)' : undefined }}>{money(value)}</td></tr>
  );
  return (
    <>
      <PageHeader title="Estado de resultados" sub={<><Link to="/reportes">Reportes</Link> · Del {fdate(from)} al {fdate(to)}</>}
        actions={<><DateRange from={from} to={to} setFrom={setFrom} setTo={setTo} /><button className="btn" onClick={() => window.print()}><Printer size={15} /> Imprimir</button></>} />
      <div className="card" style={{ maxWidth: 760 }}>
        {!d ? <Loading /> : (
          <table className="table">
            <tbody>
              <Line label="Ingresos operacionales" value={d.income} bold />
              <Line label="Costo de ventas" value={-d.cogs} indent />
              <Line label="Utilidad bruta" value={d.gross} bold />
              <tr><td colSpan={2} style={{ fontWeight: 700 }}>Gastos operacionales</td></tr>
              {d.expenses.length === 0 && <tr><td colSpan={2} className="muted" style={{ paddingLeft: 32 }}>Sin gastos en el período</td></tr>}
              {d.expenses.map((e: any) => <Line key={e.name} label={e.name} value={-e.total} indent />)}
              <Line label="Total gastos" value={-d.totalExpenses} bold />
            </tbody>
            <tfoot>
              <tr><td style={{ fontSize: 16 }}>Utilidad neta</td><td className="num" style={{ fontSize: 16, color: d.net < 0 ? 'var(--red)' : 'var(--green)' }}>{money(d.net)}</td></tr>
            </tfoot>
          </table>
        )}
      </div>
    </>
  );
}

function ItbisSummary() {
  const [from, setFrom] = useState(monthStart());
  const [to, setTo] = useState(today());
  const { data: d } = useFetch<any>(`/reports/itbis${qs({ from, to })}`);
  return (
    <>
      <PageHeader title="Resumen de ITBIS" sub={<><Link to="/reportes">Reportes</Link> · Base para la declaración IT-1</>}
        actions={<DateRange from={from} to={to} setFrom={setFrom} setTo={setTo} />} />
      {!d ? <Loading /> : (
        <>
          <div className="doc-kpis-bar">
            <div className="card doc-kpi-card" style={{ borderLeftColor: 'var(--c-brand-500, var(--identity-teal))' }}>
              <div className="doc-kpi-label">ITBIS Cobrado en Ventas</div>
              <div className="doc-kpi-value mono" style={{ color: 'var(--brand)' }}>{money(d.itbis_charged)}</div>
              <div className="doc-kpi-sub muted">Base imponible: <span className="mono">{money(d.sales_base)}</span></div>
            </div>
            <div className="card doc-kpi-card" style={{ borderLeftColor: 'var(--kpi-cyan)' }}>
              <div className="doc-kpi-label">ITBIS Pagado en Compras</div>
              <div className="doc-kpi-value mono">{money(d.itbis_paid)}</div>
              <div className="doc-kpi-sub muted">Base: <span className="mono">{money(d.purchases_base)}</span> · Retenido: <span className="mono">{money(d.itbis_withheld)}</span></div>
            </div>
            <div className="card doc-kpi-card" style={{ borderLeftColor: d.itbis_payable >= 0 ? 'var(--kpi-red)' : 'var(--kpi-green)' }}>
              <div className="doc-kpi-label">{d.itbis_payable >= 0 ? 'ITBIS Neto a Pagar' : 'Saldo a Favor'}</div>
              <div className="doc-kpi-value mono" style={{ color: d.itbis_payable >= 0 ? 'var(--kpi-red)' : 'var(--kpi-green)' }}>
                {money(Math.abs(d.itbis_payable))}
              </div>
              <div className="doc-kpi-sub muted">Estimado preliminar para formulario IT-1</div>
            </div>
          </div>

          <div className="card card-pad" style={{ marginTop: 20 }}>
            <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', marginBottom: 12 }}>
              <div style={{ fontSize: 13.5, fontWeight: 650, color: 'var(--ink)' }}>
                Comparativo Tributario de ITBIS del Período
              </div>
              <span className="muted small">Base para formulario IT-1</span>
            </div>
            <div style={{ height: 210, width: '100%' }}>
              <ResponsiveContainer>
                <BarChart
                  data={[
                    { concepto: 'ITBIS Cobrado (Ventas)', monto: d.itbis_charged, fill: 'var(--brand)' },
                    { concepto: 'ITBIS Pagado (Compras)', monto: d.itbis_paid, fill: 'var(--kpi-cyan)' },
                    { concepto: d.itbis_payable >= 0 ? 'ITBIS a Pagar' : 'Saldo a Favor', monto: Math.abs(d.itbis_payable), fill: d.itbis_payable >= 0 ? 'var(--kpi-red)' : 'var(--kpi-green)' },
                  ]}
                  margin={{ top: 10, right: 10, left: 0, bottom: 5 }}
                >
                  <CartesianGrid strokeDasharray="3 3" vertical={false} stroke="var(--line)" />
                  <XAxis dataKey="concepto" tickLine={false} axisLine={false} fontSize={12} stroke="var(--muted)" />
                  <YAxis
                    tickLine={false}
                    axisLine={false}
                    fontSize={12}
                    stroke="var(--muted)"
                    tickFormatter={(v) => (v >= 1000 ? `${round2(v / 1000)}k` : v)}
                    width={46}
                  />
                  <Tooltip
                    contentStyle={{
                      background: 'var(--card)',
                      border: '1px solid var(--line)',
                      borderRadius: 'var(--radius-md)',
                      boxShadow: 'var(--shadow-lg)',
                      fontSize: 12.5,
                      fontWeight: 600,
                    }}
                    formatter={(val: number) => [money(val), 'Monto']}
                  />
                  <Bar dataKey="monto" radius={[4, 4, 0, 0]} maxBarSize={52}>
                    <Cell fill="var(--brand)" />
                    <Cell fill="var(--kpi-cyan)" />
                    <Cell fill={d.itbis_payable >= 0 ? 'var(--kpi-red)' : 'var(--kpi-green)'} />
                  </Bar>
                </BarChart>
              </ResponsiveContainer>
            </div>
          </div>
        </>
      )}
    </>
  );
}
