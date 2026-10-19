import type { ComponentType } from 'react';
import type { CustomReportEntry, ReportDef } from './types';
import { CashFlow } from './CashFlow';
import { ThirdPartyLedger } from './ThirdPartyLedger';

// Reportes de la familia "ledger". Agrega aquí las definiciones de tabla y, si algún reporte necesita
// pantalla propia, su componente y su entrada de catálogo.
export const ledgerReports: Record<string, ReportDef> = {
  'movimientos-por-tercero': {
    title: 'Movimientos por tercero', group: 'Contables', desc: 'Débitos y créditos agrupados por tercero.',
    endpoint: 'movements-by-third-party', dates: true,
    columns: [
      { key: 'name', label: 'Tercero' }, { key: 'identification', label: 'Identificación' },
      { key: 'debit', label: 'Débito', money: true, total: true },
      { key: 'credit', label: 'Crédito', money: true, total: true },
      { key: 'balance', label: 'Saldo', money: true, total: true },
    ],
    link: (row) => `/reportes/auxiliar-por-tercero?contact_id=${row.contact_id}`,
  },
  'balanza-por-tercero': {
    title: 'Balanza por tercero', group: 'Contables', desc: 'Saldos y movimientos por tercero y cuenta.',
    endpoint: 'trial-balance-by-third-party', dates: true,
    columns: [
      { key: 'name', label: 'Tercero' }, { key: 'account_code', label: 'Código' }, { key: 'account_name', label: 'Cuenta' },
      { key: 'opening', label: 'Saldo inicial', money: true, total: true },
      { key: 'debit', label: 'Débito', money: true, total: true }, { key: 'credit', label: 'Crédito', money: true, total: true },
      { key: 'closing', label: 'Saldo final', money: true, total: true },
    ],
  },
};
export const ledgerCustomComponents: Record<string, ComponentType> = {
  'flujo-de-caja': CashFlow,
  'auxiliar-por-tercero': ThirdPartyLedger,
};
export const ledgerCustomEntries: CustomReportEntry[] = [
  { group: 'Financieros', key: 'flujo-de-caja', title: 'Flujo de caja', desc: 'Entradas, salidas y saldos mensuales de caja y bancos.' },
  { group: 'Contables', key: 'auxiliar-por-tercero', title: 'Auxiliar por tercero', desc: 'Libro diario y saldo corrido de un cliente o proveedor.' },
];
