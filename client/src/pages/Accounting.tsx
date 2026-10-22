import { Fragment, useEffect, useMemo, useState } from 'react';
import { Link, useNavigate, useParams, useSearchParams } from 'react-router-dom';
import { Calculator, ChevronDown, ChevronRight, Layers, Plus, Printer, Trash2 } from 'lucide-react';
import { api, qs } from '../lib/api';
import { useAuth } from '../lib/auth';
import { useCan } from '../lib/permissions';
import { fdate, money, monthStart, today } from '../lib/format';
import {
  Combo, DateRangePicker, Empty, ErrorBox, Field, Loading, Modal, PageHeader, SearchInput, useConfirm, useFetch, useToast,
} from '../components/ui';

type Account = {
  id: number; code: string; name: string; type: string; parent_id: number | null; is_group: number; system_key: string | null;
  description: string | null; active: number; debit: number; credit: number; balance: number;
};

const TYPE_LABEL: Record<string, string> = { asset: 'Activos', liability: 'Pasivos', equity: 'Patrimonio', income: 'Ingresos', cost: 'Costos', expense: 'Gastos' };

const REF_LINK: Record<string, (id: number) => string | null> = {
  payment: () => null, manual: () => null,
};

// ---------- Catálogo de cuentas ----------
export function ChartOfAccounts() {
  const can = useCan(); const writable = can('accounting','write');
  const nav = useNavigate();
  const toast = useToast();
  const { confirm, dialog } = useConfirm();
  const { data, reload, error } = useFetch<Account[]>('/accounting/accounts');
  const [open, setOpen] = useState<Record<number, boolean>>({});
  const [q, setQ] = useState('');
  const [edit, setEdit] = useState<any>(null);
  const kids = useMemo(() => {
    const m: Record<string, Account[]> = {};
    for (const a of data || []) (m[String(a.parent_id)] ||= []).push(a);
    return m;
  }, [data]);
  if (error) return <ErrorBox error={error} />;
  if (!data) return <Loading />;

  const save = async () => {
    try {
      edit.id ? await api.put(`/accounting/accounts/${edit.id}`, edit) : await api.post('/accounting/accounts', edit);
      toast('Cuenta guardada'); setEdit(null); reload();
    } catch (e: any) { toast(e.message, 'error'); }
  };
  const del = async (a: Account) => {
    if (!(await confirm(`¿Eliminar la cuenta ${a.code} ${a.name}?`))) return;
    try { await api.del(`/accounting/accounts/${a.id}`); toast('Cuenta eliminada'); reload(); } catch (e: any) { toast(e.message, 'error'); }
  };

  const ql = q.toLowerCase();
  const rows: { a: Account; depth: number }[] = [];
  const walk = (parent: string, depth: number) => {
    for (const a of kids[parent] || []) {
      rows.push({ a, depth });
      if (open[a.id] || ql) walk(String(a.id), depth + 1);
    }
  };
  if (ql) data.filter((a) => `${a.code} ${a.name}`.toLowerCase().includes(ql)).forEach((a) => rows.push({ a, depth: 0 }));
  else walk('null', 0);

  return (
    <>
      <PageHeader title="Catálogo de cuentas" sub="Configura y personaliza las cuentas contables que hacen parte de tu catálogo."
        actions={<>
          <button className="btn" onClick={() => setOpen(Object.fromEntries(data.map((a) => [a.id, true])))}>Expandir todo</button>
          {writable && <button className="btn primary" onClick={() => setEdit({ parent_id: null })}><Plus size={16} /> Nueva cuenta</button>}
        </>} />
      <div className="card">
        <div className="card-head"><div className="grow"><SearchInput value={q} onChange={setQ} placeholder="Busca una cuenta por código o nombre" /></div></div>
        <div className="table-wrap">
          <table className="table">
            <thead><tr><th>Nombre de la cuenta</th><th>Código</th><th className="num">Débitos</th><th className="num">Créditos</th><th className="num">Saldo</th><th /></tr></thead>
            <tbody>
              {rows.map(({ a, depth }) => (
                <tr key={a.id} style={{ opacity: a.active ? 1 : 0.5 }}>
                  <td style={{ paddingLeft: 14 + depth * 22 }}>
                    <div className="row" style={{ gap: 6 }}>
                      {a.is_group && !ql ? (
                        <button className="tree-toggle" onClick={() => setOpen({ ...open, [a.id]: !open[a.id] })} aria-label="Expandir">
                          {open[a.id] ? <ChevronDown size={16} /> : <ChevronRight size={16} />}
                        </button>
                      ) : <span style={{ width: 22 }} />}
                      {!a.parent_id ? <span className={`pill ${a.type}`}>{a.name}</span>
                        : <Link to={`/contabilidad/cuentas/${a.id}`} style={{ color: 'var(--ink)', fontWeight: a.is_group ? 600 : 400 }}>{a.name}</Link>}
                      {a.system_key && !a.is_group && <span className="muted small" title="Cuenta usada por el sistema">· sistema</span>}
                    </div>
                  </td>
                  <td className="mono muted">{a.code}</td>
                  <td className="num">{a.debit ? money(a.debit) : '—'}</td>
                  <td className="num">{a.credit ? money(a.credit) : '—'}</td>
                  <td className="num" style={{ fontWeight: a.is_group ? 600 : 400, color: a.balance < 0 ? 'var(--red)' : undefined }}>{money(a.balance)}</td>
                  <td className="right nowrap">
                    {writable && a.is_group ? <button className="btn ghost sm" onClick={() => setEdit({ parent_id: a.id })}><Plus size={14} /> Subcuenta</button> : null}
                    {writable && a.parent_id && <button className="btn ghost sm" onClick={() => setEdit(a)}>Editar</button>}
                    {writable && !a.system_key && a.parent_id && <button className="btn ghost icon sm" aria-label="Eliminar" onClick={() => del(a)}><Trash2 size={15} /></button>}
                  </td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      </div>
      {edit && (
        <Modal title={edit.id ? 'Editar cuenta' : 'Nueva cuenta contable'} onClose={() => setEdit(null)}
          footer={<><button className="btn" onClick={() => setEdit(null)}>Cancelar</button><button className="btn primary" onClick={save}>Guardar</button></>}>
          <div className="stack">
            {!edit.id && (
              <Field label="Cuenta padre *">
                <select className="input" value={edit.parent_id || ''} onChange={(e) => setEdit({ ...edit, parent_id: Number(e.target.value) || null })}>
                  <option value="">Selecciona…</option>
                  {data.filter((a) => a.is_group || !a.system_key).map((a) => (
                    <option key={a.id} value={a.id}>{' '.repeat(a.code.length * 2)}{a.code} · {a.name}</option>
                  ))}
                </select>
              </Field>
            )}
            {!edit.id && <Field label="Código" hint="Déjalo vacío para asignarlo automáticamente"><input className="input" value={edit.code || ''} onChange={(e) => setEdit({ ...edit, code: e.target.value })} /></Field>}
            <Field label="Nombre *"><input className="input" value={edit.name || ''} onChange={(e) => setEdit({ ...edit, name: e.target.value })} /></Field>
            <Field label="Descripción"><input className="input" value={edit.description || ''} onChange={(e) => setEdit({ ...edit, description: e.target.value })} /></Field>
            {edit.id && <label className="check"><input type="checkbox" checked={!!edit.active} onChange={(e) => setEdit({ ...edit, active: e.target.checked ? 1 : 0 })} /> Activa</label>}
          </div>
        </Modal>
      )}
      {dialog}
    </>
  );
}

// ---------- Libro mayor de una cuenta ----------
export function AccountLedger() {
  const { id } = useParams();
  const [from, setFrom] = useState(today().slice(0, 4) + '-01-01');
  const [to, setTo] = useState(today());
  const { data, error } = useFetch<any>(`/accounting/accounts/${id}/ledger${qs({ from, to })}`);
  if (error) return <ErrorBox error={error} />;
  if (!data) return <Loading />;
  const a = data.account;
  return (
    <>
      <PageHeader title={`${a.code} · ${a.name}`} sub={<><Link to="/contabilidad/catalogo">Catálogo de cuentas</Link> · {a.type_label}</>}
        actions={<DateRange from={from} to={to} setFrom={setFrom} setTo={setTo} />} />
      <div className="grid g3" style={{ marginBottom: 16 }}>
        <div className="card kpi"><div className="label">Saldo inicial</div><div className="value">{money(data.opening)}</div></div>
        <div className="card kpi"><div className="label">Movimientos</div><div className="value">{data.rows.length}</div></div>
        <div className="card kpi"><div className="label">Saldo final</div><div className="value">{money(data.closing)}</div></div>
      </div>
      <div className="card">
        {!data.rows.length ? <div className="empty">Sin movimientos en el período.</div> : (
          <div className="table-wrap">
            <table className="table">
              <thead><tr><th>Fecha</th><th>Origen</th><th>Descripción</th>{a.is_group ? <th>Cuenta</th> : null}<th className="num">Débito</th><th className="num">Crédito</th><th className="num">Saldo</th></tr></thead>
              <tbody>
                {data.rows.map((r: any, i: number) => (
                  <tr key={i}>
                    <td className="nowrap">{fdate(r.date)}</td>
                    <td><Link to={`/contabilidad/entradas/${r.entry_id}`}>{r.ref_label}</Link></td>
                    <td>{r.description}{r.contact_name && <div className="muted small">{r.contact_name}</div>}</td>
                    {a.is_group ? <td className="muted small">{r.account_code} {r.account_name}</td> : null}
                    <td className="num">{r.debit ? money(r.debit) : ''}</td>
                    <td className="num">{r.credit ? money(r.credit) : ''}</td>
                    <td className="num">{money(r.balance)}</td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        )}
      </div>
    </>
  );
}

// ---------- Entradas de diario ----------
type JLine = { key: number; account_id: number | null; description: string; debit: string; credit: string; contact_id?: number | null };
let lk = 1;
const blank = (): JLine => ({ key: lk++, account_id: null, description: '', debit: '', credit: '' });

function EntryModal({ onClose, onSaved }: { onClose: () => void; onSaved: () => void }) {
  const toast = useToast();
  const { data: accounts } = useFetch<Account[]>('/accounting/accounts');
  const [date, setDate] = useState(today());
  const [description, setDescription] = useState('');
  const [lines, setLines] = useState<JLine[]>([blank(), blank()]);
  const [error, setError] = useState('');
  const leafs = (accounts || []).filter((a) => !a.is_group && a.active);
  const dr = lines.reduce((s, l) => s + (Number(l.debit) || 0), 0);
  const cr = lines.reduce((s, l) => s + (Number(l.credit) || 0), 0);
  const diff = Math.round((dr - cr) * 100) / 100;
  const upd = (key: number, p: Partial<JLine>) => setLines(lines.map((l) => (l.key === key ? { ...l, ...p } : l)));
  const save = async () => {
    setError('');
    if (diff !== 0) return setError('Los débitos y créditos deben ser iguales.');
    try {
      await api.post('/accounting/entries', { date, description, lines: lines.map(({ key, ...l }) => l) });
      toast('Entrada de diario registrada'); onSaved();
    } catch (e: any) { setError(e.message); }
  };
  return (
    <Modal title="Nueva entrada de diario" size="lg" onClose={onClose}
      footer={<>
        <div className="grow small" style={{ color: diff ? 'var(--red)' : 'var(--green)', fontWeight: 600 }}>
          {diff ? `Diferencia: ${money(Math.abs(diff))}` : 'Asiento cuadrado'}
        </div>
        <button className="btn" onClick={onClose}>Cancelar</button>
        <button className="btn primary" onClick={save}>Guardar</button>
      </>}>
      <div className="stack">
        <ErrorBox error={error} />
        <div className="grid g2">
          <Field label="Fecha"><input className="input" type="date" value={date} onChange={(e) => setDate(e.target.value)} /></Field>
          <Field label="Descripción"><input className="input" value={description} onChange={(e) => setDescription(e.target.value)} placeholder="Ej. Registro de depreciación de octubre" /></Field>
        </div>
        <div className="table-wrap">
          <table className="table doc-lines">
            <thead><tr><th style={{ width: '38%' }}>Cuenta contable</th><th>Detalle</th><th className="num" style={{ width: 140 }}>Débito</th><th className="num" style={{ width: 140 }}>Crédito</th><th /></tr></thead>
            <tbody>
              {lines.map((l) => (
                <tr key={l.key}>
                  <td><Combo items={leafs} value={l.account_id} onChange={(a) => upd(l.key, { account_id: a?.id ?? null })} label={(a) => `${a.code} · ${a.name}`} placeholder="Buscar cuenta…" /></td>
                  <td><input className="input sm" value={l.description} onChange={(e) => upd(l.key, { description: e.target.value })} /></td>
                  <td><input className="input sm num" type="number" min={0} step="any" value={l.debit} onChange={(e) => upd(l.key, { debit: e.target.value, credit: e.target.value ? '' : l.credit })} /></td>
                  <td><input className="input sm num" type="number" min={0} step="any" value={l.credit} onChange={(e) => upd(l.key, { credit: e.target.value, debit: e.target.value ? '' : l.debit })} /></td>
                  <td><button className="btn ghost icon sm" aria-label="Quitar" disabled={lines.length <= 2} onClick={() => setLines(lines.filter((x) => x.key !== l.key))}><Trash2 size={15} /></button></td>
                </tr>
              ))}
            </tbody>
            <tfoot><tr><td colSpan={2}>Totales</td><td className="num">{money(dr)}</td><td className="num">{money(cr)}</td><td /></tr></tfoot>
          </table>
        </div>
        <div><button className="btn sm" onClick={() => setLines([...lines, blank()])}><Plus size={15} /> Agregar línea</button></div>
      </div>
    </Modal>
  );
}

export function JournalEntries() {
  const can = useCan(); const writable = can('accounting','write');
  const nav = useNavigate();
  const [sp, setSp] = useSearchParams();
  const [manual, setManual] = useState('1');
  const [q, setQ] = useState('');
  const { data, reload } = useFetch<any[]>(`/accounting/entries${qs({ manual, q })}`);
  const [open, setOpen] = useState(sp.get('nuevo') === '1');
  useEffect(() => { if (sp.get('nuevo')) setSp({}, { replace: true }); }, []); // eslint-disable-line react-hooks/exhaustive-deps
  return (
    <>
      <PageHeader title="Entradas de diario" sub="Registra ajustes o traslados de saldos contables de una cuenta a otra."
        actions={writable ? <button className="btn primary" onClick={() => setOpen(true)}><Plus size={16} /> Nueva entrada de diario</button> : undefined} />
      <div className="card">
        <div className="card-head">
          <div className="tabs" style={{ margin: 0, border: 0 }}>
            <button className={manual ? 'active' : ''} onClick={() => setManual('1')}>Manuales</button>
            <button className={!manual ? 'active' : ''} onClick={() => setManual('')}>Todos los asientos</button>
          </div>
          <SearchInput value={q} onChange={setQ} placeholder="Buscar por descripción o número" />
        </div>
        {!data ? <Loading /> : !data.length ? (
          <Empty title="¡Crea tu primera entrada de diario!" text="Registra ajustes o traslados de saldos contables de una cuenta a otra."
            action={writable ? <button className="btn primary" onClick={() => setOpen(true)}><Plus size={16} /> Nueva entrada de diario</button> : undefined} />
        ) : (
          <div className="table-wrap">
            <table className="table">
              <thead><tr><th>Número</th><th>Fecha</th><th>Origen</th><th>Descripción</th><th className="num">Total</th></tr></thead>
              <tbody>
                {data.map((e) => (
                  <tr key={e.id} className="click" onClick={() => nav(`/contabilidad/entradas/${e.id}`)}>
                    <td className="nowrap">{e.number || `#${e.id}`}</td><td className="nowrap">{fdate(e.date)}</td>
                    <td>{e.ref_label}</td><td>{e.description}</td><td className="num">{money(e.total)}</td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        )}
      </div>
      {open && <EntryModal onClose={() => setOpen(false)} onSaved={() => { setOpen(false); reload(); }} />}
    </>
  );
}

export function EntryView() {
  const can = useCan(); const writable = can('accounting','write');
  const { id } = useParams();
  const nav = useNavigate();
  const toast = useToast();
  const { confirm, dialog } = useConfirm();
  const { data: e, error } = useFetch<any>(`/accounting/entries/${id}`);
  if (error) return <ErrorBox error={error} />;
  if (!e) return <Loading />;
  const del = async () => {
    if (!(await confirm('¿Eliminar esta entrada de diario?'))) return;
    try { await api.del(`/accounting/entries/${e.id}`); toast('Entrada eliminada'); nav('/contabilidad/entradas'); } catch (er: any) { toast(er.message, 'error'); }
  };
  const dr = e.lines.reduce((s: number, l: any) => s + l.debit, 0);
  const cr = e.lines.reduce((s: number, l: any) => s + l.credit, 0);
  return (
    <>
      <PageHeader title={`${e.ref_label} ${e.number || `#${e.id}`}`} sub={<><Link to="/contabilidad/entradas">Entradas de diario</Link> · {fdate(e.date)} · {e.description}</>}
        actions={<>
          {writable && e.ref_type === 'manual' && <button className="btn danger" onClick={del}><Trash2 size={15} /> Eliminar</button>}
          <button className="btn" onClick={() => window.print()}><Printer size={15} /> Imprimir</button>
        </>} />
      {e.ref_type !== 'manual' && <div className="alert info" style={{ marginBottom: 16 }}>Asiento generado automáticamente. Se actualiza al editar o anular el documento de origen.</div>}
      <div className="card">
        <div className="table-wrap">
          <table className="table">
            <thead><tr><th>Código</th><th>Cuenta</th><th>Tercero / detalle</th><th className="num">Débito</th><th className="num">Crédito</th></tr></thead>
            <tbody>
              {e.lines.map((l: any) => (
                <tr key={l.id}>
                  <td className="mono muted">{l.account_code}</td>
                  <td><Link to={`/contabilidad/cuentas/${l.account_id}`}>{l.account_name}</Link></td>
                  <td className="muted">{[l.contact_name, l.description].filter(Boolean).join(' · ')}</td>
                  <td className="num">{l.debit ? money(l.debit) : ''}</td><td className="num">{l.credit ? money(l.credit) : ''}</td>
                </tr>
              ))}
            </tbody>
            <tfoot><tr><td colSpan={3}>Totales</td><td className="num">{money(dr)}</td><td className="num">{money(cr)}</td></tr></tfoot>
          </table>
        </div>
      </div>
      {dialog}
    </>
  );
}

// ---------- Reportes contables ----------
export function DateRange({ from, to, setFrom, setTo, single }: { from?: string; to: string; setFrom?: (v: string) => void; setTo: (v: string) => void; single?: boolean }) {
  return <DateRangePicker from={from} to={to} onFromChange={setFrom} onToChange={setTo} single={single} />;
}

export function JournalBook() {
  const [from, setFrom] = useState(monthStart());
  const [to, setTo] = useState(today());
  const { data } = useFetch<any[]>(`/accounting/journal${qs({ from, to })}`);
  const dr = (data || []).reduce((s, e) => s + e.lines.reduce((x: number, l: any) => x + l.debit, 0), 0);
  return (
    <>
      <PageHeader title="Libro diario" sub="Todos los asientos contables del período en orden cronológico"
        actions={<><DateRange from={from} to={to} setFrom={setFrom} setTo={setTo} /><button className="btn" onClick={() => window.print()}><Printer size={15} /> Imprimir</button></>} />
      <div className="card">
        {!data ? <Loading /> : !data.length ? <div className="empty">Sin asientos en el período.</div> : (
          <div className="table-wrap">
            <table className="table">
              <thead><tr><th>Fecha</th><th>Código</th><th>Cuenta</th><th>Detalle</th><th className="num">Débito</th><th className="num">Crédito</th></tr></thead>
              <tbody>
                {data.map((e) => (
                  <Fragment key={e.id}>
                    <tr style={{ background: 'var(--slate-50)' }}>
                      <td className="nowrap" style={{ fontWeight: 600 }}>{fdate(e.date)}</td>
                      <td colSpan={5}><Link to={`/contabilidad/entradas/${e.id}`} style={{ fontWeight: 600 }}>{e.ref_label} {e.number || ''}</Link> <span className="muted">· {e.description}</span></td>
                    </tr>
                    {e.lines.map((l: any) => (
                      <tr key={l.id}>
                        <td /><td className="mono muted">{l.account_code}</td>
                        <td style={{ paddingLeft: l.credit ? 36 : 14 }}>{l.account_name}</td>
                        <td className="muted small">{[l.contact_name, l.description].filter(Boolean).join(' · ')}</td>
                        <td className="num">{l.debit ? money(l.debit) : ''}</td><td className="num">{l.credit ? money(l.credit) : ''}</td>
                      </tr>
                    ))}
                  </Fragment>
                ))}
              </tbody>
              <tfoot><tr><td colSpan={4}>Totales</td><td className="num">{money(dr)}</td><td className="num">{money(dr)}</td></tr></tfoot>
            </table>
          </div>
        )}
      </div>
    </>
  );
}

function StatementTable({ accounts, types, maxDepth, hideRoot }: { accounts: Account[]; types: string[]; maxDepth: number; hideRoot?: boolean }) {
  const nav = useNavigate();
  const shown = accounts.filter((a) => types.includes(a.type) && (a.balance || a.debit || a.credit || !a.parent_id) && a.code.length <= maxDepth && !(hideRoot && !a.parent_id));
  return (
    <table className="table">
      <tbody>
        {shown.map((a) => {
          const depth = a.code.length <= 2 ? a.code.length - 1 : a.code.length <= 4 ? 2 : 3;
          return (
            <tr key={a.id} className={a.is_group ? '' : 'click'} onClick={() => !a.is_group && nav(`/contabilidad/cuentas/${a.id}`)}>
              <td style={{ paddingLeft: 14 + depth * 20, fontWeight: a.is_group ? 600 : 400 }}>
                {!a.parent_id ? TYPE_LABEL[a.type] : <><span className="muted mono small">{a.code}</span> {a.name}</>}
              </td>
              <td className="num" style={{ fontWeight: a.is_group ? 600 : 400, color: a.balance < 0 ? 'var(--red)' : undefined }}>{money(a.balance)}</td>
            </tr>
          );
        })}
      </tbody>
    </table>
  );
}

export function BalanceSheet() {
  const [to, setTo] = useState(today());
  const [detail, setDetail] = useState(6);
  const { data: d } = useFetch<any>(`/accounting/balance-sheet${qs({ to })}`);
  return (
    <>
      <PageHeader title="Balance general" sub={<><Link to="/reportes">Reportes</Link> · Situación financiera al {fdate(to)}</>}
        actions={<>
          <select className="input" style={{ width: 170 }} value={detail} onChange={(e) => setDetail(Number(e.target.value))} aria-label="Nivel de detalle">
            <option value={2}>Resumido</option><option value={4}>Por cuentas</option><option value={6}>Detallado</option>
          </select>
          <DateRange to={to} setTo={setTo} single />
          <button className="btn" onClick={() => window.print()}><Printer size={15} /> Imprimir</button>
        </>} />
      {!d ? <Loading /> : (
        <>
          {Math.abs(d.check) > 0.01 && <div className="alert error" style={{ marginBottom: 12 }}>El balance presenta una diferencia de {money(d.check)}. Usa "Reconstruir asientos" en Configuración.</div>}
          <div className="grid g2" style={{ alignItems: 'start' }}>
            <div className="card"><div className="card-head"><h3>Activos</h3><b className="mono">{money(d.assets)}</b></div><StatementTable accounts={d.accounts} types={['asset']} maxDepth={detail} hideRoot /></div>
            <div className="stack">
              <div className="card"><div className="card-head"><h3>Pasivos</h3><b className="mono">{money(d.liabilities)}</b></div><StatementTable accounts={d.accounts} types={['liability']} maxDepth={detail} hideRoot /></div>
              <div className="card">
                <div className="card-head"><h3>Patrimonio</h3><b className="mono">{money(d.equity + d.result)}</b></div>
                <StatementTable accounts={d.accounts} types={['equity']} maxDepth={detail} hideRoot />
                <table className="table"><tbody><tr><td style={{ paddingLeft: 34 }}>Resultado del ejercicio</td><td className="num" style={{ color: d.result < 0 ? 'var(--red)' : undefined }}>{money(d.result)}</td></tr></tbody></table>
              </div>
              <div className="card card-pad row" style={{ justifyContent: 'space-between' }}><b>Total pasivo + patrimonio</b><b className="mono">{money(d.liabilities + d.equity + d.result)}</b></div>
            </div>
          </div>
        </>
      )}
    </>
  );
}

export function LedgerIncomeStatement() {
  const [from, setFrom] = useState(today().slice(0, 4) + '-01-01');
  const [to, setTo] = useState(today());
  const [cc, setCc] = useState('');
  const { data: centers } = useFetch<any[]>('/cost-centers');
  const { data: d } = useFetch<any>(`/accounting/income-statement${qs({ from, to, cost_center_id: cc })}`);
  return (
    <>
      <PageHeader title="Estado de resultados" sub={<><Link to="/reportes">Reportes</Link> · Del {fdate(from)} al {fdate(to)}</>}
        actions={<>
          {(centers?.length || 0) > 0 && (
            <select className="input" style={{ width: 200 }} value={cc} onChange={(e) => setCc(e.target.value)} aria-label="Centro de costo">
              <option value="">Todos los centros de costo</option>
              {(centers || []).map((c) => <option key={c.id} value={c.id}>{c.name}</option>)}
            </select>
          )}
          <DateRange from={from} to={to} setFrom={setFrom} setTo={setTo} /><button className="btn" onClick={() => window.print()}><Printer size={15} /> Imprimir</button>
        </>} />
      {!d ? <Loading /> : (
        <div className="card" style={{ maxWidth: 820 }}>
          <StatementTable accounts={d.accounts} types={['income']} maxDepth={6} />
          <StatementTable accounts={d.accounts} types={['cost']} maxDepth={6} />
          <table className="table"><tbody><tr style={{ background: 'var(--surface-2)' }}><td style={{ fontWeight: 700 }}>Utilidad bruta</td><td className="num" style={{ fontWeight: 700 }}>{money(d.gross)}</td></tr></tbody></table>
          <StatementTable accounts={d.accounts} types={['expense']} maxDepth={6} />
          <table className="table"><tfoot><tr><td style={{ fontSize: 16 }}>Utilidad neta</td><td className="num" style={{ fontSize: 16, color: d.net < 0 ? 'var(--red)' : 'var(--green)' }}>{money(d.net)}</td></tr></tfoot></table>
        </div>
      )}
    </>
  );
}

export function TrialBalance() {
  const [from, setFrom] = useState(today().slice(0, 4) + '-01-01');
  const [to, setTo] = useState(today());
  const nav = useNavigate();
  const { data } = useFetch<Account[]>(`/accounting/trial-balance${qs({ from, to })}`);
  const leafs = (data || []).filter((a) => !a.is_group);
  const dr = leafs.reduce((s, a) => s + a.debit, 0), cr = leafs.reduce((s, a) => s + a.credit, 0);
  return (
    <>
      <PageHeader title="Balance de comprobación" sub={<><Link to="/reportes">Reportes</Link> · Movimientos y saldos por cuenta</>}
        actions={<><DateRange from={from} to={to} setFrom={setFrom} setTo={setTo} /><button className="btn" onClick={() => window.print()}><Printer size={15} /> Imprimir</button></>} />
      <div className="card">
        {!data ? <Loading /> : !leafs.length ? <div className="empty">Sin movimientos.</div> : (
          <div className="table-wrap">
            <table className="table">
              <thead><tr><th>Código</th><th>Cuenta</th><th className="num">Débitos</th><th className="num">Créditos</th><th className="num">Saldo deudor</th><th className="num">Saldo acreedor</th></tr></thead>
              <tbody>
                {leafs.map((a) => {
                  const net = a.debit - a.credit;
                  return (
                    <tr key={a.id} className="click" onClick={() => nav(`/contabilidad/cuentas/${a.id}`)}>
                      <td className="mono muted">{a.code}</td><td>{a.name}</td>
                      <td className="num">{money(a.debit)}</td><td className="num">{money(a.credit)}</td>
                      <td className="num">{net > 0 ? money(net) : ''}</td><td className="num">{net < 0 ? money(-net) : ''}</td>
                    </tr>
                  );
                })}
              </tbody>
              <tfoot><tr><td colSpan={2}>Totales</td><td className="num">{money(dr)}</td><td className="num">{money(cr)}</td>
                <td className="num">{money(leafs.reduce((s, a) => s + Math.max(0, a.debit - a.credit), 0))}</td>
                <td className="num">{money(leafs.reduce((s, a) => s + Math.max(0, a.credit - a.debit), 0))}</td></tr></tfoot>
            </table>
          </div>
        )}
      </div>
    </>
  );
}

type ClosingPeriod = { id: number; company_id: number; year: number; month: number; status: 'open' | 'closed'; closed_at: string | null; closed_by: number | null; reopened_at: string | null; reopened_by: number | null; year_closed?: boolean };
const MONTH_NAMES = ['Enero', 'Febrero', 'Marzo', 'Abril', 'Mayo', 'Junio', 'Julio', 'Agosto', 'Septiembre', 'Octubre', 'Noviembre', 'Diciembre'];

export function ClosingPeriods() {
  const can = useCan(); const writable = can('accounting','write');
  const { user } = useAuth();
  const toast = useToast();
  const { confirm, dialog } = useConfirm();
  const currentYear = Number(today().slice(0, 4));
  const [year, setYear] = useState(currentYear);
  const { data, error, reload } = useFetch<ClosingPeriod[]>(`/accounting/closing-periods${qs({ year })}`);
  const toggle = async (period: ClosingPeriod) => {
    const action = period.status === 'closed' ? 'reabrir' : 'cerrar';
    if (!(await confirm(`¿${action[0].toUpperCase()}${action.slice(1)} el período ${MONTH_NAMES[period.month - 1]} ${period.year}?`))) return;
    try {
      const updated = await api.post<ClosingPeriod>(`/accounting/closing-periods/${period.id}/toggle`, {});
      toast(updated.status === 'closed' ? 'Período cerrado' : 'Período reabierto');
      reload();
    } catch (e: any) { toast(e.message, 'error'); }
  };
  const closeYear = async () => {
    if (!data || data.length !== 12 || data.some((p) => p.status !== 'closed')) {
      toast('Debes cerrar los 12 períodos contables antes de cerrar el ejercicio.', 'error'); return;
    }
    try {
      const summary = await api.get<{ income: number; cost: number; expense: number; net: number }>(`/accounting/income-statement${qs({ from: `${year}-01-01`, to: `${year}-12-31` })}`);
      const message = `¿Cerrar el ejercicio ${year}?\n\nIngresos: ${money(summary.income)}\nCostos: ${money(summary.cost)}\nGastos: ${money(summary.expense)}\nResultado neto: ${money(summary.net)}\n\nSe generará el asiento de cierre al 31 de diciembre.`;
      if (!(await confirm(message))) return;
      const result = await api.post<{ entry_id: number; result: number }>('/accounting/close-year', { year });
      toast(`Ejercicio cerrado. Resultado neto: ${money(result.result)}`); reload();
    } catch (e: any) { toast(e.message, 'error'); }
  };
  if (error) return <ErrorBox error={error} />;

  const closedCount = (data || []).filter((p) => p.status === 'closed').length;
  const yearClosed = !!data?.[0]?.year_closed;

  return (
    <>
      <PageHeader title="Períodos Contables y Cierre Fiscal" sub="Control de apertura mensual y protección de asientos declarados ante DGII"
        actions={<>
          {writable && data?.length === 12 && data.every((p) => p.status === 'closed') && !yearClosed &&
            <button className="btn primary" onClick={closeYear}>Cerrar ejercicio {year}</button>}
          <label className="row" style={{ gap: 8 }}>
            <span className="muted" style={{ fontWeight: 550, fontSize: 13 }}>Año Fiscal:</span>
            <select className="input" style={{ width: 110 }} value={year} onChange={(e) => setYear(Number(e.target.value))} aria-label="Año contable">
              {Array.from({ length: 11 }, (_, i) => currentYear - 5 + i).map((y) => <option key={y} value={y}>{y}</option>)}
            </select>
          </label>
        </>} />

      <div className="doc-kpis-bar" style={{ marginBottom: 20 }}>
        <div className="card doc-kpi-card" style={{ borderLeftColor: yearClosed ? '#10B981' : 'var(--c-brand-500, var(--identity-teal))' }}>
          <div className="doc-kpi-label">Ejercicio Fiscal {year}</div>
          <div className="doc-kpi-value" style={{ fontSize: 20, color: yearClosed ? '#047857' : 'var(--ink)' }}>
            {yearClosed ? `Cerrado (CY-${year})` : 'En Curso (Abierto)'}
          </div>
          <div className="doc-kpi-sub muted">{yearClosed ? 'Asiento de cierre generado al 31 de diciembre' : 'Períodos operativos disponibles'}</div>
        </div>
        <div className="card doc-kpi-card" style={{ borderLeftColor: closedCount === 12 ? '#10B981' : closedCount > 0 ? '#D97706' : '#64748B' }}>
          <div className="doc-kpi-label">Períodos Mensuales</div>
          <div className="doc-kpi-value mono" style={{ color: closedCount === 12 ? '#047857' : 'inherit' }}>
            {closedCount} / 12 cerrados
          </div>
          <div className="doc-kpi-sub muted">{12 - closedCount} meses abiertos para operaciones</div>
        </div>
        <div className="card doc-kpi-card" style={{ borderLeftColor: '#0284C7' }}>
          <div className="doc-kpi-label">Protección Contable</div>
          <div className="doc-kpi-value" style={{ fontSize: 18 }}>Bloqueo Activo</div>
          <div className="doc-kpi-sub muted">Documentos y asientos protegidos contra cambios</div>
        </div>
      </div>

      <div className="card">
        {!data ? <Loading /> : (
          <div className="table-wrap"><table className="table">
            <thead><tr><th>Mes / Período</th><th>Estado Fiscal</th><th>Registro de Auditoría</th><th className="right">Acciones</th></tr></thead>
            <tbody>{data.map((period) => (
              <tr key={period.id}>
                <td style={{ fontWeight: 650, color: 'var(--ink)' }}>
                  {MONTH_NAMES[period.month - 1]} {period.year}
                </td>
                <td>
                  <span className={`badge ${period.status === 'closed' ? 'danger' : 'success'}`} style={{ fontWeight: 600 }}>
                    {period.status === 'closed' ? 'Cerrado' : 'Abierto'}
                  </span>
                </td>
                <td>
                  {period.status === 'closed' ? (
                    <span className="mono muted small">{period.closed_at ? `Cerrado: ${period.closed_at}` : 'Cerrado'}</span>
                  ) : period.reopened_at ? (
                    <span className="mono muted small">Reabierto: {period.reopened_at}</span>
                  ) : (
                    <span className="muted small">Sin restricciones</span>
                  )}
                </td>
                <td className="right nowrap">
                  {period.status === 'open' ? (
                    writable ? <button className="btn sm" onClick={() => toggle(period)}>Cerrar mes</button> : null
                  ) : writable ? (
                    <button className="btn danger sm" onClick={() => toggle(period)}>Reabrir mes</button>
                  ) : null}
                </td>
              </tr>
            ))}</tbody>
          </table></div>
        )}
      </div>
      {dialog}
    </>
  );
}

// ---------- Módulo de Activos Fijos y Depreciación Acumulada ----------
const ASSET_CATEGORIES: Record<string, string> = {
  '1': 'Cat. 1 - Edificaciones (5% anual)',
  '2': 'Cat. 2 - Equipos / Vehículos (25% anual)',
  '3': 'Cat. 3 - Maquinarias / Otros (15% anual)',
};

export function FixedAssets() {
  const can = useCan(); const writable = can('fixed_assets','write');
  const toast = useToast();
  const { data, loading, error, reload } = useFetch<any[]>('/fixed-assets');
  const [showNew, setShowNew] = useState(false);
  const [showRun, setShowRun] = useState(false);
  const [busy, setBusy] = useState(false);

  // Form nuevo activo
  const [f, setF] = useState({
    name: '',
    code: '',
    category: '2',
    purchase_date: today(),
    purchase_cost: '',
    residual_value: '0',
    useful_life_months: '48',
    depreciation_method: 'fiscal',
  });

  // Corrida de depreciación
  const curPeriod = today().slice(0, 7);
  const [runPeriod, setRunPeriod] = useState(curPeriod);

  const assets = data || [];
  const totalCost = assets.reduce((s, a) => s + (Number(a.purchase_cost) || 0), 0);
  const totalDepr = assets.reduce((s, a) => s + (Number(a.depreciated_amount) || 0), 0);
  const netBookValue = totalCost - totalDepr;
  const activeCount = assets.filter((a) => a.status === 'active').length;

  const handleCreate = async (e: React.FormEvent) => {
    e.preventDefault();
    setBusy(true);
    try {
      await api.post('/fixed-assets', {
        name: f.name,
        code: f.code || null,
        category: f.category,
        purchase_date: f.purchase_date,
        purchase_cost: Number(f.purchase_cost),
        residual_value: Number(f.residual_value || 0),
        useful_life_months: Number(f.useful_life_months || 48),
        depreciation_method: f.depreciation_method,
      });
      toast('¡Activo fijo registrado con éxito!');
      setShowNew(false);
      setF({
        name: '', code: '', category: '2', purchase_date: today(),
        purchase_cost: '', residual_value: '0', useful_life_months: '48', depreciation_method: 'fiscal',
      });
      reload();
    } catch (err: any) {
      toast(err.message, 'error');
    } finally {
      setBusy(false);
    }
  };

  const handleRunDepreciation = async (e: React.FormEvent) => {
    e.preventDefault();
    setBusy(true);
    try {
      const res = await api.post<{ ok: boolean; posted: number; total: number; skipped: number }>('/fixed-assets/depreciation/run', {
        period: runPeriod,
      });
      toast(`Corrida completada: ${res.posted} asiento(s) de depreciación generados (${money(res.total)}).`);
      setShowRun(false);
      reload();
    } catch (err: any) {
      toast(err.message, 'error');
    } finally {
      setBusy(false);
    }
  };

  return (
    <>
      <PageHeader
        title="Activos Fijos y Depreciación"
        sub="Control de bienes de uso, depreciación lineal y generación de asientos contables automáticos según normas DGII."
        actions={
          <div className="row wrap">
            {writable && <button className="btn outline" onClick={() => setShowRun(true)}>
              <Calculator size={16} /> Correr depreciación
            </button>}
            {writable && <button className="btn primary" onClick={() => setShowNew(true)}><Plus size={16} /> Nuevo activo</button>}
          </div>
        }
      />

      <div className="doc-kpis-bar" style={{ marginBottom: 20 }}>
        <div className="card doc-kpi-card" style={{ borderLeftColor: 'var(--brand)' }}>
          <div className="doc-kpi-label">Costo Histórico de Adquisición</div>
          <div className="doc-kpi-value mono">{money(totalCost)}</div>
          <div className="doc-kpi-sub muted">{assets.length} activo(s) registrados</div>
        </div>
        <div className="card doc-kpi-card" style={{ borderLeftColor: '#F59E0B' }}>
          <div className="doc-kpi-label">Depreciación Acumulada</div>
          <div className="doc-kpi-value mono" style={{ color: '#B45309' }}>{money(totalDepr)}</div>
          <div className="doc-kpi-sub muted">Deducido contra gasto operativo</div>
        </div>
        <div className="card doc-kpi-card" style={{ borderLeftColor: '#10B981' }}>
          <div className="doc-kpi-label">Valor Neto en Libros</div>
          <div className="doc-kpi-value mono" style={{ color: '#047857' }}>{money(netBookValue)}</div>
          <div className="doc-kpi-sub muted">{activeCount} activo(s) en curso de depreciación</div>
        </div>
      </div>

      <div className="card">
        {loading ? (
          <Loading />
        ) : error ? (
          <ErrorBox error={error} />
        ) : !assets.length ? (
          <Empty title="Sin activos fijos" text="No tienes activos fijos registrados. Agrega tus equipos, vehículos o mobiliario para calcular su depreciación." />
        ) : (
          <div className="table-wrap">
            <table className="table">
              <thead>
                <tr>
                  <th>Activo / Código</th>
                  <th>Categoría DGII</th>
                  <th>Fecha Compra</th>
                  <th className="num">Costo Original</th>
                  <th className="num">Depr. Acumulada</th>
                  <th className="num">Valor en Libros</th>
                  <th>Estado</th>
                </tr>
              </thead>
              <tbody>
                {assets.map((a: any) => {
                  const bookVal = (Number(a.purchase_cost) || 0) - (Number(a.depreciated_amount) || 0);
                  return (
                    <tr key={a.id}>
                      <td>
                        <div style={{ fontWeight: 650, color: 'var(--ink)' }}>{a.name}</div>
                        {a.code && <span className="mono muted small">{a.code}</span>}
                      </td>
                      <td>
                        <span className="small">{ASSET_CATEGORIES[a.category] || `Categoría ${a.category}`}</span>
                      </td>
                      <td className="mono small">{fdate(a.purchase_date)}</td>
                      <td className="num mono">{money(a.purchase_cost)}</td>
                      <td className="num mono" style={{ color: '#B45309' }}>{money(a.depreciated_amount)}</td>
                      <td className="num mono font-semibold" style={{ color: '#047857' }}>{money(bookVal)}</td>
                      <td>
                        <span className={`badge ${a.status === 'active' ? 'success' : 'gray'}`}>
                          {a.status === 'active' ? 'Activo' : 'Depreciado'}
                        </span>
                      </td>
                    </tr>
                  );
                })}
              </tbody>
              <tfoot>
                <tr style={{ fontWeight: 650 }}>
                  <td colSpan={3} className="muted">{assets.length} activo(s) listado(s)</td>
                  <td className="num mono">{money(totalCost)}</td>
                  <td className="num mono" style={{ color: '#B45309' }}>{money(totalDepr)}</td>
                  <td className="num mono font-semibold" style={{ color: '#047857' }}>{money(netBookValue)}</td>
                  <td />
                </tr>
              </tfoot>
            </table>
          </div>
        )}
      </div>

      {/* Modal Nuevo Activo */}
      {showNew && (
        <Modal title="Registrar Activo Fijo" onClose={() => setShowNew(false)} size="lg">
          <form onSubmit={handleCreate} style={{ display: 'flex', flexDirection: 'column', gap: 14 }}>
            <div style={{ display: 'grid', gridTemplateColumns: 'repeat(auto-fit, minmax(220px, 1fr))', gap: 12 }}>
              <Field label="Nombre del bien *">
                <input
                  className="input"
                  type="text"
                  required
                  value={f.name}
                  onChange={(e) => setF({ ...f, name: e.target.value })}
                  placeholder="Ej. Servidor Dell PowerEdge"
                />
              </Field>
              <Field label="Código o Placa">
                <input
                  className="input"
                  type="text"
                  value={f.code}
                  onChange={(e) => setF({ ...f, code: e.target.value })}
                  placeholder="Ej. ACT-001 / Placa A-12345"
                />
              </Field>
            </div>

            <div style={{ display: 'grid', gridTemplateColumns: 'repeat(auto-fit, minmax(220px, 1fr))', gap: 12 }}>
              <Field label="Categoría DGII *">
                <select
                  className="input"
                  value={f.category}
                  onChange={(e) => setF({ ...f, category: e.target.value })}
                >
                  <option value="1">Categoría 1: Edificaciones (5% anual)</option>
                  <option value="2">Categoría 2: Equipos oficina, vehículos, cómputo (25% anual)</option>
                  <option value="3">Categoría 3: Maquinarias y herramientas (15% anual)</option>
                </select>
              </Field>
              <Field label="Fecha de adquisición *">
                <input
                  className="input"
                  type="date"
                  required
                  value={f.purchase_date}
                  onChange={(e) => setF({ ...f, purchase_date: e.target.value })}
                />
              </Field>
            </div>

            <div style={{ display: 'grid', gridTemplateColumns: 'repeat(auto-fit, minmax(180px, 1fr))', gap: 12 }}>
              <Field label="Costo de compra (RD$) *">
                <input
                  className="input mono"
                  type="number"
                  step="0.01"
                  min="0.01"
                  required
                  value={f.purchase_cost}
                  onChange={(e) => setF({ ...f, purchase_cost: e.target.value })}
                  placeholder="0.00"
                />
              </Field>
              <Field label="Valor residual (RD$)">
                <input
                  className="input mono"
                  type="number"
                  step="0.01"
                  min="0"
                  value={f.residual_value}
                  onChange={(e) => setF({ ...f, residual_value: e.target.value })}
                />
              </Field>
              <Field label="Vida útil (meses)">
                <input
                  className="input mono"
                  type="number"
                  min="1"
                  max="1200"
                  value={f.useful_life_months}
                  onChange={(e) => setF({ ...f, useful_life_months: e.target.value })}
                />
              </Field>
            </div>

            <Field label="Método de depreciación">
              <select
                className="input"
                value={f.depreciation_method}
                onChange={(e) => setF({ ...f, depreciation_method: e.target.value })}
              >
                <option value="fiscal">Fiscal DGII (Porcentaje por categoría oficial)</option>
                <option value="useful_life">Línea recta por vida útil estimada</option>
              </select>
            </Field>

            <div style={{ display: 'flex', justifyContent: 'flex-end', gap: 8, marginTop: 12 }}>
              <button type="button" className="btn" onClick={() => setShowNew(false)} disabled={busy}>
                Cancelar
              </button>
              <button type="submit" className="btn primary" disabled={busy}>
                {busy ? 'Guardando…' : 'Registrar Activo'}
              </button>
            </div>
          </form>
        </Modal>
      )}

      {/* Modal Correr Depreciación */}
      {showRun && (
        <Modal title="Correr Proceso de Depreciación" onClose={() => setShowRun(false)}>
          <form onSubmit={handleRunDepreciation} style={{ display: 'flex', flexDirection: 'column', gap: 14 }}>
            <p className="muted" style={{ margin: 0, fontSize: 13.5 }}>
              El sistema calculará la cuota de depreciación correspondiente al período y generará automáticamente un asiento contable en el libro diario debitando la cuenta de gasto por depreciación y acreditando la cuenta de depreciación acumulada.
            </p>

            <Field label="Período contable a depreciar (Mes YYYY-MM o Año YYYY) *">
              <input
                className="input mono"
                type="text"
                required
                pattern="^\d{4}(-(0[1-9]|1[0-2]))?$"
                value={runPeriod}
                onChange={(e) => setRunPeriod(e.target.value)}
                placeholder="2026-10"
              />
            </Field>

            <div className="alert info" style={{ fontSize: 13 }}>
              Nota: Solo se depreciarán activos en estado <strong>Activo</strong> cuya fecha de adquisición sea menor o igual al último día del período seleccionado y cuyo período contable esté abierto.
            </div>

            <div style={{ display: 'flex', justifyContent: 'flex-end', gap: 8, marginTop: 12 }}>
              <button type="button" className="btn" onClick={() => setShowRun(false)} disabled={busy}>
                Cancelar
              </button>
              <button type="submit" className="btn primary" disabled={busy}>
                {busy ? 'Procesando…' : 'Ejecutar Depreciación'}
              </button>
            </div>
          </form>
        </Modal>
      )}
    </>
  );
}
