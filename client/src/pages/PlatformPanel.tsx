import { FormEvent, useEffect, useRef, useState } from 'react';
import { CheckCircle2, Database, FileText, UploadCloud, X } from 'lucide-react';
import { Link, useParams } from 'react-router-dom';
import { Bar, BarChart, CartesianGrid, ResponsiveContainer, Tooltip, XAxis, YAxis } from 'recharts';
import { DataColumn, DataTable } from '../components/DataTable';
import BackupsPage from './Backups';
import { api, getToken } from '../lib/api';

type Plan = {
  id: number;
  code: string;
  name: string;
  max_invoices: number | null;
  max_amount: number | null;
  max_users: number | null;
  price_usd: number | null;
  sort_order: number;
  active: number;
};

type Company = {
  id: number;
  name: string;
  rnc: string | null;
  email: string | null;
  plan_name: string;
  status: string;
  usage: { invoices: number; amount: number };
  last_activity: string | null;
  created_at: string;
  email_verified: boolean;
  user_count: number;
};

const statusLabels: Record<string, string> = {
  active: 'Activa',
  warning: 'Por vencer',
  exceeded: 'Excedida',
  readonly: 'Solo lectura',
  suspended: 'Suspendida',
  canceled: 'Cancelada',
};

const date = (value?: string | null) => {
  if (!value) return '—';
  const match = String(value).match(/^(\d{4})-(\d{2})-(\d{2})/);
  return match ? `${match[3]}/${match[2]}/${match[1]}` : new Date(value).toLocaleDateString('es-DO');
};

const money = (value?: number | null, currency = 'USD') => {
  if (value == null) return 'A convenir';
  if (currency === 'DOP') {
    return `RD$ ${new Intl.NumberFormat('es-DO', { minimumFractionDigits: 2, maximumFractionDigits: 2 }).format(value)}`;
  }
  return new Intl.NumberFormat('es-DO', { style: 'currency', currency: 'USD' }).format(value);
};

function ErrorMessage({ value }: { value: string }) {
  return value ? <div className="alert error" role="alert">{value}</div> : null;
}

function PlatformNav() {
  return (
    <nav className="row platform-nav" aria-label="Administración de plataforma">
      <Link className="btn" to="/plataforma/clientes">Clientes</Link>
      <Link className="btn" to="/plataforma/pagos">Pagos</Link>
      <Link className="btn" to="/plataforma/cobros">Cobros</Link>
      <Link className="btn" to="/plataforma/planes">Planes</Link>
    </nav>
  );
}

type RegistryStatus = {
  odoo?: { enabled: boolean; breaker_open: boolean; last_ok_at: string | null; last_error_at: string | null; failures: number };
  available: boolean; rows: number; source_name: string | null; imported_at: string | null;
  skipped: Record<string, number>;
  job: { state: 'running' | 'ok' | 'error'; rows_done: number; message: string } | null;
};
function RncRegistryCard() {
  const [status, setStatus] = useState<RegistryStatus | null>(null);
  const [file, setFile] = useState<File | null>(null);
  const [uploading, setUploading] = useState(false);
  const [uploadPercent, setUploadPercent] = useState<number | null>(0);
  const [refresh, setRefresh] = useState(0);
  const [error, setError] = useState('');
  const [loadError, setLoadError] = useState('');
  const [dragging, setDragging] = useState(false);
  const input = useRef<HTMLInputElement>(null);
  const upload = useRef<XMLHttpRequest | null>(null);
  const running = uploading || status?.job?.state === 'running';

  useEffect(() => {
    let active = true;
    let timer: ReturnType<typeof setTimeout>;
    let polling = uploading || status?.job?.state === 'running';
    const load = async () => {
      try {
        const data = await api.get<RegistryStatus>('/platform/rnc-registry');
        if (!active) return;
        setStatus(data); setLoadError('');
        polling = uploading || data.job?.state === 'running';
      } catch (err: any) { if (active) setLoadError(err.message); }
      if (active && polling) timer = setTimeout(load, 2000);
    };
    void load();
    return () => { active = false; clearTimeout(timer); };
  }, [uploading, refresh]);

  useEffect(() => () => {
    if (upload.current) {
      upload.current.onload = null;
      upload.current.onerror = null;
      upload.current.upload.onprogress = null;
      upload.current.abort();
    }
  }, []);

  const chooseFile = (chosen: File | null) => {
    if (running) return;
    setError(''); setFile(null);
    if (input.current) input.current.value = '';
    if (!chosen) return;
    if (!/\.csv$/i.test(chosen.name)) { setError('Elige un archivo con extensión .csv.'); return; }
    if (chosen.size > 300 * 1024 * 1024) { setError('El archivo supera los 300 MB. Elige un CSV de hasta 300 MB.'); return; }
    setFile(chosen);
  };

  const submit = (event: FormEvent) => {
    event.preventDefault();
    if (!file || running) return;
    setUploading(true); setUploadPercent(0); setError(''); setDragging(false);
    const xhr = new XMLHttpRequest();
    upload.current = xhr;
    xhr.open('POST', '/api/platform/rnc-registry/import');
    xhr.setRequestHeader('Content-Type', 'application/octet-stream');
    xhr.setRequestHeader('Authorization', `Bearer ${getToken()}`);
    xhr.setRequestHeader('X-File-Name', encodeURIComponent(file.name));
    xhr.upload.onprogress = (event) => setUploadPercent(event.lengthComputable ? Math.round(event.loaded / event.total * 100) : null);
    const finish = () => { upload.current = null; setUploading(false); setRefresh((value) => value + 1); };
    xhr.onload = () => {
      try {
        const result = JSON.parse(xhr.responseText);
        if (xhr.status < 200 || xhr.status >= 300) throw new Error(result.error || 'No se pudo importar el padrón.');
        setStatus((current) => ({ ...(current || { available: false, rows: 0, source_name: null, imported_at: null, skipped: {} }), job: result }));
        setFile(null);
        if (input.current) input.current.value = '';
      } catch (err: any) { setError(err instanceof SyntaxError ? 'El servidor devolvió una respuesta inesperada. Consulta el estado antes de reintentar.' : err.message); }
      finish();
    };
    xhr.onerror = () => { setError('No se pudo completar la subida. Revisa tu conexión y consulta el estado antes de reintentar.'); finish(); };
    xhr.send(file);
  };

  const importedAt = status?.imported_at ? new Date(status.imported_at).getTime() : NaN;
  const age = Number.isFinite(importedAt) ? Math.max(0, Date.now() - importedAt) : null;
  const days = age === null ? null : Math.floor(age / 86400000);
  const stale = age === null || age > 35 * 86400000;
  const badge = running ? ['blue with-dot', 'Importando…'] : !status ? ['gray', 'Consultando…'] : !status.available ? ['gray', 'Sin padrón'] : stale ? ['warning', 'Conviene actualizar'] : ['green', 'Actualizado'];
  const total = status?.rows || 800000;
  const rowsDone = status?.job?.rows_done || 0;
  const omitted = Object.entries(status?.skipped || {}).filter(([key]) => !['duplicates', 'invalid_date'].includes(key)).reduce((sum, [, count]) => sum + count, 0);
  const format = (value: number) => value.toLocaleString('es-DO');

  return <section className="card card-pad stack rnc-registry-card" aria-labelledby="rnc-registry-title">
    <div className="rnc-registry-header">
      <h2 id="rnc-registry-title"><Database size={22} aria-hidden="true" />Padrón de RNC (DGII)</h2>
      <span className={`badge ${badge[0]}`}>{badge[1]}</span>
    </div>
    <p className="muted">Autocompleta la razón social al escribir un RNC en el registro, Configuración y Contactos.</p>
    {status?.odoo && <div className="small muted">{!status.odoo.enabled ? 'Odoo: apagado (sin configurar)'
      : status.odoo.breaker_open ? 'Odoo: en pausa por fallos'
      : `Odoo: activo · última consulta correcta ${status.odoo.last_ok_at ? new Date(status.odoo.last_ok_at).toLocaleString('es-DO') : 'pendiente'}`}</div>}
    {status?.available && <div className="rnc-registry-kpis">
      <div className="kpi"><span className="muted">Registros</span><strong>{format(status.rows)}</strong></div>
      <div className="kpi"><span className="muted">Archivo</span><strong className="rnc-registry-filename" title={status.source_name || undefined}>{status.source_name || '—'}</strong></div>
      <div className="kpi"><span className="muted">Última importación</span><strong>{date(status.imported_at)}</strong><span className="muted small">{days === null ? 'Fecha no disponible' : `hace ${days} días`}</span></div>
    </div>}
    <form className="stack" onSubmit={submit}>
      <label className={`rnc-registry-dropzone${dragging ? ' rnc-registry-dragging' : ''}`} aria-disabled={running}
        onDragOver={(event) => { event.preventDefault(); if (!running) setDragging(true); }}
        onDragLeave={(event) => { if (!event.currentTarget.contains(event.relatedTarget as Node | null)) setDragging(false); }}
        onDrop={(event) => { event.preventDefault(); setDragging(false); if (event.dataTransfer.files.length > 1) { if (!running) { chooseFile(null); setError('Elige un solo archivo CSV.'); } } else chooseFile(event.dataTransfer.files[0] || null); }}>
        <input ref={input} id="rnc-registry-file" className="sr-only" type="file" accept=".csv" disabled={running} aria-describedby="rnc-registry-file-hint" onChange={(event) => chooseFile(event.target.files?.[0] || null)} />
        <UploadCloud size={28} aria-hidden="true" />
        <span>Arrastra aquí el CSV del padrón o haz clic para elegirlo</span>
        <span id="rnc-registry-file-hint" className="muted small">Solo .csv · hasta 300 MB</span>
      </label>
      {file && <div className="rnc-registry-selected">
        <FileText size={20} aria-hidden="true" />
        <div><strong className="rnc-registry-filename" title={file.name}>{file.name}</strong><span className="muted small">{(file.size / 1024 / 1024).toLocaleString('es-DO', { minimumFractionDigits: 2, maximumFractionDigits: 2 })} MB</span></div>
        <button type="button" className="btn" disabled={running} onClick={() => chooseFile(null)}><X size={16} aria-hidden="true" />Quitar</button>
      </div>}
      <div className="rnc-registry-actions"><button className="btn primary" disabled={!file || running || !status}>Importar padrón</button></div>
    </form>
    <div className="rnc-registry-progress" aria-live="polite" aria-atomic="true">
      {running && <><p>{uploading ? `Subiendo…${uploadPercent === null ? '' : ` ${uploadPercent} %`}` : `Importando… ${format(rowsDone)} de ~${format(total)} registros`}</p>
        <progress aria-label={uploading ? 'Progreso de subida' : 'Progreso de importación'} max={uploading ? 100 : total} value={uploading ? uploadPercent ?? undefined : Math.min(rowsDone, total)} /></>}
    </div>
    <ErrorMessage value={error || loadError || (!running && status?.job?.state === 'error' ? status.job.message : '')} />
    {!running && !error && status?.job?.state === 'ok' && <div className="alert success" role="status">
      <div className="rnc-registry-result"><CheckCircle2 size={20} aria-hidden="true" /><strong>Importación completada · {format(rowsDone)} registros</strong></div>
      <p className="muted small">{format(omitted)} identificaciones inválidas omitidas · {format(status.skipped.invalid_date || 0)} fechas inválidas guardadas sin fecha · {format(status.skipped.duplicates || 0)} duplicadas</p>
    </div>}
    <details className="rnc-registry-help"><summary>¿Cómo obtener el archivo?</summary><ol>
      <li>En la web de la DGII, Consulta RNC → descargar el padrón.</li><li>Descomprimir el .zip.</li><li>Subir el .csv aquí.</li>
    </ol><p className="muted small">Recomendado una vez al mes</p></details>
  </section>;
}

export function PlatformOverview() {
  const [data, setData] = useState<any>(null);
  const [pendingDeletion, setPendingDeletion] = useState<any[]>([]);
  const [purgeConfirm, setPurgeConfirm] = useState<Record<number, string>>({});
  const [purgeError, setPurgeError] = useState('');
  const [error, setError] = useState('');
  const [health, setHealth] = useState<any>(null);
  const [mailTest, setMailTest] = useState('');

  useEffect(() => {
    api.get('/platform/health').then(setHealth).catch(() => {});
    api.get('/platform/overview').then(setData).catch((err) => setError(err.message));
    api.get('/platform/pending-deletion').then((result: any) => setPendingDeletion(result.companies || [])).catch((err) => setError(err.message));
  }, []);

  if (error) return <section className="card card-pad"><ErrorMessage value={error} /></section>;
  const kpis: [string, string | number][] = [
    ['Clientes', data?.total_companies ?? '…'],
    ['Activos últimos 30 días', data?.active_companies ?? '…'],
    ['Inactivos', data?.inactive_companies ?? '…'],
    ['Ingreso mensual esperado', data ? money(data.expected_monthly_usd) : '…'],
    ['Tickets abiertos', data?.open_tickets ?? '…'],
  ];

  return (
    <section className="platform-page">
      <RncRegistryCard />
      <div className="row between">
        <div><h1>Resumen de plataforma</h1><p className="muted">Actividad y estado de las cuentas.</p></div>
        <PlatformNav />
      </div>
      <article className="card card-pad">
        <h2>Salud operativa</h2>
        <p className="muted">Versión {health?.version || '…'} · Respaldos: {health?.backup_status || '…'} · Último respaldo: {date(health?.latest_backup_at)}</p>
        <p className="muted">Errores recientes: {health?.recent_errors?.length ?? '…'}</p>
        {mailTest && <p className="muted" role="status">{mailTest}</p>}
        <button className="btn" onClick={async () => { setMailTest(''); try { const result = await api.post('/platform/mail/test', {}); setMailTest(result.message); } catch (err: any) { setMailTest(err.message); } }}>Enviar correo de prueba</button>
      </article>
      <div className="platform-kpis">
        {kpis.map(([label, value]) => (
          <article className="kpi card card-pad" key={label}>
            <span className="muted">{label}</span><strong>{value}</strong>
          </article>
        ))}
      </div>
      <article className="card card-pad">
        <h2>Pendientes de eliminación</h2>
        <p className="muted">Eliminación manual solo después del plazo de 90 días. La acción requiere 2FA vigente y confirmación escrita.</p>
        {purgeError && <div className="alert error" role="alert">{purgeError}</div>}
        {pendingDeletion.length ? <div className="stack">{pendingDeletion.map((company) => <div className="list-row" key={company.id}>
          <div><strong>{company.name}</strong><div className="muted small">Venció: {company.deletion_due_at}</div></div>
          <div className="row"><label className="sr-only" htmlFor={`purge-${company.id}`}>Confirmación para eliminar {company.name}</label><input id={`purge-${company.id}`} className="input" value={purgeConfirm[company.id] || ''} onChange={(event) => setPurgeConfirm({ ...purgeConfirm, [company.id]: event.target.value })} placeholder={`ELIMINAR EMPRESA ${company.id}`} /><button className="btn danger" disabled={purgeConfirm[company.id] !== `ELIMINAR EMPRESA ${company.id}`} onClick={async () => { setPurgeError(''); try { await api.post(`/platform/companies/${company.id}/purge`, { confirm: purgeConfirm[company.id] }); setPendingDeletion(pendingDeletion.filter((item) => item.id !== company.id)); } catch (err: any) { setPurgeError(err.message); } }}>Purgar</button></div>
        </div>)}</div> : <p className="muted">No hay empresas vencidas para eliminar.</p>}
      </article>
      <article className="card card-pad">
        <h2>Nuevos clientes por mes</h2>
        <div className="platform-chart">
          <ResponsiveContainer width="100%" height="100%">
            <BarChart data={data?.new_by_month || []}>
              <CartesianGrid strokeDasharray="3 3" />
              <XAxis dataKey="month" /><YAxis allowDecimals={false} /><Tooltip />
              <Bar dataKey="total" name="Clientes" fill="var(--primary)" radius={[5, 5, 0, 0]} />
            </BarChart>
          </ResponsiveContainer>
        </div>
      </article>
      <div className="platform-grid">
        <article className="card card-pad">
          <h2>Por plan</h2>
          {data?.by_plan?.map((item: any) => <p className="list-row" key={item.code}>{item.name}<strong>{item.total}</strong></p>)}
        </article>
        <article className="card card-pad">
          <h2>Por estado</h2>
          {data?.by_status?.map((item: any) => (
            <p className="list-row" key={item.status}>{statusLabels[item.status] || item.status}<strong>{item.total}</strong></p>
          ))}
        </article>
      </div>
      <article className="card card-pad">
        <h2>Empresas que requieren atención</h2>
        {data?.at_risk?.length ? (
          <div className="stack">
            {data.at_risk.map((company: any) => (
              <Link className="list-row" to={`/plataforma/clientes/${company.id}`} key={company.id}>
                <strong>{company.name}</strong>
                <span>{company.plan_name} · {statusLabels[company.status]}</span>
                <span className="muted">{company.usage.invoices} facturas · {money(company.usage.amount, 'DOP')}</span>
              </Link>
            ))}
          </div>
        ) : <p className="muted">No hay empresas en riesgo.</p>}
      </article>
    </section>
  );
}

type PlatformHealthData = {
  latest_backup_at: string | null;
  backup_status: string;
  recent_errors: any[];
  version: string;
  schema_version: number;
  numbering_guards?: { created?: string[]; skipped?: ({ index: string; duplicates: number } | string)[]; existing?: string[] };
};
type PlatformMetricsData = {
  uptime_seconds: number;
  memory: { rss: number; heapUsed: number };
  wal_size_bytes: number | null;
  status_counts: Record<string, number>;
  event_loop_delay: { p50_ms: number; p99_ms: number; max_ms: number } | null;
  routes: Record<string, { count: number; p95_ms: string | null; max_ms: number }>;
  slow_queries: { at: string; duration_ms: number; helper: string; sql: string }[];
};

const bytes = (value?: number | null) => value == null ? '—' : `${(value / 1024 / 1024).toFixed(1)} MB`;
const duration = (value?: number | null) => value == null ? '—' : `${Math.floor(value / 86400)} d ${Math.floor((value % 86400) / 3600)} h`;

export function PlatformHealth() {
  const [health, setHealth] = useState<PlatformHealthData | null>(null);
  const [metrics, setMetrics] = useState<PlatformMetricsData | null>(null);
  const [healthError, setHealthError] = useState('');
  const [metricsError, setMetricsError] = useState('');
  useEffect(() => {
    api.get<PlatformHealthData>('/platform/health').then(setHealth).catch((err) => setHealthError(err.message));
    api.get<PlatformMetricsData>('/platform/metrics').then(setMetrics).catch((err) => setMetricsError(err.message));
  }, []);
  const routes = Object.entries(metrics?.routes || {}).sort((a, b) => b[1].count - a[1].count).slice(0, 10);
  const skipped = health?.numbering_guards?.skipped || [];
  return <section className="platform-page">
    <div><h1>Salud del sistema</h1><p className="muted">Estado operativo, respaldo y métricas del servidor.</p></div>
    {healthError && <ErrorMessage value={`No se pudo cargar la salud del sistema: ${healthError}`} />}
    {metricsError && <ErrorMessage value={`No se pudieron cargar las métricas: ${metricsError}`} />}
    {skipped.length > 0 && <div className="alert warn" role="alert"><strong>Índice omitido: hay números duplicados; revisa la conciliación.</strong><ul>{skipped.map((item, index) => <li key={`${typeof item === 'string' ? item : item.index}-${index}`}>{typeof item === 'string' ? item : `${item.index}: ${item.duplicates} grupos duplicados`}</li>)}</ul></div>}
    <div className="platform-kpis">
      {[
        ['Estado de respaldos', health?.backup_status === 'ok' ? 'Correcto' : health ? 'Sin respaldo' : '…'],
        ['Último respaldo', date(health?.latest_backup_at)], ['Versión', health?.version || '…'],
        ['Versión del esquema', health?.schema_version ?? '…'], ['Tiempo activo', duration(metrics?.uptime_seconds)],
        ['Memoria usada', bytes(metrics?.memory.heapUsed)], ['Memoria total', bytes(metrics?.memory.rss)],
        ['Tamaño WAL', bytes(metrics?.wal_size_bytes)], ['Errores recientes', health?.recent_errors.length ?? '…'],
      ].map(([label, value]) => <article className="kpi card card-pad" key={label}><span className="muted">{label}</span><strong>{value}</strong></article>)}
    </div>
    <div className="platform-grid">
      <article className="card card-pad"><h2>Respuestas HTTP</h2>{!metrics && !metricsError ? <p className="muted">Cargando métricas…</p> : metrics && Object.keys(metrics.status_counts).length === 0 ? <p className="muted">Aún no hay solicitudes registradas.</p> : <div className="stack">{Object.entries(metrics?.status_counts || {}).map(([status, count]) => <div className="list-row" key={status}><strong>{status}</strong><span>{count}</span></div>)}</div>}</article>
      <article className="card card-pad"><h2>Demora del event loop</h2><p className="muted">p50: {metrics?.event_loop_delay?.p50_ms?.toFixed(1) ?? '—'} ms · p99: {metrics?.event_loop_delay?.p99_ms?.toFixed(1) ?? '—'} ms · máximo: {metrics?.event_loop_delay?.max_ms?.toFixed(1) ?? '—'} ms</p></article>
    </div>
    <article className="card card-pad"><h2>Rutas con más solicitudes</h2>{!metrics && !metricsError ? <p className="muted">Cargando métricas…</p> : routes.length ? <div className="stack">{routes.map(([route, value]) => <div className="list-row" key={route}><code>{route}</code><span>{value.count} · p95 {value.p95_ms ?? '—'} ms · máx. {value.max_ms.toFixed(1)} ms</span></div>)}</div> : <p className="muted">No hay rutas registradas.</p>}</article>
    <article className="card card-pad"><h2>Consultas lentas recientes</h2>{!metrics && !metricsError ? <p className="muted">Cargando métricas…</p> : metrics?.slow_queries.length ? <div className="stack">{metrics.slow_queries.slice().reverse().map((query, index) => <div className="list-row" key={`${query.at}-${index}`}><span>{date(query.at)} · {query.helper} · {query.duration_ms.toFixed(1)} ms</span><code>{query.sql}</code></div>)}</div> : <p className="muted">No hay consultas lentas registradas.</p>}</article>
    <article className="card card-pad"><h2>Errores recientes</h2>{!health && !healthError ? <p className="muted">Cargando estado…</p> : health?.recent_errors.length ? <div className="stack">{health.recent_errors.map((error, index) => <div className="list-row" key={index}>{typeof error === 'string' ? error : JSON.stringify(error)}</div>)}</div> : <p className="muted">No hay errores recientes.</p>}</article>
  </section>;
}

export function PlatformCompanies() {
  const [data, setData] = useState<any>(null);
  const [error, setError] = useState('');
  const [query, setQuery] = useState('');
  const [plan, setPlan] = useState('');
  const [status, setStatus] = useState('');
  const [verified, setVerified] = useState('');
  const [page, setPage] = useState(1);
  const [size, setSize] = useState(25);
  const [sort, setSort] = useState('created_at');

  const load = () => {
    const params = new URLSearchParams({ page: String(page), limit: String(size) });
    if (query) params.set('q', query);
    if (plan) params.set('plan', plan);
    if (status) params.set('status', status);
    if (verified) params.set('verified', verified);
    api.get(`/platform/companies?${params}`).then(setData).catch((err) => setError(err.message));
  };
  useEffect(() => { load(); }, [query, plan, status, verified, page, size]);

  const exportCsv = async () => {
    const params = new URLSearchParams();
    if (query) params.set('q', query);
    if (plan) params.set('plan', plan);
    if (status) params.set('status', status);
    if (verified) params.set('verified', verified);
    try {
      const response = await fetch(`/api/platform/companies.csv?${params}`, {
        headers: { Authorization: `Bearer ${getToken()}` },
      });
      if (!response.ok) throw new Error('No se pudo exportar el CSV.');
      const url = URL.createObjectURL(await response.blob());
      const link = document.createElement('a');
      link.href = url;
      link.download = 'clientes-plataforma.csv';
      link.click();
      URL.revokeObjectURL(url);
    } catch (err: any) {
      setError(err.message);
    }
  };

  const columns: DataColumn<Company>[] = [
    { key: 'name', label: 'Empresa', render: (row) => <Link to={`/plataforma/clientes/${row.id}`}>{row.name}</Link> },
    { key: 'rnc', label: 'RNC' },
    { key: 'email', label: 'Correo' },
    { key: 'plan_name', label: 'Plan' },
    { key: 'status', label: 'Estado', render: (row) => <span className="badge blue">{statusLabels[row.status] || row.status}</span> },
    { key: 'usage', label: 'Consumo acumulado', render: (row) => `${row.usage.invoices} fact. · ${money(row.usage.amount, 'DOP')}` },
    { key: 'last_activity', label: 'Última actividad', render: (row) => date(row.last_activity) },
    { key: 'created_at', label: 'Registro', render: (row) => date(row.created_at) },
    { key: 'email_verified', label: 'Verificado', render: (row) => row.email_verified ? 'Sí' : 'No' },
    { key: 'user_count', label: 'Usuarios' },
  ];

  return (
    <section className="card card-pad">
      <div className="row between">
        <div><h1>Clientes</h1><p className="muted">Cuentas, suscripción y consumo acumulado.</p></div>
        <button className="btn" onClick={exportCsv}>Exportar CSV</button>
      </div>
      <ErrorMessage value={error} />
      <form className="platform-filters" onSubmit={(event) => { event.preventDefault(); setPage(1); load(); }}>
        <label>Buscar<input className="input" value={query} onChange={(event) => { setQuery(event.target.value); setPage(1); }} placeholder="Empresa, RNC o correo" /></label>
        <label>Plan
          <select className="input" value={plan} onChange={(event) => setPlan(event.target.value)}>
            <option value="">Todos</option>
            <option value="free">Gratis</option><option value="basic">Básico</option>
            <option value="pro">Profesional</option><option value="advanced">Avanzado</option>
            <option value="custom">Personalizado</option>
          </select>
        </label>
        <label>Estado
          <select className="input" value={status} onChange={(event) => setStatus(event.target.value)}>
            <option value="">Todos</option>
            {Object.entries(statusLabels).map(([value, label]) => <option key={value} value={value}>{label}</option>)}
          </select>
        </label>
        <label>Correo verificado
          <select className="input" value={verified} onChange={(event) => setVerified(event.target.value)}>
            <option value="">Todos</option><option value="true">Sí</option><option value="false">No</option>
          </select>
        </label>
        <button className="btn primary">Filtrar</button>
      </form>
      <DataTable
        rows={data?.companies || []} columns={columns} total={data?.total || 0}
        page={page} size={size} sort={sort} dir="desc" loading={!data}
        onPage={setPage} onSize={setSize} onSort={setSort}
      />
    </section>
  );
}

type CompanyModule = { key: string; label: string; enabled: boolean; updated_at: string | null; updated_by: string | null };
// Módulos contratados: independientes del plan; el servidor los vuelve a comprobar en cada ruta.
function CompanyModulesCard({ companyId }: { companyId: string }) {
  const [modules, setModules] = useState<CompanyModule[] | null>(null);
  const [error, setError] = useState('');
  const [busy, setBusy] = useState('');
  useEffect(() => {
    api.get<{ modules: CompanyModule[] }>(`/platform/companies/${companyId}/modules`).then((r) => setModules(r.modules)).catch((e) => setError(e.message));
  }, [companyId]);
  async function toggle(m: CompanyModule) {
    const enabled = !m.enabled;
    if (!confirm(`¿${enabled ? 'Activar' : 'Desactivar'} el módulo «${m.label}» para esta empresa?`)) return;
    const notes = prompt('Nota interna (opcional)', '');
    if (notes === null) return;
    setBusy(m.key); setError('');
    try {
      const r = await api.put<{ modules: CompanyModule[] }>(`/platform/companies/${companyId}/modules`, { module_key: m.key, enabled, notes: notes.trim() || null });
      setModules(r.modules);
    } catch (e: any) { setError(e.message); }
    finally { setBusy(''); }
  }
  return (
    <article className="card card-pad">
      <h2>Módulos contratados</h2>
      <p className="muted">Se activan por empresa, sin depender del plan. Apagados por defecto.</p>
      <ErrorMessage value={error} />
      {!modules ? <p>Cargando módulos…</p> : <ul className="stack" style={{ listStyle: 'none', padding: 0, margin: 0 }}>
        {modules.map((m) => (
          <li key={m.key} className="row between wrap">
            <span id={`module-${m.key}`}>
              <strong>{m.label}</strong>
              <span className="small muted" style={{ display: 'block' }}>{m.updated_at ? `${m.enabled ? 'Activado' : 'Desactivado'} ${date(m.updated_at)}${m.updated_by ? ` · ${m.updated_by}` : ''}` : 'Nunca activado'}</span>
            </span>
            <button type="button" role="switch" aria-checked={m.enabled} aria-labelledby={`module-${m.key}`} disabled={!!busy}
              className={`switch ${m.enabled ? 'on' : ''}`} onClick={() => toggle(m)} />
          </li>
        ))}
      </ul>}
    </article>
  );
}

export function PlatformCompanyDetail() {
  const { id } = useParams();
  const [data, setData] = useState<any>(null);
  const [plans, setPlans] = useState<Plan[]>([]);
  const [error, setError] = useState('');
  const [notice, setNotice] = useState('');

  const load = () => api.get(`/platform/companies/${id}`).then(setData).catch((err) => setError(err.message));
  useEffect(() => {
    load();
    api.get('/platform/plans').then(setPlans).catch(() => {});
  }, [id]);

  async function updateSubscription(body: Record<string, unknown>) {
    setError('');
    setNotice('');
    try {
      await api.put(`/platform/companies/${id}/subscription`, body);
      setNotice('Cambios guardados.');
      load();
    } catch (err: any) {
      setError(err.message);
    }
  }

  async function recordPayment(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    if (!confirm('¿Registrar este pago manual?')) return;
    const form = new FormData(event.currentTarget);
    try {
      await api.post(`/platform/companies/${id}/payments`, Object.fromEntries(form));
      setNotice('Pago registrado.');
      load();
    } catch (err: any) {
      setError(err.message);
    }
  }

  if (!data) return <section className="card card-pad"><ErrorMessage value={error} /><p>Cargando ficha…</p></section>;
  const company = data.company;
  const confirmUpdate = (message: string, body: Record<string, unknown>) => {
    if (confirm(message)) updateSubscription(body);
  };

  return (
    <section className="card card-pad">
      <Link to="/plataforma/clientes">← Clientes</Link>
      <h1>{company.name}</h1>
      <ErrorMessage value={error} />
      {notice && <div className="alert success" role="status">{notice}</div>}
      <div className="platform-grid">
        <article className="card card-pad">
          <h2>Datos de cuenta</h2>
          <p>RNC: {company.rnc || '—'}</p><p>Correo: {company.email || '—'}</p>
          <p>Registro: {date(company.created_at)}</p>
          <p>Plan: {company.plan_name} · {statusLabels[company.status] || company.status}</p>
          <p>Vigencia pagada: {date(company.paid_until)}</p>
          <label>Plan contratado
            <select className="input" id="plan-select" key={`${company.plan_id}-${plans.length}`} defaultValue={company.plan_id}>
              {plans.map((item) => <option key={item.id} value={item.id}>{item.name}</option>)}
            </select>
          </label>
          <button className="btn primary" onClick={() => confirmUpdate('¿Cambiar el plan contratado de esta empresa?', {
            plan_id: Number((document.getElementById('plan-select') as HTMLSelectElement).value),
          })}>Cambiar plan</button>
        </article>
        <article className="card card-pad">
          <h2>Consumo acumulado</h2>
          <p>Desde {date(company.cycle.start)} · sin reinicio mensual</p>
          <p>{company.usage.invoices} facturas · {money(company.usage.amount, 'DOP')}</p>
          <label>Facturas<progress className="plan-progress" max="100" value={company.percent.invoices} /></label>
          <label>Monto<progress className="plan-progress" max="100" value={company.percent.amount} /></label>
          <p>{company.max_invoices ?? 'Sin tope'} facturas · {company.max_amount == null ? 'Sin tope' : money(company.max_amount, 'DOP')}</p>
        </article>
      </div>
      <article className="card card-pad">
        <h2>Acciones de suscripción</h2>
        <div className="row platform-actions">
          <button className="btn" onClick={() => confirmUpdate('¿Suspender esta empresa?', { status: 'suspended' })}>Suspender</button>
          <button className="btn" onClick={() => confirmUpdate('¿Reactivar esta empresa?', { status: 'active' })}>Reactivar</button>
          <button className="btn" onClick={() => {
            const days = Number(prompt('Días de gracia adicionales', '7'));
            if (days > 0) updateSubscription({ status: 'active', grace_until: new Date(Date.now() + days * 86400000).toISOString() });
          }}>Extender gracia</button>
        </div>
        <label>Nota interna<textarea id="company-note" className="input" defaultValue={company.notes || ''} /></label>
        <button className="btn" onClick={() => confirmUpdate('¿Guardar esta nota interna?', {
          notes: (document.getElementById('company-note') as HTMLTextAreaElement).value,
        })}>Guardar nota</button>
      </article>
      <CompanyModulesCard companyId={String(id)} />
      <article className="card card-pad">
        <h2>Registrar pago</h2>
        <form className="platform-filters" onSubmit={recordPayment}>
          <label>Monto USD<input className="input" name="amount_usd" type="number" min="0" step="0.01" required /></label>
          <label>Fecha<input className="input" name="paid_at" type="date" required /></label>
          <label>Referencia<input className="input" name="reference" /></label>
          <label>Nota<input className="input" name="note" /></label>
          <button className="btn primary">Registrar pago</button>
        </form>
      </article>
      <article className="card card-pad">
        <h2>Usuarios</h2>
        <div className="table-wrap"><table className="table">
          <thead><tr><th>Nombre</th><th>Correo</th><th>Perfil</th><th>Activo</th><th>Último acceso</th></tr></thead>
          <tbody>{data.users.map((user: any) => (
            <tr key={user.id}><td>{user.name}</td><td>{user.email}</td><td>{user.role}</td>
              <td>{user.active ? 'Sí' : 'No'}</td><td>{date(user.last_access)}</td></tr>
          ))}</tbody>
        </table></div>
      </article>
      <div className="platform-grid">
        <article className="card card-pad">
          <h2>Historial de ciclos mensuales (anteriores)</h2>
          {data.subscription_history.map((cycle: any) => (
            <p className="list-row" key={cycle.id}>{date(cycle.start_date)} – {date(cycle.end_date)} · {cycle.invoices} facturas · {money(cycle.amount, 'DOP')}</p>
          ))}
        </article>
        <article className="card card-pad">
          <h2>Pagos</h2>
          {data.payments.map((payment: any) => (
            <p className="list-row" key={payment.id}>{date(payment.paid_at)} · {money(payment.amount_usd)} · {payment.reference || 'Sin referencia'}</p>
          ))}
        </article>
      </div>
      <article className="card card-pad">
        <h2>Tickets</h2>
        {data.tickets.map((ticket: any) => (
          <p className="list-row" key={ticket.id}>#{ticket.id} · {ticket.subject} <span className="badge blue">{ticket.status}</span></p>
        ))}
      </article>
    </section>
  );
}

export function PlatformPayments() {
  const [data, setData] = useState<any>(null);
  const [error, setError] = useState('');
  useEffect(() => { api.get('/platform/payments').then(setData).catch((err) => setError(err.message)); }, []);
  const downloadReceipt = async (id: number) => {
    const token = getToken();
    const response = await fetch(`/api/platform/payments/${id}/receipt.pdf`, { headers: token ? { Authorization: `Bearer ${token}` } : {} });
    if (!response.ok) { setError('No pudimos descargar el recibo.'); return; }
    const url = URL.createObjectURL(await response.blob());
    const link = document.createElement('a'); link.href = url; link.download = `recibo-${id}.pdf`; link.click(); URL.revokeObjectURL(url);
  };

  return (
    <section className="card card-pad">
      <h1>Pagos y facturación</h1><ErrorMessage value={error} />
      <h2>Pendientes y vencidos</h2>
      <div className="stack">
        {data?.pending?.map((item: any) => (
          <Link className="list-row" key={item.company_id} to={`/plataforma/clientes/${item.company_id}`}>
            {item.company_name} · {item.plan_name} · {item.state} · {money(item.price_usd)}
          </Link>
        ))}
      </div>
      <h2>Pagos registrados</h2>
      <div className="table-wrap"><table className="table">
        <thead><tr><th>Empresa</th><th>Plan</th><th>Monto</th><th>Fecha</th><th>Período</th><th>Referencia</th><th>Recibo</th></tr></thead>
        <tbody>{data?.payments?.map((payment: any) => (
          <tr key={payment.id}>
            <td><Link to={`/plataforma/clientes/${payment.company_id}`}>{payment.company_name}</Link></td>
            <td>{payment.plan_name}</td><td>{money(payment.amount_usd)}</td><td>{date(payment.paid_at)}</td>
            <td>{date(payment.period_start)} – {date(payment.period_end)}</td><td>{payment.reference || '—'}</td>
            <td>{payment.receipt_number && <button className="btn" onClick={() => downloadReceipt(payment.id)}>{payment.receipt_number}</button>}</td>
          </tr>
        ))}</tbody>
      </table></div>
    </section>
  );
}

export function PlatformPlans() {
  const [plans, setPlans] = useState<Plan[]>([]);
  const [error, setError] = useState('');
  const [message, setMessage] = useState('');
  const load = () => api.get('/platform/plans').then(setPlans).catch((err) => setError(err.message));
  useEffect(() => { load(); }, []);

  const updatePlan = async (plan: Plan) => {
    try {
      await api.put(`/platform/plans/${plan.id}`, {
        max_invoices: plan.max_invoices,
        max_amount: plan.max_amount,
        max_users: plan.max_users,
        price_usd: plan.price_usd,
        active: plan.active,
      });
      setMessage('Plan actualizado.');
      load();
    } catch (err: any) {
      setError(err.message);
    }
  };
  const edit = (id: number, changes: Partial<Plan>) => {
    setPlans((current) => current.map((plan) => plan.id === id ? { ...plan, ...changes } : plan));
  };

  return (
    <section className="card card-pad">
      <h1>Planes</h1><ErrorMessage value={error} />
      {message && <div className="alert success" role="status">{message}</div>}
      <div className="stack">
        {plans.map((plan) => (
          <article className="card card-pad platform-plan" key={plan.id}>
            <h2>{plan.name}</h2>
            <label>Máximo de facturas
              <input className="input" type="number" min="0" step="1" value={plan.max_invoices ?? ''}
                onChange={(event) => edit(plan.id, { max_invoices: event.target.value === '' ? null : Number(event.target.value) })} />
            </label>
            <label>Monto máximo RD$
              <input className="input" type="number" min="0" value={plan.max_amount ?? ''}
                onChange={(event) => edit(plan.id, { max_amount: event.target.value === '' ? null : Number(event.target.value) })} />
            </label>
            <label>Máximo de usuarios
              <input className="input" type="number" min="0" step="1" value={plan.max_users ?? ''}
                onChange={(event) => edit(plan.id, { max_users: event.target.value === '' ? null : Number(event.target.value) })} />
            </label>
            <label>Precio USD
              <input className="input" type="number" min="0" step="0.01" value={plan.price_usd ?? ''}
                onChange={(event) => edit(plan.id, { price_usd: event.target.value === '' ? null : Number(event.target.value) })} />
            </label>
            <label><input type="checkbox" checked={Boolean(plan.active)}
              onChange={(event) => edit(plan.id, { active: event.target.checked ? 1 : 0 })} /> Activo</label>
            <button className="btn primary" onClick={() => updatePlan(plan)}>Guardar cambios</button>
          </article>
        ))}
      </div>
    </section>
  );
}

const billingFields = [
  ['bank_name', 'Banco'], ['account_type', 'Tipo de cuenta'], ['account_number', 'Número de cuenta'],
  ['account_holder', 'Titular'], ['rnc', 'RNC'], ['suggested_reference', 'Referencia sugerida'],
  ['billing_email', 'Correo de cobros'], ['currency', 'Moneda'],
] as const;

export function PlatformBilling() {
  const [settings, setSettings] = useState<Record<string, string>>({});
  const [reports, setReports] = useState<any[]>([]);
  const [error, setError] = useState('');
  const [message, setMessage] = useState('');
  const load = () => Promise.all([api.get('/platform/billing/settings'), api.get('/platform/billing/reports')])
    .then(([values, data]) => { setSettings(values); setReports(data.reports || []); })
    .catch((err) => setError(err.message));
  useEffect(() => { load(); }, []);
  const save = async () => {
    try { await api.put('/platform/billing/settings', settings); setMessage('Medios de pago actualizados.'); }
    catch (err: any) { setError(err.message); }
  };
  const review = async (id: number, action: 'approve' | 'reject') => {
    const note = window.prompt(action === 'approve' ? 'Nota opcional para el pago:' : 'Motivo del rechazo:');
    if (note === null) return;
    try {
      await api.post(`/platform/billing/reports/${id}/review`, { action, note });
      setMessage(action === 'approve' ? 'Pago aprobado y recibo creado.' : 'Reporte rechazado.');
      load();
    } catch (err: any) { setError(err.message); }
  };
  return <section className="page stack">
    <div className="page-head"><h1>Cobros</h1></div>
    <ErrorMessage value={error} />
    {message && <div className="alert success" role="status">{message}</div>}
    <article className="card card-pad stack">
      <h2>Medios de pago de la plataforma</h2>
      <p className="muted">Los datos vacíos aparecerán como pendientes en «Mi plan».</p>
      <div className="platform-grid">
        {billingFields.map(([key, label]) => <label key={key}>{label}
          <input className="input" value={settings[key] || ''} onChange={(event) => setSettings((current) => ({ ...current, [key]: event.target.value }))} />
        </label>)}
      </div>
      <button className="btn primary" onClick={save}>Guardar medios de pago</button>
    </article>
    <article className="card card-pad stack">
      <h2>Pagos por confirmar</h2>
      {!reports.length && <p className="muted">No hay reportes pendientes.</p>}
      {reports.map((report) => <div className="list-row stack" key={report.id}>
        <strong>{report.company_name} · {report.amount_usd} USD</strong>
        <span>{report.plan_name} · {date(report.paid_at)} · {report.reference}</span>
        <span className="muted">Reportado por {report.user_name}</span>
        <img className="payment-proof" src={report.proof} alt={`Comprobante de pago de ${report.company_name}`} />
        <div className="row"><button className="btn primary" onClick={() => review(report.id, 'approve')}>Aprobar</button>
          <button className="btn" onClick={() => review(report.id, 'reject')}>Rechazar</button></div>
      </div>)}
    </article>
  </section>;
}

export function PlatformBackups() {
  return <section className="card card-pad"><h1>Respaldos de plataforma</h1><BackupsPage platform /></section>;
}
