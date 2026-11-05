import { useEffect, useMemo, useState } from 'react';
import { Link, useNavigate, useParams } from 'react-router-dom';
import { Calculator, Copy, Download, Plus, RefreshCw, Trash2, Users } from 'lucide-react';
import { api, qs } from '../lib/api';
import { downloadText, money, toCSV } from '../lib/format';
import { useCan } from '../lib/permissions';
import { useModule } from '../lib/modules';
import { BY_QUANTITY, computeApu, resourceCost } from '../lib/apu-calc';
import { Combo, EducationalEmptyState, ErrorBox, Loading, Modal, PageHeader, SearchInput, useToast } from '../components/ui';
import '../apu.css';

// NM4b. El servidor recalcula y guarda; aquí se recalcula al instante con la misma fórmula (lib/apu-calc.ts).
const TYPE_LABEL: Record<string, string> = { material: 'Material', transport: 'Transporte', subcontract: 'Subcontrato', tool: 'Herramienta', labor: 'Mano de obra', crew: 'Cuadrilla', equipment: 'Equipo' };
const SECTIONS = [
  { key: 'materials', title: 'Materiales', types: ['material', 'transport', 'subcontract', 'tool'] },
  { key: 'labor', title: 'Mano de obra', types: ['labor', 'crew'] },
  { key: 'equipment', title: 'Equipos y maquinaria', types: ['equipment'] },
];
const UNITS = ['m²', 'm³', 'ml', 'm', 'kg', 'ton', 'qq', 'saco', 'gl', 'ud', 'pza', 'pto', 'día', 'h', 'viaje'];
const safeCell = (v: unknown) => (typeof v === 'string' && /^[\s]*[=+@-]/.test(v) ? `'${v}` : v);
const fmt4 = (n: number) => n.toLocaleString('es-DO', { minimumFractionDigits: 2, maximumFractionDigits: 4 });

function ModuleGate({ children }: { children: React.ReactNode }) {
  if (!useModule('apu')) return (
    <div className="card card-pad stack" style={{ maxWidth: 560, margin: '48px auto', textAlign: 'center' }}>
      <Calculator size={32} aria-hidden style={{ margin: '0 auto' }} />
      <h1>Módulo no contratado</h1>
      <p className="muted">Análisis de precios unitarios no está activado para tu empresa. Contacta a soporte para activarlo.</p>
      <Link className="btn" to="/ayuda/nuevo">Contactar a soporte</Link>
    </div>
  );
  return <>{children}</>;
}

// ---------- Catálogo ----------
export function ApuCatalog() { return <ModuleGate><Catalog /></ModuleGate>; }
function Catalog() {
  const writable = useCan()('apu', 'write');
  const nav = useNavigate();
  const [q, setQ] = useState(''), [category, setCategory] = useState(''), [archived, setArchived] = useState(false);
  const [rows, setRows] = useState<any[] | null>(null), [error, setError] = useState('');
  const [creating, setCreating] = useState(false), [crews, setCrews] = useState(false);
  useEffect(() => { setRows(null); api.get<any[]>(`/apu${qs({ q, category: category || undefined, archived: archived ? 1 : undefined })}`).then(setRows).catch((e) => setError(e.message)); }, [q, category, archived]);
  const categories = useMemo(() => [...new Set((rows || []).map((r) => r.category).filter(Boolean))].sort(), [rows]);
  return (
    <div className="stack apu">
      <PageHeader title="Análisis de precios unitarios (APU)" sub="Estandariza los costos directos e indirectos de tus partidas."
        actions={<div className="row wrap">
          <button className="btn" onClick={() => setCrews(true)}><Users size={16} /> Cuadrillas</button>
          {writable && <button className="btn primary" onClick={() => setCreating(true)}><Plus size={16} /> Nuevo APU</button>}
        </div>} />
      {error && <ErrorBox error={error} />}
      <div className="card card-pad apu-filters">
        <SearchInput value={q} onChange={setQ} placeholder="Buscar por código o nombre" aria-label="Buscar APU" />
        <label className="field"><span>Categoría</span><select className="input" value={category} onChange={(e) => setCategory(e.target.value)}>
          <option value="">Todas</option>{categories.map((c) => <option key={c}>{c}</option>)}</select></label>
        <label className="row small"><input type="checkbox" checked={archived} onChange={(e) => setArchived(e.target.checked)} /> Ver archivados</label>
      </div>
      {!rows ? <Loading /> : !rows.length ? (q || category || archived ? <p className="muted">Sin resultados.</p> :
        <EducationalEmptyState title="Crea tu primer análisis de precio unitario" icon={<Calculator size={28} />}
          subtitle="Calcula el costo de una unidad de obra a partir de materiales, mano de obra y equipos."
          steps={[{ step: 1, title: 'Define la partida', desc: 'Código, nombre y unidad (m², m³, ml…).' },
            { step: 2, title: 'Agrega los recursos', desc: 'Cantidades, desperdicios, jornales y rendimientos.' },
            { step: 3, title: 'Aprueba la versión', desc: 'Queda fija; un cambio de precios crea otra versión.' }]}
          action={writable ? <button className="btn primary" onClick={() => setCreating(true)}><Plus size={16} /> Nuevo APU</button> : undefined} />) : (
        <div className="card"><div className="table-wrap"><table className="table">
          <thead><tr><th>Código</th><th>Nombre</th><th>Categoría</th><th>Unidad</th><th className="num">Costo directo</th><th className="num">Precio unitario</th><th>Versión</th></tr></thead>
          <tbody>{rows.map((r) => (
            <tr key={r.id} className="clickable" onClick={() => nav(`/apu/${r.id}`)}>
              <td className="mono"><Link to={`/apu/${r.id}`} onClick={(e) => e.stopPropagation()}>{r.code}</Link></td><td>{r.name}{r.archived_at ? ' · Archivado' : ''}</td><td>{r.category || '—'}</td><td>{r.unit}</td>
              <td className="num">{r.version_no ? money(r.direct_cost) : '—'}</td><td className="num"><strong>{r.version_no ? money(r.unit_price) : '—'}</strong></td>
              <td>{r.version_no ? `v${r.version_no}` : 'Sin aprobar'}{r.draft_id && r.version_no ? <span className="badge warning" style={{ marginLeft: 6 }}>Borrador</span> : null}</td>
            </tr>))}</tbody>
        </table></div></div>)}
      {creating && <NewApu onClose={() => setCreating(false)} onSaved={(a) => nav(`/apu/${a.id}`)} />}
      {crews && <CrewsModal writable={writable} onClose={() => setCrews(false)} />}
    </div>
  );
}

function NewApu({ onClose, onSaved, from }: { onClose: () => void; onSaved: (a: any) => void; from?: any }) {
  const [f, setF] = useState({ code: '', name: from ? `${from.name} (copia)` : '', unit: from?.unit || 'm²', category: from?.category || '' });
  const [error, setError] = useState(''), [busy, setBusy] = useState(false);
  const save = async (e: React.FormEvent) => {
    e.preventDefault(); setBusy(true); setError('');
    try { onSaved(from ? await api.post(`/apu/${from.id}/duplicate`, { code: f.code, name: f.name }) : await api.post('/apu', f)); onClose(); }
    catch (err: any) { setError(err.message); } finally { setBusy(false); }
  };
  return (
    <Modal title={from ? 'Duplicar APU' : 'Nuevo APU'} onClose={onClose}>
      <form className="stack" onSubmit={save}>
        {error && <div role="alert"><ErrorBox error={error} /></div>}
        <label className="field"><span>Código *</span><input className="input" required maxLength={30} value={f.code} onChange={(e) => setF({ ...f, code: e.target.value })} /></label>
        <label className="field"><span>Nombre *</span><input className="input" required maxLength={200} value={f.name} onChange={(e) => setF({ ...f, name: e.target.value })} /></label>
        {!from && <div className="apu-grid-2">
          <label className="field"><span>Unidad *</span><input className="input" required list="apu-units" maxLength={20} value={f.unit} onChange={(e) => setF({ ...f, unit: e.target.value })} /></label>
          <label className="field"><span>Categoría</span><input className="input" maxLength={80} value={f.category} onChange={(e) => setF({ ...f, category: e.target.value })} /></label>
        </div>}
        <datalist id="apu-units">{UNITS.map((u) => <option key={u} value={u} />)}</datalist>
        <div className="row" style={{ justifyContent: 'flex-end' }}><button type="button" className="btn" onClick={onClose}>Cancelar</button><button className="btn primary" disabled={busy}>{busy ? 'Guardando…' : 'Crear'}</button></div>
      </form>
    </Modal>
  );
}

// ---------- Cuadrillas ----------
function CrewsModal({ writable, onClose }: { writable: boolean; onClose: () => void }) {
  const toast = useToast();
  const [crews, setCrews] = useState<any[] | null>(null), [edit, setEdit] = useState<any>(null), [error, setError] = useState('');
  const load = () => api.get<any[]>('/apu/crews').then(setCrews).catch((e) => setError(e.message));
  useEffect(() => { load(); }, []);
  const total = (members: any[]) => members.reduce((s, m) => s + Number(m.quantity || 0) * Number(m.daily_wage || 0), 0);
  const save = async () => {
    setError('');
    try {
      const body = { name: edit.name, active: edit.active !== 0, members: edit.members.map((m: any) => ({ ...m, quantity: Number(m.quantity), daily_wage: Number(m.daily_wage) })) };
      if (edit.id) await api.put(`/apu/crews/${edit.id}`, body); else await api.post('/apu/crews', body);
      toast('Cuadrilla guardada'); setEdit(null); load();
    } catch (e: any) { setError(e.message); }
  };
  return (
    <Modal title="Cuadrillas" size="lg" onClose={onClose}>
      <div className="stack">
        {error && <div role="alert"><ErrorBox error={error} /></div>}
        <p className="small muted">El costo diario de una cuadrilla se copia al APU cuando la eliges. Cambiarla después no altera los APU existentes.</p>
        {!edit ? <>
          {!crews ? <Loading /> : !crews.length ? <p className="muted">Sin cuadrillas.</p> : <div className="table-wrap"><table className="table">
            <thead><tr><th>Nombre</th><th>Integrantes</th><th className="num">Costo diario</th><th /></tr></thead>
            <tbody>{crews.map((c) => <tr key={c.id}><td>{c.name}{!c.active && ' · Inactiva'}</td><td>{c.members.map((m: any) => `${m.quantity} ${m.role}`).join(', ')}</td><td className="num">{money(c.daily_cost)}</td>
              <td>{writable && <button className="btn sm" onClick={() => setEdit({ ...c })}>Editar</button>}</td></tr>)}</tbody>
          </table></div>}
          {writable && <button className="btn" onClick={() => setEdit({ name: '', members: [{ role: 'Maestro', quantity: 1, daily_wage: 0 }] })}><Plus size={15} /> Nueva cuadrilla</button>}
        </> : <div className="stack">
          <label className="field"><span>Nombre</span><input className="input" value={edit.name} onChange={(e) => setEdit({ ...edit, name: e.target.value })} /></label>
          {edit.members.map((m: any, i: number) => (
            <div key={i} className="apu-crew-row">
              <label className="field"><span>Puesto</span><input className="input" value={m.role} onChange={(e) => setEdit({ ...edit, members: edit.members.map((x: any, j: number) => j === i ? { ...x, role: e.target.value } : x) })} /></label>
              <label className="field"><span>Cantidad</span><input className="input num" type="number" min={0} step="any" value={m.quantity} onChange={(e) => setEdit({ ...edit, members: edit.members.map((x: any, j: number) => j === i ? { ...x, quantity: e.target.value } : x) })} /></label>
              <label className="field"><span>Jornal diario</span><input className="input num" type="number" min={0} step="any" value={m.daily_wage} onChange={(e) => setEdit({ ...edit, members: edit.members.map((x: any, j: number) => j === i ? { ...x, daily_wage: e.target.value } : x) })} /></label>
              <button className="btn ghost sm" aria-label={`Quitar ${m.role || 'integrante'}`} onClick={() => setEdit({ ...edit, members: edit.members.filter((_: any, j: number) => j !== i) })}><Trash2 size={15} /></button>
            </div>))}
          <button className="btn sm" onClick={() => setEdit({ ...edit, members: [...edit.members, { role: '', quantity: 1, daily_wage: 0 }] })}><Plus size={14} /> Integrante</button>
          <strong>Costo diario: {money(total(edit.members))}</strong>
          <div className="row" style={{ justifyContent: 'flex-end' }}><button className="btn" onClick={() => setEdit(null)}>Volver</button><button className="btn primary" onClick={save}>Guardar</button></div>
        </div>}
      </div>
    </Modal>
  );
}

// ---------- Editor ----------
export function ApuDetail() { return <ModuleGate><Editor /></ModuleGate>; }
type Res = { type: string; item_id?: number | null; crew_id?: number | null; description: string; unit: string; quantity?: any; unit_cost?: any; waste_pct?: any; daily_cost?: any; yield_per_day?: any; item_name?: string };
function Editor() {
  const { id } = useParams();
  const writable = useCan()('apu', 'write');
  const toast = useToast(); const nav = useNavigate();
  const [analysis, setAnalysis] = useState<any>(null), [vid, setVid] = useState<number | null>(null), [version, setVersion] = useState<any>(null);
  const [res, setRes] = useState<Res[]>([]), [pct, setPct] = useState<any>({}), [crews, setCrews] = useState<any[]>([]);
  const [error, setError] = useState(''), [busy, setBusy] = useState(false), [dirty, setDirty] = useState(false), [dup, setDup] = useState(false), [repriced, setRepriced] = useState<any>(null);
  const [reload, setReload] = useState(0);
  const loadAnalysis = async (pick?: number) => {
    const a = await api.get(`/apu/${id}`); setAnalysis(a);
    const next = pick || a.versions.find((v: any) => v.status === 'draft')?.id || a.current_version_id || a.versions[0]?.id;
    setVid(next); setReload((n) => n + 1);
  };
  useEffect(() => { loadAnalysis().catch((e) => setError(e.message)); api.get<any[]>('/apu/crews').then(setCrews).catch(() => {}); }, [id]);
  useEffect(() => {
    if (!vid) return;
    setVersion(null);
    api.get(`/apu/${id}/versions/${vid}`).then((v) => {
      setVersion(v); setDirty(false);
      setRes(v.resources.map((r: any) => ({ type: r.type, item_id: r.item_id, crew_id: r.crew_id, description: r.description, unit: r.unit, quantity: r.quantity, unit_cost: r.unit_cost, waste_pct: r.waste_pct, daily_cost: r.daily_cost, yield_per_day: r.yield_per_day })));
      setPct({ indirect_pct: v.indirect_pct, admin_pct: v.admin_pct, profit_pct: v.profit_pct, tools_pct_of_labor: v.tools_pct_of_labor, profit_base: v.profit_base });
    }).catch((e) => setError(e.message));
  }, [vid, id, reload]);
  const calc = useMemo(() => computeApu(res, pct), [res, pct]);
  if (error && !analysis) return <ErrorBox error={error} />;
  if (!analysis || !version) return <Loading />;
  const editable = writable && version.status === 'draft';
  const hasDraft = analysis.versions.some((v: any) => v.status === 'draft');
  const change = (fn: () => void) => { fn(); setDirty(true); };
  const setR = (i: number, patch: Partial<Res>) => change(() => setRes((rs) => rs.map((r, j) => (j === i ? { ...r, ...patch } : r))));
  const add = (type: string) => change(() => setRes((rs) => [...rs, BY_QUANTITY.has(type)
    ? { type, description: '', unit: 'ud', quantity: 1, unit_cost: 0, waste_pct: 0 }
    : { type, description: '', unit: 'día', daily_cost: 0, yield_per_day: 1 }]));
  const run = async (fn: () => Promise<void>) => { setBusy(true); setError(''); try { await fn(); } catch (e: any) { setError(e.message); } finally { setBusy(false); } };
  const body = () => ({ ...pct, resources: res });
  const save = () => run(async () => { await api.put(`/apu/${id}/versions/${vid}`, body()); setDirty(false); toast('Borrador guardado'); await loadAnalysis(vid!); });
  const approve = () => run(async () => {
    if (dirty) { await api.put(`/apu/${id}/versions/${vid}`, body()); setDirty(false); }
    let reason: string | null = null;
    if (version.version_no > 1) { reason = prompt('Motivo del cambio (obligatorio)'); if (!reason?.trim()) return; }
    else if (!confirm('¿Aprobar el análisis? La versión aprobada ya no se podrá modificar.')) return;
    await api.post(`/apu/${id}/versions/${vid}/approve`, { reason }); toast('APU aprobado'); await loadAnalysis(vid!);
  });
  const newVersion = () => run(async () => { const v = await api.post(`/apu/${id}/versions`); await loadAnalysis(v.id); });
  const reprice = () => run(async () => {
    if (!confirm('Se creará una versión nueva con el costo actual de los artículos de inventario vinculados. La versión vigente no cambia. ¿Continuar?')) return;
    const r = await api.post(`/apu/${id}/reprice`); setRepriced(r); await loadAnalysis(r.version_id);
  });
  const archive = () => run(async () => { await api.post(`/apu/${id}/archive`, { archived: !analysis.archived_at }); await loadAnalysis(vid!); });
  const exportCsv = () => {
    const rows = res.map((r, i) => ({ section: TYPE_LABEL[r.type], description: r.description, unit: r.unit, quantity: r.quantity ?? '', unit_cost: r.unit_cost ?? '', waste_pct: r.waste_pct ?? '', daily_cost: r.daily_cost ?? '', yield_per_day: r.yield_per_day ?? '', line_cost: calc.lines[i] }))
      .concat([{ section: 'Herramientas (% M.O.)', line_cost: calc.tools_cost }, { section: 'Costo directo', line_cost: calc.direct_cost }, { section: 'Indirectos', line_cost: calc.indirect_cost }, { section: 'Administración', line_cost: calc.admin_cost }, { section: 'Utilidad', line_cost: calc.profit }, { section: 'Precio unitario', line_cost: calc.unit_price }] as any)
      .map((r: any) => Object.fromEntries(Object.entries(r).map(([k, v]) => [k, safeCell(v)])));
    downloadText(`apu-${analysis.code}-v${version.version_no}.csv`, '﻿' + toCSV(rows, [['section', 'Tipo'], ['description', 'Descripción'], ['unit', 'Unidad'], ['quantity', 'Cantidad'], ['unit_cost', 'Costo unitario'], ['waste_pct', 'Desperdicio %'], ['daily_cost', 'Costo diario'], ['yield_per_day', 'Rendimiento/día'], ['line_cost', 'Costo por unidad']].map(([key, label]) => ({ key, label }))), 'text/csv');
  };
  const num = (i: number, k: keyof Res, label: string, step = 'any') => editable
    ? <input className="input num" type="number" min={0} step={step} aria-label={`${label} ${res[i].description || i + 1}`} value={res[i][k] ?? ''} onChange={(e) => setR(i, { [k]: e.target.value } as any)} />
    : <>{res[i][k] ?? '—'}</>;
  return (
    <div className="stack apu">
      <div className="small"><Link to="/apu">Análisis de precios</Link></div>
      <PageHeader title={<span>{analysis.code} · {analysis.name}</span>} sub={`Unidad: ${analysis.unit}${analysis.category ? ` · ${analysis.category}` : ''}${analysis.archived_at ? ' · Archivado' : ''}`}
        actions={writable ? <div className="row wrap">
          <button className="btn" onClick={() => setDup(true)}><Copy size={15} /> Duplicar</button>
          <button className="btn" onClick={archive}>{analysis.archived_at ? 'Restaurar' : 'Archivar'}</button>
        </div> : undefined} />
      {error && <div role="alert"><ErrorBox error={error} /></div>}
      {repriced && <div className="alert info" role="status">Versión nueva con precios actualizados: {money(repriced.unit_price_before)} → {money(repriced.unit_price_after)}.
        {repriced.changes.length ? ` Cambios: ${repriced.changes.map((c: any) => `${c.description} ${money(c.from)} → ${money(c.to)}`).join('; ')}.` : ' Ningún insumo vinculado cambió de costo.'} Revísala y apruébala para usarla.</div>}
      <div className="card card-pad apu-head">
        <label className="field"><span>Versión</span>
          <select className="input" value={vid ?? ''} onChange={(e) => { if (!dirty || confirm('Hay cambios sin guardar. ¿Descartarlos?')) setVid(Number(e.target.value)); }}>
            {analysis.versions.map((v: any) => <option key={v.id} value={v.id}>v{v.version_no} · {v.status === 'draft' ? 'Borrador' : v.status === 'approved' ? 'Vigente' : 'Reemplazada'}</option>)}
          </select></label>
        <div className="row wrap">
          {editable && <><button className="btn" disabled={busy} onClick={save}>Guardar borrador</button><button className="btn primary" disabled={busy} onClick={approve}>Aprobar</button></>}
          {writable && !hasDraft && version.status !== 'draft' && <><button className="btn" disabled={busy} onClick={newVersion}>Nueva versión</button>
            <button className="btn" disabled={busy} onClick={reprice}><RefreshCw size={15} /> Actualizar precios</button></>}
          <button className="btn" onClick={exportCsv}><Download size={15} /> Exportar (CSV)</button>
        </div>
      </div>
      {version.reason && <p className="small muted">Motivo de esta versión: {version.reason}</p>}
      <datalist id="apu-units">{UNITS.map((u) => <option key={u} value={u} />)}</datalist>
      {SECTIONS.map((s) => {
        const idx = res.map((r, i) => [r, i] as const).filter(([r]) => s.types.includes(r.type));
        const subtotal = idx.reduce((t, [, i]) => t + calc.lines[i], 0);
        const byQty = s.key === 'materials';
        return (
          <section key={s.key} className="card apu-section">
            <header className="apu-section-head"><h2>{s.title}</h2><span>{money(subtotal)}</span></header>
            {idx.length > 0 && <div className="table-wrap"><table className="table apu-table">
              <thead><tr><th>Tipo</th><th>Descripción</th><th>Unidad</th>
                {byQty ? <><th className="num">Cantidad</th><th className="num">Costo unit.</th><th className="num">Desperdicio %</th></> : <><th className="num">Costo diario</th><th className="num">Rendimiento / día</th></>}
                <th className="num">Costo por {analysis.unit}</th>{editable && <th><span className="sr-only">Acciones</span></th>}</tr></thead>
              <tbody>{idx.map(([r, i]) => (
                <tr key={i}>
                  <td data-label="Tipo">{editable && s.types.length > 1 ? <select className="input" aria-label="Tipo de recurso" value={r.type} onChange={(e) => setR(i, { type: e.target.value })}>{s.types.map((t) => <option key={t} value={t}>{TYPE_LABEL[t]}</option>)}</select> : TYPE_LABEL[r.type]}</td>
                  <td data-label="Descripción">{!editable ? r.description : r.type === 'material' ? (
                    <div className="stack" style={{ gap: 4 }}>
                      <input className="input" aria-label={`Descripción ${i + 1}`} value={r.description} onChange={(e) => setR(i, { description: e.target.value })} />
                      <Combo<any> items={r.item_id ? [{ id: r.item_id, name: r.item_name || 'Artículo vinculado' }] : []} value={r.item_id ?? null} label={(it) => it.name} placeholder="Vincular a inventario (opcional)" ariaLabel={`Artículo de inventario ${i + 1}`}
                        search={async (term) => api.get<any[]>(`/items${qs({ q: term, limit: 20, page: 1 })}`).then((rows: any) => (Array.isArray(rows) ? rows : rows.rows || []))}
                        onChange={(it) => setR(i, it ? { item_id: it.id, item_name: it.name, description: r.description || it.name, unit: it.unit || r.unit, unit_cost: it.cost ?? r.unit_cost } : { item_id: null, item_name: undefined })} />
                    </div>) : r.type === 'crew' ? (
                    <select className="input" aria-label={`Cuadrilla ${i + 1}`} value={r.crew_id ?? ''} onChange={(e) => { const c = crews.find((x) => x.id === Number(e.target.value)); setR(i, c ? { crew_id: c.id, description: c.name, daily_cost: c.daily_cost } : { crew_id: null }); }}>
                      <option value="">Elige una cuadrilla</option>{crews.filter((c) => c.active || c.id === r.crew_id).map((c) => <option key={c.id} value={c.id}>{c.name} · {money(c.daily_cost)}/día</option>)}</select>
                  ) : <input className="input" aria-label={`Descripción ${i + 1}`} value={r.description} onChange={(e) => setR(i, { description: e.target.value })} />}</td>
                  <td data-label="Unidad">{editable ? <input className="input apu-unit" list="apu-units" aria-label={`Unidad ${i + 1}`} value={r.unit} onChange={(e) => setR(i, { unit: e.target.value })} /> : r.unit}</td>
                  {byQty ? <><td data-label="Cantidad" className="num">{num(i, 'quantity', 'Cantidad')}</td><td data-label="Costo unit." className="num">{num(i, 'unit_cost', 'Costo unitario')}</td><td data-label="Desperdicio %" className="num">{num(i, 'waste_pct', 'Desperdicio')}</td></>
                    : <><td data-label="Costo diario" className="num">{num(i, 'daily_cost', 'Costo diario')}</td><td data-label="Rendimiento / día" className="num">{num(i, 'yield_per_day', 'Rendimiento')}</td></>}
                  <td data-label={`Costo por ${analysis.unit}`} className="num">{fmt4(resourceCost(r))}</td>
                  {editable && <td><button className="btn ghost sm" aria-label={`Quitar ${r.description || 'recurso'}`} onClick={() => change(() => setRes((rs) => rs.filter((_, j) => j !== i)))}><Trash2 size={15} /></button></td>}
                </tr>))}</tbody>
            </table></div>}
            {editable && <div className="card-pad row wrap">{s.types.map((t) => <button key={t} className="btn sm" onClick={() => add(t)}><Plus size={14} /> {TYPE_LABEL[t]}</button>)}</div>}
            {!idx.length && !editable && <p className="card-pad muted small">Sin recursos.</p>}
          </section>
        );
      })}
      <section className="card card-pad apu-pct">
        <h2>Indirectos y utilidad</h2>
        <p className="small muted">CUÁDRATE no impone porcentajes: todos valen 0 hasta que los configures.</p>
        <div className="apu-pct-grid">
          {([['tools_pct_of_labor', 'Herramientas (% de mano de obra)'], ['indirect_pct', 'Indirectos (%)'], ['admin_pct', 'Administración (%)'], ['profit_pct', 'Utilidad (%)']] as const).map(([k, label]) => (
            <label key={k} className="field"><span>{label}</span>{editable ? <input className="input num" type="number" min={0} step="any" value={pct[k] ?? 0} onChange={(e) => change(() => setPct({ ...pct, [k]: e.target.value }))} /> : <strong>{pct[k]} %</strong>}</label>))}
          <label className="field"><span>La utilidad se calcula sobre</span>{editable
            ? <select className="input" value={pct.profit_base} onChange={(e) => change(() => setPct({ ...pct, profit_base: e.target.value }))}><option value="subtotal">Subtotal (directo + indirectos + administración)</option><option value="direct">Costo directo</option></select>
            : <strong>{pct.profit_base === 'direct' ? 'Costo directo' : 'Subtotal'}</strong>}</label>
        </div>
      </section>
      <div className="apu-summary card" role="status" aria-live="polite">
        <div><span>Directo</span><strong>{money(calc.direct_cost)}</strong></div>
        {calc.tools_cost > 0 && <div><span>Herramientas</span><strong>{money(calc.tools_cost)}</strong></div>}
        <div><span>Indirectos</span><strong>{money(calc.indirect_cost)}</strong></div>
        <div><span>Administración</span><strong>{money(calc.admin_cost)}</strong></div>
        <div><span>Utilidad</span><strong>{money(calc.profit)}</strong></div>
        <div className="apu-summary-total"><span>Precio unitario / {analysis.unit}</span><strong>{money(calc.unit_price)}</strong></div>
        {dirty && <span className="small muted">Sin guardar</span>}
      </div>
      <details className="small muted"><summary>Cómo se calcula</summary>
        <p>Material, transporte, subcontrato y herramienta: cantidad × costo unitario × (1 + desperdicio %). Mano de obra, cuadrilla y equipo: costo diario ÷ rendimiento por día.
        Herramientas como % de mano de obra: ese porcentaje de la suma de mano de obra y cuadrillas. Directo = suma de todo. Indirectos y administración: porcentaje del directo.
        Utilidad: porcentaje del subtotal o del directo, según la opción elegida. Cada recurso se redondea a 4 decimales y las cifras finales a 2.</p></details>
      {dup && <NewApu from={analysis} onClose={() => setDup(false)} onSaved={(a) => nav(`/apu/${a.id}`)} />}
    </div>
  );
}
