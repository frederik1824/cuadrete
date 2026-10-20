import { useState } from 'react';
import { plural } from '../../lib/analytics';

export default function DistributionBars({ title, rows }: { title: string; rows: { label: string; count: number }[] }) {
  const [tableVisible, setTableVisible] = useState(false);
  const max = Math.max(1, ...rows.map((row) => row.count));
  return (
    <figure className="card ai-figure">
      <figcaption><h2>{title}</h2><p>Empresas por categoría para los filtros seleccionados.</p></figcaption>
      <button className="btn" onClick={() => setTableVisible((visible) => !visible)} aria-expanded={tableVisible}>Ver como tabla</button>
      {tableVisible ? <table className="table">
        <thead><tr><th>Categoría</th><th>Empresas</th></tr></thead>
        <tbody>{rows.map((row) => <tr key={row.label}><th scope="row">{row.label}</th><td>{row.count}</td></tr>)}</tbody>
      </table> : rows.map((row) => (
        <div className="ai-distribution" key={row.label}>
          <span>{row.label}</span>
          <span className="ai-track" aria-label={plural(row.count, 'empresa', 'empresas')}>
            <i style={{ width: `${row.count * 100 / max}%` }} />
          </span>
          <strong>{plural(row.count, 'empresa', 'empresas')}</strong>
        </div>
      ))}
    </figure>
  );
}
