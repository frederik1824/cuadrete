import type { ComponentType } from 'react';
import type { CustomReportEntry, ReportDef } from './types';
import { docTypeLabel } from './labels';
import { Transactions } from './Transactions';
import { AnnualReport } from './AnnualReport';

// Reportes de la familia "admin". Agrega aquí las definiciones de tabla y, si algún reporte necesita
// pantalla propia, su componente y su entrada de catálogo.
export const adminReports: Record<string, ReportDef> = {
  'ingresos-y-compras': {
    title: 'Ingresos y compras', group: 'Administrativos',
    desc: 'Comparativo mensual de ventas netas y compras sin impuestos.',
    endpoint: 'income-vs-purchases', dates: true,
    columns: [
      { key: 'period', label: 'Mes' },
      { key: 'sales', label: 'Ventas netas', money: true, total: true },
      { key: 'purchases', label: 'Compras', money: true, total: true },
      { key: 'difference', label: 'Diferencia', money: true, total: true },
    ],
  },
  compras: {
    title: 'Compras', group: 'Administrativos',
    desc: 'Documentos de compra y gastos del período.',
    endpoint: 'purchases-general', dates: true,
    columns: [
      { key: 'date', label: 'Fecha', date: true }, { key: 'type', label: 'Tipo', render: (r) => docTypeLabel(r.type) },
      { key: 'number', label: 'Número' }, { key: 'ncf', label: 'NCF' },
      { key: 'contact_name', label: 'Proveedor' }, { key: 'contact_identification', label: 'Identificación' },
      { key: 'subtotal', label: 'Subtotal', money: true, total: true },
      { key: 'tax', label: 'Impuestos', money: true, total: true },
      { key: 'total', label: 'Total', money: true, total: true },
      { key: 'paid', label: 'Pagado', money: true, total: true },
      { key: 'balance', label: 'Saldo', money: true, total: true },
    ],
    link: (row) => `/gastos/${row.type === 'minor_expense' ? 'gastos-menores' : row.type === 'debit_note' ? 'notas-debito' : 'facturas'}/${row.id}`,
  },
};
export const adminCustomComponents: Record<string, ComponentType> = {
  transacciones: Transactions,
  'reporte-anual': AnnualReport,
};
export const adminCustomEntries: CustomReportEntry[] = [
  { group: 'Administrativos', key: 'transacciones', title: 'Transacciones', desc: 'Movimientos de ventas, compras y pagos del período.' },
  { group: 'Administrativos', key: 'reporte-anual', title: 'Reporte anual', desc: 'Resumen mensual de ventas, compras, ITBIS y pagos.' },
];
