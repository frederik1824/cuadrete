import { useEffect, useRef, useState } from 'react';
import { Link, useNavigate, useParams } from 'react-router-dom';
import { ArrowLeft, CheckCircle2, Download, Plus, Save, Trash2 } from 'lucide-react';
import { api, newIdempotencyKey, qs } from '../lib/api';
import { downloadText, fdate, fdatetime, money, round2, today, toCSV } from '../lib/format';
import { Combo, ErrorBox, Loading, Modal, PageHeader, StatusBadge, useToast } from '../components/ui';
import { DataColumn, DataTable } from '../components/DataTable';
import { ContactFormModal } from './Contacts';
import '../opening-balances.css';

const base = '/opening-balances/batches';
const route = '/contabilidad/saldos-iniciales';
const statuses: Record<string, string> = { draft: 'Borrador', confirmed: 'Aplicado', reversed: 'Revertido' };
type Line = { contact_id: number | null; source_doc_type: string; source_reference: string; source_date: string; due_date: string; original_amount: string | number; balance: string | number; source_currency: string; source_exchange_rate: string | number; source_amount: string | number };
type Issue = { line: number; field: string; message: string };
type Preview = { valid: boolean; errors: Issue[]; totals: { contacts: number; documents: number; total: number }; entry: { date: string; lines: { account: number; debit: number; credit: number }[] } };
const blank = (date: string): Line => ({ contact_id: null, source_doc_type: 'factura', source_reference: '', source_date: date, due_date: date, original_amount: '', balance: '', source_currency: '', source_exchange_rate: '', source_amount: '' });
const labels: Record<string, string> = { contact_id: 'Contacto', source_doc_type: 'Tipo de origen', source_reference: 'Referencia de origen', source_date: 'Fecha de origen', due_date: 'Vencimiento', original_amount: 'Importe original (DOP)', balance: 'Saldo (DOP)', source_currency: 'Moneda', source_exchange_rate: 'Tasa de origen', source_amount: 'Importe de origen', lines: 'Documentos' };
function Table({ rows, columns }: { rows: any[]; columns: DataColumn<any>[] }) {
  const [page, setPage] = useState(1), [size, setSize] = useState(20);
  const current = Math.min(page, Math.max(1, Math.ceil(rows.length / size)));
  return <DataTable rows={rows.slice((current - 1) * size, current * size)} columns={columns} total={rows.length} page={current} size={size} sort="" dir="asc" loading={false} onPage={setPage} onSize={v => { setSize(v); setPage(1); }} onSort={() => {}} />;
}
export default function OpeningBalances() {
  const { id } = useParams();
  return <OpeningScreen key={id || 'list'} id={id} />;
}
function OpeningScreen({ id }: { id?: string }) {
  const nav = useNavigate(), toast = useToast();
  const [batches, setBatches] = useState<any[]>([]), [batch, setBatch] = useState<any>(null);
  const [accounts, setAccounts] = useState<any[]>([]), [contacts, setContacts] = useState<any[]>([]), [users, setUsers] = useState<any[]>([]);
  const [loading, setLoading] = useState(true), [busy, setBusy] = useState(false), [error, setError] = useState('');
  const [creating, setCreating] = useState(false), [step, setStep] = useState(1);
  const [kind, setKind] = useState('receivable'), [date, setDate] = useState(today()), [counter, setCounter] = useState('');
  const [lines, setLines] = useState<Line[]>([]), [preview, setPreview] = useState<Preview | null>(null), [issues, setIssues] = useState<Issue[]>([]);
  const [filter, setFilter] = useState('all'), [mode, setMode] = useState('manual'), [accepted, setAccepted] = useState(false);
  const [createContact, setCreateContact] = useState<number | null>(null), [action, setAction] = useState<any>(null);
  const [amount, setAmount] = useState(''), [actionDate, setActionDate] = useState(today()), [reason, setReason] = useState('');
  const key = useRef(''), lock = useRef(false), errorRef = useRef<HTMLDivElement>(null);
  const receivable = kind === 'receivable', noun = receivable ? 'cliente' : 'proveedor', direction = receivable ? 'por cobrar' : 'por pagar';
  const count = (n: number, one: string, many: string) => `${n} ${n === 1 ? one : many}`;
  const accountName = (value: number) => { const a = accounts.find(a => a.id === value); return a ? `${a.code} · ${a.name}` : `Cuenta #${value}`; };
  const contactName = (value: number) => contacts.find(c => c.id === value)?.name || `Contacto #${value}`;
  const userName = (value: number) => users.find(u => u.id === value)?.name || `Usuario #${value}`;
  const control = accounts.find(a => a.system_key === kind);
  const equity = accounts.filter(a => a.type === 'equity' && !a.is_group && a.active);
  const loadBatch = async () => { const b = await api.get(`${base}/${id}`); setBatch(b); return b; };
  useEffect(() => {
    let active = true;
    (async () => {
      try {
        const [a, u, result] = await Promise.all([api.get<any[]>('/accounting/accounts'), api.get<any[]>('/users'), api.get(id ? `${base}/${id}` : base)]);
        if (!active) return;
        setAccounts(a); setUsers(u); setCounter(String(a.find(a => a.system_key === 'opening')?.id || ''));
        if (id) {
          setBatch(result); setKind(result.kind); setDate(result.cut_off_date); setCounter(String(result.counter_account_id));
          const rows = result.lines || [];
          setLines(rows.length || result.status !== 'draft' ? rows.map((r: any) => ({ ...blank(result.cut_off_date), ...r })) : [blank(result.cut_off_date)]);
          const ids = [...new Set<number>([...rows, ...result.documents].map((r: any) => r.contact_id).filter(Boolean))];
          const cs = await Promise.all(ids.map(cid => api.get(`/contacts/${cid}`)));
          if (active) setContacts(cs);
        } else setBatches(result);
      } catch (e: any) { if (active) setError(e.message); }
      finally { if (active) setLoading(false); }
    })();
    return () => { active = false; };
  }, [id]);
  useEffect(() => { if (error) errorRef.current?.focus(); }, [error]);
  const run = async (fn: () => Promise<void>) => {
    if (lock.current) return;
    lock.current = true; setBusy(true); setError('');
    try { await fn(); } catch (e: any) { setError(e.message); } finally { lock.current = false; setBusy(false); }
  };
  const update = (index: number, field: string, value: unknown) => { setLines(rows => rows.map((r, i) => i === index ? { ...r, [field]: value } : r)); setPreview(null); };
  const focusLine = (issue: Issue) => {
    setStep(2); setMode('manual');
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
    // La API devuelve 404 para contactos inexistentes: anticipar vacíos permite corregir por línea.
    const missing = lines.flatMap((l, i) => l.contact_id ? [] : [{ line: i + 1, field: 'contact_id', message: `Selecciona un ${noun}.` }]);
    if (missing.length) { setIssues(missing); focusLine(missing[0]); return; }
    const p = await api.post<Preview>(`${base}/${id}/preview`); setPreview(p); setIssues(p.errors); setStep(3);
    if (!p.valid) requestAnimationFrame(() => document.getElementById('opening-first-error')?.focus());
  };
  const changeStep = (next: number) => run(async () => { if (step === 2) await save(); setStep(next); });
  const exportBatch = () => {
    const rows = batch.documents.map((d: any) => ({ ...d, contact: contactName(d.contact_id), batch: batch.id, cut_off_date: batch.cut_off_date, balance: d.total, pending: d.status === 'void' || d.related_id ? 0 : round2(d.total - d.paid), state: d.status === 'void' ? 'Anulado' : d.status === 'closed' ? 'Cerrado' : 'Pendiente' }));
    // Evitar fórmulas al abrir contenido proporcionado por terceros en Excel.
    const safe = rows.map((r: any) => Object.fromEntries(Object.entries(r).map(([k, v]) => [k, typeof v === 'string' && /^[\s]*[=+@-]/.test(v) ? `'${v}` : v])));
    const columns = [['batch','Lote'],['cut_off_date','Fecha de corte'],['number','Documento'],['contact','Contacto'],['source_reference','Referencia de origen'],['source_doc_type','Tipo de origen'],['source_date','Fecha de origen'],['due_date','Vencimiento'],['original_amount','Original DOP'],['balance','Saldo DOP'],['paid',receivable ? 'Cobrado / aplicado' : 'Pagado / aplicado'],['pending','Pendiente DOP'],['state','Estado'],['source_currency','Moneda de origen'],['source_exchange_rate','Tasa de origen'],['source_amount','Importe de origen']].map(([key,label]) => ({ key,label }));
    downloadText(`saldos-iniciales-${batch.id}.csv`, '\uFEFF' + toCSV(safe, columns), 'text/csv');
  };
  if (loading) return <Loading />;
  const draft = creating || batch?.status === 'draft';
  const badge = (s: string) => <span className={`badge ${s === 'confirmed' ? 'green' : 'gray'}`}>{statuses[s]}</span>;
  const totals = preview?.totals;
  const grouped = Array.from(lines.reduce((m, l) => m.set(l.contact_id || 0, (m.get(l.contact_id || 0) || 0) + Number(l.balance || 0)), new Map<number, number>()), ([id, total]) => ({ id, total }));
  const debit = round2(preview?.entry.lines.reduce((s, l) => s + l.debit, 0) || 0), credit = round2(preview?.entry.lines.reduce((s, l) => s + l.credit, 0) || 0);
  const balanced = !!preview?.valid && debit === credit && debit === totals?.total && round2(grouped.reduce((s, g) => s + g.total, 0)) === totals?.total;
  const input = (l: Line, i: number, field: keyof Line, type = 'text') => {
    const errs = issues.filter(e => e.line === i + 1 && e.field === field);
    return <label className="stack" key={field}><span>{labels[field]}</span><input className="input" data-field={field} type={type} value={l[field] ?? ''} min={type === 'number' ? '0.01' : undefined} step={type === 'number' ? '0.01' : undefined} max={field === 'source_date' ? date : undefined} aria-invalid={!!errs.length} aria-describedby={errs.length ? `err-${i}-${field}` : undefined} onChange={e => update(i, field, e.target.value)} /><span className="field-error" id={`err-${i}-${field}`}>{errs.map(e => e.message).join(' ')}</span></label>;
  };
  return <div className="stack opening-balances">
    <PageHeader title={batch ? <>Lote #{batch.id} {badge(batch.status)}</> : 'Saldos iniciales'} sub="Registra las facturas pendientes de cobro o pago de períodos anteriores sin duplicar impuestos en tus declaraciones actuales." actions={!id && !creating ? <button className="btn primary" onClick={() => { setCreating(true); setLines([blank(date)]); }}><Plus size={16} /> Nuevo lote</button> : undefined} />
    <div className="alert info">No afectan el 606, el 607 ni el consumo de tu plan</div>
    {error && <div ref={errorRef} tabIndex={-1} role="alert"><ErrorBox error={error} /></div>}
    {!draft && !batch && <Table rows={batches} columns={[
      { key: 'id', label: 'Lote', render: b => <Link to={`${route}/${b.id}`}>#{b.id}</Link> }, { key: 'kind', label: 'Tipo', render: b => b.kind === 'receivable' ? 'Clientes' : 'Proveedores' },
      { key: 'cut_off_date', label: 'Fecha de corte', render: b => fdate(b.cut_off_date) }, { key: 'confirmed_at', label: 'Registrado', render: b => fdatetime(b.confirmed_at) },
      ...['contacts','documents','total'].map(k => ({ key: k, label: { contacts: 'Contactos', documents: 'Documentos', total: 'Total' }[k]!, render: (b: any) => { const ls: Line[] = JSON.parse(b.draft_lines_json || '[]'); const v = b.status === 'draft' ? k === 'contacts' ? new Set(ls.map(l => l.contact_id).filter(Boolean)).size : k === 'documents' ? ls.length : ls.reduce((s,l) => s + Number(l.balance || 0), 0) : b[k]; return k === 'total' ? money(v) : v; } })),
      { key: 'status', label: 'Estado', render: b => badge(b.status) }, { key: 'actions', label: 'Acciones', render: b => <Link to={`${route}/${b.id}`}>Abrir</Link> },
    ]} />}
    {draft && <>
      <ol className="opening-progress" aria-label="Progreso del asistente">{['Configuración','Documentos','Validación','Asiento y confirmación'].map((s,i) => <li key={s} aria-current={step === i + 1 ? 'step' : undefined}><span>{i + 1}</span>{s}</li>)}</ol>
      <fieldset disabled={busy} className="opening-fields">
      {step === 1 && <form className="card card-pad stack" onSubmit={e => { e.preventDefault(); run(async () => { if (batch) { setStep(2); return; } if (!date || date > today()) throw new Error('La fecha de corte no puede ser futura.'); const b = await api.post(base, { kind, cut_off_date: date, counter_account_id: Number(counter) }); nav(`${route}/${b.id}`); }); }}>
        <h2>Configuración de saldos {direction}</h2>
        <div className="opening-grid">
          <label className="stack">Tipo<select className="input" value={kind} disabled={!!batch} onChange={e => setKind(e.target.value)}><option value="receivable">Clientes</option><option value="payable">Proveedores</option></select></label>
          <label className="stack">Fecha de corte<input className="input" type="date" required max={today()} disabled={!!batch} value={date} onChange={e => setDate(e.target.value)} /><small className="muted">Los documentos deben haberse emitido en esta fecha o antes.</small></label>
          <label className="stack">Cuenta de control<input className="input" readOnly value={batch ? accountName(batch.control_account_id) : control ? accountName(control.id) : 'Cargando cuenta del sistema'} /></label>
          <label className="stack">Contrapartida de patrimonio<select className="input" required disabled={!!batch} value={counter} onChange={e => setCounter(e.target.value)}><option value="">Selecciona una cuenta</option>{equity.map(a => <option key={a.id} value={a.id}>{accountName(a.id)}</option>)}</select></label>
        </div><p className="muted">Todos los saldos se registran en DOP. {batch && 'La configuración del borrador es fija. Para cambiarla, descarta este borrador y crea otro.'}</p>
        <button className="btn primary" type="submit">{batch ? 'Continuar a documentos' : 'Crear borrador'}</button>
      </form>}
      {step === 2 && <div className="stack">
        <h2>Documentos {direction}</h2>
        <label className="stack">Modo de carga<select className="input" value={mode} onChange={e => setMode(e.target.value)}><option value="manual">Manual</option><option value="file">Archivo Excel / CSV</option></select></label>
        {mode === 'file' ? <div className="card card-pad stack"><p>La importación crea un nuevo borrador de saldos iniciales. Revísalo y confírmalo para registrarlo.</p><button className="btn" onClick={() => run(async () => { if (lines.length) await save(); nav(`/configuracion/importar?tipo=${receivable ? 'opening_receivables' : 'opening_payables'}`); })}>Ir al centro de importación</button></div> : <>
          {lines.map((l,i) => <section className="card card-pad opening-line" id={`opening-line-${i+1}`} key={i} tabIndex={-1} aria-label={`Documento ${i+1}`}>
            <div className="row between"><h3>Documento {i+1}</h3><button className="btn ghost" aria-label={`Quitar documento ${i+1}`} onClick={() => { setLines(rows => rows.filter((_,j) => j !== i)); setIssues([]); setPreview(null); }}><Trash2 size={15} /> Quitar</button></div>
            <div className="opening-grid">
              <div className="stack" data-field="contact_id"><span>{receivable ? 'Cliente' : 'Proveedor'}</span><Combo<any> items={contacts} value={l.contact_id} ariaLabel={`${receivable ? 'Cliente' : 'Proveedor'} del documento ${i+1}`} ariaDescribedBy={`err-${i}-contact_id`} invalid={issues.some(e => e.line === i+1 && e.field === 'contact_id')} label={c => c.name} meta={c => c.identification || ''} search={async q => (await api.get<any[]>(`/contacts${qs({ q, role: receivable ? 'client' : 'provider', active: 1, limit: 20, page: 1 })}`)).filter(c => c.active && (receivable ? c.is_client : c.is_provider))} onChange={c => { if (c) setContacts(cs => [...cs.filter(x => x.id !== c.id), c]); update(i, 'contact_id', c?.id || null); }} onCreate={() => setCreateContact(i)} createLabel={`Crear ${noun}`} /><span className="field-error" id={`err-${i}-contact_id`}>{issues.filter(e => e.line === i+1 && e.field === 'contact_id').map(e => e.message).join(' ')}</span><button className="btn ghost sm" onClick={() => setCreateContact(i)}>Crear {noun}</button></div>
              <label className="stack">Tipo de origen<select className="input" value={l.source_doc_type} onChange={e => update(i, 'source_doc_type', e.target.value)}>{['factura','nota de débito','letra','otro'].map(t => <option key={t}>{t}</option>)}</select></label>
              {input(l,i,'source_reference')}{input(l,i,'source_date','date')}{input(l,i,'due_date','date')}{input(l,i,'original_amount','number')}{input(l,i,'balance','number')}
            </div>
            <details><summary>Moneda de origen (informativo)</summary><p className="muted">Estos datos no cambian el saldo en DOP.</p><div className="opening-grid">{input(l,i,'source_currency')}{input(l,i,'source_exchange_rate','number')}{input(l,i,'source_amount','number')}</div></details>
          </section>)}
          <button className="btn" onClick={() => setLines(rows => [...rows, blank(date)])}><Plus size={16} /> Agregar línea</button>
        </>}
        <div className="row wrap"><button className="btn" onClick={() => changeStep(1)}><ArrowLeft size={16} /> Configuración</button><button className="btn" onClick={() => run(async () => { await save(); toast('Borrador guardado'); })}><Save size={16} /> Guardar borrador</button><button className="btn primary" onClick={() => run(validate)}>Guardar y validar</button></div>
      </div>}
      {step === 3 && preview && <div className="card card-pad stack"><h2>Validación de documentos</h2>
        <div className="alert info">{count(totals?.contacts || 0, 'contacto', 'contactos')} · {count(totals?.documents || 0, 'documento', 'documentos')} · Total {money(totals?.total)}</div>
        <label className="stack">Mostrar<select className="input" value={filter} onChange={e => setFilter(e.target.value)}><option value="all">Todos</option><option value="ready">Listos</option><option value="errors">Con errores</option></select></label>
        {issues.map((e,i) => <button id={i === 0 ? 'opening-first-error' : undefined} className="btn opening-error" key={`${e.line}-${e.field}-${i}`} onClick={() => focusLine(e)}>Línea {e.line || '—'} · {labels[e.field] || e.field}: {e.message}</button>)}
        <Table rows={lines.map((l,i) => ({ ...l, id: i+1, errors: issues.filter(e => e.line === i+1) })).filter(l => filter === 'all' || (filter === 'ready' ? !l.errors.length : l.errors.length))} columns={[{ key: 'id', label: 'Línea' },{ key: 'contact_id', label: 'Contacto', render: l => contactName(l.contact_id) },{ key: 'source_reference', label: 'Referencia' },{ key: 'balance', label: 'Saldo', render: l => money(Number(l.balance)) },{ key: 'errors', label: 'Validación', render: l => l.errors.length ? <button className="btn ghost" onClick={() => focusLine(l.errors[0])}>Corregir {l.errors.length} error(es)</button> : 'Listo' }]} />
        <div className="row wrap"><button className="btn" onClick={() => setStep(2)}>Volver a documentos</button><button className="btn primary" disabled={!preview.valid} onClick={() => { key.current = newIdempotencyKey(); setAccepted(false); setStep(4); }}>Ver asiento</button></div>
      </div>}
      {step === 4 && preview && <div className="card card-pad stack"><h2>Asiento de apertura · {fdate(preview.entry.date)}</h2><p>Vista previa calculada por el servidor. Importes en DOP.</p>
        <Table rows={preview.entry.lines.map((l,i) => ({ ...l, id:i }))} columns={[{ key:'account',label:'Cuenta',render:l => accountName(l.account) },{ key:'debit',label:'Débito',render:l => money(l.debit) },{ key:'credit',label:'Crédito',render:l => money(l.credit) }]} />
        <div className="row wrap"><strong>Total débitos: {money(debit)}</strong><strong>Total créditos: {money(credit)}</strong></div>
        <h3>Desglose por {noun}</h3><Table rows={grouped} columns={[{ key:'id',label:'Contacto',render:l => contactName(l.id) },{ key:'total',label:'Saldo de apertura',render:l => money(l.total) }]} /><strong>Total por terceros: {money(round2(grouped.reduce((s,g) => s + g.total, 0)))}</strong>
        {!balanced && <div className="alert error">Los totales no cuadran. Vuelve a validar los documentos.</div>}
        <label className="row"><input type="checkbox" checked={accepted} onChange={e => setAccepted(e.target.checked)} />Confirmo que estos saldos {direction} corresponden a facturas de ejercicios anteriores y que el asiento de apertura refleja la situación real de la empresa.</label>
        <div className="row wrap"><button className="btn" onClick={() => setStep(2)}>Volver a modificar</button><button className="btn primary" disabled={busy || !accepted || !balanced} onClick={() => run(async () => { await api.post(`${base}/${id}/confirm`, {}, { idempotencyKey: key.current }); await loadBatch(); toast('Saldos iniciales registrados'); })}><CheckCircle2 size={16} />{busy ? 'Registrando…' : 'Confirmar y registrar'}</button></div>
      </div>}
      <div className="row wrap opening-exit"><button className="btn ghost" onClick={() => run(async () => { if (batch && step === 2 && lines.length) await save(); if (id) nav(route); else setCreating(false); })}>Descartar borrador</button><small className="muted">Solo vuelve a la lista. Los borradores sin confirmar no tienen efecto contable.</small></div>
      </fieldset>
    </>}
    {batch && !draft && <>
      <div className="card card-pad stack"><h2>Saldos {direction} · {fdate(batch.cut_off_date)}</h2><p>Control: {accountName(batch.control_account_id)}<br />Contrapartida: {accountName(batch.counter_account_id)}</p><strong>{count(batch.contacts, 'contacto', 'contactos')} · {count(batch.documents.filter((d: any) => !d.related_id).length, 'documento', 'documentos')} · {money(batch.total)}</strong><p>Confirmado por {userName(batch.confirmed_by)} · {fdatetime(batch.confirmed_at)}</p>{batch.status === 'reversed' && <div className="alert info">Revertido por {userName(batch.reversed_by)} · {fdatetime(batch.reversed_at)}<br />Motivo: {batch.reverse_reason}</div>}
        <div className="row wrap"><Link className="btn" to={route}>Volver a lotes</Link><button className="btn" onClick={exportBatch}><Download size={16} /> Exportar a Excel (CSV)</button>{batch.status === 'confirmed' && <button className="btn danger" onClick={() => { setReason(''); setError(''); setAction({ reverse: true }); }}>Revertir lote</button>}</div>
      </div>
      <Table rows={batch.documents} columns={[
        { key:'number',label:'Documento',render:d => <Link to={`${receivable ? '/ingresos' : '/gastos'}/${d.related_id ? receivable ? 'notas-credito' : 'notas-debito' : 'facturas'}/${d.id}`}>{d.number}</Link> },{ key:'contact_id',label:'Contacto',render:d => contactName(d.contact_id) },{ key:'source_reference',label:'Referencia de origen' },{ key:'source_doc_type',label:'Tipo de origen' },{ key:'source_date',label:'Origen',render:d => d.related_id ? '—' : fdate(d.source_date) },{ key:'due_date',label:'Vencimiento',render:d => fdate(d.due_date) },{ key:'original_amount',label:'Original',render:d => d.related_id ? '—' : money(d.original_amount) },{ key:'total',label:'Saldo',render:d => money(d.total) },{ key:'paid',label:receivable ? 'Cobrado / aplicado' : 'Pagado / aplicado',render:d => money(d.paid) },{ key:'pending',label:'Pendiente',render:d => money(d.related_id || d.status === 'void' ? 0 : round2(d.total-d.paid)) },{ key:'status',label:'Estado',render:d => d.related_id ? <span className="badge gray">Ajuste</span> : <StatusBadge status={d.status} due={d.due_date} /> },{ key:'actions',label:'Acciones',render:d => !d.related_id && batch.status === 'confirmed' && d.total-d.paid > 0 && <button className="btn sm" onClick={() => { setAction(d); setAmount(''); setReason(''); setActionDate(today()); setError(''); }}>Ajustar saldo</button> },
      ]} />
    </>}
    {createContact !== null && <ContactFormModal defaults={{ is_client: receivable ? 1 : 0, is_provider: receivable ? 0 : 1 }} focusField="identification" onClose={() => setCreateContact(null)} onSaved={c => { if (!(receivable ? c.is_client : c.is_provider)) { toast(`El contacto debe tener el rol de ${noun}`, 'error'); return; } setContacts(cs => [...cs.filter(x => x.id !== c.id),c]); update(createContact,'contact_id',c.id); setCreateContact(null); }} />}
    {action && <Modal title={action.reverse ? 'Revertir lote' : `Ajustar saldo · ${action.number}`} onClose={() => { if (!busy) setAction(null); }}><form className="stack" onSubmit={e => { e.preventDefault(); run(async () => { if (!reason.trim()) throw new Error('El motivo es obligatorio.'); if (action.reverse) await api.post(`${base}/${id}/reverse`, { reason }); else await api.post(`${base}/${id}/documents/${action.id}/adjust`, { amount: Number(amount), date: actionDate, reason }); await loadBatch(); setAction(null); toast(action.reverse ? 'Lote revertido' : 'Saldo ajustado'); }); }}>
      {error && <div role="alert" id="opening-action-error"><ErrorBox error={error} /></div>}
      {action.reverse ? <p>Se revertirán todos los documentos del lote. Solo es posible si no tienen cobros, pagos, anticipos ni ajustes.</p> : <><p>Pendiente: {money(round2(action.total-action.paid))}</p><label className="stack">Importe del ajuste<input className="input" autoFocus type="number" required min="0.01" max={round2(action.total-action.paid)} step="0.01" value={amount} onChange={e => setAmount(e.target.value)} aria-describedby={error ? 'opening-action-error' : undefined} /></label><label className="stack">Fecha<input className="input" type="date" required value={actionDate} onChange={e => setActionDate(e.target.value)} /></label></>}
      <label className="stack">Motivo<textarea className="input" autoFocus={!!action.reverse} required value={reason} onChange={e => setReason(e.target.value)} aria-describedby={error ? 'opening-action-error' : undefined} /></label><div className="row wrap"><button type="button" className="btn" disabled={busy} onClick={() => setAction(null)}>Cancelar</button><button className="btn primary" disabled={busy || !reason.trim()}>{busy ? 'Guardando…' : action.reverse ? 'Confirmar reversión' : 'Registrar ajuste'}</button></div>
    </form></Modal>}
  </div>;
}
