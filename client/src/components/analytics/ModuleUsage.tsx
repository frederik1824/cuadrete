import { useState } from 'react';
import { plural, type ModuleUsage as ModuleRow } from '../../lib/analytics';

export default function ModuleUsage({ rows }: { rows: ModuleRow[] }) {
  const [tableVisible, setTableVisible] = useState(false);
  const maxRate = Math.max(1, ...rows.map((row) => row.rate));
  return (
    <figure className="card ai-figure">
      <figcaption><h2>Uso por módulo</h2><p>Porcentaje de empresas activas que usaron cada módulo en el período.</p></figcaption>
      <button className="btn" onClick={() => setTableVisible((visible) => !visible)} aria-expanded={tableVisible}>Ver como tabla</button>
      {tableVisible ? <div className="ai-scroll"><table className="table">
        <thead><tr><th>Módulo</th><th>Empresas usuarias</th><th>Porcentaje de empresas activas</th></tr></thead>
        <tbody>{rows.map((row) => <tr key={row.module}><th scope="row">{row.module}</th>
          <td>{row.companies}</td><td>{row.rate}%</td></tr>)}</tbody>
      </table></div> : rows.map((row) => (
        <div className="ai-distribution" key={row.module}>
          <span>{row.module}</span>
          <span className="ai-track" aria-label={`${row.rate}% de empresas activas`}>
            <i style={{ width: `${row.rate * 100 / maxRate}%` }} />
          </span>
          <strong>{row.rate}% · {plural(row.companies, 'empresa', 'empresas')}</strong>
        </div>
      ))}
    </figure>
  );
}
