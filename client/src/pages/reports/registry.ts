import type { ComponentType } from 'react';
import type { CustomReportEntry, ReportDef } from './types';
import { salesReports, salesCustomEntries, salesCustomComponents } from './salesReports';
import { adminReports, adminCustomEntries, adminCustomComponents } from './adminReports';
import { ledgerReports, ledgerCustomEntries, ledgerCustomComponents } from './ledgerReports';
import { exportReports, exportCustomEntries, exportCustomComponents } from './exportReports';

/**
 * Registro de reportes nuevos. Cada familia vive en su propio archivo para poder trabajarse
 * por separado. Reports.tsx solo lee este registro.
 *  - extraReports: reportes de tabla (clave de ruta -> definición), los dibuja TableReport.
 *  - customComponents: reportes con pantalla propia (clave de ruta -> componente).
 *  - customEntries: cómo aparecen en el catálogo los reportes con pantalla propia.
 */
export const extraReports: Record<string, ReportDef> = {
  ...salesReports,
  ...adminReports,
  ...ledgerReports,
  ...exportReports,
};

export const customComponents: Record<string, ComponentType> = {
  ...salesCustomComponents,
  ...adminCustomComponents,
  ...ledgerCustomComponents,
  ...exportCustomComponents,
};

export const customEntries: CustomReportEntry[] = [
  ...salesCustomEntries,
  ...adminCustomEntries,
  ...ledgerCustomEntries,
  ...exportCustomEntries,
];
