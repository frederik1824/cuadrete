import { useState } from 'react';
import { funnelStageLabels, plural, type FunnelStage } from '../../lib/analytics';

export default function FunnelChart({ stages }: { stages: FunnelStage[] }) {
  const [tableVisible, setTableVisible] = useState(false);
  return (
    <figure className="card ai-figure">
      <figcaption><h2>Embudo de adopción</h2><p>Empresas que alcanzan cada etapa; tasas por paso y acumuladas.</p></figcaption>
      <button className="btn" onClick={() => setTableVisible((visible) => !visible)} aria-expanded={tableVisible}>Ver como tabla</button>
      {tableVisible ? (
        <div className="ai-scroll"><table className="table">
          <thead><tr><th>Etapa</th><th>Empresas</th><th>Tasa por etapa</th><th>Tasa acumulada</th></tr></thead>
          <tbody>{stages.map((stage) => <tr key={stage.name}>
            <th scope="row">{funnelStageLabels[stage.name] || stage.name}</th><td>{stage.count}</td>
            <td>{stage.step_rate}%</td><td>{stage.overall_rate}%</td>
          </tr>)}</tbody>
        </table></div>
      ) : <ol className="ai-funnel">{stages.map((stage) => (
        <li key={stage.name}>
          <strong>{funnelStageLabels[stage.name] || stage.name}</strong>
          <span>{plural(stage.count, 'empresa', 'empresas')} · {stage.step_rate}% paso · {stage.overall_rate}% acumulado</span>
        </li>
      ))}</ol>}
    </figure>
  );
}
