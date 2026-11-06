import { useEffect, useMemo, useState } from 'react';
import { Link, useNavigate, useParams } from 'react-router-dom';
import {
  Calculator, Check, CheckCircle2, Copy, Download,
  Layers, Plus, RefreshCw, Save, Search, SlidersHorizontal,
  Trash2, Users, ArrowLeft, AlertCircle, Info, Sparkles
} from 'lucide-react';
import { api, qs } from '../lib/api';
import { downloadText, money, toCSV } from '../lib/format';
import { useCan } from '../lib/permissions';
import { useModule } from '../lib/modules';
import { BY_QUANTITY, computeApu, resourceCost } from '../lib/apu-calc';
import { Combo, EducationalEmptyState, ErrorBox, Loading, Modal, PageHeader, SearchInput, useToast } from '../components/ui';
import '../apu.css';

// NM4b. El servidor recalcula y guarda; aquí se recalcula al instante con la misma fórmula (lib/apu-calc.ts).
const TYPE_LABEL: Record<string, string> = {
  material: 'Material',
  transport: 'Transporte',
  subcontract: 'Subcontrato',
  tool: 'Herramienta',
  labor: 'Mano de obra',
  crew: 'Cuadrilla',
  equipment: 'Equipo'
};

const SECTIONS = [
  { key: 'materials', title: 'Materiales & Insumos', types: ['material', 'transport', 'subcontract', 'tool'], indicator: 'materials' },
  { key: 'labor', title: 'Mano de Obra & Cuadrillas', types: ['labor', 'crew'], indicator: 'labor' },
  { key: 'equipment', title: 'Equipos & Maquinaria', types: ['equipment'], indicator: 'equipment' },
];

const UNITS = ['m²', 'm³', 'ml', 'm', 'kg', 'ton', 'qq', 'saco', 'gl', 'ud', 'pza', 'pto', 'día', 'h', 'viaje'];
const safeCell = (v: unknown) => (typeof v === 'string' && /^[\s]*[=+@-]/.test(v) ? `'${v}` : v);
const fmt4 = (n: number) => n.toLocaleString('es-DO', { minimumFractionDigits: 2, maximumFractionDigits: 4 });

function ModuleGate({ children }: { children: React.ReactNode }) {
  if (!useModule('apu')) {
    return (
      <div className="card card-pad stack" style={{ maxWidth: 560, margin: '48px auto', textAlign: 'center' }}>
        <Calculator size={32} aria-hidden style={{ margin: '0 auto', color: 'var(--primary)' }} />
        <h1>Módulo no contratado</h1>
        <p className="muted">Análisis de precios unitarios no está activado para tu empresa. Contacta a soporte para activarlo.</p>
        <Link className="btn" to="/ayuda/nuevo">Contactar a soporte</Link>
      </div>
    );
  }
  return <>{children}</>;
}

// ---------- Catálogo ----------
export function ApuCatalog() {
  return <ModuleGate><Catalog /></ModuleGate>;
}

function Catalog() {
  const writable = useCan()('apu', 'write');
  const nav = useNavigate();
  const [q, setQ] = useState('');
  const [category, setCategory] = useState('');
  const [archived, setArchived] = useState(false);
  const [rows, setRows] = useState<any[] | null>(null);
  const [error, setError] = useState('');
  const [creating, setCreating] = useState(false);
  const [crews, setCrews] = useState(false);

  useEffect(() => {
    setRows(null);
    api.get<any[]>(`/apu${qs({ q, category: category || undefined, archived: archived ? 1 : undefined })}`)
      .then(setRows)
      .catch((e) => setError(e.message));
  }, [q, category, archived]);

  const categories = useMemo(() => [...new Set((rows || []).map((r) => r.category).filter(Boolean))].sort(), [rows]);

  const activeCount = rows?.filter(r => !r.archived_at).length || 0;
  const approvedCount = rows?.filter(r => r.version_no && !r.draft_id).length || 0;
  const draftCount = rows?.filter(r => r.draft_id).length || 0;

  return (
    <div className="stack apu">
      <PageHeader
        title="Análisis de Precios Unitarios (APU)"
        sub="Estandariza los costos directos e indirectos de tus partidas y matrices de obra."
        actions={
          <div className="row wrap" style={{ gap: 8 }}>
            <button className="btn" onClick={() => setCrews(true)} style={{ display: 'inline-flex', alignItems: 'center', gap: 6 }}>
              <Users size={16} /> Cuadrillas
            </button>
            {writable && (
              <button className="btn primary" onClick={() => setCreating(true)} style={{ display: 'inline-flex', alignItems: 'center', gap: 6 }}>
                <Plus size={16} /> Nuevo APU
              </button>
            )}
          </div>
        }
      />

      {error && <ErrorBox error={error} />}

      {/* KPI METRIC BAR */}
      {rows && rows.length > 0 && (
        <div className="apu-kpis">
          <div className="apu-kpi-card">
            <span className="apu-kpi-label">Análisis Activos</span>
            <span className="apu-kpi-val highlight">{activeCount}</span>
          </div>
          <div className="apu-kpi-card">
            <span className="apu-kpi-label">Especialidades</span>
            <span className="apu-kpi-val">{categories.length || 1}</span>
          </div>
          <div className="apu-kpi-card">
            <span className="apu-kpi-label">Versiones Aprobadas</span>
            <span className="apu-kpi-val">{approvedCount}</span>
          </div>
          <div className="apu-kpi-card">
            <span className="apu-kpi-label">Borradores en Edición</span>
            <span className="apu-kpi-val">{draftCount}</span>
          </div>
        </div>
      )}

      {/* FILTROS Y BÚSQUEDA */}
      <div className="card card-pad apu-filters">
        <SearchInput value={q} onChange={setQ} placeholder="Buscar por código o nombre..." aria-label="Buscar APU" />
        <label className="field" style={{ margin: 0 }}>
          <span style={{ fontSize: 12, fontWeight: 600 }}>Categoría / Especialidad</span>
          <select className="input" value={category} onChange={(e) => setCategory(e.target.value)}>
            <option value="">Todas las categorías</option>
            {categories.map((c) => <option key={c} value={c}>{c}</option>)}
          </select>
        </label>
        <label className="row small" style={{ alignItems: 'center', gap: 6, cursor: 'pointer' }}>
          <input type="checkbox" checked={archived} onChange={(e) => setArchived(e.target.checked)} />
          Ver análisis archivados
        </label>
      </div>

      {!rows ? (
        <Loading />
      ) : !rows.length ? (
        q || category || archived ? (
          <p className="muted" style={{ padding: '24px 0', textAlign: 'center' }}>No se encontraron análisis con los filtros seleccionados.</p>
        ) : (
          <EducationalEmptyState
            title="Crea tu primer análisis de precio unitario"
            icon={<Calculator size={28} />}
            subtitle="Calcula el costo de una unidad de obra a partir de materiales, mano de obra y equipos."
            steps={[
              { step: 1, title: 'Define la partida', desc: 'Código, nombre y unidad (m², m³, ml…).' },
              { step: 2, title: 'Agrega los recursos', desc: 'Cantidades, desperdicios, jornales y rendimientos.' },
              { step: 3, title: 'Aprueba la versión', desc: 'Queda fija; un cambio de precios crea otra versión.' }
            ]}
            action={writable ? (
              <button className="btn primary" onClick={() => setCreating(true)}>
                <Plus size={16} /> Nuevo APU
              </button>
            ) : undefined}
          />
        )
      ) : (
        <div className="card" style={{ overflow: 'hidden' }}>
          <div className="table-wrap">
            <table className="table">
              <thead>
                <tr>
                  <th>Código</th>
                  <th>Descripción del Concepto</th>
                  <th>Categoría</th>
                  <th>Unidad</th>
                  <th className="num">Costo Directo</th>
                  <th className="num">Precio Unitario</th>
                  <th>Versión</th>
                </tr>
              </thead>
              <tbody>
                {rows.map((r) => (
                  <tr key={r.id} className="clickable" onClick={() => nav(`/apu/${r.id}`)}>
                    <td className="mono" style={{ fontWeight: 700 }}>
                      <Link to={`/apu/${r.id}`} onClick={(e) => e.stopPropagation()}>
                        {r.code}
                      </Link>
                    </td>
                    <td style={{ fontWeight: 600 }}>
                      {r.name}
                      {r.archived_at ? <span className="badge gray sm" style={{ marginLeft: 6 }}>Archivado</span> : null}
                    </td>
                    <td>{r.category ? <span className="badge sm">{r.category}</span> : '—'}</td>
                    <td><span className="badge gray sm" style={{ fontWeight: 700 }}>{r.unit}</span></td>
                    <td className="num">{r.version_no ? money(r.direct_cost) : '—'}</td>
                    <td className="num">
                      <strong style={{ color: 'var(--primary)', fontVariantNumeric: 'tabular-nums' }}>
                        {r.version_no ? money(r.unit_price) : '—'}
                      </strong>
                    </td>
                    <td>
                      {r.version_no ? <span className="badge green sm">v{r.version_no}</span> : <span className="badge gray sm">Sin aprobar</span>}
                      {r.draft_id && r.version_no ? <span className="badge warning sm" style={{ marginLeft: 6 }}>Borrador</span> : null}
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        </div>
      )}

      {creating && <NewApu onClose={() => setCreating(false)} onSaved={(a) => nav(`/apu/${a.id}`)} />}
      {crews && <CrewsModal writable={writable} onClose={() => setCrews(false)} />}
    </div>
  );
}

function NewApu({ onClose, onSaved, from }: { onClose: () => void; onSaved: (a: any) => void; from?: any }) {
  const [f, setF] = useState({
    code: '',
    name: from ? `${from.name} (copia)` : '',
    unit: from?.unit || 'm²',
    category: from?.category || ''
  });
  const [error, setError] = useState('');
  const [busy, setBusy] = useState(false);

  const save = async (e: React.FormEvent) => {
    e.preventDefault();
    setBusy(true);
    setError('');
    try {
      onSaved(from ? await api.post(`/apu/${from.id}/duplicate`, { code: f.code, name: f.name }) : await api.post('/apu', f));
      onClose();
    } catch (err: any) {
      setError(err.message);
    } finally {
      setBusy(false);
    }
  };

  return (
    <Modal title={from ? 'Duplicar Análisis de Precio Unitario' : 'Nuevo Análisis de Precio Unitario'} onClose={onClose}>
      <form className="stack" onSubmit={save}>
        {error && <div role="alert"><ErrorBox error={error} /></div>}
        <label className="field">
          <span style={{ fontSize: 13, fontWeight: 700 }}>Código de Partida *</span>
          <input className="input" required maxLength={30} placeholder="Ej. APU-HOR-001" value={f.code} onChange={(e) => setF({ ...f, code: e.target.value })} />
        </label>
        <label className="field">
          <span style={{ fontSize: 13, fontWeight: 700 }}>Descripción Técnica *</span>
          <input className="input" required maxLength={200} placeholder="Ej. Hormigón armado f'c=210 kg/cm²..." value={f.name} onChange={(e) => setF({ ...f, name: e.target.value })} />
        </label>
        {!from && (
          <div className="apu-grid-2">
            <label className="field">
              <span style={{ fontSize: 13, fontWeight: 700 }}>Unidad de Medida *</span>
              <input className="input" required list="apu-units" maxLength={20} value={f.unit} onChange={(e) => setF({ ...f, unit: e.target.value })} />
            </label>
            <label className="field">
              <span style={{ fontSize: 13, fontWeight: 700 }}>Categoría / Especialidad</span>
              <input className="input" maxLength={80} placeholder="Ej. Estructuras, Acabados..." value={f.category} onChange={(e) => setF({ ...f, category: e.target.value })} />
            </label>
          </div>
        )}
        <datalist id="apu-units">{UNITS.map((u) => <option key={u} value={u} />)}</datalist>
        <div className="row end wrap" style={{ gap: 8, marginTop: 12 }}>
          <button type="button" className="btn" onClick={onClose}>Cancelar</button>
          <button className="btn primary" disabled={busy}>{busy ? 'Guardando...' : from ? 'Duplicar APU' : 'Crear APU'}</button>
        </div>
      </form>
    </Modal>
  );
}

// ---------- Cuadrillas ----------
function CrewsModal({ writable, onClose }: { writable: boolean; onClose: () => void }) {
  const toast = useToast();
  const [crews, setCrews] = useState<any[] | null>(null);
  const [edit, setEdit] = useState<any>(null);
  const [error, setError] = useState('');

  const load = () => api.get<any[]>('/apu/crews').then(setCrews).catch((e) => setError(e.message));
  useEffect(() => { load(); }, []);

  const total = (members: any[]) => members.reduce((s, m) => s + Number(m.quantity || 0) * Number(m.daily_wage || 0), 0);

  const save = async () => {
    setError('');
    try {
      const body = {
        name: edit.name,
        active: edit.active !== 0,
        members: edit.members.map((m: any) => ({ ...m, quantity: Number(m.quantity), daily_wage: Number(m.daily_wage) }))
      };
      if (edit.id) await api.put(`/apu/crews/${edit.id}`, body);
      else await api.post('/apu/crews', body);
      toast('Cuadrilla guardada exitosamente');
      setEdit(null);
      load();
    } catch (e: any) {
      setError(e.message);
    }
  };

  return (
    <Modal title="Catálogo de Cuadrillas & Brigadas de Trabajo" size="lg" onClose={onClose}>
      <div className="stack">
        {error && <div role="alert"><ErrorBox error={error} /></div>}
        <p className="small muted">
          El costo diario de una cuadrilla se copia al APU en el momento de seleccionarla. Modificarla posteriormente no altera los APU ya aprobados.
        </p>
        {!edit ? (
          <>
            {!crews ? (
              <Loading />
            ) : !crews.length ? (
              <p className="muted" style={{ padding: '16px 0', textAlign: 'center' }}>No hay cuadrillas registradas.</p>
            ) : (
              <div className="table-wrap">
                <table className="table">
                  <thead>
                    <tr>
                      <th>Nombre de la Cuadrilla</th>
                      <th>Composición de Integrantes</th>
                      <th className="num">Costo Diario Total</th>
                      <th style={{ width: 80 }} />
                    </tr>
                  </thead>
                  <tbody>
                    {crews.map((c) => (
                      <tr key={c.id}>
                        <td style={{ fontWeight: 700 }}>
                          {c.name}
                          {!c.active && <span className="badge gray sm" style={{ marginLeft: 6 }}>Inactiva</span>}
                        </td>
                        <td style={{ fontSize: 13, color: 'var(--muted)' }}>
                          {c.members.map((m: any) => `${m.quantity} ${m.role}`).join(', ')}
                        </td>
                        <td className="num" style={{ fontWeight: 700 }}>{money(c.daily_cost)}</td>
                        <td>
                          {writable && (
                            <button className="btn sm" onClick={() => setEdit({ ...c })}>
                              Editar
                            </button>
                          )}
                        </td>
                      </tr>
                    ))}
                  </tbody>
                </table>
              </div>
            )}
            {writable && (
              <button
                className="btn outline"
                onClick={() => setEdit({ name: '', members: [{ role: 'Maestro de Obra', quantity: 1, daily_wage: 0 }] })}
                style={{ display: 'inline-flex', alignItems: 'center', gap: 6 }}
              >
                <Plus size={15} /> Nueva cuadrilla
              </button>
            )}
          </>
        ) : (
          <div className="stack">
            <label className="field">
              <span style={{ fontSize: 13, fontWeight: 700 }}>Nombre de la Cuadrilla</span>
              <input className="input" placeholder="Ej. Cuadrilla de Vaciado (1 Maestro + 2 Albañiles + 4 Peones)" value={edit.name} onChange={(e) => setEdit({ ...edit, name: e.target.value })} />
            </label>
            <div className="stack" style={{ gap: 8 }}>
              <span style={{ fontSize: 12, fontWeight: 700, textTransform: 'uppercase', color: 'var(--muted)' }}>Integrantes de la Brigada</span>
              {edit.members.map((m: any, i: number) => (
                <div key={i} className="apu-crew-row">
                  <label className="field">
                    <span>Puesto / Rol</span>
                    <input className="input" value={m.role} onChange={(e) => setEdit({ ...edit, members: edit.members.map((x: any, j: number) => j === i ? { ...x, role: e.target.value } : x) })} />
                  </label>
                  <label className="field">
                    <span>Cantidad</span>
                    <input className="input num" type="number" min={0} step="any" value={m.quantity} onChange={(e) => setEdit({ ...edit, members: edit.members.map((x: any, j: number) => j === i ? { ...x, quantity: e.target.value } : x) })} />
                  </label>
                  <label className="field">
                    <span>Jornal Diario (DOP)</span>
                    <input className="input num" type="number" min={0} step="any" value={m.daily_wage} onChange={(e) => setEdit({ ...edit, members: edit.members.map((x: any, j: number) => j === i ? { ...x, daily_wage: e.target.value } : x) })} />
                  </label>
                  <button className="btn ghost sm danger" aria-label={`Quitar ${m.role || 'integrante'}`} onClick={() => setEdit({ ...edit, members: edit.members.filter((_: any, j: number) => j !== i) })}>
                    <Trash2 size={15} />
                  </button>
                </div>
              ))}
              <button className="btn sm" onClick={() => setEdit({ ...edit, members: [...edit.members, { role: '', quantity: 1, daily_wage: 0 }] })} style={{ alignSelf: 'flex-start' }}>
                <Plus size={14} /> Agregar Integrante
              </button>
            </div>
            <div className="card card-pad" style={{ background: 'var(--slate-50)', display: 'flex', justifyContent: 'space-between', alignItems: 'center' }}>
              <span style={{ fontWeight: 600 }}>Costo Diario de la Brigada:</span>
              <strong style={{ fontSize: 18, color: 'var(--primary)' }}>{money(total(edit.members))}</strong>
            </div>
            <div className="row end wrap" style={{ gap: 8 }}>
              <button className="btn" onClick={() => setEdit(null)}>Volver</button>
              <button className="btn primary" onClick={save}>Guardar Cuadrilla</button>
            </div>
          </div>
        )}
      </div>
    </Modal>
  );
}

// ---------- Editor ----------
export function ApuDetail() {
  return <ModuleGate><Editor /></ModuleGate>;
}

type Res = {
  type: string;
  item_id?: number | null;
  crew_id?: number | null;
  description: string;
  unit: string;
  quantity?: any;
  unit_cost?: any;
  waste_pct?: any;
  daily_cost?: any;
  yield_per_day?: any;
  item_name?: string;
};

function Editor() {
  const { id } = useParams();
  const writable = useCan()('apu', 'write');
  const toast = useToast();
  const nav = useNavigate();
  const [analysis, setAnalysis] = useState<any>(null);
  const [vid, setVid] = useState<number | null>(null);
  const [version, setVersion] = useState<any>(null);
  const [res, setRes] = useState<Res[]>([]);
  const [pct, setPct] = useState<any>({});
  const [crews, setCrews] = useState<any[]>([]);
  const [error, setError] = useState('');
  const [busy, setBusy] = useState(false);
  const [dirty, setDirty] = useState(false);
  const [dup, setDup] = useState(false);
  const [repriced, setRepriced] = useState<any>(null);
  const [reload, setReload] = useState(0);

  const loadAnalysis = async (pick?: number) => {
    const a = await api.get(`/apu/${id}`);
    setAnalysis(a);
    const next = pick || a.versions.find((v: any) => v.status === 'draft')?.id || a.current_version_id || a.versions[0]?.id;
    setVid(next);
    setReload((n) => n + 1);
  };

  useEffect(() => {
    loadAnalysis().catch((e) => setError(e.message));
    api.get<any[]>('/apu/crews').then(setCrews).catch(() => {});
  }, [id]);

  useEffect(() => {
    if (!vid) return;
    setVersion(null);
    api.get(`/apu/${id}/versions/${vid}`).then((v) => {
      setVersion(v);
      setDirty(false);
      setRes(v.resources.map((r: any) => ({
        type: r.type,
        item_id: r.item_id,
        crew_id: r.crew_id,
        description: r.description,
        unit: r.unit,
        quantity: r.quantity,
        unit_cost: r.unit_cost,
        waste_pct: r.waste_pct,
        daily_cost: r.daily_cost,
        yield_per_day: r.yield_per_day
      })));
      setPct({
        indirect_pct: v.indirect_pct,
        admin_pct: v.admin_pct,
        profit_pct: v.profit_pct,
        tools_pct_of_labor: v.tools_pct_of_labor,
        profit_base: v.profit_base
      });
    }).catch((e) => setError(e.message));
  }, [vid, id, reload]);

  const calc = useMemo(() => computeApu(res, pct), [res, pct]);

  if (error && !analysis) return <ErrorBox error={error} />;
  if (!analysis || !version) return <Loading />;

  const editable = writable && version.status === 'draft';
  const hasDraft = analysis.versions.some((v: any) => v.status === 'draft');

  const change = (fn: () => void) => {
    fn();
    setDirty(true);
  };

  const setR = (i: number, patch: Partial<Res>) => change(() => setRes((rs) => rs.map((r, j) => (j === i ? { ...r, ...patch } : r))));

  const add = (type: string) => change(() => setRes((rs) => [
    ...rs,
    BY_QUANTITY.has(type)
      ? { type, description: '', unit: 'ud', quantity: 1, unit_cost: 0, waste_pct: 0 }
      : { type, description: '', unit: 'día', daily_cost: 0, yield_per_day: 1 }
  ]));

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

  const body = () => ({ ...pct, resources: res });

  const save = () => run(async () => {
    await api.put(`/apu/${id}/versions/${vid}`, body());
    setDirty(false);
    toast('Borrador guardado exitosamente');
    await loadAnalysis(vid!);
  });

  const approve = () => run(async () => {
    if (dirty) {
      await api.put(`/apu/${id}/versions/${vid}`, body());
      setDirty(false);
    }
    let reason: string | null = null;
    if (version.version_no > 1) {
      reason = prompt('Motivo de la nueva versión (obligatorio)');
      if (!reason?.trim()) return;
    } else if (!confirm('¿Aprobar el análisis? La versión aprobada quedará fija para cotizar presupuestos.')) {
      return;
    }
    await api.post(`/apu/${id}/versions/${vid}/approve`, { reason });
    toast('Análisis de Precio Unitario aprobado exitosamente');
    await loadAnalysis(vid!);
  });

  const newVersion = () => run(async () => {
    const v = await api.post(`/apu/${id}/versions`);
    await loadAnalysis(v.id);
  });

  const reprice = () => run(async () => {
    if (!confirm('Se creará una versión nueva con el costo actual de los artículos de inventario vinculados. La versión vigente no cambia. ¿Continuar?')) return;
    const r = await api.post(`/apu/${id}/reprice`);
    setRepriced(r);
    await loadAnalysis(r.version_id);
  });

  const archive = () => run(async () => {
    await api.post(`/apu/${id}/archive`, { archived: !analysis.archived_at });
    await loadAnalysis(vid!);
  });

  const exportCsv = () => {
    const rows = res.map((r, i) => ({
      section: TYPE_LABEL[r.type],
      description: r.description,
      unit: r.unit,
      quantity: r.quantity ?? '',
      unit_cost: r.unit_cost ?? '',
      waste_pct: r.waste_pct ?? '',
      daily_cost: r.daily_cost ?? '',
      yield_per_day: r.yield_per_day ?? '',
      line_cost: calc.lines[i]
    })).concat([
      { section: 'Herramientas (% M.O.)', line_cost: calc.tools_cost },
      { section: 'Costo directo', line_cost: calc.direct_cost },
      { section: 'Indirectos', line_cost: calc.indirect_cost },
      { section: 'Administración', line_cost: calc.admin_cost },
      { section: 'Utilidad', line_cost: calc.profit },
      { section: 'Precio unitario', line_cost: calc.unit_price }
    ] as any).map((r: any) => Object.fromEntries(Object.entries(r).map(([k, v]) => [k, safeCell(v)])));

    downloadText(
      `apu-${analysis.code}-v${version.version_no}.csv`,
      '\uFEFF' + toCSV(rows, [
        ['section', 'Tipo'],
        ['description', 'Descripción'],
        ['unit', 'Unidad'],
        ['quantity', 'Cantidad'],
        ['unit_cost', 'Costo unitario'],
        ['waste_pct', 'Desperdicio %'],
        ['daily_cost', 'Costo diario'],
        ['yield_per_day', 'Rendimiento/día'],
        ['line_cost', 'Costo por unidad']
      ].map(([key, label]) => ({ key, label }))),
      'text/csv'
    );
  };

  const num = (i: number, k: keyof Res, label: string, step = 'any') => editable ? (
    <input
      className="input num"
      type="number"
      min={0}
      step={step}
      aria-label={`${label} ${res[i].description || i + 1}`}
      value={res[i][k] ?? ''}
      onChange={(e) => setR(i, { [k]: e.target.value } as any)}
    />
  ) : (
    <>{res[i][k] ?? '—'}</>
  );

  return (
    <div className="stack apu">
      <div>
        <Link to="/apu" className="btn sm ghost" style={{ display: 'inline-flex', alignItems: 'center', gap: 6, paddingLeft: 0 }}>
          <ArrowLeft size={14} /> Volver al catálogo de APUs
        </Link>
      </div>

      <PageHeader
        title={
          <div style={{ display: 'flex', alignItems: 'center', gap: 10, flexWrap: 'wrap' }}>
            <span className="mono" style={{ background: 'var(--slate-100)', padding: '2px 8px', borderRadius: 6, fontSize: 16 }}>
              {analysis.code}
            </span>
            <span>{analysis.name}</span>
          </div>
        }
        sub={`Unidad de partida: ${analysis.unit}${analysis.category ? ` · Categoría: ${analysis.category}` : ''}${analysis.archived_at ? ' · [Archivado]' : ''}`}
        actions={
          writable ? (
            <div className="row wrap" style={{ gap: 8 }}>
              <button className="btn" onClick={() => setDup(true)} style={{ display: 'inline-flex', alignItems: 'center', gap: 6 }}>
                <Copy size={15} /> Duplicar APU
              </button>
              <button className="btn" onClick={archive}>
                {analysis.archived_at ? 'Restaurar' : 'Archivar'}
              </button>
            </div>
          ) : undefined
        }
      />

      {error && <div role="alert"><ErrorBox error={error} /></div>}

      {repriced && (
        <div className="alert info" role="status">
          Versión nueva con precios actualizados de inventario: {money(repriced.unit_price_before)} → {money(repriced.unit_price_after)}.
          {repriced.changes.length
            ? ` Cambios detectados: ${repriced.changes.map((c: any) => `${c.description} ${money(c.from)} → ${money(c.to)}`).join('; ')}.`
            : ' Ningún insumo vinculado cambió de costo.'} Revísala y apruébala para fijarla.
        </div>
      )}

      {/* TOOLBAR DE VERSIÓN Y ACCIONES */}
      <div className="card card-pad apu-head">
        <div className="apu-version-selector">
          <label className="field" style={{ margin: 0 }}>
            <span style={{ fontSize: 12, fontWeight: 700 }}>Versión Activa</span>
            <select
              className="input"
              value={vid ?? ''}
              onChange={(e) => {
                if (!dirty || confirm('Hay cambios sin guardar. ¿Descartarlos?')) {
                  setVid(Number(e.target.value));
                }
              }}
              style={{ fontWeight: 650 }}
            >
              {analysis.versions.map((v: any) => (
                <option key={v.id} value={v.id}>
                  v{v.version_no} · {v.status === 'draft' ? 'Borrador en edición' : v.status === 'approved' ? 'Vigente (Aprobada)' : 'Reemplazada'}
                </option>
              ))}
            </select>
          </label>
          <span className={`badge ${version.status === 'approved' ? 'green' : version.status === 'draft' ? 'blue' : 'gray'}`} style={{ padding: '4px 10px' }}>
            {version.status === 'approved' ? 'Vigente' : version.status === 'draft' ? 'Borrador' : 'Histórica'}
          </span>
        </div>

        <div className="row wrap" style={{ gap: 8 }}>
          {editable && (
            <>
              <button className="btn" disabled={busy} onClick={save} style={{ display: 'inline-flex', alignItems: 'center', gap: 6 }}>
                <Save size={15} /> Guardar borrador
              </button>
              <button className="btn primary" disabled={busy} onClick={approve} style={{ display: 'inline-flex', alignItems: 'center', gap: 6 }}>
                <CheckCircle2 size={15} /> Aprobar APU
              </button>
            </>
          )}
          {writable && !hasDraft && version.status !== 'draft' && (
            <>
              <button className="btn" disabled={busy} onClick={newVersion} style={{ display: 'inline-flex', alignItems: 'center', gap: 6 }}>
                <Plus size={15} /> Nueva versión
              </button>
              <button className="btn" disabled={busy} onClick={reprice} style={{ display: 'inline-flex', alignItems: 'center', gap: 6 }}>
                <RefreshCw size={15} /> Actualizar con inventario
              </button>
            </>
          )}
          <button className="btn" onClick={exportCsv} style={{ display: 'inline-flex', alignItems: 'center', gap: 6 }}>
            <Download size={15} /> Exportar CSV
          </button>
        </div>
      </div>

      {version.reason && (
        <p className="small muted" style={{ margin: '-10px 0 0', paddingLeft: 4 }}>
          Motivo registrado de esta versión: <em>"{version.reason}"</em>
        </p>
      )}

      <datalist id="apu-units">{UNITS.map((u) => <option key={u} value={u} />)}</datalist>

      {/* LOS 3 CUADRANTES DE COSTOS DIRECTOS */}
      {SECTIONS.map((s) => {
        const idx = res.map((r, i) => [r, i] as const).filter(([r]) => s.types.includes(r.type));
        const subtotal = idx.reduce((t, [, i]) => t + calc.lines[i], 0);
        const byQty = s.key === 'materials';
        return (
          <section key={s.key} className="apu-section">
            <header className="apu-section-head">
              <div className="apu-section-title">
                <span className={`apu-section-indicator ${s.indicator}`} />
                <h2>{s.title}</h2>
                <span className="badge gray sm">{idx.length} {idx.length === 1 ? 'insumo' : 'insumos'}</span>
              </div>
              <div className="apu-section-subtotal">
                Subtotal: {money(subtotal)} / {analysis.unit}
              </div>
            </header>

            {idx.length > 0 && (
              <div className="table-wrap">
                <table className="table apu-table">
                  <thead>
                    <tr>
                      <th>Tipo</th>
                      <th>Descripción / Insumo</th>
                      <th>Unidad</th>
                      {byQty ? (
                        <>
                          <th className="num">Cantidad</th>
                          <th className="num">Costo Unit.</th>
                          <th className="num">Desperdicio %</th>
                        </>
                      ) : (
                        <>
                          <th className="num">Costo Diario</th>
                          <th className="num">Rendimiento / Día</th>
                        </>
                      )}
                      <th className="num">Costo / {analysis.unit}</th>
                      {editable && <th style={{ width: 44 }}><span className="sr-only">Acciones</span></th>}
                    </tr>
                  </thead>
                  <tbody>
                    {idx.map(([r, i]) => (
                      <tr key={i}>
                        <td data-label="Tipo">
                          {editable && s.types.length > 1 ? (
                            <select
                              className="input"
                              aria-label="Tipo de recurso"
                              value={r.type}
                              onChange={(e) => setR(i, { type: e.target.value })}
                            >
                              {s.types.map((t) => <option key={t} value={t}>{TYPE_LABEL[t]}</option>)}
                            </select>
                          ) : (
                            <span className="badge sm">{TYPE_LABEL[r.type]}</span>
                          )}
                        </td>

                        <td data-label="Descripción">
                          {!editable ? (
                            <span style={{ fontWeight: 600 }}>{r.description}</span>
                          ) : r.type === 'material' ? (
                            <div className="stack" style={{ gap: 4 }}>
                              <input
                                className="input"
                                aria-label={`Descripción ${i + 1}`}
                                placeholder="Descripción del material..."
                                value={r.description}
                                onChange={(e) => setR(i, { description: e.target.value })}
                              />
                              <Combo<any>
                                items={r.item_id ? [{ id: r.item_id, name: r.item_name || 'Artículo vinculado' }] : []}
                                value={r.item_id ?? null}
                                label={(it) => it.name}
                                placeholder="Vincular con inventario (opcional)"
                                ariaLabel={`Artículo de inventario ${i + 1}`}
                                search={async (term) => api.get<any[]>(`/items${qs({ q: term, limit: 20, page: 1 })}`).then((rows: any) => (Array.isArray(rows) ? rows : rows.rows || []))}
                                onChange={(it) => setR(i, it ? { item_id: it.id, item_name: it.name, description: r.description || it.name, unit: it.unit || r.unit, unit_cost: it.cost ?? r.unit_cost } : { item_id: null, item_name: undefined })}
                              />
                            </div>
                          ) : r.type === 'crew' ? (
                            <select
                              className="input"
                              aria-label={`Cuadrilla ${i + 1}`}
                              value={r.crew_id ?? ''}
                              onChange={(e) => {
                                const c = crews.find((x) => x.id === Number(e.target.value));
                                setR(i, c ? { crew_id: c.id, description: c.name, daily_cost: c.daily_cost } : { crew_id: null });
                              }}
                            >
                              <option value="">Selecciona una cuadrilla</option>
                              {crews.filter((c) => c.active || c.id === r.crew_id).map((c) => (
                                <option key={c.id} value={c.id}>{c.name} · {money(c.daily_cost)}/día</option>
                              ))}
                            </select>
                          ) : (
                            <input
                              className="input"
                              aria-label={`Descripción ${i + 1}`}
                              value={r.description}
                              onChange={(e) => setR(i, { description: e.target.value })}
                            />
                          )}
                        </td>

                        <td data-label="Unidad">
                          {editable ? (
                            <input
                              className="input apu-unit"
                              list="apu-units"
                              aria-label={`Unidad ${i + 1}`}
                              value={r.unit}
                              onChange={(e) => setR(i, { unit: e.target.value })}
                            />
                          ) : (
                            <span className="badge gray sm">{r.unit}</span>
                          )}
                        </td>

                        {byQty ? (
                          <>
                            <td data-label="Cantidad" className="num">{num(i, 'quantity', 'Cantidad')}</td>
                            <td data-label="Costo unit." className="num">{num(i, 'unit_cost', 'Costo unitario')}</td>
                            <td data-label="Desperdicio %" className="num">{num(i, 'waste_pct', 'Desperdicio')}</td>
                          </>
                        ) : (
                          <>
                            <td data-label="Costo diario" className="num">{num(i, 'daily_cost', 'Costo diario')}</td>
                            <td data-label="Rendimiento / día" className="num">{num(i, 'yield_per_day', 'Rendimiento')}</td>
                          </>
                        )}

                        <td data-label={`Costo por ${analysis.unit}`} className="num" style={{ fontWeight: 700, fontVariantNumeric: 'tabular-nums' }}>
                          {fmt4(resourceCost(r))}
                        </td>

                        {editable && (
                          <td>
                            <button
                              className="btn ghost sm danger"
                              aria-label={`Quitar ${r.description || 'recurso'}`}
                              onClick={() => change(() => setRes((rs) => rs.filter((_, j) => j !== i)))}
                            >
                              <Trash2 size={15} />
                            </button>
                          </td>
                        )}
                      </tr>
                    ))}
                  </tbody>
                </table>
              </div>
            )}

            {editable && (
              <div className="card-pad row wrap" style={{ gap: 8, background: 'var(--slate-50)', borderTop: '1px solid var(--line)' }}>
                {s.types.map((t) => (
                  <button key={t} className="btn sm" onClick={() => add(t)} style={{ display: 'inline-flex', alignItems: 'center', gap: 6 }}>
                    <Plus size={14} /> {TYPE_LABEL[t]}
                  </button>
                ))}
              </div>
            )}

            {!idx.length && !editable && (
              <p className="card-pad muted small" style={{ margin: 0 }}>Sin insumos en este cuadrante.</p>
            )}
          </section>
        );
      })}

      {/* CUADRANTE 4: INDIRECTOS Y UTILIDAD */}
      <section className="card card-pad apu-pct">
        <div>
          <h2>Factores Indirectos, Administración & Utilidad</h2>
          <p className="small muted" style={{ margin: '4px 0 0' }}>
            Ajusta los porcentajes aplicables sobre los costos directos para determinar el precio final de venta.
          </p>
        </div>

        <div className="apu-pct-grid">
          {([
            ['tools_pct_of_labor', 'Herramientas menores (% M.O.)'],
            ['indirect_pct', 'Gastos Indirectos (%)'],
            ['admin_pct', 'Administración (%)'],
            ['profit_pct', 'Margen de Utilidad (%)']
          ] as const).map(([k, label]) => (
            <label key={k} className="field">
              <span style={{ fontSize: 12, fontWeight: 600 }}>{label}</span>
              {editable ? (
                <input
                  className="input num"
                  type="number"
                  min={0}
                  step="any"
                  value={pct[k] ?? 0}
                  onChange={(e) => change(() => setPct({ ...pct, [k]: e.target.value }))}
                />
              ) : (
                <strong style={{ fontSize: 15, fontVariantNumeric: 'tabular-nums' }}>{pct[k]} %</strong>
              )}
            </label>
          ))}

          <label className="field">
            <span style={{ fontSize: 12, fontWeight: 600 }}>Base de la Utilidad</span>
            {editable ? (
              <select
                className="input"
                value={pct.profit_base}
                onChange={(e) => change(() => setPct({ ...pct, profit_base: e.target.value }))}
              >
                <option value="subtotal">Subtotal (Directo + Indirectos + Admin)</option>
                <option value="direct">Solo Costo Directo</option>
              </select>
            ) : (
              <strong style={{ fontSize: 13 }}>{pct.profit_base === 'direct' ? 'Costo Directo' : 'Subtotal'}</strong>
            )}
          </label>
        </div>
      </section>

      {/* BARRA FLOTANTE RESUMEN EJECUTIVO DE PRECIO */}
      <div className="apu-summary card" role="status" aria-live="polite">
        <div className="apu-summary-item">
          <span>Costo Directo</span>
          <strong>{money(calc.direct_cost)}</strong>
        </div>

        {calc.tools_cost > 0 && (
          <div className="apu-summary-item">
            <span>Herramientas</span>
            <strong>{money(calc.tools_cost)}</strong>
          </div>
        )}

        <div className="apu-summary-item">
          <span>Indirectos</span>
          <strong>{money(calc.indirect_cost)}</strong>
        </div>

        <div className="apu-summary-item">
          <span>Administración</span>
          <strong>{money(calc.admin_cost)}</strong>
        </div>

        <div className="apu-summary-item">
          <span>Utilidad</span>
          <strong style={{ color: 'var(--green)' }}>{money(calc.profit)}</strong>
        </div>

        <div className="apu-summary-total">
          <span>Precio Unitario Calculado</span>
          <strong>
            {money(calc.unit_price)} <small style={{ fontSize: 13, fontWeight: 600, color: 'var(--muted)' }}>/ {analysis.unit}</small>
          </strong>
        </div>

        {dirty && (
          <span className="badge warning sm" style={{ alignSelf: 'center' }}>
            Cambios sin guardar
          </span>
        )}
      </div>

      <details className="small muted">
        <summary style={{ cursor: 'pointer', fontWeight: 600 }}>Memoria de cálculo y fórmulas del análisis</summary>
        <p style={{ marginTop: 6, lineHeight: 1.5 }}>
          Material, transporte, subcontrato y herramienta: <code>cantidad × costo unitario × (1 + desperdicio %)</code>.
          Mano de obra, cuadrilla y equipo: <code>costo diario ÷ rendimiento por día</code>.
          Herramientas menores como % de mano de obra: porcentaje aplicado sobre la suma de mano de obra y cuadrillas.
          Costo Directo: suma de los tres cuadrantes de costos. Indirectos y administración: porcentaje sobre el costo directo.
          Utilidad: porcentaje sobre subtotal o sobre directo según la opción seleccionada.
          Cifras intermedias a 4 decimales y precio unitario redondeado a 2 decimales.
        </p>
      </details>

      {dup && (
        <NewApu
          from={analysis}
          onClose={() => setDup(false)}
          onSaved={(a) => nav(`/apu/${a.id}`)}
        />
      )}
    </div>
  );
}
