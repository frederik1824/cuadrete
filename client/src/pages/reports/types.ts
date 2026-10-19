import type { ReactNode } from 'react';

/** Columna de un reporte de tabla. */
export type Col = {
  key: string;
  label: string;
  money?: boolean;
  num?: boolean;
  date?: boolean;
  total?: boolean;
  render?: (r: any) => ReactNode;
};

/** Definición declarativa de un reporte de tabla (lo dibuja TableReport en Reports.tsx). */
export type ReportDef = {
  title: string;
  desc: string;
  group: string;
  endpoint: string;
  dates?: boolean;
  columns: Col[];
  link?: (r: any) => string | null;
  dgii?: '606' | '607' | '608';
  warehouseFilter?: boolean;
};

/** Entrada del catálogo de reportes a medida (con su propio componente). */
export type CustomReportEntry = {
  group: string;
  key: string;
  title: string;
  desc: string;
};
