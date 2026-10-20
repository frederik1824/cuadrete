import { lazy, Suspense, useState } from 'react';

const ChartView = lazy(() => import('./recharts-view'));
const columnLabels: Record<string, string> = {
  period: 'Período', registrations: 'Registros', activations: 'Activaciones',
  active: 'Empresas activas', operations: 'Operaciones significativas',
  module: 'Módulo', companies: 'Empresas usuarias', active_companies: 'Empresas activas', rate: 'Porcentaje',
};

function formatCell(column: string, value: unknown) {
  if (column !== 'period' || typeof value !== 'string' || !/^\d{4}-\d{2}-\d{2}$/.test(value)) {
    return String(value ?? '—');
  }
  return new Date(`${value}T12:00:00`).toLocaleDateString('es-DO');
}

export default function ChartFigure({
  title,
  summary,
  rows,
  kind,
}: {
  title: string;
  summary: string;
  rows: Record<string, unknown>[];
  kind: 'companies' | 'operations' | 'module';
}) {
  const [tableVisible, setTableVisible] = useState(false);
  const columns = rows.length ? Object.keys(rows[0]) : [];
  return (
    <figure className="card ai-figure">
      <figcaption><h2>{title}</h2><p>{summary}</p></figcaption>
      <button className="btn" onClick={() => setTableVisible((visible) => !visible)} aria-expanded={tableVisible}>
        Ver como tabla
      </button>
      {tableVisible ? (
        <div className="ai-scroll">
          <table className="table">
            <thead><tr>{columns.map((column) => <th key={column}>{columnLabels[column] || column}</th>)}</tr></thead>
            <tbody>{rows.map((row, index) => (
              <tr key={index}>{columns.map((column) => (
                <td key={column}>{formatCell(column, row[column])}</td>
              ))}</tr>
            ))}</tbody>
          </table>
        </div>
      ) : rows.length ? (
        <div className="ai-chart">
          <Suspense fallback={<div aria-label="Cargando gráfico">Cargando gráfico…</div>}>
            <ChartView rows={rows} kind={kind} />
          </Suspense>
        </div>
      ) : <p>Aún no hay datos suficientes para el rango seleccionado.</p>}
    </figure>
  );
}
