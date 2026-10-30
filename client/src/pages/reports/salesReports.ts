import type { ComponentType } from 'react';
import type { CustomReportEntry, ReportDef } from './types';
import { docTypeLabel } from './labels';
import { CustomerStatement } from './CustomerStatement';
import { CommissionsReport } from './CommissionsReport';

// Reportes de la familia "sales". Agrega aquí las definiciones de tabla y, si algún reporte necesita
// pantalla propia, su componente y su entrada de catálogo.
export const salesReports: Record<string, ReportDef> = {
  'ventas-generales': {
    title: 'Ventas generales', desc: 'Documentos de venta y saldos del período.', group: 'Ventas',
    endpoint: 'sales-general', dates: true,
    columns: [
      { key: 'date', label: 'Fecha', date: true }, { key: 'type', label: 'Tipo', render: (r) => docTypeLabel(r.type) },
      { key: 'number', label: 'Número' }, { key: 'contact_name', label: 'Cliente' },
      { key: 'contact_identification', label: 'Identificación' },
      { key: 'seller', label: 'Vendedor', render: (row) => row.seller || 'Sin vendedor' },
      { key: 'subtotal', label: 'Subtotal', money: true, total: true },
      { key: 'tax', label: 'Impuestos', money: true, total: true },
      { key: 'total', label: 'Total', money: true, total: true },
      { key: 'paid', label: 'Cobrado', money: true, total: true },
      { key: 'balance', label: 'Saldo', money: true, total: true },
    ],
    link: (row) => {
      const path = row.type === 'credit_note' ? 'notas-credito'
        : row.type === 'sales_debit_note' ? 'notas-debito' : 'facturas';
      return `/ingresos/${path}/${row.id}`;
    },
  },
  'ventas-por-vendedor': {
    title: 'Ventas por vendedor', desc: 'Ventas netas, cobros y ticket promedio por vendedor.',
    group: 'Ventas', endpoint: 'sales-by-seller', dates: true,
    columns: [
      { key: 'seller', label: 'Vendedor' }, { key: 'docs', label: 'Facturas', num: true, total: true },
      { key: 'subtotal', label: 'Subtotal', money: true, total: true },
      { key: 'tax', label: 'Impuestos', money: true, total: true },
      { key: 'total', label: 'Total', money: true, total: true },
      { key: 'collected', label: 'Cobrado', money: true, total: true },
      { key: 'average_ticket', label: 'Ticket promedio', money: true },
    ],
  },
  'ventas-por-almacen': {
    title: 'Ventas por almacén', desc: 'Cantidades y ventas netas agrupadas por almacén.',
    group: 'Ventas', endpoint: 'sales-by-warehouse', dates: true,
    columns: [
      { key: 'warehouse', label: 'Almacén' }, { key: 'docs', label: 'Facturas', num: true, total: true },
      { key: 'units', label: 'Unidades', num: true, total: true },
      { key: 'subtotal', label: 'Subtotal', money: true, total: true },
      { key: 'tax', label: 'Impuestos', money: true, total: true },
      { key: 'total', label: 'Total', money: true, total: true },
    ],
  },
};

export const salesCustomComponents: Record<string, ComponentType> = {
  'estado-de-cuenta-cliente': CustomerStatement,
  'comisiones': CommissionsReport,
  'liquidacion-comisiones': CommissionsReport,
};
export const salesCustomEntries: CustomReportEntry[] = [
  {
    group: 'Ventas', key: 'estado-de-cuenta-cliente',
    title: 'Estado de cuenta por cliente', desc: 'Cargos, abonos y saldo corrido de un cliente.',
  },
  {
    group: 'Ventas', key: 'comisiones',
    title: 'Liquidación de comisiones por vendedor', desc: 'Cálculo y cuadre de comisiones sobre ventas cobradas o facturadas.',
  },
];
