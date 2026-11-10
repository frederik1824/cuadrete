import { useEffect, useMemo, useState } from 'react';
import { Link, useNavigate, useParams } from 'react-router-dom';
import {
  AlertTriangle, ArrowLeft, ArrowRight, BarChart2, Building2,
  Calendar, Check, CheckCircle2, ChevronDown, ChevronRight,
  Clock, DollarSign, Download, HardHat, Layers, Plus,
  Save, Search, Trash2, TrendingUp, User, Users
} from 'lucide-react';
import { api, qs } from '../lib/api';
import { DOC_LABELS, downloadText, fdate, money, round2, toCSV, today } from '../lib/format';
import { useAuth } from '../lib/auth';
import { useCan } from '../lib/permissions';
import { useModule } from '../lib/modules';
import { useUiMode } from '../lib/mode';
import { Combo, EducationalEmptyState, ErrorBox, Loading, Modal, PageHeader, SearchInput, SkeletonCard, useToast } from '../components/ui';
import '../projects.css';

// NM3b. Las cifras las calcula el servidor a partir del libro; esta pantalla solo las muestra.
const STATUS: Record<string, { label: string; badge: string }> = {
  planning: { label: 'Planificación', badge: 'gray' },
  active: { label: 'Activo', badge: 'green' },
  on_hold: { label: 'En pausa', badge: 'warning' },
  completed: { label: 'Completado', badge: 'blue' },
  canceled: { label: 'Cancelado', badge: 'danger' },
};

const ACTIONS: Record<string, { to: string; label: string; confirm: string }[]> = {
  planning: [{ to: 'active', label: 'Iniciar', confirm: '¿Iniciar el proyecto?' }],
  active: [{ to: 'on_hold', label: 'Pausar', confirm: '¿Pausar el proyecto?' }],
  on_hold: [{ to: 'active', label: 'Reanudar', confirm: '¿Reanudar el proyecto?' }],
};

const CLOSE_WARNING = 'El centro de costo quedará inactivo y no admitirá compras nuevas.';
const UNITS = ['m²', 'm³', 'ml', 'm', 'kg', 'qq', 'gl', 'ud', 'pto', 'día', 'h'];
const pct = (n: number | null | undefined) => (n == null ? '—' : `${round2(n).toLocaleString('es-DO')} %`);

const Badge = ({ status }: { status: string }) => (
  <span className={`badge ${STATUS[status]?.badge || 'gray'}`}>
    {STATUS[status]?.label || status}
  </span>
);

const safeCell = (v: unknown) => (typeof v === 'string' && /^[\s]*[=+@-]/.test(v) ? `'${v}` : v);

function Bar({ label, value, tone }: { label: string; value: number; tone: 'brand' | 'success' | 'warning' | 'danger' }) {
  const v = Math.max(0, Math.min(100, value || 0));
  return (
    <div className="project-bar">
      <div className="row between small">
        <span style={{ fontSize: 11.5, fontWeight: 600, color: 'var(--muted)' }}>{label}</span>
        <strong style={{ fontVariantNumeric: 'tabular-nums' }}>{pct(value)}</strong>
      </div>
      <div className="project-bar-track" role="progressbar" aria-label={label} aria-valuemin={0} aria-valuemax={100} aria-valuenow={round2(v)}>
        <div className={`project-bar-fill tone-${tone}`} style={{ width: `${v}%` }} />
      </div>
    </div>
  );
}

const costTone = (ratio: number) => (ratio > 100 ? 'danger' : ratio >= 95 ? 'warning' : 'brand');

function ModuleGate({ children }: { children: React.ReactNode }) {
  const enabled = useModule('projects');
  if (!enabled) {
    return (
      <div className="card card-pad stack" style={{ maxWidth: 560, margin: '48px auto', textAlign: 'center' }}>
        <HardHat size={32} aria-hidden style={{ margin: '0 auto', color: 'var(--primary)' }} />
        <h1>Módulo no contratado</h1>
        <p className="muted">Proyectos y presupuestos no está activado para tu empresa. Contacta a soporte para activarlo.</p>
        <Link className="btn" to="/ayuda/nuevo">Contactar a soporte</Link>
      </div>
    );
  }
  return <>{children}</>;
}

// ---------- Lista ----------
export function Projects() {
  return <ModuleGate><ProjectList /></ModuleGate>;
}

function ProjectList() {
  const can = useCan();
  const writable = can('projects', 'write');
  const [status, setStatus] = useState('');
  const [contact, setContact] = useState<any>(null);
  const [q, setQ] = useState('');
  const [archived, setArchived] = useState(false);
  const [page, setPage] = useState(0);
  const size = 24;
  const [data, setData] = useState<{ rows: any[]; total: number } | null>(null);
  const [error, setError] = useState('');
  const [creating, setCreating] = useState(false);
  const nav = useNavigate();

  const load = () => api.getPage(`/projects${qs({ status, contact_id: contact?.id, q, archived: archived ? 1 : undefined, limit: size, offset: page * size })}`)
    .then(setData)
    .catch((e) => setError(e.message));

  useEffect(() => {
    setData(null);
    load();
  }, [status, contact?.id, q, archived, page]);

  const rows = data?.rows || [];
  const kpi = useMemo(() => {
    const budget = rows.reduce((s, r) => s + r.budget_cost, 0);
    const actual = rows.reduce((s, r) => s + r.actual_cost, 0);
    const physical = budget ? rows.reduce((s, r) => s + r.physical_progress * r.budget_cost, 0) / budget : 0;
    return {
      active: rows.filter((r) => r.status === 'active').length,
      onHold: rows.filter((r) => r.status === 'on_hold').length,
      budget,
      actual,
      consumed: budget ? (actual / budget) * 100 : 0,
      physical
    };
  }, [rows]);

  return (
    <div className="stack projects">
      <PageHeader
        title="Gestión de Proyectos & Presupuestos"
        sub="Planifica obras, controla partidas WBS y monitorea costos reales frente a presupuestos aprobados."
        actions={
          writable ? (
            <button className="btn primary" onClick={() => setCreating(true)} style={{ display: 'inline-flex', alignItems: 'center', gap: 6 }}>
              <Plus size={16} /> Nuevo proyecto
            </button>
          ) : undefined
        }
      />

      {error && <ErrorBox error={error} />}

      {/* KPI METRIC CARDS */}
      <div className="project-kpis">
        <div className="card kpi">
          <div className="label">Proyectos Activos</div>
          <div className="value" style={{ color: 'var(--green)' }}>{kpi.active}</div>
          <div className="small muted">{kpi.onHold} en pausa</div>
        </div>
        <div className="card kpi">
          <div className="label">Presupuesto Aprobado (Costo)</div>
          <div className="value">{money(kpi.budget)}</div>
        </div>
        <div className="card kpi">
          <div className="label">Costo Real Ejecutado</div>
          <div className="value" style={{ color: 'var(--primary)' }}>{money(kpi.actual)}</div>
        </div>
        <div className="card kpi">
          <div className="label">Desvío Costo vs Avance</div>
          <div className="value" style={{ color: kpi.consumed - kpi.physical > 5 ? 'var(--amber)' : 'var(--ink)' }}>
            {pct(kpi.consumed - kpi.physical)}
          </div>
          <div className="small muted">Consumido {pct(kpi.consumed)} · Avance {pct(kpi.physical)}</div>
        </div>
      </div>

      {/* TABS Y FILTROS */}
      <div className="card card-pad stack">
        <div className="tabs" role="tablist" aria-label="Estado">
          {[
            ['', 'Todos'],
            ['planning', 'Planificación'],
            ['active', 'Activos'],
            ['on_hold', 'En pausa'],
            ['completed', 'Completados'],
            ['canceled', 'Cancelados']
          ].map(([key, label]) => (
            <button
              key={key}
              role="tab"
              aria-selected={status === key}
              className={status === key ? 'active' : ''}
              onClick={() => { setStatus(key); setPage(0); }}
            >
              {label}
            </button>
          ))}
        </div>

        <div className="project-filters">
          <SearchInput value={q} onChange={(v) => { setQ(v); setPage(0); }} placeholder="Buscar por código o nombre..." aria-label="Buscar proyectos" />
          <Combo<any>
            items={contact ? [contact] : []}
            value={contact?.id ?? null}
            onChange={(c) => { setContact(c); setPage(0); }}
            label={(c) => c.name}
            placeholder="Filtrar por cliente"
            ariaLabel="Filtrar por cliente"
            search={async (term) => api.get<any[]>(`/contacts${qs({ q: term, role: 'client', limit: 20, page: 1 })}`)}
          />
          <label className="row small" style={{ alignItems: 'center', gap: 6, cursor: 'pointer' }}>
            <input type="checkbox" checked={archived} onChange={(e) => { setArchived(e.target.checked); setPage(0); }} />
            Ver archivados
          </label>
        </div>
      </div>

      {/* LISTADO DE TARJETAS DE PROYECTO */}
      {!data ? (
        <div className="project-grid">
          {[0, 1, 2].map((i) => <SkeletonCard key={i} height={220} />)}
        </div>
      ) : !rows.length ? (
        status || q || contact || archived ? (
          <p className="muted" style={{ padding: '24px 0', textAlign: 'center' }}>No hay proyectos con estos filtros.</p>
        ) : (
          <EducationalEmptyState
            title="Comienza tu primer proyecto presupuestado"
            icon={<HardHat size={28} />}
            subtitle="Cada proyecto tiene su propio centro de costo: las compras que le imputes forman su costo real."
            steps={[
              { step: 1, title: 'Define el proyecto', desc: 'Código, cliente, responsable y fechas de ejecución.' },
              { step: 2, title: 'Estructura el presupuesto', desc: 'Capítulos WBS y partidas con costo y precio unitario.' },
              { step: 3, title: 'Controla la ejecución', desc: 'Imputa compras al centro de costo y registra el avance físico.' }
            ]}
            action={writable ? (
              <button className="btn primary" onClick={() => setCreating(true)}>
                <Plus size={16} /> Nuevo proyecto
              </button>
            ) : undefined}
          />
        )
      ) : (
        <div className="project-grid">
          {rows.map((p) => {
            const consumed = p.budget_cost ? (p.actual_cost / p.budget_cost) * 100 : 0;
            return (
              <article key={p.id} className="card card-pad stack project-card">
                <div className="row between" style={{ alignItems: 'center' }}>
                  <span className="mono small" style={{ background: 'var(--slate-100)', padding: '2px 6px', borderRadius: 4, fontWeight: 700 }}>
                    {p.code}
                  </span>
                  <Badge status={p.status} />
                </div>

                <h2 className="project-card-title">{p.name}</h2>
                <div className="small muted" style={{ display: 'flex', alignItems: 'center', gap: 6 }}>
                  <Building2 size={13} />
                  <span>{p.contact_name || 'Proyecto interno'}</span>
                </div>

                <div className="stack" style={{ gap: 8, margin: '4px 0' }}>
                  <Bar label="Avance Físico" value={p.physical_progress} tone="success" />
                  <Bar label="Presupuesto Consumido" value={consumed} tone={costTone(consumed)} />
                </div>

                {consumed > p.physical_progress + 10 && (
                  <div className="project-alert">
                    <AlertTriangle size={14} aria-hidden />
                    <span>Desvío: costo supera al avance físico por {pct(consumed - p.physical_progress)}.</span>
                  </div>
                )}

                <dl className="project-figures">
                  <div>
                    <dt>Presupuesto</dt>
                    <dd>{money(p.budget_cost)}</dd>
                  </div>
                  <div>
                    <dt>Costo Real</dt>
                    <dd style={{ color: 'var(--primary)' }}>{money(p.actual_cost)}</dd>
                  </div>
                  <div>
                    <dt>Margen Prev.</dt>
                    <dd>{money(p.budget_price - p.budget_cost)}</dd>
                  </div>
                </dl>

                <div className="row end" style={{ marginTop: 'auto', paddingTop: 6 }}>
                  <Link to={`/proyectos/${p.id}`} className="btn sm" style={{ display: 'inline-flex', alignItems: 'center', gap: 6, fontWeight: 650 }}>
                    Ver proyecto <ArrowRight size={14} />
                  </Link>
                </div>
              </article>
            );
          })}
        </div>
      )}

      {data && data.total > size && (
        <div className="row between" style={{ alignItems: 'center' }}>
          <span className="small muted">{page * size + 1}–{Math.min(data.total, (page + 1) * size)} de {data.total}</span>
          <div className="row" style={{ gap: 8 }}>
            <button className="btn sm" disabled={!page} onClick={() => setPage(page - 1)}>Anterior</button>
            <button className="btn sm" disabled={(page + 1) * size >= data.total} onClick={() => setPage(page + 1)}>Siguiente</button>
          </div>
        </div>
      )}

      {creating && <ProjectForm onClose={() => setCreating(false)} onSaved={(p) => nav(`/proyectos/${p.id}`)} />}
    </div>
  );
}

// ---------- Crear / editar ----------
function ProjectForm({ project, onClose, onSaved }: { project?: any; onClose: () => void; onSaved: (p: any) => void }) {
  const [f, setF] = useState<any>(() => ({
    code: project?.code || '',
    name: project?.name || '',
    description: project?.description || '',
    contact_id: project?.contact_id ?? null,
    manager_user_id: project?.manager_user_id ?? '',
    start_date: project?.start_date || '',
    end_date: project?.end_date || ''
  }));
  const [contact, setContact] = useState<any>(project?.contact_id ? { id: project.contact_id, name: project.contact_name || 'Cliente' } : null);
  const [users, setUsers] = useState<any[]>([]);
  const [error, setError] = useState('');
  const [busy, setBusy] = useState(false);

  useEffect(() => {
    api.get<any[]>('/users').then(setUsers).catch(() => setUsers([]));
  }, []);

  const set = (k: string, v: unknown) => setF((c: any) => ({ ...c, [k]: v }));

  const save = async (e: React.FormEvent) => {
    e.preventDefault();
    setBusy(true);
    setError('');
    const body = {
      ...f,
      contact_id: f.contact_id || null,
      manager_user_id: f.manager_user_id ? Number(f.manager_user_id) : null,
      start_date: f.start_date || null,
      end_date: f.end_date || null
    };
    if (project) delete body.code;
    try {
      onSaved(project ? await api.put(`/projects/${project.id}`, body) : await api.post('/projects', body));
      onClose();
    } catch (err: any) {
      setError(err.message);
    } finally {
      setBusy(false);
    }
  };

  return (
    <Modal title={project ? 'Editar Proyecto' : 'Nuevo Proyecto'} onClose={onClose}>
      <form className="stack" onSubmit={save}>
        {error && <div role="alert"><ErrorBox error={error} /></div>}
        <div className="project-form-grid">
          <label className="field">
            <span style={{ fontSize: 13, fontWeight: 700 }}>Código *</span>
            <input className="input" required maxLength={30} readOnly={!!project} placeholder="PRY-2026-001" value={f.code} onChange={(e) => set('code', e.target.value)} />
          </label>
          <label className="field span2">
            <span style={{ fontSize: 13, fontWeight: 700 }}>Nombre del Proyecto *</span>
            <input className="input" required maxLength={150} placeholder="Ej. Construcción Nave Industrial..." value={f.name} onChange={(e) => set('name', e.target.value)} />
          </label>
          <div className="field span2">
            <span style={{ fontSize: 13, fontWeight: 700 }}>Cliente / Empresa</span>
            <Combo<any>
              items={contact ? [contact] : []}
              value={contact?.id ?? null}
              label={(c) => c.name}
              meta={(c) => c.identification || ''}
              placeholder="Proyecto interno (sin cliente)"
              ariaLabel="Cliente del proyecto"
              search={async (term) => (await api.get<any[]>(`/contacts${qs({ q: term, role: 'client', active: 1, limit: 20, page: 1 })}`)).filter((c) => c.is_client)}
              onChange={(c) => { setContact(c); set('contact_id', c?.id ?? null); }}
            />
          </div>
          <label className="field">
            <span style={{ fontSize: 13, fontWeight: 700 }}>Responsable / Project Manager</span>
            <select className="input" value={f.manager_user_id} onChange={(e) => set('manager_user_id', e.target.value)}>
              <option value="">Sin responsable</option>
              {users.map((u) => <option key={u.id} value={u.id}>{u.name}</option>)}
            </select>
          </label>
          <label className="field">
            <span style={{ fontSize: 13, fontWeight: 700 }}>Fecha Inicial</span>
            <input className="input" type="date" value={f.start_date} onChange={(e) => set('start_date', e.target.value)} />
          </label>
          <label className="field">
            <span style={{ fontSize: 13, fontWeight: 700 }}>Fecha Final (Estimada)</span>
            <input className="input" type="date" min={f.start_date || undefined} value={f.end_date} onChange={(e) => set('end_date', e.target.value)} />
          </label>
          <label className="field span3">
            <span style={{ fontSize: 13, fontWeight: 700 }}>Descripción / Alcance del Proyecto</span>
            <textarea className="input" rows={3} maxLength={2000} placeholder="Detalles de la obra, especificaciones, ubicación..." value={f.description} onChange={(e) => set('description', e.target.value)} />
          </label>
        </div>
        <div className="row end wrap" style={{ gap: 8, marginTop: 12 }}>
          <button type="button" className="btn" onClick={onClose}>Cancelar</button>
          <button className="btn primary" disabled={busy}>{busy ? 'Guardando...' : project ? 'Guardar Cambios' : 'Crear Proyecto'}</button>
        </div>
      </form>
    </Modal>
  );
}

// ---------- Ficha ----------
export function ProjectDetail() {
  return <ModuleGate><ProjectView /></ModuleGate>;
}

function ProjectView() {
  const { id } = useParams();
  const can = useCan();
  const writable = can('projects', 'write');
  const toast = useToast();
  const [project, setProject] = useState<any>(null);
  const [error, setError] = useState('');
  const [tab, setTab] = useState<'summary' | 'budget' | 'lines' | 'progress'>('summary');
  const [editing, setEditing] = useState(false);

  const load = () => api.get(`/projects/${id}`).then(setProject).catch((e) => setError(e.message));

  useEffect(() => {
    load();
  }, [id]);

  if (error && !project) return <ErrorBox error={error} />;
  if (!project) return <Loading />;

  const changeStatus = async (to: string, message: string) => {
    if (!confirm(message)) return;
    try {
      await api.put(`/projects/${project.id}`, { status: to });
      toast('Estado actualizado exitosamente');
      load();
    } catch (e: any) {
      toast(e.message, 'error');
    }
  };

  const closed = ['completed', 'canceled'].includes(project.status);

  return (
    <div className="stack projects">
      <div>
        <Link to="/proyectos" className="btn sm ghost" style={{ display: 'inline-flex', alignItems: 'center', gap: 6, paddingLeft: 0 }}>
          <ArrowLeft size={14} /> Volver al listado de proyectos
        </Link>
      </div>

      <PageHeader
        title={
          <div style={{ display: 'flex', alignItems: 'center', gap: 10, flexWrap: 'wrap' }}>
            <span className="mono" style={{ background: 'var(--slate-100)', padding: '2px 8px', borderRadius: 6, fontSize: 16 }}>
              {project.code}
            </span>
            <span>{project.name}</span>
            <Badge status={project.status} />
          </div>
        }
        sub={`${project.contact_name ? `Cliente: ${project.contact_name} · ` : ''}${project.start_date ? `Inicio: ${fdate(project.start_date)}` : ''}${project.end_date ? ` – Fin: ${fdate(project.end_date)}` : ''}${project.archived_at ? ' · [Archivado]' : ''}`}
        actions={
          writable ? (
            <div className="row wrap" style={{ gap: 8 }}>
              {(ACTIONS[project.status] || []).map((a) => (
                <button key={a.to} className="btn" onClick={() => changeStatus(a.to, a.confirm)}>
                  {a.label}
                </button>
              ))}
              {!closed && (
                <button className="btn" onClick={() => changeStatus('completed', `¿Completar el proyecto? ${CLOSE_WARNING}`)}>
                  Completar
                </button>
              )}
              {!closed && (
                <button className="btn danger" onClick={() => changeStatus('canceled', `¿Cancelar el proyecto? ${CLOSE_WARNING}`)}>
                  Cancelar proyecto
                </button>
              )}
              {closed && !project.archived_at && (
                <button
                  className="btn"
                  onClick={async () => {
                    if (!confirm('¿Archivar el proyecto? Dejará de aparecer en la lista.')) return;
                    try {
                      await api.post(`/projects/${project.id}/archive`);
                      load();
                    } catch (e: any) {
                      toast(e.message, 'error');
                    }
                  }}
                >
                  Archivar
                </button>
              )}
              <button className="btn" onClick={() => setEditing(true)}>Editar</button>
            </div>
          ) : undefined
        }
      />

      <div className="tabs" role="tablist">
        {[
          ['summary', 'Resumen Ejecutivo'],
          ['budget', 'Presupuesto WBS'],
          ['lines', 'Control por Partida'],
          ['progress', 'Avance Físico']
        ].map(([key, label]) => (
          <button
            key={key}
            role="tab"
            aria-selected={tab === key}
            className={tab === key ? 'active' : ''}
            onClick={() => setTab(key as any)}
          >
            {label}
          </button>
        ))}
      </div>

      {tab === 'summary' && <SummaryTab project={project} />}
      {tab === 'budget' && <BudgetTab project={project} writable={writable && !closed} onChanged={load} />}
      {tab === 'lines' && <LinesReportTab project={project} />}
      {tab === 'progress' && <ProgressTab project={project} writable={writable} />}
      {editing && <ProjectForm project={project} onClose={() => setEditing(false)} onSaved={() => load()} />}
    </div>
  );
}

function SummaryTab({ project }: { project: any }) {
  const { isSimple } = useUiMode();
  const [from, setFrom] = useState('');
  const [to, setTo] = useState('');
  const [s, setS] = useState<any>(null);
  const [error, setError] = useState('');
  const [detail, setDetail] = useState<'actual_cost' | 'committed' | 'paid' | 'invoiced'>('actual_cost');

  useEffect(() => {
    setS(null);
    api.get(`/projects/${project.id}/summary${qs({ detail: 1, from: from || undefined, to: to || undefined })}`)
      .then(setS)
      .catch((e) => setError(e.message));
  }, [project.id, from, to]);

  if (error) return <ErrorBox error={error} />;
  if (!s) return <Loading />;

  const consumed = s.budget_cost ? (s.actual_cost / s.budget_cost) * 100 : 0;
  const docLink = (type: string | null, id: number, text: string) => (type && DOC_LABELS[type] ? <Link to={`${DOC_LABELS[type].path}/${id}`}>{text}</Link> : <>{text}</>);
  const tabs = ([
    ['actual_cost', 'Costo Real'],
    ['committed', 'Comprometido (Órdenes)'],
    ['paid', 'Pagado'],
    ['invoiced', 'Facturado']
  ] as const).filter(([k]) => !isSimple || !['committed', 'paid'].includes(k));

  const rows: any[] = s.detail?.[detail] || [];

  return (
    <div className="stack">
      <div className="project-filters">
        <label className="field" style={{ margin: 0 }}>
          <span style={{ fontSize: 12, fontWeight: 600 }}>Fecha Desde</span>
          <input className="input" type="date" value={from} onChange={(e) => setFrom(e.target.value)} />
        </label>
        <label className="field" style={{ margin: 0 }}>
          <span style={{ fontSize: 12, fontWeight: 600 }}>Fecha Hasta</span>
          <input className="input" type="date" value={to} onChange={(e) => setTo(e.target.value)} />
        </label>
      </div>

      <div className="project-kpis">
        {[
          ['Presupuesto (Costo)', money(s.budget_cost)],
          ['Presupuesto (Precio)', money(s.budget_price)],
          ['Comprometido', money(s.committed)],
          ['Costo Real', money(s.actual_cost)],
          ['Pagado', money(s.paid)],
          ['Facturado', money(s.invoiced)],
          ['Margen Presupuestado', money(s.margin_budget)],
          ['Margen Real', money(s.margin_actual)]
        ].map(([label, value]) => (
          <div key={label} className="card kpi">
            <div className="label">{label}</div>
            <div className="value">{value}</div>
          </div>
        ))}
      </div>

      <div className="card card-pad stack">
        <h3 style={{ fontSize: 15, marginBottom: 8 }}>Indicadores de Ejecución</h3>
        <Bar label="Avance Físico Ponderado" value={s.physical_progress} tone="success" />
        <Bar label="Presupuesto Consumido (Costo Real ÷ Presupuesto)" value={consumed} tone={costTone(consumed)} />
        <div className="small muted">
          Avance financiero: <strong>{pct(s.financial_progress)}</strong>. Semáforo de alerta: verde bajo 95%, ámbar entre 95% y 100%, rojo al superar el 100%.
        </div>
      </div>

      <div className="card card-pad stack">
        <div className="tabs" role="tablist" aria-label="Detalle">
          {tabs.map(([key, label]) => (
            <button
              key={key}
              role="tab"
              aria-selected={detail === key}
              className={detail === key ? 'active' : ''}
              onClick={() => setDetail(key)}
            >
              {label}
            </button>
          ))}
        </div>

        {!rows.length ? (
          <p className="muted" style={{ padding: '16px 0', textAlign: 'center' }}>No hay registros en este renglón para el período.</p>
        ) : (
          <div className="table-wrap">
            <table className="table">
              <thead>
                <tr>
                  <th>Fecha</th>
                  <th>Documento Imputado</th>
                  <th className="num">Importe (DOP)</th>
                </tr>
              </thead>
              <tbody>
                {rows.map((r, i) => (
                  <tr key={i}>
                    <td>{fdate(r.date)}</td>
                    <td>
                      {detail === 'actual_cost'
                        ? docLink(r.doc_type, r.ref_id, r.description)
                        : detail === 'paid'
                        ? <>{r.number} → {docLink(r.doc_type, r.doc_id, r.doc_number || `#${r.doc_id}`)}</>
                        : detail === 'committed'
                        ? docLink('purchase_order', r.id, r.number || `#${r.id}`)
                        : docLink(r.doc_type, r.id, `${DOC_LABELS[r.doc_type]?.one || r.doc_type} ${r.number || ''}`)}
                    </td>
                    <td className="num" style={{ fontWeight: 700, fontVariantNumeric: 'tabular-nums' }}>
                      {money(r.amount ?? r.total)}
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        )}
        <p className="small muted" style={{ margin: '8px 0 0' }}>
          El costo real proviene de las compras y gastos imputados al centro de costo de este proyecto en el libro contable.
        </p>
      </div>
    </div>
  );
}

// ---------- Presupuesto ----------
type Line = {
  line_key?: string;
  code: string;
  description: string;
  unit: string;
  quantity: number | string;
  unit_cost: number | string;
  unit_price: number | string;
  apu_version_id?: number | null;
  apu_code?: string;
  apu_version_no?: number;
  apu_current_version_id?: number | null;
};

type Chapter = {
  code: string;
  name: string;
  lines: Line[];
  open?: boolean;
};

const toChapters = (v: any): Chapter[] => v.chapters.map((c: any) => ({
  code: c.code,
  name: c.name,
  open: true,
  lines: c.lines.map((l: any) => ({
    line_key: l.line_key,
    code: l.code,
    description: l.description,
    unit: l.unit,
    quantity: l.quantity,
    unit_cost: l.unit_cost,
    unit_price: l.unit_price,
    apu_version_id: l.apu_version_id ?? null,
    apu_code: l.apu_code,
    apu_version_no: l.apu_version_no,
    apu_current_version_id: l.apu_current_version_id ?? null
  }))
}));

const blankLine = (chapterCode: string, n: number): Line => ({
  code: `${chapterCode}.${n}`,
  description: '',
  unit: 'ud',
  quantity: 1,
  unit_cost: 0,
  unit_price: 0
});

const newChapter = (n: number): Chapter => {
  const code = String(n).padStart(2, '0');
  return { code, name: n === 1 ? 'Obras Preliminares' : 'Nuevo Capítulo', open: true, lines: [blankLine(code, 1)] };
};

const lineCost = (l: Line) => round2(Number(l.quantity || 0) * Number(l.unit_cost || 0));
const linePrice = (l: Line) => round2(Number(l.quantity || 0) * Number(l.unit_price || 0));

function BudgetTab({ project, writable, onChanged }: { project: any; writable: boolean; onChanged: () => void }) {
  const { isSimple } = useUiMode();
  const toast = useToast();
  const versions: any[] = project.versions || [];
  const [vid, setVid] = useState<number>(() => (versions.find((v) => v.status === 'draft') || versions.find((v) => v.id === project.current_version_id) || versions[0])?.id);
  const [version, setVersion] = useState<any>(null);
  const [chapters, setChapters] = useState<Chapter[]>([]);
  const [error, setError] = useState('');
  const [busy, setBusy] = useState(false);
  const [dirty, setDirty] = useState(false);
  const [comparing, setComparing] = useState(false);
  const [reload, setReload] = useState(0);
  const apuEnabled = useModule('apu');
  const [pickApu, setPickApu] = useState<{ ci: number; li: number } | null>(null);

  useEffect(() => {
    if (!vid) return;
    setVersion(null);
    api.get(`/projects/${project.id}/versions/${vid}`)
      .then((v) => {
        setVersion(v);
        setDirty(false);
        setChapters(toChapters(v));
      })
      .catch((e) => setError(e.message));
  }, [vid, project.id, reload]);

  if (!vid) return <p className="muted">Sin versiones registradas.</p>;
  if (!version) return error ? <ErrorBox error={error} /> : <Loading />;

  const editable = writable && version.status === 'draft';
  const totals = chapters.map((c) => ({
    cost: round2(c.lines.reduce((s, l) => s + lineCost(l), 0)),
    price: round2(c.lines.reduce((s, l) => s + linePrice(l), 0))
  }));
  const totalCost = round2(totals.reduce((s, t) => s + t.cost, 0));
  const totalPrice = round2(totals.reduce((s, t) => s + t.price, 0));

  const update = (fn: (cs: Chapter[]) => Chapter[]) => {
    setChapters(fn);
    setDirty(true);
  };

  const setLine = (ci: number, li: number, k: keyof Line, v: string) => update((cs) => cs.map((c, i) => i !== ci ? c : {
    ...c,
    lines: c.lines.map((l, j) => j !== li ? l : { ...l, [k]: v })
  }));

  const payload = (cs: Chapter[] = chapters) => ({
    chapters: cs.map((c, ci) => ({
      code: c.code,
      name: c.name,
      sort: ci,
      lines: c.lines.map((l, li) => ({
        line_key: l.line_key,
        code: l.code,
        description: l.description,
        unit: l.unit,
        apu_version_id: l.apu_version_id ?? null,
        quantity: Number(l.quantity),
        unit_cost: Number(l.unit_cost),
        unit_price: Number(l.unit_price),
        sort: li
      }))
    }))
  });

  const saveWith = (cs: Chapter[]) => run(async () => {
    const v = await api.put(`/projects/${project.id}/versions/${vid}`, payload(cs));
    setVersion(v);
    setChapters(toChapters(v));
    setDirty(false);
  });

  const setApu = (ci: number, li: number, patch: Partial<Line>) => saveWith(chapters.map((c, i) => i !== ci ? c : {
    ...c,
    lines: c.lines.map((l, j) => j !== li ? l : { ...l, ...patch })
  }));

  const run = async (fn: () => Promise<void>) => {
    setBusy(true);
    setError('');
    try {
      await fn();
    } catch (e: any) {
      setError(e.message);
    } finally {
      setBusy(false);
    }
  };

  const save = () => run(async () => {
    const v = await api.put(`/projects/${project.id}/versions/${vid}`, payload());
    setVersion(v);
    setChapters(toChapters(v));
    setDirty(false);
    toast('Borrador guardado exitosamente');
  });

  const approve = () => run(async () => {
    if (dirty) {
      await api.put(`/projects/${project.id}/versions/${vid}`, payload());
      setDirty(false);
    }
    let reason: string | null = null;
    if (version.version_no > 1) {
      reason = prompt('Motivo del cambio de presupuesto (obligatorio)');
      if (!reason?.trim()) return;
    } else if (!confirm('¿Aprobar el presupuesto? La versión aprobada ya no se podrá modificar.')) {
      return;
    }
    await api.post(`/projects/${project.id}/versions/${vid}/approve`, { reason });
    toast('Presupuesto aprobado exitosamente');
    setReload((n) => n + 1);
    onChanged();
  });

  const newVersion = () => run(async () => {
    const v = await api.post(`/projects/${project.id}/versions`);
    onChanged();
    setVid(v.id);
  });

  const exportCsv = () => {
    const rows = chapters.flatMap((c) => c.lines.map((l) => ({
      chapter: `${c.code} ${c.name}`,
      code: l.code,
      description: l.description,
      unit: l.unit,
      quantity: l.quantity,
      unit_cost: l.unit_cost,
      total_cost: lineCost(l),
      unit_price: l.unit_price,
      total_price: linePrice(l)
    }))).map((r) => Object.fromEntries(Object.entries(r).map(([k, v]) => [k, safeCell(v)])));

    downloadText(
      `presupuesto-${project.code}-v${version.version_no}.csv`,
      '\uFEFF' + toCSV(rows, [
        ['chapter', 'Capítulo'],
        ['code', 'Código'],
        ['description', 'Descripción'],
        ['unit', 'Unidad'],
        ['quantity', 'Cantidad'],
        ['unit_cost', 'Costo unitario'],
        ['total_cost', 'Costo total'],
        ['unit_price', 'Precio unitario'],
        ['total_price', 'Precio total']
      ].map(([key, label]) => ({ key, label }))),
      'text/csv'
    );
  };

  const hasDraft = versions.some((v) => v.status === 'draft');
  const lineCount = chapters.reduce((n, c) => n + c.lines.filter((l) => Number(l.quantity) > 0 && String(l.description).trim()).length, 0);
  const approveHint = lineCount ? '' : 'Agrega al menos una partida con descripción y cantidad para aprobar.';

  return (
    <div className="stack">
      {error && <div role="alert"><ErrorBox error={error} /></div>}

      {/* HEADER DE VERSIÓN Y TOTALES */}
      <div className="card card-pad project-budget-head">
        <label className="field" style={{ margin: 0 }}>
          <span style={{ fontSize: 12, fontWeight: 700 }}>Versión de Presupuesto</span>
          <select
            className="input"
            value={vid}
            onChange={(e) => {
              if (!dirty || confirm('Hay cambios sin guardar. ¿Descartarlos?')) {
                setVid(Number(e.target.value));
              }
            }}
            style={{ fontWeight: 650 }}
          >
            {versions.map((v) => (
              <option key={v.id} value={v.id}>
                v{v.version_no} · {v.status === 'draft' ? 'Borrador' : v.status === 'approved' ? 'Vigente' : 'Reemplazada'}{v.label ? ` · ${v.label}` : ''}
              </option>
            ))}
          </select>
        </label>

        <div>
          <div className="small muted">Costo Total Presupuestado</div>
          <strong style={{ fontSize: 16, fontVariantNumeric: 'tabular-nums' }}>{money(totalCost)}</strong>
        </div>

        <div>
          <div className="small muted">Precio de Venta Presupuestado</div>
          <strong style={{ fontSize: 16, fontVariantNumeric: 'tabular-nums', color: 'var(--primary)' }}>{money(totalPrice)}</strong>
        </div>

        <div>
          <div className="small muted">Margen Proyectado</div>
          <strong style={{ fontSize: 16, fontVariantNumeric: 'tabular-nums', color: 'var(--green)' }}>
            {money(totalPrice - totalCost)} <small style={{ fontSize: 12 }}>({totalPrice ? pct(((totalPrice - totalCost) / totalPrice) * 100) : '—'})</small>
          </strong>
        </div>

        <div className="row wrap" style={{ gap: 8, justifyContent: 'flex-end' }}>
          {editable && (
            <>
              <button className="btn" disabled={busy} onClick={save} style={{ display: 'inline-flex', alignItems: 'center', gap: 6 }}>
                <Save size={15} /> Guardar borrador
              </button>
              <button
                className="btn primary"
                disabled={busy || !lineCount}
                title={approveHint || undefined}
                aria-describedby={approveHint ? 'budget-approve-hint' : undefined}
                onClick={approve}
                style={{ display: 'inline-flex', alignItems: 'center', gap: 6 }}
              >
                <CheckCircle2 size={15} /> Aprobar
              </button>
            </>
          )}
          {writable && !hasDraft && version.status !== 'draft' && (
            <button className="btn" disabled={busy} onClick={newVersion} style={{ display: 'inline-flex', alignItems: 'center', gap: 6 }}>
              <Plus size={15} /> Nueva versión
            </button>
          )}
          {!isSimple && versions.length > 1 && (
            <button className="btn" onClick={() => setComparing(true)}>
              Comparar versiones
            </button>
          )}
          <button className="btn" onClick={exportCsv} style={{ display: 'inline-flex', alignItems: 'center', gap: 6 }}>
            <Download size={15} /> Exportar CSV
          </button>
        </div>
      </div>

      {editable && approveHint && chapters.length > 0 && (
        <p id="budget-approve-hint" className="small muted" style={{ margin: '-10px 0 0', paddingLeft: 4 }}>
          {approveHint}
        </p>
      )}

      {totalPrice < totalCost && (
        <div className="alert warning" role="status">
          <AlertTriangle size={15} aria-hidden /> El precio total es menor que el costo estimado: el margen proyectado es negativo.
        </div>
      )}

      {version.reason && (
        <p className="small muted" style={{ margin: '-10px 0 0', paddingLeft: 4 }}>
          Motivo registrado: <em>"{version.reason}"</em>
        </p>
      )}

      <datalist id="project-units">{UNITS.map((u) => <option key={u} value={u} />)}</datalist>

      {/* CAPÍTULOS WBS */}
      {chapters.map((c, ci) => (
        <section key={ci} className="project-chapter">
          <header className="project-chapter-head">
            <button
              className="btn ghost sm"
              aria-expanded={c.open}
              aria-label={c.open ? 'Plegar capítulo' : 'Desplegar capítulo'}
              onClick={() => setChapters((cs) => cs.map((x, i) => i === ci ? { ...x, open: !x.open } : x))}
            >
              {c.open ? <ChevronDown size={16} /> : <ChevronRight size={16} />}
            </button>

            {editable ? (
              <>
                <input
                  className="input project-chapter-code"
                  aria-label="Código del capítulo"
                  value={c.code}
                  onChange={(e) => update((cs) => cs.map((x, i) => i === ci ? { ...x, code: e.target.value } : x))}
                />
                <input
                  className="input grow"
                  aria-label="Nombre del capítulo"
                  value={c.name}
                  onChange={(e) => update((cs) => cs.map((x, i) => i === ci ? { ...x, name: e.target.value } : x))}
                />
              </>
            ) : (
              <strong className="grow" style={{ fontSize: 14 }}>
                {c.code}. {c.name}
              </strong>
            )}

            <span className="small" style={{ fontWeight: 700, fontVariantNumeric: 'tabular-nums' }}>
              Subtotal: {money(totals[ci].cost)} <span className="muted">({totalCost ? pct((totals[ci].cost / totalCost) * 100) : '—'})</span>
            </span>

            {editable && (
              <button
                className="btn ghost sm danger"
                aria-label={`Quitar capítulo ${c.code}`}
                onClick={() => update((cs) => cs.filter((_, i) => i !== ci))}
              >
                <Trash2 size={15} />
              </button>
            )}
          </header>

          {c.open && (
            <div className="table-wrap">
              <table className="table project-lines">
                <thead>
                  <tr>
                    <th>Código</th>
                    <th>Descripción de la Partida</th>
                    <th>Unidad</th>
                    <th className="num">Cantidad</th>
                    <th className="num" title="Costo unitario">Costo Unit.</th>
                    <th className="num">Costo Total</th>
                    <th className="num" title="Precio unitario de venta">Precio Unit.</th>
                    <th className="num">Precio Total</th>
                    <th className="num">Margen %</th>
                    {editable && <th style={{ width: 44 }}><span className="sr-only">Acciones</span></th>}
                  </tr>
                </thead>
                <tbody>
                  {c.lines.map((l, li) => {
                    const cost = lineCost(l);
                    const price = linePrice(l);
                    const linked = !!l.apu_version_id;
                    const cell = (k: keyof Line, type = 'text', label = '') => editable && !(linked && (k === 'unit_cost' || k === 'unit_price')) ? (
                      <input
                        className={`input${type === 'number' ? ' num' : ''}`}
                        type={type}
                        aria-label={`${label} ${l.code || li + 1}`}
                        step={type === 'number' ? 'any' : undefined}
                        min={type === 'number' ? 0 : undefined}
                        list={k === 'unit' ? 'project-units' : undefined}
                        value={l[k] ?? ''}
                        onChange={(e) => setLine(ci, li, k, e.target.value)}
                      />
                    ) : (
                      <>{type === 'number' && k !== 'quantity' ? money(Number(l[k])) : String(l[k] ?? '')}</>
                    );

                    return (
                      <tr key={l.line_key || `n${li}`}>
                        <td data-label="Código">{cell('code', 'text', 'Código')}</td>
                        <td data-label="Descripción">
                          {cell('description', 'text', 'Descripción')}
                          {linked && (
                            <div className="project-apu-tag">
                              <span className="badge blue sm">APU {l.apu_code} v{l.apu_version_no}</span>
                              {editable && l.apu_current_version_id && l.apu_current_version_id !== l.apu_version_id && (
                                <button className="btn ghost sm" onClick={() => setApu(ci, li, { apu_version_id: l.apu_current_version_id })}>
                                  Actualizar a vigente
                                </button>
                              )}
                              {editable && (
                                <button className="btn ghost sm danger" onClick={() => setApu(ci, li, { apu_version_id: null })}>
                                  Desvincular APU
                                </button>
                              )}
                            </div>
                          )}
                          {!linked && editable && apuEnabled && (
                            <button className="btn ghost sm project-apu-link" onClick={() => setPickApu({ ci, li })}>
                              + Vincular APU
                            </button>
                          )}
                        </td>
                        <td data-label="Unidad">{cell('unit', 'text', 'Unidad')}</td>
                        <td data-label="Cantidad" className="num">{cell('quantity', 'number', 'Cantidad')}</td>
                        <td data-label="Costo unit." className="num">{cell('unit_cost', 'number', 'Costo unitario')}</td>
                        <td data-label="Costo total" className="num" style={{ fontWeight: 650 }}>{money(cost)}</td>
                        <td data-label="Precio unit." className="num">{cell('unit_price', 'number', 'Precio unitario')}</td>
                        <td data-label="Precio total" className="num" style={{ fontWeight: 700, color: 'var(--primary)' }}>{money(price)}</td>
                        <td data-label="Margen" className="num" style={{ color: price >= cost ? 'var(--green)' : 'var(--red)', fontWeight: 600 }}>
                          {price ? pct(((price - cost) / price) * 100) : '—'}
                        </td>
                        {editable && (
                          <td>
                            <button
                              className="btn ghost sm danger"
                              aria-label={`Quitar partida ${l.code || li + 1}`}
                              onClick={() => update((cs) => cs.map((x, i) => i !== ci ? x : { ...x, lines: x.lines.filter((_, j) => j !== li) }))}
                            >
                              <Trash2 size={15} />
                            </button>
                          </td>
                        )}
                      </tr>
                    );
                  })}
                </tbody>
              </table>
            </div>
          )}

          {c.open && editable && (
            <div className="card-pad" style={{ background: 'var(--slate-50)', borderTop: '1px solid var(--line)' }}>
              <button
                className="btn sm"
                onClick={() => update((cs) => cs.map((x, i) => i !== ci ? x : { ...x, lines: [...x.lines, blankLine(x.code, x.lines.length + 1)] }))}
                style={{ display: 'inline-flex', alignItems: 'center', gap: 6 }}
              >
                <Plus size={14} /> Agregar partida
              </button>
            </div>
          )}
        </section>
      ))}

      {editable && chapters.length > 0 && (
        <button
          className="btn outline"
          onClick={() => update((cs) => [...cs, newChapter(cs.length + 1)])}
          style={{ display: 'inline-flex', alignItems: 'center', gap: 6, alignSelf: 'flex-start' }}
        >
          <Plus size={15} /> Agregar nuevo capítulo
        </button>
      )}

      {!chapters.length && !editable && <p className="muted">Esta versión no contiene partidas presupuestadas.</p>}

      {!chapters.length && editable && (
        <div className="card card-pad stack project-budget-empty">
          <h2>Estructura el Presupuesto WBS</h2>
          <ol className="small">
            <li>El presupuesto se divide en <strong>capítulos</strong> (por ejemplo «Obras Preliminares», «Estructuras», «Terminaciones»).</li>
            <li>Cada capítulo contiene <strong>partidas</strong> con unidad, <strong>cantidad</strong>, <strong>costo unitario</strong> y <strong>precio unitario de venta</strong>.</li>
            <li>Puedes vincular partidas a matrices de <strong>APU</strong> aprobadas para sincronizar rendimientos e insumos.</li>
            <li>Guarda el borrador y, cuando esté revisado, procede a aprobarlo.</li>
          </ol>
          <div>
            <button className="btn primary" onClick={() => update(() => [newChapter(1)])} style={{ display: 'inline-flex', alignItems: 'center', gap: 6 }}>
              <Plus size={15} /> Iniciar primer capítulo
            </button>
          </div>
        </div>
      )}

      {comparing && <CompareModal project={project} versions={versions} onClose={() => setComparing(false)} />}
      {pickApu && (
        <ApuPicker
          onClose={() => setPickApu(null)}
          onPick={(a) => {
            const { ci, li } = pickApu;
            setPickApu(null);
            const l = chapters[ci].lines[li];
            setApu(ci, li, {
              apu_version_id: a.current_version_id,
              unit: a.unit,
              description: l.description || a.name
            });
          }}
        />
      )}
    </div>
  );
}

function CompareModal({ project, versions, onClose }: { project: any; versions: any[]; onClose: () => void }) {
  const [a, setA] = useState(versions[versions.length - 1]?.id);
  const [b, setB] = useState(versions[0]?.id);
  const [data, setData] = useState<any>(null);
  const [error, setError] = useState('');

  useEffect(() => {
    if (a && b && a !== b) {
      api.get(`/projects/${project.id}/versions/compare${qs({ a, b })}`)
        .then(setData)
        .catch((e) => setError(e.message));
    } else {
      setData(null);
    }
  }, [a, b]);

  const label = { added: 'Añadida', removed: 'Eliminada', changed: 'Cambiada' } as Record<string, string>;
  const sel = (value: number, set: (n: number) => void, name: string) => (
    <label className="field" style={{ margin: 0 }}>
      <span style={{ fontSize: 12, fontWeight: 700 }}>{name}</span>
      <select className="input" value={value} onChange={(e) => set(Number(e.target.value))}>
        {versions.map((v) => <option key={v.id} value={v.id}>v{v.version_no}</option>)}
      </select>
    </label>
  );

  return (
    <Modal title="Comparar Versiones de Presupuesto" size="xl" onClose={onClose}>
      <div className="stack">
        <div className="project-filters">
          {sel(a, setA, 'Versión Base (A)')}
          {sel(b, setB, 'Versión Comparada (B)')}
        </div>

        {error && <ErrorBox error={error} />}

        {a === b ? (
          <p className="muted" style={{ padding: '16px 0', textAlign: 'center' }}>Selecciona dos versiones distintas para contrastar partidas.</p>
        ) : !data ? (
          <Loading />
        ) : (
          <>
            <div className="card card-pad" style={{ background: 'var(--slate-50)', display: 'flex', justifyContent: 'space-between', alignItems: 'center' }}>
              <div>
                Costo Total: <strong>{money(data.a.total_cost)}</strong> → <strong>{money(data.b.total_cost)}</strong>
              </div>
              <div>
                Precio Total: <strong style={{ color: 'var(--primary)' }}>{money(data.a.total_price)}</strong> → <strong style={{ color: 'var(--primary)' }}>{money(data.b.total_price)}</strong>
              </div>
            </div>

            {!data.changes.length ? (
              <p className="muted" style={{ padding: '16px 0', textAlign: 'center' }}>No existen diferencias entre las versiones seleccionadas.</p>
            ) : (
              <div className="table-wrap">
                <table className="table">
                  <thead>
                    <tr>
                      <th>Tipo de Cambio</th>
                      <th>Partida</th>
                      <th className="num">Cantidad A → B</th>
                      <th className="num">Costo Unit. A → B</th>
                      <th className="num">Costo Total A → B</th>
                    </tr>
                  </thead>
                  <tbody>
                    {data.changes.map((c: any) => (
                      <tr key={c.line_key}>
                        <td>
                          <span className={`badge ${c.type === 'added' ? 'green' : c.type === 'removed' ? 'danger' : 'warning'}`}>
                            {label[c.type]}
                          </span>
                        </td>
                        <td style={{ fontWeight: 600 }}>{(c.b || c.a).code} {(c.b || c.a).description}</td>
                        <td className="num">{c.a?.quantity ?? '—'} → {c.b?.quantity ?? '—'}</td>
                        <td className="num">{c.a ? money(c.a.unit_cost) : '—'} → {c.b ? money(c.b.unit_cost) : '—'}</td>
                        <td className="num" style={{ fontWeight: 700 }}>{c.a ? money(c.a.total_cost) : '—'} → {c.b ? money(c.b.total_cost) : '—'}</td>
                      </tr>
                    ))}
                  </tbody>
                </table>
              </div>
            )}
          </>
        )}
      </div>
    </Modal>
  );
}

// ---------- Avance ----------
function ProgressTab({ project, writable }: { project: any; writable: boolean }) {
  const toast = useToast();
  const [lines, setLines] = useState<any[] | null>(null);
  const [history, setHistory] = useState<any[]>([]);
  const [f, setF] = useState({ line_key: '', date: today(), physical_pct: '', note: '' });
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState('');
  const open = ['active', 'on_hold'].includes(project.status);

  const load = async () => {
    try {
      const [v, h] = await Promise.all([
        project.current_version_id ? api.get(`/projects/${project.id}/versions/${project.current_version_id}`) : Promise.resolve({ chapters: [] }),
        api.get<any[]>(`/projects/${project.id}/progress`)
      ]);
      setLines(v.chapters.flatMap((c: any) => c.lines));
      setHistory(h);
    } catch (e: any) {
      setError(e.message);
    }
  };

  useEffect(() => {
    load();
  }, [project.id, project.current_version_id]);

  if (!lines) return error ? <ErrorBox error={error} /> : <Loading />;

  const last = (key: string) => history.find((h) => h.line_key === key);

  const submit = async (e: React.FormEvent) => {
    e.preventDefault();
    setBusy(true);
    setError('');
    try {
      await api.post(`/projects/${project.id}/progress`, { ...f, physical_pct: Number(f.physical_pct) });
      toast('Avance físico registrado exitosamente');
      setF({ ...f, physical_pct: '', note: '' });
      load();
    } catch (err: any) {
      setError(err.message);
    } finally {
      setBusy(false);
    }
  };

  if (!project.current_version_id) {
    return <p className="muted" style={{ padding: '24px 0', textAlign: 'center' }}>Aprueba una versión de presupuesto para registrar avances de obra.</p>;
  }

  return (
    <div className="stack">
      {writable && (
        <form className="card card-pad stack" onSubmit={submit}>
          <h2>Registrar Avance Físico de Obra</h2>
          {!open && <div className="alert info">Solo se registra avance en proyectos en estado activo o en pausa.</div>}
          {error && <div role="alert"><ErrorBox error={error} /></div>}
          <fieldset disabled={!open || busy} className="project-form-grid" style={{ border: 0, padding: 0, margin: 0 }}>
            <label className="field span2">
              <span style={{ fontSize: 13, fontWeight: 700 }}>Partida de Obra *</span>
              <select className="input" required value={f.line_key} onChange={(e) => setF({ ...f, line_key: e.target.value })}>
                <option value="">Selecciona una partida del presupuesto vigente</option>
                {lines.map((l) => (
                  <option key={l.line_key} value={l.line_key}>{l.code} · {l.description}</option>
                ))}
              </select>
            </label>
            <label className="field">
              <span style={{ fontSize: 13, fontWeight: 700 }}>Fecha del Informe *</span>
              <input className="input" type="date" required value={f.date} onChange={(e) => setF({ ...f, date: e.target.value })} />
            </label>
            <label className="field">
              <span style={{ fontSize: 13, fontWeight: 700 }}>Avance Acumulado (%) *</span>
              <input className="input num" type="number" required min={0} max={100} step="any" placeholder="0 - 100" value={f.physical_pct} onChange={(e) => setF({ ...f, physical_pct: e.target.value })} />
            </label>
            <label className="field span2">
              <span style={{ fontSize: 13, fontWeight: 700 }}>Bitácora / Observaciones</span>
              <input className="input" maxLength={500} placeholder="Detalles de inspección, cubicación o notas de obra..." value={f.note} onChange={(e) => setF({ ...f, note: e.target.value })} />
            </label>
            <div className="field span3 row end" style={{ marginTop: 8 }}>
              <button className="btn primary" disabled={busy || !open}>
                {busy ? 'Registrando...' : 'Registrar Avance'}
              </button>
            </div>
          </fieldset>
        </form>
      )}

      <div className="card" style={{ overflow: 'hidden' }}>
        <div className="table-wrap">
          <table className="table">
            <thead>
              <tr>
                <th>Partida</th>
                <th className="num">Costo Presupuestado</th>
                <th className="num">Último Avance Registrado</th>
                <th>Fecha Última Medición</th>
              </tr>
            </thead>
            <tbody>
              {lines.map((l) => {
                const h = last(l.line_key);
                return (
                  <tr key={l.line_key}>
                    <td style={{ fontWeight: 600 }}>{l.code} · {l.description}</td>
                    <td className="num">{money(l.total_cost)}</td>
                    <td className="num">
                      <strong style={{ color: h ? 'var(--green)' : 'var(--muted)', fontVariantNumeric: 'tabular-nums' }}>
                        {h ? pct(h.physical_pct) : '0.00 %'}
                      </strong>
                    </td>
                    <td>{h ? fdate(h.date) : '—'}</td>
                  </tr>
                );
              })}
            </tbody>
          </table>
        </div>
      </div>

      {history.length > 0 && (
        <div className="card card-pad stack">
          <h3 style={{ fontSize: 15, margin: 0 }}>Historial de Mediciones & Bitácora</h3>
          <div className="table-wrap">
            <table className="table">
              <thead>
                <tr>
                  <th>Fecha</th>
                  <th>Partida</th>
                  <th className="num">Avance Físico</th>
                  <th>Observaciones / Nota</th>
                </tr>
              </thead>
              <tbody>
                {history.map((h) => (
                  <tr key={h.id}>
                    <td>{fdate(h.date)}</td>
                    <td>{lines.find((l) => l.line_key === h.line_key)?.code || '—'}</td>
                    <td className="num" style={{ fontWeight: 700, color: 'var(--green)' }}>{pct(h.physical_pct)}</td>
                    <td style={{ color: 'var(--muted)' }}>{h.note || '—'}</td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        </div>
      )}
    </div>
  );
}

// ---------- APU (NM5) ----------
function ApuPicker({ onClose, onPick }: { onClose: () => void; onPick: (a: any) => void }) {
  const [q, setQ] = useState('');
  const [category, setCategory] = useState('Todas');
  const [rows, setRows] = useState<any[] | null>(null);
  const [error, setError] = useState('');

  useEffect(() => {
    api.get<any[]>(`/apu${qs({ q })}`)
      .then((r) => setRows(r.filter((a) => a.current_version_id)))
      .catch((e) => setError(e.message));
  }, [q]);

  const categories = useMemo(() => {
    if (!rows) return ['Todas'];
    const cats = Array.from(new Set(rows.map((r) => r.category).filter(Boolean)));
    return ['Todas', ...cats];
  }, [rows]);

  const filtered = useMemo(() => {
    if (!rows) return [];
    return rows.filter((r) => category === 'Todas' || r.category === category);
  }, [rows, category]);

  return (
    <Modal title="Catálogo de Análisis de Precios Unitarios (APU)" size="lg" onClose={onClose}>
      <div className="stack" style={{ gap: 14 }}>
        <div className="row wrap between" style={{ alignItems: 'center', gap: 10 }}>
          <div style={{ flex: 1, minWidth: 240 }}>
            <SearchInput value={q} onChange={setQ} placeholder="Buscar APU por código, insumo o descripción técnica..." aria-label="Buscar APU" />
          </div>
          <div className="row" style={{ gap: 6, flexWrap: 'wrap' }}>
            {categories.map((c) => (
              <button
                key={c}
                type="button"
                className={`btn sm ${category === c ? 'primary' : 'ghost'}`}
                style={{ fontSize: 12, padding: '4px 10px', borderRadius: 20 }}
                onClick={() => setCategory(c)}
              >
                {c}
              </button>
            ))}
          </div>
        </div>

        {error && <ErrorBox error={error} />}

        <p className="small muted" style={{ margin: 0 }}>
          Al vincular la partida, adoptará automáticamente la unidad de medida y el precio unitario oficial de la versión vigente aprobada del análisis técnico.
        </p>

        {!rows ? (
          <Loading />
        ) : !filtered.length ? (
          <p className="muted" style={{ padding: '24px 0', textAlign: 'center' }}>No hay análisis APU aprobados que coincidan con la búsqueda.</p>
        ) : (
          <div className="table-wrap" style={{ maxHeight: 380, overflowY: 'auto' }}>
            <table className="table">
              <thead>
                <tr>
                  <th>Código</th>
                  <th>Matriz Técnica / Partida</th>
                  <th>Categoría</th>
                  <th>Unidad</th>
                  <th className="num">Precio Unitario</th>
                  <th style={{ width: 140 }} />
                </tr>
              </thead>
              <tbody>
                {filtered.map((a) => (
                  <tr key={a.id}>
                    <td>
                      <span className="mono" style={{ fontWeight: 800, color: 'var(--brand)', background: 'var(--brand-50, var(--surface-2))', padding: '2px 6px', borderRadius: 4 }}>
                        {a.code}
                      </span>
                    </td>
                    <td>
                      <div style={{ fontWeight: 650 }}>{a.name}</div>
                      <div className="small muted">Versión vigente v{a.version_no}</div>
                    </td>
                    <td>{a.category ? <span className="badge gray sm">{a.category}</span> : '—'}</td>
                    <td><span className="badge sm">{a.unit}</span></td>
                    <td className="num" style={{ fontWeight: 800, color: 'var(--brand)' }}>{money(a.unit_price)}</td>
                    <td>
                      <button
                        className="btn sm primary"
                        style={{ display: 'inline-flex', alignItems: 'center', gap: 6, fontWeight: 700, width: '100%', justifyContent: 'center' }}
                        onClick={() => onPick(a)}
                      >
                        <Check size={14} /> Vincular
                      </button>
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        )}
      </div>
    </Modal>
  );
}

// ---------- Presupuesto frente a real por partida (NM5) ----------
function LinesReportTab({ project }: { project: any }) {
  const [r, setR] = useState<any>(null);
  const [error, setError] = useState('');

  useEffect(() => {
    api.get(`/projects/${project.id}/lines-report`)
      .then(setR)
      .catch((e) => setError(e.message));
  }, [project.id]);

  if (error) return <ErrorBox error={error} />;
  if (!r) return <Loading />;
  if (!r.rows.length) return <p className="muted" style={{ padding: '24px 0', textAlign: 'center' }}>Aprueba una versión de presupuesto para visualizar el control por partida.</p>;

  const tone = (p: number | null) => (p == null ? '' : p > 100 ? 'danger' : p >= 95 ? 'warning' : 'green');

  return (
    <div className="stack">
      <div className="card" style={{ overflow: 'hidden' }}>
        <div className="table-wrap">
          <table className="table">
            <thead>
              <tr>
                <th>Capítulo & Partida</th>
                <th className="num">Presupuesto (Costo)</th>
                <th className="num">Costo Real Imputado</th>
                <th className="num">Desvío</th>
                <th className="num">Consumido %</th>
                <th className="num">Avance Físico %</th>
              </tr>
            </thead>
            <tbody>
              {r.rows.map((x: any) => (
                <tr key={x.line_key}>
                  <td>
                    <span className="muted small" style={{ fontWeight: 700 }}>{x.chapter_code}</span>{' '}
                    <span style={{ fontWeight: 650 }}>{x.code}</span> · {x.description}
                  </td>
                  <td className="num">{money(x.total_cost)}</td>
                  <td className="num" style={{ fontWeight: 700 }}>{money(x.actual_cost)}</td>
                  <td className="num" style={{ color: x.variance > 0 ? 'var(--red)' : 'var(--green)', fontWeight: 650 }}>
                    {money(x.variance)}
                  </td>
                  <td className="num">
                    <span className={`badge ${tone(x.consumed_pct)}`}>
                      {pct(x.consumed_pct)}
                    </span>
                  </td>
                  <td className="num" style={{ fontWeight: 650 }}>{pct(x.physical_pct)}</td>
                </tr>
              ))}
              <tr>
                <td><em>Compras generales sin partida asignada</em></td>
                <td className="num">—</td>
                <td className="num" style={{ fontWeight: 600 }}>{money(r.unassigned)}</td>
                <td />
                <td />
                <td />
              </tr>
            </tbody>
            <tfoot>
              <tr>
                <th>Totales de Proyecto</th>
                <th className="num">{money(r.rows.reduce((s: number, x: any) => s + x.total_cost, 0))}</th>
                <th className="num" style={{ color: 'var(--primary)' }}>{money(r.actual_cost)}</th>
                <th />
                <th />
                <th />
              </tr>
            </tfoot>
          </table>
        </div>
      </div>
      <p className="small muted">
        El costo real por partida corresponde a las líneas de compra imputadas directamente a cada partida en compras/gastos. «Sin partida» agrupa compras al centro de costo sin partida específica e impuestos no deducibles.
      </p>
    </div>
  );
}
