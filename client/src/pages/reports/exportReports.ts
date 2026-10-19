import type { ComponentType } from 'react';
import type { CustomReportEntry, ReportDef } from './types';
import { ExportInvoices } from './ExportInvoices';
import { AccountantReport } from './AccountantReport';

// Reportes de la familia "export". Agrega aquí las definiciones de tabla y, si algún reporte necesita
// pantalla propia, su componente y su entrada de catálogo.
export const exportReports: Record<string, ReportDef> = {};
export const exportCustomComponents: Record<string, ComponentType> = {
  'exportar-facturas': ExportInvoices,
  'informe-contador': AccountantReport,
};
export const exportCustomEntries: CustomReportEntry[] = [
  { group: 'Para trabajar', key: 'exportar-facturas', title: 'Exportar facturas', desc: 'Descarga facturas en CSV para hojas de cálculo.' },
  { group: 'Para trabajar', key: 'informe-contador', title: 'Informe para el contador', desc: 'Resumen de cierre y archivos del período.' },
];
