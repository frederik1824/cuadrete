import { FormEvent, useEffect, useRef, useState } from 'react';
import { UploadCloud } from 'lucide-react';
import { Link, useParams } from 'react-router-dom';
import { Bar, BarChart, CartesianGrid, ResponsiveContainer, Tooltip, XAxis, YAxis } from 'recharts';
import {
  Activity, AlertCircle, AlertTriangle, ArrowLeft, Ban, BarChart3, Building2,
  Calendar, Check, CheckCircle2, ChevronRight, CircleDollarSign, Clock, Copy,
  CreditCard, Database, Download, Eye, FileText, Filter, Mail, Plus,
  RefreshCw, Search, Settings, ShieldCheck, Star, TrendingUp, User, Users, X,
} from 'lucide-react';
import { DataColumn, DataTable } from '../components/DataTable';
import BackupsPage from './Backups';
import { api, getToken } from '../lib/api';
import {
  Empty, Field, Modal, PageHeader, SearchInput, TableSkeleton, useDebounced, useToast,
} from '../components/ui';
import { formatRnc } from '../lib/format';
import { initials } from '../lib/initials.mjs';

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
      <Link className="btn" to="/plataforma/clientes">Empresas</Link>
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
  const toast = useToast();
  const [data, setData] = useState<any>(null);
  const [overview, setOverview] = useState<any>(null);
  const [error, setError] = useState('');
  const [loading, setLoading] = useState(true);
  const [query, setQuery] = useState('');
  const [plan, setPlan] = useState('');
  const [status, setStatus] = useState('');
  const [verified, setVerified] = useState('');
  const [page, setPage] = useState(1);
  const [size, setSize] = useState(25);
  const [sort, setSort] = useState('created_at');
  const [copiedId, setCopiedId] = useState<number | null>(null);

  const debouncedQuery = useDebounced(query, 300);

  const loadOverview = () => {
    api.get('/platform/overview').then(setOverview).catch(() => {});
  };

  const load = () => {
    setLoading(true);
    const params = new URLSearchParams({ page: String(page), limit: String(size) });
    if (debouncedQuery) params.set('q', debouncedQuery);
    if (plan) params.set('plan', plan);
    if (status) params.set('status', status);
    if (verified) params.set('verified', verified);
    api.get(`/platform/companies?${params}`)
      .then((res) => {
        setData(res);
        setError('');
      })
      .catch((err) => setError(err.message))
      .finally(() => setLoading(false));
  };

  useEffect(() => {
    loadOverview();
  }, []);

  useEffect(() => {
    load();
  }, [debouncedQuery, plan, status, verified, page, size]);

  const copyRnc = (e: React.MouseEvent, row: any) => {
    e.stopPropagation();
    if (!row.rnc) return;
    navigator.clipboard?.writeText(String(row.rnc).replace(/['"]/g, ''));
    setCopiedId(row.id);
    setTimeout(() => setCopiedId(null), 1500);
    toast(`RNC ${row.rnc} copiado al portapapeles`);
  };

  const clearFilters = () => {
    setQuery('');
    setPlan('');
    setStatus('');
    setVerified('');
    setPage(1);
  };

  const hasActiveFilters = Boolean(query || plan || status || verified);

  const exportCsv = async () => {
    const params = new URLSearchParams();
    if (debouncedQuery) params.set('q', debouncedQuery);
    if (plan) params.set('plan', plan);
    if (status) params.set('status', status);
    if (verified) params.set('verified', verified);
    try {
      const response = await fetch(`/api/platform/companies.csv?${params}`, {
        headers: { Authorization: `Bearer ${getToken()}` },
      });
      if (!response.ok) throw new Error('No se pudo exportar el archivo CSV.');
      const url = URL.createObjectURL(await response.blob());
      const link = document.createElement('a');
      link.href = url;
      link.download = `empresas-plataforma-${new Date().toISOString().slice(0, 10)}.csv`;
      link.click();
      URL.revokeObjectURL(url);
      toast('Listado de empresas exportado correctamente en CSV');
    } catch (err: any) {
      setError(err.message);
    }
  };

  const planBadge = (planName?: string) => {
    const name = (planName || '').toLowerCase();
    if (name.includes('pro')) return <span className="badge blue font-semibold" style={{ background: '#e0e7ff', color: '#3730a3' }}>{planName}</span>;
    if (name.includes('adv') || name.includes('avan')) return <span className="badge purple font-semibold">{planName}</span>;
    if (name.includes('bas') || name.includes('bás')) return <span className="badge cyan font-semibold">{planName}</span>;
    if (name.includes('cust') || name.includes('pers')) return <span className="badge amber font-semibold">{planName}</span>;
    return <span className="badge gray font-semibold">{planName || 'Gratuito'}</span>;
  };

  const statusBadge = (s: string) => {
    switch (s) {
      case 'active':
        return <span className="badge green" style={{ display: 'inline-flex', alignItems: 'center', gap: 4 }}><CheckCircle2 size={11} /> Activa</span>;
      case 'warning':
        return <span className="badge amber" style={{ display: 'inline-flex', alignItems: 'center', gap: 4 }}><Clock size={11} /> Por vencer</span>;
      case 'exceeded':
        return <span className="badge orange" style={{ display: 'inline-flex', alignItems: 'center', gap: 4 }}><AlertTriangle size={11} /> Excedida</span>;
      case 'readonly':
        return <span className="badge gray" style={{ display: 'inline-flex', alignItems: 'center', gap: 4 }}>Solo lectura</span>;
      case 'suspended':
        return <span className="badge red" style={{ display: 'inline-flex', alignItems: 'center', gap: 4 }}><Ban size={11} /> Suspendida</span>;
      case 'canceled':
      case 'cancelled':
        return <span className="badge gray">Cancelada</span>;
      default:
        return <span className="badge gray">{statusLabels[s] || s}</span>;
    }
  };

  const columns: DataColumn<Company>[] = [
    {
      key: 'name',
      label: 'Empresa / Inquilino',
      render: (row) => (
        <div className="row" style={{ gap: 10, alignItems: 'center' }}>
          <div className="avatar-chip" style={{ width: 34, height: 34, fontSize: 12, borderRadius: 8, flexShrink: 0 }}>
            {initials(row.name)}
          </div>
          <div style={{ display: 'flex', flexDirection: 'column', gap: 2, minWidth: 0 }}>
            <Link
              to={`/plataforma/clientes/${row.id}`}
              style={{ fontWeight: 650, color: '#002d5d', textDecoration: 'none' }}
              title={`Ver ficha técnica de ${row.name}`}
            >
              {row.name}
            </Link>
            <div className="row" style={{ gap: 6, alignItems: 'center', fontSize: 11 }}>
              <span className="mono muted" style={{ fontSize: 10 }}>#{row.id}</span>
              {row.email_verified ? (
                <span className="badge-tag green" style={{ fontSize: 9, padding: '0 4px', display: 'inline-flex', alignItems: 'center', gap: 2 }}>
                  <CheckCircle2 size={9} /> Verificado
                </span>
              ) : (
                <span className="badge-tag gray" style={{ fontSize: 9, padding: '0 4px' }}>
                  Sin verificar
                </span>
              )}
            </div>
          </div>
        </div>
      ),
    },
    {
      key: 'rnc',
      label: 'RNC / Identificación',
      render: (row) => row.rnc ? (
        <div className="row" style={{ gap: 5, alignItems: 'center' }}>
          <span className="badge-tag contact-id-type" style={{ fontSize: 10, padding: '1px 5px' }}>RNC</span>
          <span className="mono" style={{ fontSize: 12, fontWeight: 600 }}>{formatRnc(row.rnc)}</span>
          <button
            type="button"
            className="btn ghost icon sm btn-copy-chip"
            style={{ width: 20, height: 20, padding: 0 }}
            title="Copiar RNC"
            onClick={(e) => copyRnc(e, row)}
          >
            {copiedId === row.id ? <Check size={11} color="var(--green)" /> : <Copy size={11} />}
          </button>
        </div>
      ) : <span className="muted">—</span>,
    },
    {
      key: 'email',
      label: 'Contacto & Usuarios',
      render: (row) => (
        <div style={{ display: 'flex', flexDirection: 'column', gap: 2 }}>
          <span style={{ fontSize: 12, color: 'var(--ink)' }}>{row.email || '—'}</span>
          <span className="muted small" style={{ display: 'inline-flex', alignItems: 'center', gap: 4, fontSize: 11 }}>
            <Users size={11} /> {row.user_count} {row.user_count === 1 ? 'usuario' : 'usuarios'}
          </span>
        </div>
      ),
    },
    {
      key: 'plan_name',
      label: 'Plan',
      render: (row) => planBadge(row.plan_name),
    },
    {
      key: 'status',
      label: 'Estado',
      render: (row) => statusBadge(row.status),
    },
    {
      key: 'usage',
      label: 'Consumo Acumulado',
      render: (row) => (
        <div style={{ display: 'flex', flexDirection: 'column', gap: 2 }}>
          <span className="mono font-semibold" style={{ fontSize: 12, color: '#002d5d' }}>
            {money(row.usage?.amount, 'DOP')}
          </span>
          <span className="muted small" style={{ fontSize: 11 }}>
            {row.usage?.invoices || 0} {row.usage?.invoices === 1 ? 'factura' : 'facturas'}
          </span>
        </div>
      ),
    },
    {
      key: 'last_activity',
      label: 'Actividad & Registro',
      render: (row) => (
        <div style={{ display: 'flex', flexDirection: 'column', gap: 2, fontSize: 11 }}>
          <span style={{ fontWeight: 550 }} title={`Última actividad: ${date(row.last_activity)}`}>
            {date(row.last_activity)}
          </span>
          <span className="muted" style={{ fontSize: 10 }}>
            Reg: {date(row.created_at)}
          </span>
        </div>
      ),
    },
    {
      key: 'actions',
      label: 'Acciones',
      className: 'num',
      render: (row) => (
        <div className="row" style={{ gap: 4, justifyContent: 'flex-end', alignItems: 'center' }} onClick={(e) => e.stopPropagation()}>
          <Link
            to={`/plataforma/clientes/${row.id}`}
            className="btn ghost icon sm"
            title={`Ver ficha técnica de ${row.name}`}
            style={{ width: 28, height: 28 }}
          >
            <Eye size={15} />
          </Link>
          <Link
            to={`/plataforma/inteligencia/empresas/${row.id}`}
            className="btn ghost icon sm"
            title={`Ver métricas de salud e inteligencia de ${row.name}`}
            style={{ width: 28, height: 28, color: 'var(--brand)' }}
          >
            <Activity size={15} />
          </Link>
        </div>
      ),
    },
  ];

  const totalCompaniesCount = overview?.total_companies ?? data?.total ?? 0;
  const activeCompaniesCount = overview?.active_companies ?? overview?.by_status?.find((s: any) => s.status === 'active')?.total ?? 0;
  const warningCompaniesCount = overview?.at_risk?.length ?? overview?.by_status?.find((s: any) => s.status === 'warning' || s.status === 'past_due')?.total ?? 0;
  const suspendedCompaniesCount = overview?.by_status?.find((s: any) => s.status === 'suspended')?.total ?? 0;

  return (
    <section className="platform-page">
      <PageHeader
        title="Empresas de la Plataforma"
        sub="Supervisión multi-inquilino: estados de cuenta, suscripciones activas y consumo acumulado"
        actions={
          <div className="row wrap" style={{ gap: 8 }}>
            <button
              type="button"
              className="btn"
              onClick={exportCsv}
              disabled={!data?.companies?.length}
              title="Descargar reporte completo en formato CSV"
            >
              <Download size={15} /> Exportar CSV
            </button>
            <button
              type="button"
              className="btn icon"
              onClick={() => { load(); loadOverview(); }}
              title="Recargar datos"
            >
              <RefreshCw size={15} />
            </button>
            <Link className="btn" to="/plataforma/planes" title="Gestionar planes de suscripción">
              <Settings size={15} /> Planes
            </Link>
          </div>
        }
      />

      {error && <ErrorMessage value={error} />}

      {/* KPI Cards Interactivas */}
      <div className="doc-kpis-bar">
        <div
          className={`card doc-kpi-card contact-kpi-clickable ${status === '' && !plan ? 'active' : ''}`}
          onClick={() => { setStatus(''); setPlan(''); setPage(1); }}
          role="button"
          tabIndex={0}
          title="Ver todas las empresas registradas"
        >
          <div className="row between" style={{ marginBottom: 4 }}>
            <span className="doc-kpi-label">Total Empresas</span>
            <Building2 size={18} className="muted" />
          </div>
          <div className="doc-kpi-value mono">{totalCompaniesCount}</div>
          <div className="doc-kpi-sub muted">Inquilinos en la plataforma</div>
        </div>

        <div
          className={`card doc-kpi-card contact-kpi-clickable ${status === 'active' ? 'active' : ''}`}
          onClick={() => { setStatus('active'); setPage(1); }}
          role="button"
          tabIndex={0}
          title="Filtrar empresas con suscripción activa"
        >
          <div className="row between" style={{ marginBottom: 4 }}>
            <span className="doc-kpi-label">Empresas Activas</span>
            <CheckCircle2 size={18} style={{ color: 'var(--green)' }} />
          </div>
          <div className="doc-kpi-value mono" style={{ color: 'var(--green)' }}>{activeCompaniesCount}</div>
          <div className="doc-kpi-sub muted">Al día con operaciones activas</div>
        </div>

        <div
          className={`card doc-kpi-card contact-kpi-clickable ${status === 'warning' ? 'active' : ''}`}
          onClick={() => { setStatus('warning'); setPage(1); }}
          role="button"
          tabIndex={0}
          title="Filtrar empresas por vencer o en riesgo"
        >
          <div className="row between" style={{ marginBottom: 4 }}>
            <span className="doc-kpi-label">Por Vencer / Riesgo</span>
            <Clock size={18} style={{ color: 'var(--amber)' }} />
          </div>
          <div className="doc-kpi-value mono" style={{ color: 'var(--amber)' }}>{warningCompaniesCount}</div>
          <div className="doc-kpi-sub muted">En cortesía o aviso de cobro</div>
        </div>

        <div
          className={`card doc-kpi-card contact-kpi-clickable ${status === 'suspended' ? 'active' : ''}`}
          onClick={() => { setStatus('suspended'); setPage(1); }}
          role="button"
          tabIndex={0}
          title="Filtrar empresas suspendidas por falta de pago"
        >
          <div className="row between" style={{ marginBottom: 4 }}>
            <span className="doc-kpi-label">Suspendidas</span>
            <AlertTriangle size={18} style={{ color: 'var(--red)' }} />
          </div>
          <div className="doc-kpi-value mono" style={{ color: 'var(--red)' }}>{suspendedCompaniesCount}</div>
          <div className="doc-kpi-sub muted">Acceso suspendido temporalmente</div>
        </div>

        <div className="card doc-kpi-card">
          <div className="row between" style={{ marginBottom: 4 }}>
            <span className="doc-kpi-label">Ingreso Mensual Proyectado</span>
            <TrendingUp size={18} style={{ color: '#002d5d' }} />
          </div>
          <div className="doc-kpi-value mono" style={{ color: '#002d5d' }}>
            {overview?.expected_monthly_usd ? money(overview.expected_monthly_usd) : '—'}
          </div>
          <div className="doc-kpi-sub muted">Base de suscripciones contratadas</div>
        </div>
      </div>

      {/* Barra Unificada de Filtros */}
      <div className="platform-companies-filters">
        <div className="platform-companies-search">
          <SearchInput
            value={query}
            onChange={(val) => { setQuery(val); setPage(1); }}
            placeholder="Buscar por empresa, RNC o correo…"
            aria-label="Buscar empresas"
          />
        </div>

        <div className="platform-filter-select">
          <select
            className="input"
            value={plan}
            onChange={(e) => { setPlan(e.target.value); setPage(1); }}
            aria-label="Filtrar por plan"
          >
            <option value="">Todos los planes</option>
            <option value="free">Gratis</option>
            <option value="basic">Básico</option>
            <option value="pro">Profesional</option>
            <option value="advanced">Avanzado</option>
            <option value="custom">Personalizado</option>
          </select>
        </div>

        <div className="platform-filter-select">
          <select
            className="input"
            value={status}
            onChange={(e) => { setStatus(e.target.value); setPage(1); }}
            aria-label="Filtrar por estado"
          >
            <option value="">Todos los estados</option>
            {Object.entries(statusLabels).map(([value, label]) => (
              <option key={value} value={value}>{label}</option>
            ))}
          </select>
        </div>

        <div className="platform-filter-select">
          <select
            className="input"
            value={verified}
            onChange={(e) => { setVerified(e.target.value); setPage(1); }}
            aria-label="Filtrar por verificación de correo"
          >
            <option value="">Verificación de correo</option>
            <option value="true">Solo verificados</option>
            <option value="false">Sin verificar</option>
          </select>
        </div>

        {hasActiveFilters && (
          <button
            type="button"
            className="btn ghost sm"
            onClick={clearFilters}
            title="Restablecer todos los filtros"
            style={{ display: 'inline-flex', alignItems: 'center', gap: 4 }}
          >
            <X size={14} /> Limpiar filtros
          </button>
        )}
      </div>

      {/* Tabla de Datos o Estados de Carga/Vacío */}
      <div className="card" style={{ padding: 0, overflow: 'hidden' }}>
        {loading && !data ? (
          <div style={{ padding: 20 }}>
            <TableSkeleton rows={8} />
          </div>
        ) : (data?.companies?.length || 0) === 0 ? (
          <Empty
            title="No se encontraron empresas"
            text={hasActiveFilters ? "No hay empresas que coincidan con los filtros aplicados." : "Aún no hay empresas registradas en la plataforma."}
            action={hasActiveFilters ? (
              <button className="btn" onClick={clearFilters}>Limpiar filtros</button>
            ) : undefined}
          />
        ) : (
          <DataTable
            rows={data?.companies || []}
            columns={columns}
            total={data?.total || 0}
            page={page}
            size={size}
            sort={sort}
            dir="desc"
            loading={loading}
            onPage={setPage}
            onSize={setSize}
            onSort={setSort}
          />
        )}
      </div>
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
  const toast = useToast();
  const [data, setData] = useState<any>(null);
  const [plans, setPlans] = useState<Plan[]>([]);
  const [error, setError] = useState('');
  const [notice, setNotice] = useState('');
  const [copiedRnc, setCopiedRnc] = useState(false);

  // Estados para modales de confirmación accesibles
  const [planModalOpen, setPlanModalOpen] = useState(false);
  const [selectedPlanId, setSelectedPlanId] = useState<number | null>(null);
  const [suspendModalOpen, setSuspendModalOpen] = useState(false);
  const [reactivateModalOpen, setReactivateModalOpen] = useState(false);
  const [graceModalOpen, setGraceModalOpen] = useState(false);
  const [graceDays, setGraceDays] = useState(7);
  const [internalNote, setInternalNote] = useState('');

  const load = () => {
    api.get(`/platform/companies/${id}`)
      .then((res) => {
        setData(res);
        setInternalNote(res?.company?.notes || '');
      })
      .catch((err) => setError(err.message));
  };

  useEffect(() => {
    load();
    api.get('/platform/plans').then(setPlans).catch(() => {});
  }, [id]);

  async function updateSubscription(body: Record<string, unknown>, successMsg = 'Cambios guardados con éxito.') {
    setError('');
    setNotice('');
    try {
      await api.put(`/platform/companies/${id}/subscription`, body);
      setNotice(successMsg);
      toast(successMsg);
      load();
    } catch (err: any) {
      setError(err.message);
    }
  }

  async function recordPayment(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    if (!confirm('¿Registrar este pago manual?')) return;
    const form = new FormData(event.currentTarget);
    const body = Object.fromEntries(form);
    try {
      await api.post(`/platform/companies/${id}/payments`, body);
      setNotice('Pago manual registrado correctamente.');
      toast('Pago registrado con éxito.');
      (event.target as HTMLFormElement).reset();
      load();
    } catch (err: any) {
      setError(err.message);
    }
  }

  if (!data) {
    return (
      <section className="platform-page">
        <Link to="/plataforma/clientes" className="btn ghost sm" style={{ display: 'inline-flex', alignItems: 'center', gap: 6 }}>
          <ArrowLeft size={15} /> Volver a Empresas
        </Link>
        <ErrorMessage value={error} />
        <div className="card card-pad">
          <p className="muted">Cargando expediente de la empresa…</p>
        </div>
      </section>
    );
  }

  const company = data.company;

  const copyIdentification = () => {
    if (!company.rnc) return;
    navigator.clipboard?.writeText(String(company.rnc).replace(/['"]/g, ''));
    setCopiedRnc(true);
    setTimeout(() => setCopiedRnc(false), 1500);
    toast(`RNC ${company.rnc} copiado al portapapeles`);
  };

  const handlePlanChange = () => {
    if (selectedPlanId) {
      updateSubscription({ plan_id: selectedPlanId }, 'Plan de suscripción actualizado.');
      setPlanModalOpen(false);
    }
  };

  const handleSuspend = () => {
    updateSubscription({ status: 'suspended' }, 'La empresa ha sido suspendida.');
    setSuspendModalOpen(false);
  };

  const handleReactivate = () => {
    updateSubscription({ status: 'active' }, 'La empresa ha sido reactivada.');
    setReactivateModalOpen(false);
  };

  const handleExtendGrace = () => {
    if (graceDays > 0) {
      const graceUntil = new Date(Date.now() + graceDays * 86400000).toISOString();
      updateSubscription({ status: 'active', grace_until: graceUntil }, `Se extendieron ${graceDays} días de gracia.`);
      setGraceModalOpen(false);
    }
  };

  return (
    <section className="platform-page">
      <div>
        <Link to="/plataforma/clientes" className="btn ghost sm" style={{ display: 'inline-flex', alignItems: 'center', gap: 6, marginBottom: 12 }}>
          <ArrowLeft size={15} /> Volver al Directorio de Empresas
        </Link>
      </div>

      <ErrorMessage value={error} />
      {notice && <div className="alert success" role="status">{notice}</div>}

      {/* Hero Card de la Empresa */}
      <div className="company-hero-card">
        <div className="row" style={{ gap: 16, alignItems: 'center' }}>
          <div className="company-hero-avatar">
            {initials(company.name)}
          </div>
          <div>
            <div className="row" style={{ gap: 8, alignItems: 'center', flexWrap: 'wrap' }}>
              <h1 style={{ margin: 0, fontSize: '1.45rem', color: '#002d5d' }}>{company.name}</h1>
              <span className="badge-tag gray mono">ID #{company.id}</span>
              {company.status === 'active' ? (
                <span className="badge green"><CheckCircle2 size={12} /> Activa</span>
              ) : company.status === 'suspended' ? (
                <span className="badge red"><Ban size={12} /> Suspendida</span>
              ) : (
                <span className="badge amber">{statusLabels[company.status] || company.status}</span>
              )}
            </div>
            <div className="row wrap muted" style={{ gap: 12, marginTop: 6, fontSize: 13 }}>
              {company.rnc && (
                <span className="row" style={{ gap: 4, alignItems: 'center' }}>
                  <strong>RNC:</strong> <span className="mono">{formatRnc(company.rnc)}</span>
                  <button
                    type="button"
                    className="btn ghost icon sm btn-copy-chip"
                    style={{ width: 18, height: 18, padding: 0 }}
                    onClick={copyIdentification}
                    title="Copiar RNC"
                  >
                    {copiedRnc ? <Check size={11} color="var(--green)" /> : <Copy size={11} />}
                  </button>
                </span>
              )}
              <span>·</span>
              <span><strong>Correo:</strong> {company.email || 'Sin correo registrado'}</span>
              <span>·</span>
              <span><strong>Registro:</strong> {date(company.created_at)}</span>
            </div>
          </div>
        </div>

        <div className="row" style={{ gap: 8 }}>
          <Link
            to={`/plataforma/inteligencia/empresas/${company.id}`}
            className="btn"
            style={{ display: 'inline-flex', alignItems: 'center', gap: 6 }}
          >
            <Activity size={15} /> Salud & Retención
          </Link>
        </div>
      </div>

      {/* Grid de 2 columnas: Datos de Cuenta y Consumo */}
      <div className="platform-grid">
        <article className="card card-pad">
          <div className="row between" style={{ marginBottom: 12 }}>
            <h2 style={{ margin: 0 }}>Plan y Suscripción</h2>
            <span className="badge blue font-semibold">{company.plan_name}</span>
          </div>

          <div className="stack" style={{ gap: 10 }}>
            <div className="row between">
              <span className="muted">Estado actual:</span>
              <strong>{statusLabels[company.status] || company.status}</strong>
            </div>
            <div className="row between">
              <span className="muted">Vigencia pagada:</span>
              <strong className="mono">{date(company.paid_until)}</strong>
            </div>
            {company.grace_until && (
              <div className="row between">
                <span className="muted">Período de gracia:</span>
                <strong className="mono" style={{ color: 'var(--amber)' }}>{date(company.grace_until)}</strong>
              </div>
            )}

            <div style={{ marginTop: 14, paddingTop: 14, borderTop: '1px solid var(--line)' }}>
              <label style={{ display: 'block', fontSize: 12, fontWeight: 600, marginBottom: 6 }}>
                Cambiar plan contratado
              </label>
              <div className="row" style={{ gap: 8 }}>
                <select
                  className="input"
                  defaultValue={company.plan_id}
                  onChange={(e) => setSelectedPlanId(Number(e.target.value))}
                  style={{ flex: 1 }}
                >
                  {plans.map((item) => (
                    <option key={item.id} value={item.id}>{item.name} ({item.price_usd ? `${money(item.price_usd)} USD/mes` : 'Gratuito'})</option>
                  ))}
                </select>
                <button
                  type="button"
                  className="btn primary"
                  onClick={() => {
                    const select = document.querySelector('select') as HTMLSelectElement;
                    if (!selectedPlanId) setSelectedPlanId(company.plan_id);
                    setPlanModalOpen(true);
                  }}
                >
                  Cambiar
                </button>
              </div>
            </div>
          </div>
        </article>

        <article className="card card-pad">
          <div className="row between" style={{ marginBottom: 12 }}>
            <h2 style={{ margin: 0 }}>Consumo del Ciclo</h2>
            <span className="muted small">Desde {date(company.cycle?.start)}</span>
          </div>

          <div className="stack" style={{ gap: 14 }}>
            <div>
              <div className="row between" style={{ marginBottom: 4, fontSize: 13 }}>
                <span>Facturas Emitidas</span>
                <span className="mono font-semibold">{company.usage?.invoices || 0} / {company.max_invoices ?? 'Ilimitadas'}</span>
              </div>
              <progress className="plan-progress" max="100" value={company.percent?.invoices || 0} style={{ width: '100%' }} />
            </div>

            <div>
              <div className="row between" style={{ marginBottom: 4, fontSize: 13 }}>
                <span>Monto Facturado</span>
                <span className="mono font-semibold">{money(company.usage?.amount, 'DOP')} / {company.max_amount == null ? 'Ilimitado' : money(company.max_amount, 'DOP')}</span>
              </div>
              <progress className="plan-progress" max="100" value={company.percent?.amount || 0} style={{ width: '100%' }} />
            </div>

            <div className="row between muted small" style={{ paddingTop: 6, borderTop: '1px solid var(--line)' }}>
              <span>Usuarios activos:</span>
              <strong style={{ color: 'var(--ink)' }}>{data.users?.length || 0} usuarios</strong>
            </div>
          </div>
        </article>
      </div>

      {/* Acciones de Suscripción & Notas */}
      <article className="card card-pad">
        <h2 style={{ marginBottom: 12 }}>Acciones Operativas de Suscripción</h2>
        <div className="row platform-actions" style={{ gap: 8, marginBottom: 16 }}>
          {company.status === 'suspended' ? (
            <button
              type="button"
              className="btn primary"
              onClick={() => setReactivateModalOpen(true)}
              style={{ display: 'inline-flex', alignItems: 'center', gap: 6 }}
            >
              <CheckCircle2 size={15} /> Reactivar Empresa
            </button>
          ) : (
            <button
              type="button"
              className="btn danger"
              onClick={() => setSuspendModalOpen(true)}
              style={{ display: 'inline-flex', alignItems: 'center', gap: 6 }}
            >
              <Ban size={15} /> Suspender Empresa
            </button>
          )}
          <button
            type="button"
            className="btn"
            onClick={() => setGraceModalOpen(true)}
            style={{ display: 'inline-flex', alignItems: 'center', gap: 6 }}
          >
            <Clock size={15} /> Extender Días de Gracia
          </button>
        </div>

        <div style={{ paddingTop: 14, borderTop: '1px solid var(--line)' }}>
          <label style={{ display: 'block', fontSize: 13, fontWeight: 600, marginBottom: 6 }}>
            Nota Interna de Administración
          </label>
          <textarea
            className="input"
            rows={3}
            value={internalNote}
            onChange={(e) => setInternalNote(e.target.value)}
            placeholder="Comentarios internos del equipo de soporte sobre esta cuenta…"
            style={{ width: '100%', marginBottom: 10 }}
          />
          <button
            type="button"
            className="btn"
            onClick={() => updateSubscription({ notes: internalNote }, 'Nota interna guardada con éxito.')}
          >
            Guardar nota interna
          </button>
        </div>
      </article>
      <CompanyModulesCard companyId={String(id)} />

      {/* Registrar Pago Manual */}
      <article className="card card-pad">
        <div className="row between" style={{ marginBottom: 12 }}>
          <h2 style={{ margin: 0 }}>Registrar Pago Manual</h2>
          <span className="muted small">Aplica crédito y renueva vigencia de suscripción</span>
        </div>
        <form className="platform-filters" onSubmit={recordPayment} style={{ margin: 0 }}>
          <label>
            Monto USD
            <input className="input" name="amount_usd" type="number" min="0" step="0.01" placeholder="Ej. 49.00" required />
          </label>
          <label>
            Fecha de Cobro
            <input className="input" name="paid_at" type="date" defaultValue={new Date().toISOString().slice(0, 10)} required />
          </label>
          <label>
            Referencia / Transacción
            <input className="input" name="reference" placeholder="Ej. TRANS-84920" />
          </label>
          <label>
            Nota Explicativa
            <input className="input" name="note" placeholder="Ej. Pago vía transferencia Banco Popular" />
          </label>
          <button className="btn primary" style={{ alignSelf: 'flex-end', height: 38 }}>
            Registrar pago
          </button>
        </form>
      </article>

      {/* Usuarios del Tenant */}
      <article className="card" style={{ padding: 0, overflow: 'hidden' }}>
        <div style={{ padding: '16px 20px', borderBottom: '1px solid var(--line)' }}>
          <h2 style={{ margin: 0 }}>Usuarios del Tenant ({data.users?.length || 0})</h2>
        </div>
        <div className="table-wrap">
          <table className="table">
            <thead>
              <tr>
                <th>Usuario</th>
                <th>Correo Electrónico</th>
                <th>Rol</th>
                <th>Estado</th>
                <th>Último Acceso</th>
              </tr>
            </thead>
            <tbody>
              {data.users?.map((u: any) => (
                <tr key={u.id}>
                  <td>
                    <div className="row" style={{ gap: 8, alignItems: 'center' }}>
                      <div className="avatar-chip" style={{ width: 28, height: 28, fontSize: 11, borderRadius: 6 }}>
                        {initials(u.name)}
                      </div>
                      <span style={{ fontWeight: 600 }}>{u.name}</span>
                    </div>
                  </td>
                  <td>{u.email}</td>
                  <td><span className="badge gray">{u.role}</span></td>
                  <td>{u.active ? <span className="badge green">Activo</span> : <span className="badge red">Inactivo</span>}</td>
                  <td className="muted">{date(u.last_access)}</td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      </article>

      {/* Historial de Ciclos y Pagos */}
      <div className="platform-grid">
        <article className="card card-pad">
          <h2 style={{ marginBottom: 12 }}>Historial de Ciclos Mensuales</h2>
          {(!data.subscription_history || data.subscription_history.length === 0) ? (
            <p className="muted small">No hay ciclos anteriores registrados.</p>
          ) : (
            <div className="stack" style={{ gap: 8 }}>
              {data.subscription_history.map((cycle: any) => (
                <div className="list-row" key={cycle.id}>
                  <div>
                    <strong>{date(cycle.start_date)} – {date(cycle.end_date)}</strong>
                    <div className="muted small">{cycle.invoices} facturas emitidas</div>
                  </div>
                  <span className="mono font-semibold" style={{ color: '#002d5d' }}>{money(cycle.amount, 'DOP')}</span>
                </div>
              ))}
            </div>
          )}
        </article>

        <article className="card card-pad">
          <h2 style={{ marginBottom: 12 }}>Historial de Pagos Recibidos</h2>
          {(!data.payments || data.payments.length === 0) ? (
            <p className="muted small">No hay pagos registrados para esta empresa.</p>
          ) : (
            <div className="stack" style={{ gap: 8 }}>
              {data.payments.map((payment: any) => (
                <div className="list-row" key={payment.id}>
                  <div>
                    <strong>{date(payment.paid_at)}</strong>
                    <div className="muted small">{payment.reference || 'Sin referencia'}</div>
                  </div>
                  <span className="mono font-semibold" style={{ color: 'var(--green)' }}>{money(payment.amount_usd)} USD</span>
                </div>
              ))}
            </div>
          )}
        </article>
      </div>

      {/* Tickets de Soporte */}
      <article className="card card-pad">
        <h2 style={{ marginBottom: 12 }}>Tickets de Soporte ({data.tickets?.length || 0})</h2>
        {(!data.tickets || data.tickets.length === 0) ? (
          <p className="muted small">No hay tickets de soporte abiertos para esta empresa.</p>
        ) : (
          <div className="stack" style={{ gap: 8 }}>
            {data.tickets.map((ticket: any) => (
              <div className="list-row" key={ticket.id}>
                <span>#{ticket.id} · {ticket.subject}</span>
                <span className="badge blue">{ticket.status}</span>
              </div>
            ))}
          </div>
        )}
      </article>

      {/* Modales Accesibles de Confirmación */}
      {planModalOpen && (
        <Modal
          title="Confirmar Cambio de Plan"
          onClose={() => setPlanModalOpen(false)}
          footer={
            <div className="row" style={{ gap: 8, justifyContent: 'flex-end' }}>
              <button type="button" className="btn" onClick={() => setPlanModalOpen(false)}>Cancelar</button>
              <button type="button" className="btn primary" onClick={handlePlanChange}>Confirmar Cambio</button>
            </div>
          }
        >
          <p>¿Estás seguro de que deseas cambiar el plan contratado para <strong>{company.name}</strong>?</p>
          <p className="muted small">Esta acción recalculará los límites de facturación y usuarios del ciclo operativo.</p>
        </Modal>
      )}

      {suspendModalOpen && (
        <Modal
          title="Suspender Empresa"
          onClose={() => setSuspendModalOpen(false)}
          footer={
            <div className="row" style={{ gap: 8, justifyContent: 'flex-end' }}>
              <button type="button" className="btn" onClick={() => setSuspendModalOpen(false)}>Cancelar</button>
              <button type="button" className="btn danger" onClick={handleSuspend}>Suspender Acceso</button>
            </div>
          }
        >
          <div className="alert error" style={{ marginBottom: 12 }}>
            <strong>Atención:</strong> Los usuarios de <strong>{company.name}</strong> no podrán facturar ni acceder a módulos operativos hasta que la cuenta sea reactivada.
          </div>
          <p>¿Confirmas la suspensión inmediata de este inquilino?</p>
        </Modal>
      )}

      {reactivateModalOpen && (
        <Modal
          title="Reactivar Empresa"
          onClose={() => setReactivateModalOpen(false)}
          footer={
            <div className="row" style={{ gap: 8, justifyContent: 'flex-end' }}>
              <button type="button" className="btn" onClick={() => setReactivateModalOpen(false)}>Cancelar</button>
              <button type="button" className="btn primary" onClick={handleReactivate}>Reactivar</button>
            </div>
          }
        >
          <p>¿Deseas reactivar el acceso completo a la plataforma para <strong>{company.name}</strong>?</p>
        </Modal>
      )}

      {graceModalOpen && (
        <Modal
          title="Extender Período de Gracia"
          onClose={() => setGraceModalOpen(false)}
          footer={
            <div className="row" style={{ gap: 8, justifyContent: 'flex-end' }}>
              <button type="button" className="btn" onClick={() => setGraceModalOpen(false)}>Cancelar</button>
              <button type="button" className="btn primary" onClick={handleExtendGrace}>Aplicar Días de Gracia</button>
            </div>
          }
        >
          <p>Selecciona los días adicionales de cortesía para <strong>{company.name}</strong>:</p>
          <div className="row wrap" style={{ gap: 8, margin: '14px 0' }}>
            {[7, 14, 30].map((days) => (
              <button
                key={days}
                type="button"
                className={`btn ${graceDays === days ? 'primary' : ''}`}
                onClick={() => setGraceDays(days)}
              >
                +{days} días
              </button>
            ))}
          </div>
          <Field label="O ingresa un número de días personalizado">
            <input
              className="input"
              type="number"
              min="1"
              max="90"
              value={graceDays}
              onChange={(e) => setGraceDays(Math.max(1, Number(e.target.value) || 1))}
            />
          </Field>
        </Modal>
      )}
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
