import { useEffect, useMemo, useState } from 'react';
import { Link, useNavigate, useParams } from 'react-router-dom';
import { AlertTriangle, ChevronDown, ChevronRight, Download, HardHat, Plus, Trash2 } from 'lucide-react';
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
  active: { label: 'Activo', badge: 'success' },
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
const Badge = ({ status }: { status: string }) => <span className={`badge ${STATUS[status]?.badge || 'gray'}`}>{STATUS[status]?.label || status}</span>;
// Evita que un texto con =, +, @ o - se interprete como fórmula al abrir el CSV en Excel.
const safeCell = (v: unknown) => (typeof v === 'string' && /^[\s]*[=+@-]/.test(v) ? `'${v}` : v);

function Bar({ label, value, tone }: { label: string; value: number; tone: 'brand' | 'success' | 'warning' | 'danger' }) {
  const v = Math.max(0, Math.min(100, value || 0));
  return (
    <div className="project-bar">
      <div className="row between small"><span>{label}</span><strong>{pct(value)}</strong></div>
      <div className="project-bar-track" role="progressbar" aria-label={label} aria-valuemin={0} aria-valuemax={100} aria-valuenow={round2(v)}>
        <div className={`project-bar-fill tone-${tone}`} style={{ width: `${v}%` }} />
      </div>
    </div>
  );
}
const costTone = (ratio: number) => (ratio > 100 ? 'danger' : ratio >= 95 ? 'warning' : 'brand');

function ModuleGate({ children }: { children: React.ReactNode }) {
  const enabled = useModule('projects');
  if (!enabled) return (
    <div className="card card-pad stack" style={{ maxWidth: 560, margin: '48px auto', textAlign: 'center' }}>
      <HardHat size={32} aria-hidden style={{ margin: '0 auto' }} />
      <h1>Módulo no contratado</h1>
      <p className="muted">Proyectos y presupuestos no está activado para tu empresa. Contacta a soporte para activarlo.</p>
      <Link className="btn" to="/ayuda/nuevo">Contactar a soporte</Link>
    </div>
  );
  return <>{children}</>;
}

// ---------- Lista ----------
export function Projects() {
  return <ModuleGate><ProjectList /></ModuleGate>;
}
function ProjectList() {
  const can = useCan(); const writable = can('projects', 'write');
  const [status, setStatus] = useState(''), [contact, setContact] = useState<any>(null), [q, setQ] = useState(''), [archived, setArchived] = useState(false);
  const [page, setPage] = useState(0), size = 24;
  const [data, setData] = useState<{ rows: any[]; total: number } | null>(null), [error, setError] = useState('');
  const [creating, setCreating] = useState(false);
  const nav = useNavigate();
  const load = () => api.getPage(`/projects${qs({ status, contact_id: contact?.id, q, archived: archived ? 1 : undefined, limit: size, offset: page * size })}`)
    .then(setData).catch((e) => setError(e.message));
  useEffect(() => { setData(null); load(); }, [status, contact?.id, q, archived, page]);
  const rows = data?.rows || [];
  const kpi = useMemo(() => {
    const budget = rows.reduce((s, r) => s + r.budget_cost, 0), actual = rows.reduce((s, r) => s + r.actual_cost, 0);
    const physical = budget ? rows.reduce((s, r) => s + r.physical_progress * r.budget_cost, 0) / budget : 0;
    return { active: rows.filter((r) => r.status === 'active').length, onHold: rows.filter((r) => r.status === 'on_hold').length, budget, actual, consumed: budget ? (actual / budget) * 100 : 0, physical };
  }, [rows]);
  return (
    <div className="stack projects">
      <PageHeader title="Proyectos y presupuestos" sub="Planifica obras, controla partidas presupuestarias y monitorea costos reales."
        actions={writable ? <button className="btn primary" onClick={() => setCreating(true)}><Plus size={16} /> Nuevo proyecto</button> : undefined} />
      {error && <ErrorBox error={error} />}
      <div className="project-kpis">
        <div className="card kpi"><div className="label">Activos</div><div className="value">{kpi.active}</div><div className="small muted">{kpi.onHold} en pausa</div></div>
        <div className="card kpi"><div className="label">Presupuesto (costo)</div><div className="value">{money(kpi.budget)}</div></div>
        <div className="card kpi"><div className="label">Costo real</div><div className="value">{money(kpi.actual)}</div></div>
        <div className="card kpi"><div className="label">Desvío</div><div className="value">{pct(kpi.consumed - kpi.physical)}</div><div className="small muted">costo consumido {pct(kpi.consumed)} · avance {pct(kpi.physical)}</div></div>
      </div>
      <div className="card card-pad stack">
        <div className="tabs" role="tablist" aria-label="Estado">
          {[['', 'Todos'], ['planning', 'Planificación'], ['active', 'Activos'], ['on_hold', 'En pausa'], ['completed', 'Completados'], ['canceled', 'Cancelados']].map(([key, label]) => (
            <button key={key} role="tab" aria-selected={status === key} className={status === key ? 'active' : ''} onClick={() => { setStatus(key); setPage(0); }}>{label}</button>
          ))}
        </div>
        <div className="project-filters">
          <SearchInput value={q} onChange={(v) => { setQ(v); setPage(0); }} placeholder="Buscar por código o nombre" aria-label="Buscar proyectos" />
          <Combo<any> items={contact ? [contact] : []} value={contact?.id ?? null} onChange={(c) => { setContact(c); setPage(0); }} label={(c) => c.name} placeholder="Filtrar por cliente" ariaLabel="Filtrar por cliente"
            search={async (term) => api.get<any[]>(`/contacts${qs({ q: term, role: 'client', limit: 20, page: 1 })}`)} />
          <label className="row small"><input type="checkbox" checked={archived} onChange={(e) => { setArchived(e.target.checked); setPage(0); }} /> Ver archivados</label>
        </div>
      </div>
      {!data ? <div className="project-grid">{[0, 1, 2].map((i) => <SkeletonCard key={i} height={200} />)}</div>
        : !rows.length ? (status || q || contact || archived ? <p className="muted">No hay proyectos con estos filtros.</p> : (
          <EducationalEmptyState title="Comienza tu primer proyecto presupuestado" icon={<HardHat size={28} />}
            subtitle="Cada proyecto tiene su propio centro de costo: las compras que le imputes forman su costo real."
            steps={[{ step: 1, title: 'Define el proyecto', desc: 'Código, cliente, responsable y fechas.' },
              { step: 2, title: 'Estructura el presupuesto', desc: 'Capítulos y partidas con costo y precio.' },
              { step: 3, title: 'Controla la ejecución', desc: 'Imputa compras al centro de costo y registra el avance.' }]}
            action={writable ? <button className="btn primary" onClick={() => setCreating(true)}><Plus size={16} /> Nuevo proyecto</button> : undefined} />))
          : <div className="project-grid">{rows.map((p) => {
            const consumed = p.budget_cost ? (p.actual_cost / p.budget_cost) * 100 : 0;
            return (
              <article key={p.id} className="card card-pad stack project-card">
                <div className="row between"><span className="mono small">{p.code}</span><Badge status={p.status} /></div>
                <h2 className="project-card-title">{p.name}</h2>
                <div className="small muted">{p.contact_name || 'Proyecto interno'}</div>
                <Bar label="Avance físico" value={p.physical_progress} tone="success" />
                <Bar label="Costo consumido" value={consumed} tone={costTone(consumed)} />
                {consumed > p.physical_progress + 10 && <div className="small project-alert"><AlertTriangle size={14} aria-hidden /> El costo va {pct(consumed - p.physical_progress)} por delante del avance.</div>}
                <dl className="project-figures">
                  <div><dt>Presupuesto</dt><dd>{money(p.budget_cost)}</dd></div>
                  <div><dt>Costo real</dt><dd>{money(p.actual_cost)}</dd></div>
                  <div><dt>Margen presup.</dt><dd>{money(p.budget_price - p.budget_cost)}</dd></div>
                </dl>
                <Link to={`/proyectos/${p.id}`}>Ver proyecto →</Link>
              </article>
            );
          })}</div>}
      {data && data.total > size && <div className="row between">
        <span className="small muted">{page * size + 1}–{Math.min(data.total, (page + 1) * size)} de {data.total}</span>
        <div className="row"><button className="btn" disabled={!page} onClick={() => setPage(page - 1)}>Anterior</button><button className="btn" disabled={(page + 1) * size >= data.total} onClick={() => setPage(page + 1)}>Siguiente</button></div>
      </div>}
      {creating && <ProjectForm onClose={() => setCreating(false)} onSaved={(p) => nav(`/proyectos/${p.id}`)} />}
    </div>
  );
}

// ---------- Crear / editar ----------
function ProjectForm({ project, onClose, onSaved }: { project?: any; onClose: () => void; onSaved: (p: any) => void }) {
  const [f, setF] = useState<any>(() => ({ code: project?.code || '', name: project?.name || '', description: project?.description || '',
    contact_id: project?.contact_id ?? null, manager_user_id: project?.manager_user_id ?? '', start_date: project?.start_date || '', end_date: project?.end_date || '' }));
  const [contact, setContact] = useState<any>(project?.contact_id ? { id: project.contact_id, name: project.contact_name || 'Cliente' } : null);
  const [users, setUsers] = useState<any[]>([]), [error, setError] = useState(''), [busy, setBusy] = useState(false);
  useEffect(() => { api.get<any[]>('/users').then(setUsers).catch(() => setUsers([])); }, []);
  const set = (k: string, v: unknown) => setF((c: any) => ({ ...c, [k]: v }));
  const save = async (e: React.FormEvent) => {
    e.preventDefault(); setBusy(true); setError('');
    const body = { ...f, contact_id: f.contact_id || null, manager_user_id: f.manager_user_id ? Number(f.manager_user_id) : null, start_date: f.start_date || null, end_date: f.end_date || null };
    if (project) delete body.code;
    try { onSaved(project ? await api.put(`/projects/${project.id}`, body) : await api.post('/projects', body)); onClose(); }
    catch (err: any) { setError(err.message); } finally { setBusy(false); }
  };
  return (
    <Modal title={project ? 'Editar proyecto' : 'Nuevo proyecto'} onClose={onClose}>
      <form className="stack" onSubmit={save}>
        {error && <div role="alert"><ErrorBox error={error} /></div>}
        <div className="project-form-grid">
          <label className="field"><span>Código *</span><input className="input" required maxLength={30} readOnly={!!project} value={f.code} onChange={(e) => set('code', e.target.value)} /></label>
          <label className="field span2"><span>Nombre *</span><input className="input" required maxLength={150} value={f.name} onChange={(e) => set('name', e.target.value)} /></label>
          <div className="field span2"><span>Cliente</span>
            <Combo<any> items={contact ? [contact] : []} value={contact?.id ?? null} label={(c) => c.name} meta={(c) => c.identification || ''} placeholder="Proyecto interno (sin cliente)" ariaLabel="Cliente del proyecto"
              search={async (term) => (await api.get<any[]>(`/contacts${qs({ q: term, role: 'client', active: 1, limit: 20, page: 1 })}`)).filter((c) => c.is_client)}
              onChange={(c) => { setContact(c); set('contact_id', c?.id ?? null); }} />
          </div>
          <label className="field"><span>Responsable</span>
            <select className="input" value={f.manager_user_id} onChange={(e) => set('manager_user_id', e.target.value)}>
              <option value="">Sin responsable</option>{users.map((u) => <option key={u.id} value={u.id}>{u.name}</option>)}
            </select>
          </label>
          <label className="field"><span>Fecha inicial</span><input className="input" type="date" value={f.start_date} onChange={(e) => set('start_date', e.target.value)} /></label>
          <label className="field"><span>Fecha final</span><input className="input" type="date" min={f.start_date || undefined} value={f.end_date} onChange={(e) => set('end_date', e.target.value)} /></label>
          <label className="field span3"><span>Descripción</span><textarea className="input" maxLength={2000} value={f.description} onChange={(e) => set('description', e.target.value)} /></label>
        </div>
        <div className="row" style={{ justifyContent: 'flex-end' }}><button type="button" className="btn" onClick={onClose}>Cancelar</button><button className="btn primary" disabled={busy}>{busy ? 'Guardando…' : 'Guardar'}</button></div>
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
  const can = useCan(); const writable = can('projects', 'write');
  const toast = useToast();
  const [project, setProject] = useState<any>(null), [error, setError] = useState('');
  const [tab, setTab] = useState<'summary' | 'budget' | 'lines' | 'progress'>('summary'), [editing, setEditing] = useState(false);
  const load = () => api.get(`/projects/${id}`).then(setProject).catch((e) => setError(e.message));
  useEffect(() => { load(); }, [id]);
  if (error && !project) return <ErrorBox error={error} />;
  if (!project) return <Loading />;
  const changeStatus = async (to: string, message: string) => {
    if (!confirm(message)) return;
    try { await api.put(`/projects/${project.id}`, { status: to }); toast('Estado actualizado'); load(); } catch (e: any) { toast(e.message, 'error'); }
  };
  const closed = ['completed', 'canceled'].includes(project.status);
  return (
    <div className="stack projects">
      <div className="small"><Link to="/proyectos">Proyectos</Link></div>
      <PageHeader title={<span className="row wrap">{project.name} <Badge status={project.status} /></span>}
        sub={`${project.code}${project.start_date ? ` · ${fdate(project.start_date)}` : ''}${project.end_date ? ` – ${fdate(project.end_date)}` : ''}${project.archived_at ? ' · Archivado' : ''}`}
        actions={writable ? <div className="row wrap">
          {(ACTIONS[project.status] || []).map((a) => <button key={a.to} className="btn" onClick={() => changeStatus(a.to, a.confirm)}>{a.label}</button>)}
          {!closed && <button className="btn" onClick={() => changeStatus('completed', `¿Completar el proyecto? ${CLOSE_WARNING}`)}>Completar</button>}
          {!closed && <button className="btn danger" onClick={() => changeStatus('canceled', `¿Cancelar el proyecto? ${CLOSE_WARNING}`)}>Cancelar proyecto</button>}
          {closed && !project.archived_at && <button className="btn" onClick={async () => { if (!confirm('¿Archivar el proyecto? Dejará de aparecer en la lista.')) return; try { await api.post(`/projects/${project.id}/archive`); load(); } catch (e: any) { toast(e.message, 'error'); } }}>Archivar</button>}
          <button className="btn" onClick={() => setEditing(true)}>Editar</button>
        </div> : undefined} />
      <div className="tabs" role="tablist">
        {([['summary', 'Resumen'], ['budget', 'Presupuesto'], ['lines', 'Por partida'], ['progress', 'Avance']] as const).map(([key, label]) => (
          <button key={key} role="tab" aria-selected={tab === key} className={tab === key ? 'active' : ''} onClick={() => setTab(key)}>{label}</button>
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
  const [from, setFrom] = useState(''), [to, setTo] = useState('');
  const [s, setS] = useState<any>(null), [error, setError] = useState('');
  const [detail, setDetail] = useState<'actual_cost' | 'committed' | 'paid' | 'invoiced'>('actual_cost');
  useEffect(() => { setS(null); api.get(`/projects/${project.id}/summary${qs({ detail: 1, from: from || undefined, to: to || undefined })}`).then(setS).catch((e) => setError(e.message)); }, [project.id, from, to]);
  if (error) return <ErrorBox error={error} />;
  if (!s) return <Loading />;
  const consumed = s.budget_cost ? (s.actual_cost / s.budget_cost) * 100 : 0;
  const docLink = (type: string | null, id: number, text: string) => (type && DOC_LABELS[type] ? <Link to={`${DOC_LABELS[type].path}/${id}`}>{text}</Link> : <>{text}</>);
  const tabs = ([['actual_cost', 'Costo real'], ['committed', 'Comprometido'], ['paid', 'Pagado'], ['invoiced', 'Facturado']] as const).filter(([k]) => !isSimple || !['committed', 'paid'].includes(k));
  const rows: any[] = s.detail?.[detail] || [];
  return (
    <div className="stack">
      <div className="project-filters">
        <label className="field"><span>Desde</span><input className="input" type="date" value={from} onChange={(e) => setFrom(e.target.value)} /></label>
        <label className="field"><span>Hasta</span><input className="input" type="date" value={to} onChange={(e) => setTo(e.target.value)} /></label>
      </div>
      <div className="project-kpis">
        {[['Presupuesto (costo)', money(s.budget_cost)], ['Presupuesto (precio)', money(s.budget_price)], ['Comprometido', money(s.committed)], ['Costo real', money(s.actual_cost)],
          ['Pagado', money(s.paid)], ['Facturado', money(s.invoiced)], ['Margen presupuestado', money(s.margin_budget)], ['Margen real', money(s.margin_actual)]].map(([label, value]) => (
          <div key={label} className="card kpi"><div className="label">{label}</div><div className="value">{value}</div></div>
        ))}
      </div>
      <div className="card card-pad stack">
        <Bar label="Avance físico" value={s.physical_progress} tone="success" />
        <Bar label="Presupuesto consumido (costo real ÷ presupuesto)" value={consumed} tone={costTone(consumed)} />
        <div className="small muted">Avance financiero: {pct(s.financial_progress)}. Semáforo: verde por debajo del 95 %, ámbar entre 95 % y 100 %, rojo por encima del 100 %.</div>
      </div>
      <div className="card card-pad stack">
        <div className="tabs" role="tablist" aria-label="Detalle">
          {tabs.map(([key, label]) => <button key={key} role="tab" aria-selected={detail === key} className={detail === key ? 'active' : ''} onClick={() => setDetail(key)}>{label}</button>)}
        </div>
        {!rows.length ? <p className="muted">Sin documentos.</p> : (
          <div className="table-wrap"><table className="table">
            <thead><tr><th>Fecha</th><th>Documento</th><th className="num">Importe</th></tr></thead>
            <tbody>{rows.map((r, i) => (
              <tr key={i}>
                <td>{fdate(r.date)}</td>
                <td>{detail === 'actual_cost' ? docLink(r.doc_type, r.ref_id, r.description)
                  : detail === 'paid' ? <>{r.number} → {docLink(r.doc_type, r.doc_id, r.doc_number || `#${r.doc_id}`)}</>
                  : detail === 'committed' ? docLink('purchase_order', r.id, r.number || `#${r.id}`)
                  : docLink(r.doc_type, r.id, `${DOC_LABELS[r.doc_type]?.one || r.doc_type} ${r.number || ''}`)}</td>
                <td className="num">{money(r.amount ?? r.total)}</td>
              </tr>))}</tbody>
          </table></div>
        )}
        <p className="small muted">El costo real sale de las compras y gastos imputados al centro de costo del proyecto. No se generan asientos adicionales.</p>
      </div>
    </div>
  );
}

// ---------- Presupuesto ----------
type Line = { line_key?: string; code: string; description: string; unit: string; quantity: number | string; unit_cost: number | string; unit_price: number | string;
  apu_version_id?: number | null; apu_code?: string; apu_version_no?: number; apu_current_version_id?: number | null };
const toChapters = (v: any): Chapter[] => v.chapters.map((c: any) => ({ code: c.code, name: c.name, open: true, lines: c.lines.map((l: any) => ({ line_key: l.line_key, code: l.code, description: l.description, unit: l.unit, quantity: l.quantity, unit_cost: l.unit_cost, unit_price: l.unit_price,
  apu_version_id: l.apu_version_id ?? null, apu_code: l.apu_code, apu_version_no: l.apu_version_no, apu_current_version_id: l.apu_current_version_id ?? null })) }));
type Chapter = { code: string; name: string; lines: Line[]; open?: boolean };
const blankLine = (chapterCode: string, n: number): Line => ({ code: `${chapterCode}.${n}`, description: '', unit: 'ud', quantity: 1, unit_cost: 0, unit_price: 0 });
const newChapter = (n: number): Chapter => { const code = String(n).padStart(2, '0'); return { code, name: n === 1 ? 'Obra' : 'Nuevo capítulo', open: true, lines: [blankLine(code, 1)] }; };
const lineCost = (l: Line) => round2(Number(l.quantity || 0) * Number(l.unit_cost || 0));
const linePrice = (l: Line) => round2(Number(l.quantity || 0) * Number(l.unit_price || 0));

function BudgetTab({ project, writable, onChanged }: { project: any; writable: boolean; onChanged: () => void }) {
  const { isSimple } = useUiMode();
  const toast = useToast();
  const versions: any[] = project.versions || [];
  const [vid, setVid] = useState<number>(() => (versions.find((v) => v.status === 'draft') || versions.find((v) => v.id === project.current_version_id) || versions[0])?.id);
  const [version, setVersion] = useState<any>(null), [chapters, setChapters] = useState<Chapter[]>([]);
  const [error, setError] = useState(''), [busy, setBusy] = useState(false), [dirty, setDirty] = useState(false), [comparing, setComparing] = useState(false);
  const [reload, setReload] = useState(0);
  const apuEnabled = useModule('apu');
  const [pickApu, setPickApu] = useState<{ ci: number; li: number } | null>(null);
  useEffect(() => {
    if (!vid) return;
    setVersion(null);
    api.get(`/projects/${project.id}/versions/${vid}`).then((v) => {
      setVersion(v); setDirty(false);
      setChapters(toChapters(v));
    }).catch((e) => setError(e.message));
  }, [vid, project.id, reload]);
  if (!vid) return <p className="muted">Sin versiones.</p>;
  if (!version) return error ? <ErrorBox error={error} /> : <Loading />;
  const editable = writable && version.status === 'draft';
  const totals = chapters.map((c) => ({ cost: round2(c.lines.reduce((s, l) => s + lineCost(l), 0)), price: round2(c.lines.reduce((s, l) => s + linePrice(l), 0)) }));
  const totalCost = round2(totals.reduce((s, t) => s + t.cost, 0)), totalPrice = round2(totals.reduce((s, t) => s + t.price, 0));
  const update = (fn: (cs: Chapter[]) => Chapter[]) => { setChapters(fn); setDirty(true); };
  const setLine = (ci: number, li: number, k: keyof Line, v: string) => update((cs) => cs.map((c, i) => i !== ci ? c : { ...c, lines: c.lines.map((l, j) => j !== li ? l : { ...l, [k]: v }) }));
  const payload = (cs: Chapter[] = chapters) => ({ chapters: cs.map((c, ci) => ({ code: c.code, name: c.name, sort: ci, lines: c.lines.map((l, li) => ({ line_key: l.line_key, code: l.code, description: l.description, unit: l.unit, apu_version_id: l.apu_version_id ?? null, quantity: Number(l.quantity), unit_cost: Number(l.unit_cost), unit_price: Number(l.unit_price), sort: li })) })) });
  // Vincular, actualizar o desvincular un APU guarda al momento: el servidor calcula costo y precio (D-024).
  const saveWith = (cs: Chapter[]) => run(async () => { const v = await api.put(`/projects/${project.id}/versions/${vid}`, payload(cs)); setVersion(v); setChapters(toChapters(v)); setDirty(false); });
  const setApu = (ci: number, li: number, patch: Partial<Line>) => saveWith(chapters.map((c, i) => i !== ci ? c : { ...c, lines: c.lines.map((l, j) => j !== li ? l : { ...l, ...patch }) }));
  const run = async (fn: () => Promise<void>) => { setBusy(true); setError(''); try { await fn(); } catch (e: any) { setError(e.message); } finally { setBusy(false); } };
  const save = () => run(async () => { const v = await api.put(`/projects/${project.id}/versions/${vid}`, payload()); setVersion(v); setChapters(toChapters(v)); setDirty(false); toast('Borrador guardado'); });
  const approve = () => run(async () => {
    if (dirty) { await api.put(`/projects/${project.id}/versions/${vid}`, payload()); setDirty(false); }
    let reason: string | null = null;
    if (version.version_no > 1) { reason = prompt('Motivo del cambio de presupuesto (obligatorio)'); if (!reason?.trim()) return; }
    else if (!confirm('¿Aprobar el presupuesto? La versión aprobada ya no se podrá modificar.')) return;
    await api.post(`/projects/${project.id}/versions/${vid}/approve`, { reason }); toast('Presupuesto aprobado'); setReload((n) => n + 1); onChanged();
  });
  const newVersion = () => run(async () => { const v = await api.post(`/projects/${project.id}/versions`); onChanged(); setVid(v.id); });
  const exportCsv = () => {
    const rows = chapters.flatMap((c) => c.lines.map((l) => ({ chapter: `${c.code} ${c.name}`, code: l.code, description: l.description, unit: l.unit, quantity: l.quantity, unit_cost: l.unit_cost, total_cost: lineCost(l), unit_price: l.unit_price, total_price: linePrice(l) })))
      .map((r) => Object.fromEntries(Object.entries(r).map(([k, v]) => [k, safeCell(v)])));
    downloadText(`presupuesto-${project.code}-v${version.version_no}.csv`, '﻿' + toCSV(rows, [['chapter', 'Capítulo'], ['code', 'Código'], ['description', 'Descripción'], ['unit', 'Unidad'], ['quantity', 'Cantidad'], ['unit_cost', 'Costo unitario'], ['total_cost', 'Costo total'], ['unit_price', 'Precio unitario'], ['total_price', 'Precio total']].map(([key, label]) => ({ key, label }))), 'text/csv');
  };
  const hasDraft = versions.some((v) => v.status === 'draft');
  const lineCount = chapters.reduce((n, c) => n + c.lines.filter((l) => Number(l.quantity) > 0 && String(l.description).trim()).length, 0);
  const approveHint = lineCount ? '' : 'Agrega al menos una partida con descripción y cantidad para aprobar.';
  return (
    <div className="stack">
      {error && <div role="alert"><ErrorBox error={error} /></div>}
      <div className="card card-pad project-budget-head">
        <label className="field"><span>Versión</span>
          <select className="input" value={vid} onChange={(e) => { if (!dirty || confirm('Hay cambios sin guardar. ¿Descartarlos?')) setVid(Number(e.target.value)); }}>
            {versions.map((v) => <option key={v.id} value={v.id}>v{v.version_no} · {v.status === 'draft' ? 'Borrador' : v.status === 'approved' ? 'Vigente' : 'Reemplazada'}{v.label ? ` · ${v.label}` : ''}</option>)}
          </select>
        </label>
        <div><div className="small muted">Costo total</div><strong>{money(totalCost)}</strong></div>
        <div><div className="small muted">Precio total</div><strong>{money(totalPrice)}</strong></div>
        <div><div className="small muted">Margen</div><strong>{money(totalPrice - totalCost)} · {totalPrice ? pct(((totalPrice - totalCost) / totalPrice) * 100) : '—'}</strong></div>
        <div className="row wrap">
          {editable && <><button className="btn" disabled={busy} onClick={save}>Guardar borrador</button><button className="btn primary" disabled={busy || !lineCount} title={approveHint || undefined} aria-describedby={approveHint ? 'budget-approve-hint' : undefined} onClick={approve}>Aprobar</button></>}
          {writable && !hasDraft && version.status !== 'draft' && <button className="btn" disabled={busy} onClick={newVersion}>Nueva versión</button>}
          {!isSimple && versions.length > 1 && <button className="btn" onClick={() => setComparing(true)}>Comparar versiones</button>}
          <button className="btn" onClick={exportCsv}><Download size={15} /> Exportar (CSV)</button>
        </div>
      </div>
      {editable && approveHint && chapters.length > 0 && <p id="budget-approve-hint" className="small muted">{approveHint}</p>}
      {totalPrice < totalCost && <div className="alert warning" role="status"><AlertTriangle size={15} aria-hidden /> El precio total es menor que el costo: el margen es negativo.</div>}
      {version.reason && <p className="small muted">Motivo de esta versión: {version.reason}</p>}
      <datalist id="project-units">{UNITS.map((u) => <option key={u} value={u} />)}</datalist>
      {chapters.map((c, ci) => (
        <section key={ci} className="card project-chapter">
          <header className="project-chapter-head">
            <button className="btn ghost sm" aria-expanded={c.open} aria-label={c.open ? 'Plegar capítulo' : 'Desplegar capítulo'} onClick={() => setChapters((cs) => cs.map((x, i) => i === ci ? { ...x, open: !x.open } : x))}>{c.open ? <ChevronDown size={16} /> : <ChevronRight size={16} />}</button>
            {editable ? <>
              <input className="input project-chapter-code" aria-label="Código del capítulo" value={c.code} onChange={(e) => update((cs) => cs.map((x, i) => i === ci ? { ...x, code: e.target.value } : x))} />
              <input className="input grow" aria-label="Nombre del capítulo" value={c.name} onChange={(e) => update((cs) => cs.map((x, i) => i === ci ? { ...x, name: e.target.value } : x))} />
            </> : <strong className="grow">{c.code}. {c.name}</strong>}
            <span className="small">{money(totals[ci].cost)} · {totalCost ? pct((totals[ci].cost / totalCost) * 100) : '—'}</span>
            {editable && <button className="btn ghost sm" aria-label={`Quitar capítulo ${c.code}`} onClick={() => update((cs) => cs.filter((_, i) => i !== ci))}><Trash2 size={15} /></button>}
          </header>
          {c.open && <div className="table-wrap"><table className="table project-lines">
            <thead><tr><th>Código</th><th>Descripción</th><th>Unidad</th><th className="num">Cantidad</th><th className="num" title="Lo que te cuesta una unidad">Costo unit.</th><th className="num">Costo total</th><th className="num" title="Lo que cobras al cliente por una unidad">Precio unit.</th><th className="num">Precio total</th><th className="num">Margen</th>{editable && <th><span className="sr-only">Acciones</span></th>}</tr></thead>
            <tbody>{c.lines.map((l, li) => {
              const cost = lineCost(l), price = linePrice(l);
              const linked = !!l.apu_version_id;
              const cell = (k: keyof Line, type = 'text', label = '') => editable && !(linked && (k === 'unit_cost' || k === 'unit_price'))
                ? <input className={`input${type === 'number' ? ' num' : ''}`} type={type} aria-label={`${label} ${l.code || li + 1}`} step={type === 'number' ? 'any' : undefined} min={type === 'number' ? 0 : undefined}
                  list={k === 'unit' ? 'project-units' : undefined} value={l[k] ?? ''} onChange={(e) => setLine(ci, li, k, e.target.value)} />
                : <>{type === 'number' && k !== 'quantity' ? money(Number(l[k])) : String(l[k] ?? '')}</>;
              return (
                <tr key={l.line_key || `n${li}`}>
                  <td data-label="Código">{cell('code', 'text', 'Código')}</td>
                  <td data-label="Descripción">{cell('description', 'text', 'Descripción')}
                    {linked && <div className="small row wrap project-apu-tag"><span className="badge blue">APU {l.apu_code} v{l.apu_version_no}</span>
                      {editable && l.apu_current_version_id && l.apu_current_version_id !== l.apu_version_id && <button className="btn ghost sm" onClick={() => setApu(ci, li, { apu_version_id: l.apu_current_version_id })}>Actualizar a la vigente</button>}
                      {editable && <button className="btn ghost sm" onClick={() => setApu(ci, li, { apu_version_id: null })}>Desvincular</button>}</div>}
                    {!linked && editable && apuEnabled && <button className="btn ghost sm project-apu-link" onClick={() => setPickApu({ ci, li })}>Usar APU</button>}</td>
                  <td data-label="Unidad">{cell('unit', 'text', 'Unidad')}</td>
                  <td data-label="Cantidad" className="num">{cell('quantity', 'number', 'Cantidad')}</td>
                  <td data-label="Costo unit." className="num">{cell('unit_cost', 'number', 'Costo unitario')}</td>
                  <td data-label="Costo total" className="num">{money(cost)}</td>
                  <td data-label="Precio unit." className="num">{cell('unit_price', 'number', 'Precio unitario')}</td>
                  <td data-label="Precio total" className="num">{money(price)}</td>
                  <td data-label="Margen" className="num">{price ? pct(((price - cost) / price) * 100) : '—'}</td>
                  {editable && <td><button className="btn ghost sm" aria-label={`Quitar partida ${l.code || li + 1}`} onClick={() => update((cs) => cs.map((x, i) => i !== ci ? x : { ...x, lines: x.lines.filter((_, j) => j !== li) }))}><Trash2 size={15} /></button></td>}
                </tr>
              );
            })}</tbody>
          </table></div>}
          {c.open && editable && <div className="card-pad"><button className="btn sm" onClick={() => update((cs) => cs.map((x, i) => i !== ci ? x : { ...x, lines: [...x.lines, blankLine(x.code, x.lines.length + 1)] }))}><Plus size={14} /> Agregar partida</button></div>}
        </section>
      ))}
      {editable && chapters.length > 0 && <button className="btn" onClick={() => update((cs) => [...cs, newChapter(cs.length + 1)])}><Plus size={15} /> Agregar capítulo</button>}
      {!chapters.length && !editable && <p className="muted">Esta versión no tiene partidas.</p>}
      {!chapters.length && editable && (
        <div className="card card-pad stack project-budget-empty">
          <h2>Arma el presupuesto</h2>
          <ol className="small">
            <li>El presupuesto se organiza en <strong>capítulos</strong> (por ejemplo «Obra gris», «Terminaciones»).</li>
            <li>Cada capítulo tiene <strong>partidas</strong>: ahí van la descripción, la unidad, la <strong>cantidad</strong>, el <strong>costo unitario</strong> (lo que te cuesta) y el <strong>precio unitario</strong> (lo que cobras).</li>
            <li>Guarda el borrador y, cuando esté listo, apruébalo.</li>
          </ol>
          <div><button className="btn primary" onClick={() => update(() => [newChapter(1)])}><Plus size={15} /> Empezar presupuesto</button></div>
        </div>
      )}
      {comparing && <CompareModal project={project} versions={versions} onClose={() => setComparing(false)} />}
      {pickApu && <ApuPicker onClose={() => setPickApu(null)} onPick={(a) => { const { ci, li } = pickApu; setPickApu(null);
        const l = chapters[ci].lines[li]; setApu(ci, li, { apu_version_id: a.current_version_id, unit: a.unit, description: l.description || a.name }); }} />}
    </div>
  );
}

function CompareModal({ project, versions, onClose }: { project: any; versions: any[]; onClose: () => void }) {
  const [a, setA] = useState(versions[versions.length - 1]?.id), [b, setB] = useState(versions[0]?.id);
  const [data, setData] = useState<any>(null), [error, setError] = useState('');
  useEffect(() => { if (a && b && a !== b) api.get(`/projects/${project.id}/versions/compare${qs({ a, b })}`).then(setData).catch((e) => setError(e.message)); else setData(null); }, [a, b]);
  const label = { added: 'Añadida', removed: 'Eliminada', changed: 'Cambiada' } as Record<string, string>;
  const sel = (value: number, set: (n: number) => void, name: string) => <label className="field"><span>{name}</span><select className="input" value={value} onChange={(e) => set(Number(e.target.value))}>{versions.map((v) => <option key={v.id} value={v.id}>v{v.version_no}</option>)}</select></label>;
  return (
    <Modal title="Comparar versiones" size="xl" onClose={onClose}>
      <div className="stack">
        <div className="project-filters">{sel(a, setA, 'Versión A')}{sel(b, setB, 'Versión B')}</div>
        {error && <ErrorBox error={error} />}
        {a === b ? <p className="muted">Elige dos versiones distintas.</p> : !data ? <Loading /> : <>
          <p className="small">Costo: {money(data.a.total_cost)} → {money(data.b.total_cost)} · Precio: {money(data.a.total_price)} → {money(data.b.total_price)}</p>
          {!data.changes.length ? <p className="muted">Sin diferencias.</p> : <div className="table-wrap"><table className="table">
            <thead><tr><th>Cambio</th><th>Partida</th><th className="num">Cantidad A → B</th><th className="num">Costo unit. A → B</th><th className="num">Costo total A → B</th></tr></thead>
            <tbody>{data.changes.map((c: any) => (
              <tr key={c.line_key}><td><span className={`badge ${c.type === 'added' ? 'success' : c.type === 'removed' ? 'danger' : 'warning'}`}>{label[c.type]}</span></td>
                <td>{(c.b || c.a).code} {(c.b || c.a).description}</td>
                <td className="num">{c.a?.quantity ?? '—'} → {c.b?.quantity ?? '—'}</td>
                <td className="num">{c.a ? money(c.a.unit_cost) : '—'} → {c.b ? money(c.b.unit_cost) : '—'}</td>
                <td className="num">{c.a ? money(c.a.total_cost) : '—'} → {c.b ? money(c.b.total_cost) : '—'}</td></tr>))}</tbody>
          </table></div>}
        </>}
      </div>
    </Modal>
  );
}

// ---------- Avance ----------
function ProgressTab({ project, writable }: { project: any; writable: boolean }) {
  const toast = useToast();
  const [lines, setLines] = useState<any[] | null>(null), [history, setHistory] = useState<any[]>([]);
  const [f, setF] = useState({ line_key: '', date: today(), physical_pct: '', note: '' }), [busy, setBusy] = useState(false), [error, setError] = useState('');
  const open = ['active', 'on_hold'].includes(project.status);
  const load = async () => {
    try {
      const [v, h] = await Promise.all([project.current_version_id ? api.get(`/projects/${project.id}/versions/${project.current_version_id}`) : Promise.resolve({ chapters: [] }), api.get<any[]>(`/projects/${project.id}/progress`)]);
      setLines(v.chapters.flatMap((c: any) => c.lines)); setHistory(h);
    } catch (e: any) { setError(e.message); }
  };
  useEffect(() => { load(); }, [project.id, project.current_version_id]);
  if (!lines) return error ? <ErrorBox error={error} /> : <Loading />;
  const last = (key: string) => history.find((h) => h.line_key === key);
  const submit = async (e: React.FormEvent) => {
    e.preventDefault(); setBusy(true); setError('');
    try { await api.post(`/projects/${project.id}/progress`, { ...f, physical_pct: Number(f.physical_pct) }); toast('Avance registrado'); setF({ ...f, physical_pct: '', note: '' }); load(); }
    catch (err: any) { setError(err.message); } finally { setBusy(false); }
  };
  if (!project.current_version_id) return <p className="muted">Aprueba un presupuesto para registrar avance.</p>;
  return (
    <div className="stack">
      {writable && <form className="card card-pad stack" onSubmit={submit}>
        <h2>Registrar avance</h2>
        {!open && <div className="alert info">Solo se registra avance en proyectos activos o en pausa.</div>}
        {error && <div role="alert"><ErrorBox error={error} /></div>}
        <fieldset disabled={!open || busy} className="project-form-grid" style={{ border: 0, padding: 0, margin: 0 }}>
          <label className="field span2"><span>Partida</span><select className="input" required value={f.line_key} onChange={(e) => setF({ ...f, line_key: e.target.value })}>
            <option value="">Selecciona una partida</option>{lines.map((l) => <option key={l.line_key} value={l.line_key}>{l.code} · {l.description}</option>)}</select></label>
          <label className="field"><span>Fecha</span><input className="input" type="date" required value={f.date} onChange={(e) => setF({ ...f, date: e.target.value })} /></label>
          <label className="field"><span>Avance (%)</span><input className="input num" type="number" required min={0} max={100} step="any" value={f.physical_pct} onChange={(e) => setF({ ...f, physical_pct: e.target.value })} /></label>
          <label className="field span2"><span>Nota</span><input className="input" maxLength={500} value={f.note} onChange={(e) => setF({ ...f, note: e.target.value })} /></label>
          <div className="field" style={{ alignSelf: 'end' }}><button className="btn primary">Registrar</button></div>
        </fieldset>
      </form>}
      <div className="card"><div className="table-wrap"><table className="table">
        <thead><tr><th>Partida</th><th className="num">Costo presup.</th><th className="num">Último avance</th><th>Fecha</th></tr></thead>
        <tbody>{lines.map((l) => { const h = last(l.line_key); return (
          <tr key={l.line_key}><td>{l.code} · {l.description}</td><td className="num">{money(l.total_cost)}</td><td className="num">{h ? pct(h.physical_pct) : '—'}</td><td>{h ? fdate(h.date) : '—'}</td></tr>); })}</tbody>
      </table></div></div>
      {history.length > 0 && <div className="card card-pad stack"><h2>Historial</h2><div className="table-wrap"><table className="table">
        <thead><tr><th>Fecha</th><th>Partida</th><th className="num">Avance</th><th>Nota</th></tr></thead>
        <tbody>{history.map((h) => <tr key={h.id}><td>{fdate(h.date)}</td><td>{lines.find((l) => l.line_key === h.line_key)?.code || '—'}</td><td className="num">{pct(h.physical_pct)}</td><td>{h.note || ''}</td></tr>)}</tbody>
      </table></div></div>}
    </div>
  );
}

// ---------- APU (NM5) ----------
function ApuPicker({ onClose, onPick }: { onClose: () => void; onPick: (a: any) => void }) {
  const [q, setQ] = useState(''), [rows, setRows] = useState<any[] | null>(null), [error, setError] = useState('');
  useEffect(() => { api.get<any[]>(`/apu${qs({ q })}`).then((r) => setRows(r.filter((a) => a.current_version_id))).catch((e) => setError(e.message)); }, [q]);
  return (
    <Modal title="Usar un APU aprobado" size="lg" onClose={onClose}>
      <div className="stack">
        <SearchInput value={q} onChange={setQ} placeholder="Buscar APU por código o nombre" aria-label="Buscar APU" />
        {error && <ErrorBox error={error} />}
        <p className="small muted">La partida tomará el costo (directo + indirectos + administración) y el precio unitario de la versión vigente del APU.</p>
        {!rows ? <Loading /> : !rows.length ? <p className="muted">No hay APU aprobados.</p> : <div className="table-wrap"><table className="table">
          <thead><tr><th>Código</th><th>Nombre</th><th>Unidad</th><th className="num">Precio unitario</th><th /></tr></thead>
          <tbody>{rows.map((a) => <tr key={a.id}><td className="mono">{a.code}</td><td>{a.name}</td><td>{a.unit}</td><td className="num">{money(a.unit_price)}</td>
            <td><button className="btn sm primary" onClick={() => onPick(a)}>Usar v{a.version_no}</button></td></tr>)}</tbody>
        </table></div>}
      </div>
    </Modal>
  );
}

// ---------- Presupuesto frente a real por partida (NM5) ----------
function LinesReportTab({ project }: { project: any }) {
  const [r, setR] = useState<any>(null), [error, setError] = useState('');
  useEffect(() => { api.get(`/projects/${project.id}/lines-report`).then(setR).catch((e) => setError(e.message)); }, [project.id]);
  if (error) return <ErrorBox error={error} />;
  if (!r) return <Loading />;
  if (!r.rows.length) return <p className="muted">Aprueba un presupuesto para ver el control por partida.</p>;
  const tone = (p: number | null) => (p == null ? '' : p > 100 ? 'danger' : p >= 95 ? 'warning' : 'success');
  return (
    <div className="stack">
      <div className="card"><div className="table-wrap"><table className="table">
        <thead><tr><th>Partida</th><th className="num">Presupuesto (costo)</th><th className="num">Costo real</th><th className="num">Desvío</th><th className="num">Consumido</th><th className="num">Avance físico</th></tr></thead>
        <tbody>
          {r.rows.map((x: any) => (
            <tr key={x.line_key}><td><span className="muted small">{x.chapter_code}</span> {x.code} · {x.description}</td><td className="num">{money(x.total_cost)}</td><td className="num">{money(x.actual_cost)}</td>
              <td className="num">{money(x.variance)}</td><td className="num"><span className={`badge ${tone(x.consumed_pct)}`}>{pct(x.consumed_pct)}</span></td><td className="num">{pct(x.physical_pct)}</td></tr>))}
          <tr><td><em>Sin partida</em></td><td className="num">—</td><td className="num">{money(r.unassigned)}</td><td /><td /><td /></tr>
        </tbody>
        <tfoot><tr><th>Total</th><th className="num">{money(r.rows.reduce((s: number, x: any) => s + x.total_cost, 0))}</th><th className="num">{money(r.actual_cost)}</th><th /><th /><th /></tr></tfoot>
      </table></div></div>
      <p className="small muted">El costo real por partida es la base imponible de las líneas de compra imputadas a cada partida. «Sin partida» incluye compras sin partida e impuestos no acreditables; el total coincide con el costo real del proyecto.</p>
    </div>
  );
}
