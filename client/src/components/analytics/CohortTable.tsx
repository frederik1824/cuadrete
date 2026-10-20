import { plural, type Cohort } from '../../lib/analytics';

export default function CohortTable({ rows }: { rows: Cohort[] }) {
  if (!rows.length) {
    return <div className="card card-pad ai-empty">
      <h2>Retención por cohorte mensual</h2>
      <p>Aún no hay suficientes empresas para formar cohortes.</p>
    </div>;
  }
  return (
    <figure className="card ai-figure ai-scroll">
      <figcaption>
        <h2>Retención por cohorte mensual</h2>
        <p>El valor siempre es visible; el sombreado aporta una segunda referencia visual.</p>
      </figcaption>
      <table className="table ai-cohorts">
        <thead><tr><th>Cohorte</th><th>Empresas</th>{Array.from({ length: 6 }, (_, month) => <th key={month}>Mes {month}</th>)}</tr></thead>
        <tbody>{rows.map((cohort) => <tr key={cohort.cohort}>
          <th scope="row">{cohort.cohort}</th><td>{plural(cohort.size, 'empresa', 'empresas')}</td>
          {cohort.months.map((month) => <td
            key={month.month}
            style={{ backgroundColor: month.active
              ? `color-mix(in srgb, var(--cq-turquoise-600) ${month.rate}%, var(--surface))`
              : undefined }}
            aria-label={month.active ? `${month.rate}% activas; cohorte de ${cohort.size}` : 'Período sin datos completos'}
          >{month.active ? `${month.rate}%` : '—'}</td>)}
        </tr>)}</tbody>
      </table>
    </figure>
  );
}
