import { type TimePoint, plural } from '../../lib/analytics';
import ChartFigure from './ChartFigure';

export default function TimeSeriesChart({ rows }: { rows: TimePoint[] }) {
  const companyRows = rows.map((row) => ({
    period: row.period,
    registrations: row.registrations,
    activations: row.activations,
    active: row.active,
  }));
  const operationRows = rows.map((row) => ({ period: row.period, operations: row.operations }));
  return <>
    <ChartFigure
      title="Empresas por período"
      summary="Registros, activaciones y empresas activas; el eje muestra empresas."
      rows={companyRows}
      kind="companies"
    />
    <ChartFigure
      title="Operaciones significativas"
      summary="Conteo de operaciones significativas. Usa una escala independiente de empresas."
      rows={operationRows}
      kind="operations"
    />
    <p className="small muted">Cada punto representa un período; {plural(rows.length, 'período', 'períodos')} seleccionado.</p>
  </>;
}
