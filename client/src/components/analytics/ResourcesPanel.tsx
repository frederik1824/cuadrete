import { useState } from 'react';
import { Link } from 'react-router-dom';
import { api } from '../../lib/api';
import { activityStateLabels, plural } from '../../lib/analytics';
import { formatBytes, type ResourceSummary, type TopCompany } from '../../lib/resources';
import { ErrorBox, Loading, useFetch } from '../ui';
import KpiCard from './KpiCard';

function ByStateBars({ rows }: { rows: ResourceSummary['by_state'] }) {
  const max = Math.max(1, ...rows.map((row) => row.bytes));
  return <section className="card ai-card ai-health-section">
    <h2>Almacenamiento estimado por estado de actividad</h2>
    <p className="ai-fu-hint">
      Sirve para decidir con datos qué hacer con cuentas inactivas. No se borra nada automáticamente.
    </p>
    {rows.map((row) => <div className="ai-distribution" key={row.state}>
      <span>{activityStateLabels[row.state] || row.state}</span>
      <span className="ai-track" aria-label={formatBytes(row.bytes)}>
        <i style={{ width: `${row.bytes * 100 / max}%` }} />
      </span>
      <strong>{formatBytes(row.bytes)} · {plural(row.companies, 'empresa', 'empresas')}</strong>
    </div>)}
  </section>;
}

function TopTable({ rows }: { rows: TopCompany[] }) {
  if (!rows.length) return <p className="ai-fu-empty">No hay mediciones para este filtro.</p>;
  return <div className="ai-scroll"><table className="table">
    <thead><tr><th>Empresa</th><th>Estado</th><th>Plan</th><th>Filas</th><th>Documentos</th>
      <th>Adjuntos</th><th>Uso estimado</th><th>Operaciones 30 d</th></tr></thead>
    <tbody>{rows.map((row) => <tr key={row.company_id}>
      <td><Link to={`/plataforma/inteligencia/empresas/${row.company_id}`}>{row.name}</Link></td>
      <td>{activityStateLabels[row.state] || row.state}</td><td>{row.plan}</td>
      <td>{row.rows_total.toLocaleString('es-DO')}</td><td>{row.docs_total.toLocaleString('es-DO')}</td>
      <td>{formatBytes(row.attachments_bytes)}</td><td>{formatBytes(row.db_bytes_estimated)}</td>
      <td>{row.ops_30d.toLocaleString('es-DO')}</td>
    </tr>)}</tbody>
  </table></div>;
}

export default function ResourcesPanel() {
  const summary = useFetch<ResourceSummary>('/platform/analytics/resources/summary');
  const [by, setBy] = useState('bytes');
  const [state, setState] = useState('');
  const top = useFetch<{ companies: TopCompany[] }>(`/platform/analytics/resources/top?by=${by}&state=${state}`);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState('');

  async function measure() {
    setBusy(true);
    setError('');
    try {
      await api.post('/platform/analytics/resources/collect');
      summary.reload();
      top.reload();
    } catch (failure: any) {
      setError(failure.message || 'No se pudo medir.');
    } finally {
      setBusy(false);
    }
  }

  if (summary.loading && !summary.data) return <Loading />;
  if (summary.error || !summary.data) return <ErrorBox error={summary.error || 'No se pudo cargar el monitoreo.'} />;
  const data = summary.data;
  const totals = data.totals;
  return <>
    <section className="card ai-card ai-health-section">
      <h2>Recursos</h2>
      <p className="ai-fu-hint">
        {data.estimate_note} Las filas, documentos y adjuntos son conteos reales.
        {data.day ? ` Última medición: ${new Date(`${data.day}T12:00:00`).toLocaleDateString('es-DO')}.` : ''}
      </p>
      <button className="btn" type="button" disabled={busy} onClick={measure}>Medir ahora</button>
      {error && <p className="ai-fu-error" role="alert">{error}</p>}
    </section>
    {!totals ? <p className="ai-fu-empty">
      Todavía no hay mediciones. Pulsa «Medir ahora» para generar la primera.
    </p> : <>
      <div className="grid ai-kpis">
        <KpiCard title="Base de datos" value={formatBytes(data.database.file_bytes)}
          definition="Tamaño real del archivo de la base de datos." />
        <KpiCard title="Empresas medidas" value={totals.companies}
          definition="Empresas de clientes incluidas en la última medición." />
        <KpiCard title="Filas con empresa" value={totals.rows.toLocaleString('es-DO')}
          definition="Registros de negocio que pertenecen a una empresa." />
        <KpiCard title="Adjuntos" value={formatBytes(totals.attachments_bytes)}
          definition="Imágenes de productos y logotipos guardados." />
        <KpiCard title="Cambio en 30 días"
          value={data.growth ? `${data.growth.change_pct > 0 ? '+' : ''}${data.growth.change_pct}%` : '—'}
          definition={data.growth ? 'Variación del uso estimado total.' : 'Aún no hay 30 días de mediciones.'} />
      </div>
      <ByStateBars rows={data.by_state} />
      <section className="card ai-card ai-health-section">
        <h2>Empresas con más uso</h2>
        <div className="ai-fu-row">
          <select className="input" aria-label="Ordenar por" value={by} onChange={(event) => setBy(event.target.value)}>
            <option value="bytes">Uso estimado</option><option value="rows">Filas</option>
            <option value="attachments">Adjuntos</option><option value="ops">Operaciones</option>
          </select>
          <select className="input" aria-label="Estado" value={state}
            onChange={(event) => setState(event.target.value)}>
            <option value="">Todos los estados</option>
            {Object.entries(activityStateLabels).map(([key, label]) => <option key={key} value={key}>{label}</option>)}
          </select>
        </div>
        {top.data ? <TopTable rows={top.data.companies} /> : <Loading />}
      </section>
    </>}
  </>;
}
