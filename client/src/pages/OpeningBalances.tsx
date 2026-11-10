import { useEffect, useRef, useState } from 'react';
import { Link, useNavigate, useParams } from 'react-router-dom';
import {
  ArrowLeft, ArrowRight, Check, CheckCircle2, Download,
  FileSpreadsheet, Plus, Save, Scale, ShieldCheck, Trash2,
  AlertTriangle, AlertCircle, Info, Calendar, DollarSign, Users
} from 'lucide-react';
import { api, newIdempotencyKey, qs } from '../lib/api';
import { downloadText, fdate, fdatetime, money, round2, today, toCSV } from '../lib/format';
import { Combo, ErrorBox, Loading, Modal, PageHeader, StatusBadge, useToast } from '../components/ui';
import { DataColumn, DataTable } from '../components/DataTable';
import { ContactFormModal } from './Contacts';
import '../opening-balances.css';

const base = '/opening-balances/batches';
const route = '/contabilidad/saldos-iniciales';
const statuses: Record<string, string> = { draft: 'Borrador', confirmed: 'Aplicado', reversed: 'Revertido' };

type Line = {
  contact_id: number | null;
  source_doc_type: string;
  source_reference: string;
  source_date: string;
  due_date: string;
  original_amount: string | number;
  balance: string | number;
  source_currency: string;
  source_exchange_rate: string | number;
  source_amount: string | number;
};

type Issue = { line: number; field: string; message: string };

type Preview = {
  valid: boolean;
  errors: Issue[];
  totals: { contacts: number; documents: number; total: number };
  entry: { date: string; lines: { account: number; debit: number; credit: number }[] };
};

const blank = (date: string): Line => ({
  contact_id: null,
  source_doc_type: 'factura',
  source_reference: '',
  source_date: date,
  due_date: date,
  original_amount: '',
  balance: '',
  source_currency: '',
  source_exchange_rate: '',
  source_amount: '',
});

const labels: Record<string, string> = {
  contact_id: 'Contacto',
  source_doc_type: 'Tipo de origen',
  source_reference: 'Referencia / NCF histórico',
  source_date: 'Fecha de origen',
  due_date: 'Vencimiento',
  original_amount: 'Importe original (DOP)',
  balance: 'Saldo pendiente (DOP)',
  source_currency: 'Moneda de origen',
  source_exchange_rate: 'Tasa de origen',
  source_amount: 'Importe en moneda original',
  lines: 'Documentos',
};

function Table({ rows, columns }: { rows: any[]; columns: DataColumn<any>[] }) {
  const [page, setPage] = useState(1);
  const [size, setSize] = useState(20);
  const current = Math.min(page, Math.max(1, Math.ceil(rows.length / size)));
  return (
    <DataTable
      rows={rows.slice((current - 1) * size, current * size)}
      columns={columns}
      total={rows.length}
      page={current}
      size={size}
      sort=""
      dir="asc"
      loading={false}
      onPage={setPage}
      onSize={v => { setSize(v); setPage(1); }}
      onSort={() => {}}
    />
  );
}

export default function OpeningBalances() {
  const { id } = useParams();
  return <OpeningScreen key={id || 'list'} id={id} />;
}

function OpeningScreen({ id }: { id?: string }) {
  const nav = useNavigate();
  const toast = useToast();
  const [batches, setBatches] = useState<any[]>([]);
  const [batch, setBatch] = useState<any>(null);
  const [accounts, setAccounts] = useState<any[]>([]);
  const [contacts, setContacts] = useState<any[]>([]);
  const [users, setUsers] = useState<any[]>([]);
  const [loading, setLoading] = useState(true);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState('');
  const [creating, setCreating] = useState(false);
  const [step, setStep] = useState(1);
  const [kind, setKind] = useState('receivable');
  const [date, setDate] = useState(today());
  const [counter, setCounter] = useState('');
  const [lines, setLines] = useState<Line[]>([]);
  const [preview, setPreview] = useState<Preview | null>(null);
  const [issues, setIssues] = useState<Issue[]>([]);
  const [filter, setFilter] = useState('all');
  const [mode, setMode] = useState('manual');
  const [showPasteModal, setShowPasteModal] = useState<boolean>(false);
  const [accepted, setAccepted] = useState(false);
  const [createContact, setCreateContact] = useState<number | null>(null);
  const [action, setAction] = useState<any>(null);
  const [amount, setAmount] = useState('');
  const [actionDate, setActionDate] = useState(today());
  const [reason, setReason] = useState('');

  const key = useRef('');
  const lock = useRef(false);
  const errorRef = useRef<HTMLDivElement>(null);

  const receivable = kind === 'receivable';
  const noun = receivable ? 'cliente' : 'proveedor';
  const direction = receivable ? 'por cobrar' : 'por pagar';

  const count = (n: number, one: string, many: string) => `${n} ${n === 1 ? one : many}`;
  const accountName = (value: number) => {
    const a = accounts.find(a => a.id === value);
    return a ? `${a.code} · ${a.name}` : `Cuenta #${value}`;
  };
  const contactName = (value: number) => contacts.find(c => c.id === value)?.name || `Contacto #${value}`;
  const userName = (value: number) => users.find(u => u.id === value)?.name || `Usuario #${value}`;

  const control = accounts.find(a => a.system_key === kind);
  const equity = accounts.filter(a => a.type === 'equity' && !a.is_group && a.active);

  const loadBatch = async () => {
    const b = await api.get(`${base}/${id}`);
    setBatch(b);
    return b;
  };

  useEffect(() => {
    let active = true;
    (async () => {
      try {
        const [a, u, result] = await Promise.all([
          api.get<any[]>('/accounting/accounts'),
          api.get<any[]>('/users'),
          api.get(id ? `${base}/${id}` : base)
        ]);
        if (!active) return;
        setAccounts(a);
        setUsers(u);
        setCounter(String(a.find(a => a.system_key === 'opening')?.id || ''));
        if (id) {
          setBatch(result);
          setKind(result.kind);
          setDate(result.cut_off_date);
          setCounter(String(result.counter_account_id));
          const rows = result.lines || [];
          setLines(rows.length || result.status !== 'draft' ? rows.map((r: any) => ({ ...blank(result.cut_off_date), ...r })) : [blank(result.cut_off_date)]);
          const ids = [...new Set<number>([...rows, ...result.documents].map((r: any) => r.contact_id).filter(Boolean))];
          const cs = await Promise.all(ids.map(cid => api.get(`/contacts/${cid}`)));
          if (active) setContacts(cs);
        } else {
          setBatches(result);
        }
      } catch (e: any) {
        if (active) setError(e.message);
      } finally {
        if (active) setLoading(false);
      }
    })();
    return () => { active = false; };
  }, [id]);

  useEffect(() => {
    if (error) errorRef.current?.focus();
  }, [error]);

  const run = async (fn: () => Promise<void>) => {
    if (lock.current) return;
    lock.current = true;
    setBusy(true);
    setError('');
    try {
      await fn();
    } catch (e: any) {
      setError(e.message);
    } finally {
      lock.current = false;
      setBusy(false);
    }
  };

  const update = (index: number, field: string, value: unknown) => {
    setLines(rows => rows.map((r, i) => i === index ? { ...r, [field]: value } : r));
    setPreview(null);
  };

  const focusLine = (issue: Issue) => {
    setStep(2);
    setMode('manual');
    requestAnimationFrame(() => {
      const row = document.getElementById(`opening-line-${Math.max(1, issue.line)}`);
      const field = row?.querySelector<HTMLElement>(`[data-field="${issue.field}"]`);
      field?.closest('details')?.setAttribute('open', '');
      (field?.matches('input,select') ? field : field?.querySelector<HTMLElement>('input') || row)?.focus();
      row?.scrollIntoView({ block: 'center', behavior: 'auto' });
    });
  };

  const save = async () => {
    if (!lines.length) throw new Error('Agrega al menos un documento para guardar el borrador.');
    await api.put(`${base}/${id}/lines`, { lines });
  };

  const validate = async () => {
    await save();
    const missing = lines.flatMap((l, i) => l.contact_id ? [] : [{ line: i + 1, field: 'contact_id', message: `Selecciona un ${noun}.` }]);
    if (missing.length) {
      setIssues(missing);
      focusLine(missing[0]);
      return;
    }
    const p = await api.post<Preview>(`${base}/${id}/preview`);
    setPreview(p);
    setIssues(p.errors);
    setStep(3);
    if (!p.valid) {
      requestAnimationFrame(() => document.getElementById('opening-first-error')?.focus());
    }
  };

  const changeStep = (next: number) => run(async () => {
    if (step === 2) await save();
    setStep(next);
  });

  const exportBatch = () => {
    const rows = batch.documents.map((d: any) => ({
      ...d,
      contact: contactName(d.contact_id),
      batch: batch.id,
      cut_off_date: batch.cut_off_date,
      balance: d.total,
      pending: d.status === 'void' || d.related_id ? 0 : round2(d.total - d.paid),
      state: d.status === 'void' ? 'Anulado' : d.status === 'closed' ? 'Cerrado' : 'Pendiente'
    }));
    const safe = rows.map((r: any) => Object.fromEntries(Object.entries(r).map(([k, v]) => [k, typeof v === 'string' && /^[\s]*[=+@-]/.test(v) ? `'${v}` : v])));
    const columns = [
      ['batch', 'Lote'],
      ['cut_off_date', 'Fecha de corte'],
      ['number', 'Documento'],
      ['contact', 'Contacto'],
      ['source_reference', 'Referencia de origen'],
      ['source_doc_type', 'Tipo de origen'],
      ['source_date', 'Fecha de origen'],
      ['due_date', 'Vencimiento'],
      ['original_amount', 'Original DOP'],
      ['balance', 'Saldo DOP'],
      ['paid', receivable ? 'Cobrado / aplicado' : 'Pagado / aplicado'],
      ['pending', 'Pendiente DOP'],
      ['state', 'Estado'],
      ['source_currency', 'Moneda de origen'],
      ['source_exchange_rate', 'Tasa de origen'],
      ['source_amount', 'Importe de origen']
    ].map(([key, label]) => ({ key, label }));
    downloadText(`saldos-iniciales-${batch.id}.csv`, '\uFEFF' + toCSV(safe, columns), 'text/csv');
  };

  if (loading) return <Loading />;

  const draft = creating || batch?.status === 'draft';
  const badge = (s: string) => (
    <span className={`badge ${s === 'confirmed' ? 'green' : s === 'reversed' ? 'gray' : 'blue'}`}>
      {statuses[s] || s}
    </span>
  );

  const totals = preview?.totals;
  const currentTotal = lines.reduce((acc, l) => acc + (Number(l.balance) || 0), 0);
  const currentContactCount = new Set(lines.map(l => l.contact_id).filter(Boolean)).size;

  const grouped = Array.from(
    lines.reduce((m, l) => m.set(l.contact_id || 0, (m.get(l.contact_id || 0) || 0) + Number(l.balance || 0)), new Map<number, number>()),
    ([cid, total]) => ({ id: cid, total })
  );

  const debit = round2(preview?.entry.lines.reduce((s, l) => s + l.debit, 0) || 0);
  const credit = round2(preview?.entry.lines.reduce((s, l) => s + l.credit, 0) || 0);
  const balanced = !!preview?.valid && debit === credit && debit === totals?.total && round2(grouped.reduce((s, g) => s + g.total, 0)) === totals?.total;

  const input = (l: Line, i: number, field: keyof Line, type = 'text') => {
    const errs = issues.filter(e => e.line === i + 1 && e.field === field);
    return (
      <label className="stack" key={field}>
        <span style={{ fontSize: 12, fontWeight: 600 }}>{labels[field]}</span>
        <input
          className="input"
          data-field={field}
          type={type}
          value={l[field] ?? ''}
          min={type === 'number' ? '0.01' : undefined}
          step={type === 'number' ? '0.01' : undefined}
          max={field === 'source_date' ? date : undefined}
          aria-invalid={!!errs.length}
          aria-describedby={errs.length ? `err-${i}-${field}` : undefined}
          onChange={e => update(i, field, e.target.value)}
        />
        <span className="field-error" id={`err-${i}-${field}`}>
          {errs.map(e => e.message).join(' ')}
        </span>
      </label>
    );
  };

  const stepMeta = [
    { num: 1, title: '1. Parámetros', sub: 'Fecha corte y cuentas' },
    { num: 2, title: '2. Documentos', sub: `Cartera ${direction}` },
    { num: 3, title: '3. Validación', sub: 'Control de cuadre' },
    { num: 4, title: '4. Asiento Contable', sub: 'Partida doble y confirmación' },
  ];

  return (
    <div className="opening-balances">
      <PageHeader
        title={batch ? <>Lote #{batch.id} {badge(batch.status)}</> : 'Apertura de Saldos Iniciales'}
        sub="Registra las facturas pendientes de cobro o pago de períodos anteriores sin duplicar impuestos en tus declaraciones actuales."
        actions={
          !id && !creating ? (
            <button className="btn primary" onClick={() => { setCreating(true); setLines([blank(date)]); }}>
              <Plus size={16} /> Nuevo lote de saldos
            </button>
          ) : undefined
        }
      />

      <div className="alert info" style={{ display: 'flex', alignItems: 'center', gap: 10 }}>
        <ShieldCheck size={20} style={{ flexShrink: 0 }} />
        <span>
          Los saldos iniciales se registran contra el patrimonio de apertura. No afectan el 606, el 607 ni el consumo de tu plan.
        </span>
      </div>

      {error && (
        <div ref={errorRef} tabIndex={-1} role="alert">
          <ErrorBox error={error} />
        </div>
      )}

      {/* VISTA PRINCIPAL: LISTADO DE LOTES REGISTRADOS */}
      {!draft && !batch && (
        <Table
          rows={batches}
          columns={[
            { key: 'id', label: 'Lote', render: b => <Link to={`${route}/${b.id}`} style={{ fontWeight: 700 }}>#{b.id}</Link> },
            { key: 'kind', label: 'Tipo', render: b => (b.kind === 'receivable' ? 'Clientes (CxC)' : 'Proveedores (CxP)') },
            { key: 'cut_off_date', label: 'Fecha de corte', render: b => fdate(b.cut_off_date) },
            { key: 'confirmed_at', label: 'Registrado', render: b => fdatetime(b.confirmed_at) },
            ...['contacts', 'documents', 'total'].map(k => ({
              key: k,
              label: ({ contacts: 'Contactos', documents: 'Documentos', total: 'Total Cartera' } as Record<string, string>)[k]!,
              render: (b: any) => {
                const ls: Line[] = JSON.parse(b.draft_lines_json || '[]');
                const v = b.status === 'draft'
                  ? k === 'contacts'
                    ? new Set(ls.map(l => l.contact_id).filter(Boolean)).size
                    : k === 'documents'
                    ? ls.length
                    : ls.reduce((s, l) => s + Number(l.balance || 0), 0)
                  : b[k];
                return k === 'total' ? <strong style={{ fontVariantNumeric: 'tabular-nums' }}>{money(v)}</strong> : v;
              }
            })),
            { key: 'status', label: 'Estado', render: b => badge(b.status) },
            {
              key: 'actions',
              label: 'Acciones',
              render: b => (
                <Link to={`${route}/${b.id}`} className="btn sm">
                  Abrir
                </Link>
              )
            },
          ]}
        />
      )}

      {/* VISTA DEL ASISTENTE EN 4 PASOS (BORRADOR) */}
      {draft && (
        <>
          <ol className="opening-stepper" aria-label="Progreso del asistente">
            {stepMeta.map((s) => {
              const isActive = step === s.num;
              const isDone = step > s.num;
              return (
                <li
                  key={s.num}
                  className={`opening-step ${isDone ? 'opening-step-done' : ''}`}
                  aria-current={isActive ? 'step' : undefined}
                  onClick={() => changeStep(s.num)}
                >
                  <div className="opening-step-num">
                    {isDone ? <Check size={16} /> : s.num}
                  </div>
                  <div className="opening-step-body">
                    <span className="opening-step-title">{s.title}</span>
                    <span className="opening-step-sub">{s.sub}</span>
                  </div>
                </li>
              );
            })}
          </ol>

          <fieldset disabled={busy} className="opening-fields">
            {/* PASO 1: PARÁMETROS */}
            {step === 1 && (
              <form
                className="card card-pad stack"
                onSubmit={e => {
                  e.preventDefault();
                  run(async () => {
                    if (batch) {
                      setStep(2);
                      return;
                    }
                    if (!date || date > today()) throw new Error('La fecha de corte no puede ser futura.');
                    const b = await api.post(base, { kind, cut_off_date: date, counter_account_id: Number(counter) });
                    nav(`${route}/${b.id}`);
                  });
                }}
              >
                <div>
                  <h2>Paso 1: Parámetros del Asiento de Apertura</h2>
                  <p className="muted small" style={{ margin: '4px 0 0' }}>
                    Define la fecha de corte y las cuentas del catálogo contable para registrar la partida doble.
                  </p>
                </div>

                <div className="opening-grid-2">
                  <label className="stack">
                    <span style={{ fontSize: 13, fontWeight: 700 }}>Tipo de Cartera</span>
                    <select className="input" value={kind} disabled={!!batch} onChange={e => setKind(e.target.value)}>
                      <option value="receivable">Clientes (Cuentas por Cobrar)</option>
                      <option value="payable">Proveedores (Cuentas por Pagar)</option>
                    </select>
                    <small className="muted">Determina si los documentos son facturas de venta o cuentas de gasto/compra.</small>
                  </label>

                  <label className="stack">
                    <span style={{ fontSize: 13, fontWeight: 700 }}>Fecha de Corte de Saldos</span>
                    <input
                      className="input"
                      type="date"
                      required
                      max={today()}
                      disabled={!!batch}
                      value={date}
                      onChange={e => setDate(e.target.value)}
                    />
                    <small className="muted">Los documentos históricos deben haberse emitido en esta fecha o antes.</small>
                  </label>

                  <label className="stack">
                    <span style={{ fontSize: 13, fontWeight: 700 }}>Cuenta de Control (Sistema)</span>
                    <input
                      className="input"
                      readOnly
                      value={batch ? accountName(batch.control_account_id) : control ? accountName(control.id) : 'Cargando cuenta del sistema'}
                    />
                    <small className="muted">Cuenta oficial del auxiliar donde se imputará el saldo.</small>
                  </label>

                  <label className="stack">
                    <span style={{ fontSize: 13, fontWeight: 700 }}>Contrapartida de Patrimonio</span>
                    <select
                      className="input"
                      required
                      disabled={!!batch}
                      value={counter}
                      onChange={e => setCounter(e.target.value)}
                    >
                      <option value="">Selecciona una cuenta de patrimonio</option>
                      {equity.map(a => (
                        <option key={a.id} value={a.id}>{accountName(a.id)}</option>
                      ))}
                    </select>
                    <small className="muted">Generalmente Capital Inicial, Resultados Acumulados o Balance de Apertura.</small>
                  </label>
                </div>

                <p className="muted small" style={{ margin: '8px 0 0' }}>
                  Todos los saldos se registran en DOP. {batch && 'La configuración del borrador es fija. Para cambiarla, descarta este borrador y crea otro.'}
                </p>

                <div className="row end">
                  <button className="btn primary" type="submit" style={{ display: 'inline-flex', alignItems: 'center', gap: 8 }}>
                    {batch ? 'Continuar a documentos' : 'Crear borrador y continuar'} <ArrowRight size={16} />
                  </button>
                </div>
              </form>
            )}

            {/* PASO 2: DOCUMENTOS */}
            {step === 2 && (
              <div className="stack">
                <div className="opening-kpis">
                  <div className="opening-kpi-card">
                    <span className="opening-kpi-label">Documentos</span>
                    <span className="opening-kpi-val">{lines.length}</span>
                  </div>
                  <div className="opening-kpi-card">
                    <span className="opening-kpi-label">{noun === 'cliente' ? 'Clientes Únicos' : 'Proveedores Únicos'}</span>
                    <span className="opening-kpi-val">{currentContactCount}</span>
                  </div>
                  <div className="opening-kpi-card">
                    <span className="opening-kpi-label">Total Cartera Acumulada</span>
                    <span className="opening-kpi-val highlight">{money(currentTotal)}</span>
                  </div>
                </div>

                <div className="row between" style={{ alignItems: 'center', flexWrap: 'wrap', gap: 12 }}>
                  <div>
                    <h2>Paso 2: Documentos {direction}</h2>
                    <p className="muted small" style={{ margin: '2px 0 0' }}>
                      Ingresa el detalle de cada documento pendiente de cobro o pago.
                    </p>
                  </div>
                  <div className="row" style={{ alignItems: 'center', gap: 8 }}>
                    <button
                      type="button"
                      className="btn outline"
                      onClick={() => setShowPasteModal(true)}
                      style={{ display: 'inline-flex', alignItems: 'center', gap: 6, fontWeight: 650 }}
                    >
                      <FileSpreadsheet size={15} /> Pegar desde Excel / CSV
                    </button>
                    <span style={{ fontSize: 13, fontWeight: 600 }}>Modo:</span>
                    <select className="input" value={mode} onChange={e => setMode(e.target.value)} style={{ width: 'auto' }}>
                      <option value="manual">Ingreso Manual</option>
                      <option value="file">Archivo Excel / CSV</option>
                    </select>
                  </div>
                </div>

                {mode === 'file' ? (
                  <div className="card card-pad stack">
                    <div style={{ display: 'flex', alignItems: 'center', gap: 12 }}>
                      <FileSpreadsheet size={28} style={{ color: 'var(--primary)' }} />
                      <div>
                        <h3>Importación Masiva de Cartera</h3>
                        <p className="muted small" style={{ margin: 0 }}>
                          La importación crea un nuevo borrador de saldos iniciales con todas tus facturas.
                        </p>
                      </div>
                    </div>
                    <div className="row">
                      <button
                        className="btn primary"
                        onClick={() => run(async () => {
                          if (lines.length) await save();
                          nav(`/configuracion/importar?tipo=${receivable ? 'opening_receivables' : 'opening_payables'}`);
                        })}
                      >
                        Ir al Centro de Importación
                      </button>
                    </div>
                  </div>
                ) : (
                  <>
                    {lines.map((l, i) => (
                      <section
                        className="opening-line-card"
                        id={`opening-line-${i + 1}`}
                        key={i}
                        tabIndex={-1}
                        aria-label={`Documento ${i + 1}`}
                      >
                        <div className="opening-line-header">
                          <div className="opening-line-header-title">
                            <span>Documento #{i + 1}</span>
                            <span className="badge gray sm">{l.source_doc_type}</span>
                          </div>
                          <button
                            className="btn ghost sm danger"
                            aria-label={`Quitar documento ${i + 1}`}
                            onClick={() => {
                              setLines(rows => rows.filter((_, j) => j !== i));
                              setIssues([]);
                              setPreview(null);
                            }}
                          >
                            <Trash2 size={14} /> Quitar
                          </button>
                        </div>

                        <div className="opening-grid-3">
                          <div className="stack" data-field="contact_id">
                            <span style={{ fontSize: 12, fontWeight: 600 }}>{receivable ? 'Cliente' : 'Proveedor'}</span>
                            <div className="row" style={{ gap: 6 }}>
                              <div style={{ flex: 1, minWidth: 0 }}>
                                <Combo<any>
                                  items={contacts}
                                  value={l.contact_id}
                                  ariaLabel={`${receivable ? 'Cliente' : 'Proveedor'} del documento ${i + 1}`}
                                  ariaDescribedBy={`err-${i}-contact_id`}
                                  invalid={issues.some(e => e.line === i + 1 && e.field === 'contact_id')}
                                  label={c => c.name}
                                  meta={c => c.identification || ''}
                                  search={async q => (await api.get<any[]>(`/contacts${qs({ q, role: receivable ? 'client' : 'provider', active: 1, limit: 20, page: 1 })}`)).filter(c => c.active && (receivable ? c.is_client : c.is_provider))}
                                  onChange={c => {
                                    if (c) setContacts(cs => [...cs.filter(x => x.id !== c.id), c]);
                                    update(i, 'contact_id', c?.id || null);
                                  }}
                                  onCreate={() => setCreateContact(i)}
                                  createLabel={`Crear ${noun}`}
                                />
                              </div>
                              <button
                                type="button"
                                className="btn ghost sm"
                                onClick={() => setCreateContact(i)}
                                title={`Crear ${noun}`}
                              >
                                <Plus size={14} />
                              </button>
                            </div>
                            <span className="field-error" id={`err-${i}-contact_id`}>
                              {issues.filter(e => e.line === i + 1 && e.field === 'contact_id').map(e => e.message).join(' ')}
                            </span>
                          </div>

                          <label className="stack">
                            <span style={{ fontSize: 12, fontWeight: 600 }}>Tipo de Origen</span>
                            <select
                              className="input"
                              value={l.source_doc_type}
                              onChange={e => update(i, 'source_doc_type', e.target.value)}
                            >
                              {['factura', 'nota de débito', 'letra', 'otro'].map(t => (
                                <option key={t} value={t}>{t}</option>
                              ))}
                            </select>
                          </label>

                          {input(l, i, 'source_reference')}
                          {input(l, i, 'source_date', 'date')}
                          {input(l, i, 'due_date', 'date')}
                          {input(l, i, 'original_amount', 'number')}
                          {input(l, i, 'balance', 'number')}
                        </div>

                        <details className="opening-details">
                          <summary>Moneda y datos de origen (opcional / informativo)</summary>
                          <p className="muted small" style={{ margin: '4px 0 10px' }}>
                            Estos datos son de referencia y no alteran el saldo principal en DOP.
                          </p>
                          <div className="opening-grid-3">
                            {input(l, i, 'source_currency')}
                            {input(l, i, 'source_exchange_rate', 'number')}
                            {input(l, i, 'source_amount', 'number')}
                          </div>
                        </details>
                      </section>
                    ))}

                    <button
                      className="btn outline"
                      onClick={() => setLines(rows => [...rows, blank(date)])}
                      style={{ display: 'inline-flex', alignItems: 'center', gap: 8, padding: '10px 16px', fontWeight: 600 }}
                    >
                      <Plus size={16} /> Agregar otro documento
                    </button>
                  </>
                )}

                <div className="row between" style={{ marginTop: 12, flexWrap: 'wrap', gap: 10 }}>
                  <button className="btn" onClick={() => changeStep(1)}>
                    <ArrowLeft size={16} /> Configuración
                  </button>
                  <div className="row" style={{ gap: 8 }}>
                    <button className="btn" onClick={() => run(async () => { await save(); toast('Borrador guardado'); })}>
                      <Save size={16} /> Guardar borrador
                    </button>
                    <button className="btn primary" onClick={() => run(validate)} style={{ display: 'inline-flex', alignItems: 'center', gap: 6 }}>
                      Guardar y validar <ArrowRight size={16} />
                    </button>
                  </div>
                </div>
              </div>
            )}

            {/* PASO 3: VALIDACIÓN */}
            {step === 3 && preview && (
              <div className="card card-pad stack">
                <div className="row between" style={{ alignItems: 'center', flexWrap: 'wrap', gap: 12 }}>
                  <div>
                    <h2>Paso 3: Validación y Cuadre de Documentos</h2>
                    <p className="muted small" style={{ margin: '2px 0 0' }}>
                      Revisión automática de duplicados, fechas de vencimiento y consistencia aritmética.
                    </p>
                  </div>
                  <span className={`badge ${preview.valid ? 'green' : 'red'}`} style={{ fontSize: 13, padding: '4px 10px' }}>
                    {preview.valid ? '✓ Cartera lista y validada' : '⚠️ Errores pendientes de corrección'}
                  </span>
                </div>

                <div className="opening-kpis">
                  <div className="opening-kpi-card">
                    <span className="opening-kpi-label">Contactos</span>
                    <span className="opening-kpi-val">{totals?.contacts || 0}</span>
                  </div>
                  <div className="opening-kpi-card">
                    <span className="opening-kpi-label">Documentos</span>
                    <span className="opening-kpi-val">{totals?.documents || 0}</span>
                  </div>
                  <div className="opening-kpi-card">
                    <span className="opening-kpi-label">Total Saldo DOP</span>
                    <span className="opening-kpi-val highlight">{money(totals?.total)}</span>
                  </div>
                </div>

                <div className="row between" style={{ alignItems: 'center', flexWrap: 'wrap', gap: 8 }}>
                  <span style={{ fontSize: 13, fontWeight: 600 }}>Filtrar visualización:</span>
                  <select className="input" value={filter} onChange={e => setFilter(e.target.value)} style={{ width: 'auto' }}>
                    <option value="all">Todos los documentos</option>
                    <option value="ready">Solo válidos (Listos)</option>
                    <option value="errors">Solo con observaciones / errores</option>
                  </select>
                </div>

                {issues.length > 0 && (
                  <div className="stack" style={{ gap: 8 }}>
                    <strong style={{ fontSize: 13, color: 'var(--red)' }}>Hallazgos que requieren corrección:</strong>
                    <div style={{ display: 'flex', flexDirection: 'column', gap: 6 }}>
                      {issues.map((e, i) => (
                        <button
                          id={i === 0 ? 'opening-first-error' : undefined}
                          className="opening-issue-pill"
                          key={`${e.line}-${e.field}-${i}`}
                          onClick={() => focusLine(e)}
                        >
                          <AlertCircle size={15} />
                          <span>Línea {e.line || '—'} · {labels[e.field] || e.field}: {e.message} (Clic para corregir)</span>
                        </button>
                      ))}
                    </div>
                  </div>
                )}

                <Table
                  rows={lines
                    .map((l, i) => ({ ...l, id: i + 1, errors: issues.filter(e => e.line === i + 1) }))
                    .filter(l => filter === 'all' || (filter === 'ready' ? !l.errors.length : l.errors.length))}
                  columns={[
                    { key: 'id', label: 'Línea', render: l => `#${l.id}` },
                    { key: 'contact_id', label: 'Contacto', render: l => contactName(l.contact_id) },
                    { key: 'source_reference', label: 'Referencia / NCF' },
                    { key: 'balance', label: 'Saldo', render: l => <strong style={{ fontVariantNumeric: 'tabular-nums' }}>{money(Number(l.balance))}</strong> },
                    {
                      key: 'errors',
                      label: 'Estado de Validación',
                      render: l => l.errors.length ? (
                        <button className="btn sm danger" onClick={() => focusLine(l.errors[0])}>
                          Corregir {l.errors.length} observación(es)
                        </button>
                      ) : (
                        <span className="badge green sm">✓ Listo</span>
                      )
                    }
                  ]}
                />

                <div className="row between" style={{ marginTop: 12, flexWrap: 'wrap', gap: 8 }}>
                  <button className="btn" onClick={() => setStep(2)}>
                    <ArrowLeft size={16} /> Volver a documentos
                  </button>
                  <button
                    className="btn primary"
                    disabled={!preview.valid}
                    onClick={() => {
                      key.current = newIdempotencyKey();
                      setAccepted(false);
                      setStep(4);
                    }}
                    style={{ display: 'inline-flex', alignItems: 'center', gap: 6 }}
                  >
                    Ver asiento contable <ArrowRight size={16} />
                  </button>
                </div>
              </div>
            )}

            {/* PASO 4: ASIENTO Y CONFIRMACIÓN */}
            {step === 4 && preview && (
              <div className="card card-pad stack">
                <div>
                  <h2>Paso 4: Asiento de Apertura y Confirmación</h2>
                  <p className="muted small" style={{ margin: '2px 0 0' }}>
                    Comprueba la partida doble calculada por el servidor antes de asentar los saldos definitivos.
                  </p>
                </div>

                <div className="opening-voucher">
                  <div className="opening-voucher-head">
                    <div>
                      <div className="opening-voucher-title">Asiento de Apertura · Saldos Iniciales ({direction})</div>
                      <div className="opening-voucher-subtitle">Fecha Contable: {fdate(preview.entry.date)} · Moneda DOP</div>
                    </div>
                    <span className={`opening-voucher-badge ${balanced ? 'balanced' : 'unbalanced'}`}>
                      {balanced ? 'PARTIDA BALANCEADA' : 'DESCUADRADO'}
                    </span>
                  </div>

                  <table className="opening-voucher-table">
                    <thead>
                      <tr>
                        <th>Cuenta Contable</th>
                        <th style={{ textAlign: 'right' }}>Débito (DOP)</th>
                        <th style={{ textAlign: 'right' }}>Crédito (DOP)</th>
                      </tr>
                    </thead>
                    <tbody>
                      {preview.entry.lines.map((l, i) => (
                        <tr key={i}>
                          <td style={{ fontWeight: 600 }}>{accountName(l.account)}</td>
                          <td style={{ textAlign: 'right', fontVariantNumeric: 'tabular-nums', fontWeight: l.debit > 0 ? 700 : 400 }}>
                            {l.debit > 0 ? money(l.debit) : 'RD$ 0.00'}
                          </td>
                          <td style={{ textAlign: 'right', fontVariantNumeric: 'tabular-nums', fontWeight: l.credit > 0 ? 700 : 400 }}>
                            {l.credit > 0 ? money(l.credit) : 'RD$ 0.00'}
                          </td>
                        </tr>
                      ))}
                    </tbody>
                    <tfoot>
                      <tr>
                        <td style={{ textAlign: 'right' }}>TOTALES DE PARTIDA DOBLE:</td>
                        <td style={{ textAlign: 'right', color: 'var(--green)', fontVariantNumeric: 'tabular-nums' }}>
                          {money(debit)}
                        </td>
                        <td style={{ textAlign: 'right', color: 'var(--green)', fontVariantNumeric: 'tabular-nums' }}>
                          {money(credit)}
                        </td>
                      </tr>
                    </tfoot>
                  </table>
                </div>

                <div>
                  <h3 style={{ fontSize: 15, marginBottom: 8 }}>Desglose Auxiliar por {noun === 'cliente' ? 'Cliente' : 'Proveedor'}</h3>
                  <Table
                    rows={grouped}
                    columns={[
                      { key: 'id', label: 'Contacto', render: l => contactName(l.id) },
                      { key: 'total', label: 'Saldo Inicial Asignado', render: l => <strong style={{ fontVariantNumeric: 'tabular-nums' }}>{money(l.total)}</strong> }
                    ]}
                  />
                  <div style={{ textAlign: 'right', marginTop: 4, fontSize: 13 }}>
                    Total por terceros: <strong style={{ color: 'var(--primary)' }}>{money(round2(grouped.reduce((s, g) => s + g.total, 0)))}</strong>
                  </div>
                </div>

                {!balanced && (
                  <div className="alert error">
                    Los débitos y créditos no cuadran con el saldo total. Vuelve a validar los documentos.
                  </div>
                )}

                <div className="card card-pad" style={{ background: 'var(--slate-50)', border: '1px solid var(--line)' }}>
                  <label className="row" style={{ alignItems: 'flex-start', gap: 10, cursor: 'pointer' }}>
                    <input
                      type="checkbox"
                      checked={accepted}
                      onChange={e => setAccepted(e.target.checked)}
                      style={{ marginTop: 3, width: 18, height: 18 }}
                    />
                    <span style={{ fontSize: 13, lineHeight: 1.5, color: 'var(--ink)' }}>
                      Confirmo que estos saldos {direction} corresponden a facturas de ejercicios anteriores a la fecha de corte y que el asiento de apertura refleja la situación real de la empresa sin duplicar impuestos fiscales corrientes.
                    </span>
                  </label>
                </div>

                <div className="row between" style={{ marginTop: 8, flexWrap: 'wrap', gap: 8 }}>
                  <button className="btn" onClick={() => setStep(2)}>
                    <ArrowLeft size={16} /> Volver a modificar
                  </button>
                  <button
                    className="btn primary"
                    disabled={busy || !accepted || !balanced}
                    onClick={() => run(async () => {
                      await api.post(`${base}/${id}/confirm`, {}, { idempotencyKey: key.current });
                      await loadBatch();
                      toast('Saldos iniciales registrados exitosamente');
                    })}
                    style={{ display: 'inline-flex', alignItems: 'center', gap: 8, fontWeight: 700 }}
                  >
                    <CheckCircle2 size={16} />
                    {busy ? 'Registrando...' : 'Confirmar y registrar saldos'}
                  </button>
                </div>
              </div>
            )}

            <div className="row wrap opening-exit" style={{ marginTop: 20 }}>
              <button
                className="btn ghost sm"
                onClick={() => run(async () => {
                  if (batch && step === 2 && lines.length) await save();
                  if (id) nav(route);
                  else setCreating(false);
                })}
              >
                Volver a la lista de lotes
              </button>
              <small className="muted">Los borradores sin confirmar no tienen efecto contable.</small>
            </div>
          </fieldset>
        </>
      )}

      {/* VISTA DE LOTE CONFIRMADO O REVERTIDO (DETALLE HISTÓRICO) */}
      {batch && !draft && (
        <>
          <div className="card card-pad stack">
            <div className="row between" style={{ alignItems: 'center', flexWrap: 'wrap', gap: 12 }}>
              <div>
                <h2>Saldos {direction} · Fecha de Corte: {fdate(batch.cut_off_date)}</h2>
                <p className="muted small" style={{ margin: '4px 0 0' }}>
                  Cuenta Control: {accountName(batch.control_account_id)} · Contrapartida: {accountName(batch.counter_account_id)}
                </p>
              </div>
              <div className="row" style={{ gap: 8 }}>
                <Link className="btn" to={route}>
                  <ArrowLeft size={16} /> Volver a lotes
                </Link>
                <button className="btn" onClick={exportBatch}>
                  <Download size={16} /> Exportar Excel (CSV)
                </button>
                {batch.status === 'confirmed' && (
                  <button className="btn danger" onClick={() => { setReason(''); setError(''); setAction({ reverse: true }); }}>
                    Revertir lote
                  </button>
                )}
              </div>
            </div>

            <div className="opening-kpis">
              <div className="opening-kpi-card">
                <span className="opening-kpi-label">Total Registrado</span>
                <span className="opening-kpi-val highlight">{money(batch.total)}</span>
              </div>
              <div className="opening-kpi-card">
                <span className="opening-kpi-label">Contactos</span>
                <span className="opening-kpi-val">{batch.contacts}</span>
              </div>
              <div className="opening-kpi-card">
                <span className="opening-kpi-label">Documentos</span>
                <span className="opening-kpi-val">{batch.documents.filter((d: any) => !d.related_id).length}</span>
              </div>
              <div className="opening-kpi-card">
                <span className="opening-kpi-label">Confirmación</span>
                <span style={{ fontSize: 13, fontWeight: 600, color: 'var(--ink)' }}>
                  {userName(batch.confirmed_by)} · {fdatetime(batch.confirmed_at)}
                </span>
              </div>
            </div>

            {batch.status === 'reversed' && (
              <div className="alert info">
                Revertido por {userName(batch.reversed_by)} · {fdatetime(batch.reversed_at)}
                <br />
                Motivo: {batch.reverse_reason}
              </div>
            )}
          </div>

          <Table
            rows={batch.documents}
            columns={[
              {
                key: 'number',
                label: 'Documento',
                render: d => (
                  <Link
                    to={`${receivable ? '/ingresos' : '/gastos'}/${d.related_id ? receivable ? 'notas-credito' : 'notas-debito' : 'facturas'}/${d.id}`}
                    style={{ fontWeight: 700 }}
                  >
                    {d.number}
                  </Link>
                )
              },
              { key: 'contact_id', label: 'Contacto', render: d => contactName(d.contact_id) },
              { key: 'source_reference', label: 'Referencia de origen' },
              { key: 'source_doc_type', label: 'Tipo' },
              { key: 'source_date', label: 'Origen', render: d => d.related_id ? '—' : fdate(d.source_date) },
              { key: 'due_date', label: 'Vencimiento', render: d => fdate(d.due_date) },
              { key: 'original_amount', label: 'Original', render: d => d.related_id ? '—' : money(d.original_amount) },
              { key: 'total', label: 'Saldo', render: d => <strong style={{ fontVariantNumeric: 'tabular-nums' }}>{money(d.total)}</strong> },
              { key: 'paid', label: receivable ? 'Cobrado' : 'Pagado', render: d => money(d.paid) },
              { key: 'pending', label: 'Pendiente', render: d => money(d.related_id || d.status === 'void' ? 0 : round2(d.total - d.paid)) },
              {
                key: 'status',
                label: 'Estado',
                render: d => d.related_id ? <span className="badge gray sm">Ajuste</span> : <StatusBadge status={d.status} due={d.due_date} />
              },
              {
                key: 'actions',
                label: 'Acciones',
                render: d => !d.related_id && batch.status === 'confirmed' && d.total - d.paid > 0 && (
                  <button
                    className="btn sm"
                    onClick={() => {
                      setAction(d);
                      setAmount('');
                      setReason('');
                      setActionDate(today());
                      setError('');
                    }}
                  >
                    Ajustar saldo
                  </button>
                )
              },
            ]}
          />
        </>
      )}

      {/* MODAL CREACIÓN DE CONTACTO RÁPIDO */}
      {createContact !== null && (
        <ContactFormModal
          defaults={{ is_client: receivable ? 1 : 0, is_provider: receivable ? 0 : 1 }}
          focusField="identification"
          onClose={() => setCreateContact(null)}
          onSaved={c => {
            if (!(receivable ? c.is_client : c.is_provider)) {
              toast(`El contacto debe tener el rol de ${noun}`, 'error');
              return;
            }
            setContacts(cs => [...cs.filter(x => x.id !== c.id), c]);
            update(createContact, 'contact_id', c.id);
            setCreateContact(null);
          }}
        />
      )}

      {/* MODAL DE AJUSTE O REVERSIÓN */}
      {action && (
        <Modal
          title={action.reverse ? 'Revertir lote de saldos iniciales' : `Ajustar saldo · ${action.number}`}
          onClose={() => { if (!busy) setAction(null); }}
        >
          <form
            className="stack"
            onSubmit={e => {
              e.preventDefault();
              run(async () => {
                if (!reason.trim()) throw new Error('El motivo es obligatorio.');
                if (action.reverse) {
                  await api.post(`${base}/${id}/reverse`, { reason });
                } else {
                  await api.post(`${base}/${id}/documents/${action.id}/adjust`, {
                    amount: Number(amount),
                    date: actionDate,
                    reason
                  });
                }
                await loadBatch();
                setAction(null);
                toast(action.reverse ? 'Lote revertido exitosamente' : 'Saldo ajustado exitosamente');
              });
            }}
          >
            {error && (
              <div role="alert" id="opening-action-error">
                <ErrorBox error={error} />
              </div>
            )}
            {action.reverse ? (
              <p className="small muted">
                Se anularán todos los documentos generados por el lote. Esta operación solo es permitida si ningún documento tiene cobros, pagos, anticipos o notas de crédito/débito vinculadas.
              </p>
            ) : (
              <>
                <p>
                  Saldo pendiente actual: <strong>{money(round2(action.total - action.paid))}</strong>
                </p>
                <label className="stack">
                  <span style={{ fontSize: 13, fontWeight: 600 }}>Importe del ajuste (DOP)</span>
                  <input
                    className="input"
                    autoFocus
                    type="number"
                    required
                    min="0.01"
                    max={round2(action.total - action.paid)}
                    step="0.01"
                    value={amount}
                    onChange={e => setAmount(e.target.value)}
                    aria-describedby={error ? 'opening-action-error' : undefined}
                  />
                </label>
                <label className="stack">
                  <span style={{ fontSize: 13, fontWeight: 600 }}>Fecha del ajuste</span>
                  <input
                    className="input"
                    type="date"
                    required
                    value={actionDate}
                    onChange={e => setActionDate(e.target.value)}
                  />
                </label>
              </>
            )}
            <label className="stack">
              <span style={{ fontSize: 13, fontWeight: 600 }}>Motivo / Justificación</span>
              <textarea
                className="input"
                autoFocus={!!action.reverse}
                required
                value={reason}
                onChange={e => setReason(e.target.value)}
                aria-describedby={error ? 'opening-action-error' : undefined}
              />
            </label>
            <div className="row end wrap" style={{ gap: 8, marginTop: 12 }}>
              <button type="button" className="btn" disabled={busy} onClick={() => setAction(null)}>
                Cancelar
              </button>
              <button className="btn primary" disabled={busy || !reason.trim()}>
                {busy ? 'Guardando...' : action.reverse ? 'Confirmar reversión' : 'Registrar ajuste'}
              </button>
            </div>
          </form>
        </Modal>
      )}

      {/* MODAL IMPORTACIÓN RÁPIDA PEGANDO DESDE EXCEL */}
      {showPasteModal && (
        <FastImportModal
          cutOffDate={date}
          noun={noun}
          onClose={() => setShowPasteModal(false)}
          onImport={(newLines) => {
            setLines((prev) => [...prev.filter((l) => l.source_reference || l.balance), ...newLines]);
            setShowPasteModal(false);
            setIssues([]);
            setPreview(null);
            toast(`¡${newLines.length} documentos históricos importados al borrador!`, 'ok');
          }}
        />
      )}
    </div>
  );
}

function FastImportModal({
  cutOffDate,
  noun,
  onClose,
  onImport
}: {
  cutOffDate: string;
  noun: string;
  onClose: () => void;
  onImport: (newLines: Line[]) => void;
}) {
  const [text, setText] = useState('');
  const [err, setErr] = useState('');

  const handleParse = () => {
    setErr('');
    const raw = text.trim();
    if (!raw) {
      setErr('Pega los datos de tu hoja de cálculo.');
      return;
    }
    const rows = raw.split(/\r?\n/).filter((r) => r.trim());
    if (rows.length > 2000) {
      setErr('Máximo 2.000 filas por pegado.');
      return;
    }
    if (!rows.length) {
      setErr('No se encontraron filas con datos.');
      return;
    }

    const parsed: Line[] = [];
    for (let i = 0; i < rows.length; i++) {
      const lineText = rows[i].trim();
      // Solo tabulador (pegado desde Excel) o punto y coma: la coma puede ser separador de miles.
      const cols = lineText.includes('\t') ? lineText.split('\t') : lineText.split(';');

      const c = cols.map((col) => col.trim().replace(/^["']|["']$/g, ''));
      if (c.length < 2) continue;

      let ref = c[0];
      let orig = '';
      let bal = '';
      let sDate = cutOffDate;
      let dDate = cutOffDate;

      const numCols = c.map((v) => {
        const clean = v.replace(/[^\d.-]/g, '');
        const n = parseFloat(clean);
        return isNaN(n) ? null : n;
      });

      if (c.length >= 5 && /^\d{4}-\d{2}-\d{2}/.test(c[1])) {
        sDate = c[1];
        dDate = c[2];
        orig = String(numCols[3] ?? '');
        bal = String(numCols[4] ?? numCols[3] ?? '');
      } else if (c.length >= 3 && numCols[1] !== null && numCols[2] !== null) {
        orig = String(numCols[1]);
        bal = String(numCols[2]);
      } else if (numCols[1] !== null) {
        orig = String(numCols[1]);
        bal = String(numCols[1]);
      }

      if (ref && (orig || bal)) {
        parsed.push({
          contact_id: null,
          source_doc_type: 'factura',
          source_reference: ref,
          source_date: sDate,
          due_date: dDate,
          original_amount: orig || bal,
          balance: bal || orig,
          source_currency: '',
          source_exchange_rate: '',
          source_amount: ''
        });
      }
    }

    if (!parsed.length) {
      setErr('No se pudieron interpretar las filas. Revisa el formato pegado.');
      return;
    }

    onImport(parsed);
  };

  return (
    <Modal title="Importar Rápido desde Excel / Google Sheets" size="lg" onClose={onClose}>
      <div className="stack" style={{ gap: 14 }}>
        <p className="small muted" style={{ margin: 0 }}>
          Copia las filas desde Excel o Google Sheets (Ctrl+C / Cmd+C) y pégalas aquí. Cada fila se transformará en un documento del borrador con fecha de corte ({cutOffDate}).
        </p>
        <div style={{ background: 'var(--brand-50, var(--surface-2))', padding: '10px 14px', borderRadius: 8, fontSize: 12 }}>
          <strong>Columnas detectadas automáticamente:</strong>
          <div style={{ color: 'var(--muted)', marginTop: 4 }}>
            <code>Referencia/NCF | Monto Original | Saldo Pendiente</code> o <code>Referencia | Fecha | Vencimiento | Monto | Saldo</code>
          </div>
        </div>

        {err && <div role="alert"><ErrorBox error={err} /></div>}

        <label className="field">
          <span style={{ fontSize: 12, fontWeight: 700 }}>Pegar datos tabulares (Excel, o separados por punto y coma):</span>
          <textarea
            className="input"
            rows={8}
            placeholder={"B0100000452\t1450000\t1450000\nB0100000980\t380000\t380000\nB0200002144\t195000\t195000"}
            value={text}
            onChange={(e) => setText(e.target.value)}
            style={{ fontFamily: 'var(--font-mono, monospace)', fontSize: 12.5 }}
          />
        </label>

        <div className="row end" style={{ gap: 10 }}>
          <button type="button" className="btn" onClick={onClose}>
            Cancelar
          </button>
          <button type="button" className="btn primary" onClick={handleParse} style={{ display: 'inline-flex', alignItems: 'center', gap: 6 }}>
            <Check size={16} /> Importar al Borrador
          </button>
        </div>
      </div>
    </Modal>
  );
}
