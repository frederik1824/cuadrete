import { useState } from 'react';
import { Link, useNavigate, useParams } from 'react-router-dom';
import { ArrowLeftRight, Banknote, CreditCard, Eye, Landmark, Pencil, Plus, Trash2, Upload, Sparkles, CheckCircle2, AlertCircle, FileSpreadsheet, UploadCloud } from 'lucide-react';
import { Bar, BarChart, CartesianGrid, Legend, ResponsiveContainer, Tooltip, XAxis, YAxis } from 'recharts';
import { api } from '../lib/api';
import { useCan } from '../lib/permissions';
import { fdate, money, num, today } from '../lib/format';
import { Combo, ErrorBox, Field, Loading, Modal, PageHeader, SearchInput, useConfirm, useFetch, useToast } from '../components/ui';
import { avatarClass, initials } from '../lib/initials.mjs';

const TYPE_LABEL: Record<string, string> = { bank: 'Banco', cash: 'Efectivo', credit_card: 'Tarjeta de crédito' };
const TypeIcon = ({ t }: { t: string }) => (t === 'cash' ? <Banknote size={20} /> : t === 'credit_card' ? <CreditCard size={20} /> : <Landmark size={20} />);

function AccountModal({ acc, onClose, onSaved }: { acc?: any; onClose: () => void; onSaved: () => void }) {
  const toast = useToast();
  const [f, setF] = useState<any>(acc || { type: 'bank', initial_balance: 0, initial_date: today() });
  const [error, setError] = useState('');
  const save = async () => {
    try {
      acc ? await api.put(`/bank-accounts/${acc.id}`, f) : await api.post('/bank-accounts', f);
      toast('Cuenta guardada'); onSaved();
    } catch (e: any) { setError(e.message); }
  };
  return (
    <Modal title={acc ? 'Editar cuenta' : 'Nueva cuenta bancaria'} onClose={onClose}
      footer={<><button className="btn" onClick={onClose}>Cancelar</button><button className="btn primary" onClick={save}>Guardar</button></>}>
      <div className="grid g2">
        <div className="span2"><ErrorBox error={error} /></div>
        <Field label="Tipo">
          <select className="input" value={f.type} onChange={(e) => setF({ ...f, type: e.target.value })}>
            {Object.entries(TYPE_LABEL).map(([k, v]) => <option key={k} value={k}>{v}</option>)}
          </select>
        </Field>
        <Field label="Nombre *"><input className="input" value={f.name || ''} onChange={(e) => setF({ ...f, name: e.target.value })} /></Field>
        {f.type !== 'cash' && <Field label="Entidad bancaria"><input className="input" value={f.bank_name || ''} onChange={(e) => setF({ ...f, bank_name: e.target.value })} placeholder="Ej. Banco Popular" /></Field>}
        {f.type !== 'cash' && <Field label="Número de cuenta"><input className="input" value={f.number || ''} onChange={(e) => setF({ ...f, number: e.target.value })} /></Field>}
        <Field label="Saldo inicial"><input className="input num" type="number" step="any" value={f.initial_balance} onChange={(e) => setF({ ...f, initial_balance: Number(e.target.value) })} /></Field>
        <Field label="Fecha del saldo inicial"><input className="input" type="date" value={f.initial_date || ''} onChange={(e) => setF({ ...f, initial_date: e.target.value })} /></Field>
        <Field label="Descripción" className="span2"><input className="input" value={f.description || ''} onChange={(e) => setF({ ...f, description: e.target.value })} /></Field>
      </div>
    </Modal>
  );
}

function MovementModal({ accounts, accountId, kind, onClose, onSaved }: { accounts: any[]; accountId?: number; kind?: string; onClose: () => void; onSaved: () => void }) {
  const toast = useToast();
  const { data: ledger } = useFetch<any[]>('/accounting/accounts');
  const [f, setF] = useState<any>({ kind: kind || 'deposit', account_id: accountId || accounts[0]?.id, date: today(), amount: '' });
  const [error, setError] = useState('');
  const save = async () => {
    try { await api.post('/bank-transactions', f); toast('Movimiento registrado'); onSaved(); } catch (e: any) { setError(e.message); }
  };
  return (
    <Modal title="Nuevo movimiento" onClose={onClose}
      footer={<><button className="btn" onClick={onClose}>Cancelar</button><button className="btn primary" onClick={save}>Guardar</button></>}>
      <div className="stack">
        <ErrorBox error={error} />
        <div className="tabs" style={{ marginBottom: 0 }}>
          {[['deposit', 'Depósito'], ['withdrawal', 'Retiro'], ['transfer', 'Transferencia']].map(([k, l]) => (
            <button key={k} className={f.kind === k ? 'active' : ''} onClick={() => setF({ ...f, kind: k })}>{l}</button>
          ))}
        </div>
        <div className="grid g2">
          <Field label={f.kind === 'transfer' ? 'Cuenta origen' : 'Cuenta'}>
            <select className="input" value={f.account_id} onChange={(e) => setF({ ...f, account_id: Number(e.target.value) })}>
              {accounts.map((a) => <option key={a.id} value={a.id}>{a.name}</option>)}
            </select>
          </Field>
          {f.kind === 'transfer' && (
            <Field label="Cuenta destino">
              <select className="input" value={f.to_account_id || ''} onChange={(e) => setF({ ...f, to_account_id: Number(e.target.value) })}>
                <option value="">Selecciona…</option>
                {accounts.filter((a) => a.id !== f.account_id).map((a) => <option key={a.id} value={a.id}>{a.name}</option>)}
              </select>
            </Field>
          )}
          <Field label="Monto"><input className="input num" type="number" min={0} step="any" value={f.amount} onChange={(e) => setF({ ...f, amount: e.target.value })} /></Field>
          <Field label="Fecha"><input className="input" type="date" value={f.date} onChange={(e) => setF({ ...f, date: e.target.value })} /></Field>
          {f.kind !== 'transfer' && (
            <Field label="Cuenta contable de contrapartida" className="span2" hint={f.kind === 'deposit' ? 'Ej. Capital social, Préstamos por pagar. Si la dejas vacía se usa "Otros ingresos".' : 'Si la dejas vacía se usa "Otros gastos".'}>
              <Combo items={(ledger || []).filter((a) => !a.is_group && a.active && !String(a.code).startsWith('1101'))} value={f.counter_account_id}
                onChange={(a) => setF({ ...f, counter_account_id: a?.id ?? null })} label={(a) => `${a.code} · ${a.name}`} placeholder="Buscar cuenta…" />
            </Field>
          )}
          <Field label="Descripción" className="span2"><input className="input" value={f.description || ''} onChange={(e) => setF({ ...f, description: e.target.value })} /></Field>
        </div>
      </div>
    </Modal>
  );
}

export function BanksList() {
  const can = useCan(); const writable = can('banks','write');
  const nav = useNavigate();
  const { data, reload } = useFetch<any[]>('/bank-accounts');
  const { data: flow } = useFetch<any[]>('/reports/bank-flow');
  const [edit, setEdit] = useState<any>(null);
  const [move, setMove] = useState<string | null>(null);
  const [q, setQ] = useState('');
  if (!data) return <Loading />;
  const cash = data.filter((a) => a.type !== 'credit_card').reduce((s, a) => s + a.balance, 0);
  const debt = -data.filter((a) => a.type === 'credit_card').reduce((s, a) => s + a.balance, 0);
  const rows = data.filter((a) => !q || a.name.toLowerCase().includes(q.toLowerCase()));
  const series = (flow || []).map((f) => ({ ...f, label: MONTHS[Number(f.month.slice(5)) - 1] }));
  return (
    <>
      <PageHeader title="Bancos" sub="Controla los movimientos de dinero con tus cuentas de banco, efectivo y tarjetas de crédito."
        actions={<>
          {writable && <button className="btn" onClick={() => setMove('transfer')}><ArrowLeftRight size={16} /> Transferir</button>}
          {writable && <button className="btn" onClick={() => setMove('deposit')}>Nuevo movimiento</button>}
          {writable && <button className="btn primary" onClick={() => setEdit({})}><Plus size={16} /> Agregar banco</button>}
        </>} />
      <div className="grid g21" style={{ marginBottom: 16 }}>
        <div className="card">
          <div className="card-head"><h3 style={{ margin: 0, fontSize: 14.5, fontWeight: 700 }}>Flujo de Ingresos y Egresos</h3><span className="muted small">Últimos 6 meses</span></div>
          <div style={{ height: 250, padding: '16px 12px 8px 0' }}>
            <ResponsiveContainer>
              <BarChart data={series} barGap={4}>
                <CartesianGrid vertical={false} stroke="#eef0f4" />
                <XAxis dataKey="label" tickLine={false} axisLine={false} fontSize={12} stroke="#64748b" />
                <YAxis tickLine={false} axisLine={false} fontSize={12} stroke="#64748b" width={70} tickFormatter={(v) => (v >= 1000 ? num(v / 1000, 0) + 'k' : num(v, 0))} />
                <Tooltip formatter={(v: number) => money(v)} cursor={{ fill: '#f8fafc' }} />
                <Legend iconType="circle" wrapperStyle={{ fontSize: 12 }} />
                <Bar dataKey="inflow" name="Ingresos" fill="var(--bank-inflow)" radius={[6, 6, 0, 0]} />
                <Bar dataKey="outflow" name="Egresos" fill="var(--bank-outflow)" radius={[6, 6, 0, 0]} />
              </BarChart>
            </ResponsiveContainer>
          </div>
        </div>
        <div className="card" style={{ display: 'flex', flexDirection: 'column', justifyContent: 'space-between' }}>
          <div className="card-head"><h3 style={{ margin: 0, fontSize: 14.5, fontWeight: 700 }}>Resumen de Tesorería</h3></div>
          <div className="card-pad" style={{ borderBottom: '1px solid var(--line)', borderLeft: '3.5px solid #10B981' }}>
            <div className="small muted" style={{ fontWeight: 600 }}>Disponible en bancos y caja</div>
            <div style={{ fontSize: 22, color: '#047857', marginTop: 4 }} className="mono font-semibold">{money(cash)}</div>
          </div>
          <div className="card-pad" style={{ borderBottom: '1px solid var(--line)', borderLeft: '3.5px solid #DC2626' }}>
            <div className="small muted" style={{ fontWeight: 600 }}>Compromisos en tarjetas de crédito</div>
            <div style={{ fontSize: 22, color: '#DC2626', marginTop: 4 }} className="mono font-semibold">{money(debt)}</div>
          </div>
          <div className="card-pad" style={{ borderLeft: '3.5px solid var(--c-brand-500, var(--identity-teal))' }}>
            <div className="small muted" style={{ fontWeight: 600 }}>Liquidez neta</div>
            <div style={{ fontSize: 22, color: 'var(--brand)', marginTop: 4 }} className="mono font-semibold">{money(cash - debt)}</div>
          </div>
        </div>
      </div>
      <div className="card">
        <div className="card-head"><SearchInput value={q} onChange={setQ} placeholder="Buscar por entidad o nombre…" /></div>
        <div className="table-wrap">
          <table className="table">
            <thead><tr><th>Cuenta / Entidad</th><th>Tipo de Cuenta</th><th>Número de Cuenta</th><th className="num">Saldo Actual</th><th>Conciliación</th><th /></tr></thead>
            <tbody>
              {rows.map((a) => (
                <tr key={a.id} style={{ opacity: a.active ? 1 : 0.55 }}>
                  <td>
                    <div className="row" style={{ gap: 12 }}>
                      <div style={{
                        width: 36, height: 36, borderRadius: 9, display: 'grid', placeItems: 'center', flexShrink: 0,
                        background: a.type === 'cash' ? '#ECFDF5' : a.type === 'credit_card' ? '#FEF2F2' : '#F0F9FF',
                        color: a.type === 'cash' ? '#047857' : a.type === 'credit_card' ? '#DC2626' : '#0369A1',
                        border: `1px solid ${a.type === 'cash' ? '#A7F3D0' : a.type === 'credit_card' ? '#FECACA' : '#BAE6FD'}`,
                      }}>
                        <TypeIcon t={a.type} />
                      </div>
                      <span className={avatarClass(a.name)} aria-hidden="true">{initials(a.name)}</span>
                      <div>
                        <div style={{ fontWeight: 650, color: 'var(--ink)' }}>{a.name}</div>
                        {a.bank_name && a.bank_name !== TYPE_LABEL[a.type] ? <div className="muted small">{a.bank_name}</div> : null}
                      </div>
                    </div>
                  </td>
                  <td><span className="badge-tag" style={{ fontSize: 11 }}>{TYPE_LABEL[a.type]}</span></td>
                  <td>{a.number ? <span className="mono badge-tag" style={{ fontSize: 11.5 }}>{a.number}</span> : <span className="muted">—</span>}</td>
                  <td className="num">
                    <span className="mono font-semibold" style={{ color: a.balance < 0 ? '#DC2626' : '#047857', fontSize: 13.5 }}>
                      {money(a.balance)}
                    </span>
                  </td>
                  <td><button className="btn sm" onClick={() => nav(`/bancos/${a.id}`)}>Conciliar</button></td>
                  <td className="right nowrap">
                    <button className="btn ghost icon sm" aria-label="Ver" onClick={() => nav(`/bancos/${a.id}`)}><Eye size={16} /></button>
                    {writable && <button className="btn ghost icon sm" aria-label="Editar" onClick={() => setEdit(a)}><Pencil size={15} /></button>}
                  </td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      </div>
      {edit && <AccountModal acc={edit.id ? edit : undefined} onClose={() => setEdit(null)} onSaved={() => { setEdit(null); reload(); }} />}
      {move && <MovementModal accounts={data} kind={move} onClose={() => setMove(null)} onSaved={() => { setMove(null); reload(); }} />}
    </>
  );
}

const MONTHS = ['Ene', 'Feb', 'Mar', 'Abr', 'May', 'Jun', 'Jul', 'Ago', 'Sep', 'Oct', 'Nov', 'Dic'];

const REF_LINK: Record<string, string> = { payment_in: '/ingresos/pagos', payment_out: '/gastos/pagos' };

export function BankDetail() {
  const can = useCan(); const writable = can('banks','write');
  const { id } = useParams();
  const toast = useToast();
  const { confirm, dialog } = useConfirm();
  const { data, reload, error } = useFetch<any>(`/bank-accounts/${id}/transactions`);
  const { data: accounts } = useFetch<any[]>('/bank-accounts');
  const [move, setMove] = useState(false);
  const [statementOpen, setStatementOpen] = useState(false);
  const [statementText, setStatementText] = useState('');
  const [statementRows, setStatementRows] = useState<any[] | null>(null);
  const [statementError, setStatementError] = useState('');
  const [statementBusy, setStatementBusy] = useState(false);
  if (error) return <ErrorBox error={error} />;
  if (!data) return <Loading />;
  const { account: a, transactions } = data;
  const toggle = async (t: any) => { await api.post(`/bank-transactions/${t.id}/reconcile`); reload(); };
  const importStatement = async (csv = statementText) => {
    setStatementError(''); setStatementBusy(true);
    try {
      const result = await api.post(`/bank-accounts/${id}/statement`, { csv });
      setStatementRows(result.lines.map((line: any) => ({ ...line, selected_id: line.matched_id || '' })));
    } catch (e: any) { setStatementError(e.message); }
    finally { setStatementBusy(false); }
  };
  const autoMatchExact = () => {
    if (!statementRows || !transactions) return;
    const unreconciled = transactions.filter((t: any) => !t.reconciled);
    const usedIds = new Set<number>((statementRows || []).map(r => Number(r.selected_id)).filter(x => x > 0));
    setStatementRows(prev => (prev || []).map(line => {
      if (line.selected_id) return line;
      const candidate = unreconciled.find((t: any) => !usedIds.has(t.id) && Math.abs(t.amount - line.amount) < 0.01);
      if (candidate) {
        usedIds.add(candidate.id);
        return { ...line, selected_id: candidate.id, matched_id: candidate.id };
      }
      return line;
    }));
  };
  const reconcileSelected = async () => {
    const ids = [...new Set((statementRows || []).map((x) => Number(x.selected_id)).filter((x) => x > 0))];
    if (!ids.length) return setStatementError('Selecciona al menos un movimiento del sistema.');
    setStatementBusy(true); setStatementError('');
    try {
      await api.post(`/bank-accounts/${id}/reconcile-batch`, { transaction_ids: ids });
      setStatementRows(null); setStatementText(''); setStatementOpen(false); reload(); toast(`${ids.length} movimiento(s) conciliado(s)`);
    } catch (e: any) { setStatementError(e.message); }
    finally { setStatementBusy(false); }
  };
  const del = async (t: any) => {
    if (!(await confirm('¿Eliminar este movimiento?'))) return;
    try { await api.del(`/bank-transactions/${t.id}`); toast('Movimiento eliminado'); reload(); } catch (e: any) { toast(e.message, 'error'); }
  };
  const inflow = transactions.filter((t: any) => t.amount > 0).reduce((s: number, t: any) => s + t.amount, 0);
  const outflow = transactions.filter((t: any) => t.amount < 0).reduce((s: number, t: any) => s - t.amount, 0);
  return (
    <>
      <PageHeader title={a.name} sub={<><Link to="/bancos">Bancos</Link> · {TYPE_LABEL[a.type]}{a.number ? ` · ${a.number}` : ''}</>}
        actions={<div className="row wrap">{writable && <><button className="btn" onClick={() => { setStatementOpen(true); setStatementRows(null); setStatementError(''); }}><Upload size={16} /> Importar extracto bancario (CSV)</button><button className="btn primary" onClick={() => setMove(true)}><Plus size={16} /> Nuevo movimiento</button></>}</div>} />
      
      <div className="doc-kpis-bar" style={{ marginBottom: 20 }}>
        <div className="card doc-kpi-card" style={{ borderLeftColor: '#64748B' }}>
          <div className="doc-kpi-label">Saldo Inicial</div>
          <div className="doc-kpi-value mono">{money(a.initial_balance)}</div>
          <div className="doc-kpi-sub muted">Apertura de la cuenta</div>
        </div>
        <div className="card doc-kpi-card" style={{ borderLeftColor: '#10B981' }}>
          <div className="doc-kpi-label">Entradas (Depósitos / Cobros)</div>
          <div className="doc-kpi-value mono" style={{ color: '#047857' }}>{money(inflow)}</div>
          <div className="doc-kpi-sub muted">Movimientos a favor</div>
        </div>
        <div className="card doc-kpi-card" style={{ borderLeftColor: '#DC2626' }}>
          <div className="doc-kpi-label">Salidas (Retiros / Egresos)</div>
          <div className="doc-kpi-value mono" style={{ color: '#DC2626' }}>{money(outflow)}</div>
          <div className="doc-kpi-sub muted">Desembolsos y pagos</div>
        </div>
        <div className="card doc-kpi-card" style={{ borderLeftColor: 'var(--c-brand-500, var(--identity-teal))' }}>
          <div className="doc-kpi-label">Saldo Disponible</div>
          <div className="doc-kpi-value mono font-semibold" style={{ color: a.balance < 0 ? '#DC2626' : '#047857' }}>{money(a.balance)}</div>
          <div className="doc-kpi-sub muted">Balance conciliado en libros</div>
        </div>
      </div>

      <div className="card">
        {!transactions.length ? <div className="empty">Esta cuenta aún no tiene movimientos registrados.</div> : (
          <div className="table-wrap">
            <table className="table">
              <thead><tr><th>Fecha</th><th>Descripción / Comprobante</th><th className="num">Entrada</th><th className="num">Salida</th><th className="num">Saldo Resultante</th><th className="center">Conciliado</th><th /></tr></thead>
              <tbody>
                {transactions.map((t: any) => (
                  <tr key={t.id}>
                    <td className="nowrap mono">{fdate(t.date)}</td>
                    <td>{REF_LINK[t.ref_type] ? <Link to={`${REF_LINK[t.ref_type]}/${t.ref_id}`} style={{ fontWeight: 600 }}>{t.description}</Link> : <span style={{ fontWeight: 550 }}>{t.description}</span>}</td>
                    <td className="num"><span className="mono font-semibold" style={{ color: '#047857' }}>{t.amount > 0 ? money(t.amount) : ''}</span></td>
                    <td className="num"><span className="mono font-semibold" style={{ color: '#DC2626' }}>{t.amount < 0 ? money(-t.amount) : ''}</span></td>
                    <td className="num"><span className="mono font-semibold">{money(t.balance)}</span></td>
                    <td className="center"><input type="checkbox" checked={!!t.reconciled} onChange={() => toggle(t)} disabled={!writable} aria-label="Conciliado" style={{ accentColor: 'var(--brand)' }} /></td>
                    <td>{writable && (t.ref_type === 'manual' || t.ref_type === 'transfer') && <button className="btn ghost icon sm" aria-label="Eliminar" onClick={() => del(t)}><Trash2 size={15} /></button>}</td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        )}
      </div>
      {move && accounts && <MovementModal accounts={accounts} accountId={a.id} onClose={() => setMove(false)} onSaved={() => { setMove(false); reload(); }} />}
      {statementOpen && <Modal title="Asistente de Conciliación Bancaria" size="xl" onClose={() => setStatementOpen(false)}
        footer={statementRows ? (
          <>
            <button className="btn" onClick={() => setStatementRows(null)}>← Cambiar archivo / texto</button>
            <button className="btn primary" disabled={statementBusy || !(statementRows || []).some(x => !!x.selected_id)} onClick={reconcileSelected}>
              <CheckCircle2 size={16} /> Confirmar Conciliación ({[...new Set((statementRows || []).map(x => Number(x.selected_id)).filter(x => x > 0))].length})
            </button>
          </>
        ) : (
          <>
            <button className="btn" onClick={() => setStatementOpen(false)}>Cancelar</button>
            <button className="btn primary" disabled={statementBusy || !statementText.trim()} onClick={() => importStatement()}>
              <Sparkles size={16} /> Procesar y Cruzar Movimientos
            </button>
          </>
        )}>
        <div className="stack" style={{ gap: 20 }}>
          {statementError && (
            <div className="alert error" style={{ display: 'flex', alignItems: 'center', gap: 10 }}>
              <AlertCircle size={18} />
              <span>{statementError}</span>
            </div>
          )}

          {!statementRows ? (
            <>
              <div style={{ background: 'var(--surface-2)', border: '1px solid var(--line)', borderRadius: 'var(--radius-md)', padding: '14px 18px', fontSize: 13, color: 'var(--slate-600)', lineHeight: 1.5 }}>
                <strong style={{ color: 'var(--slate-900)' }}>Formatos soportados:</strong> Archivo <span className="mono font-semibold">.CSV</span> con columnas de <strong>Fecha</strong> (ej: <code>AAAA-MM-DD</code> o <code>DD/MM/AAAA</code>), <strong>Descripción/Referencia</strong> y <strong>Monto</strong> (números positivos para depósitos/cobros y negativos para cargos/retiros). Se detectan automáticamente delimitadores por coma, punto y coma o tabulador.
              </div>

              <div className="recon-dropzone">
                <UploadCloud size={40} style={{ color: 'var(--brand)', margin: '0 auto 12px' }} />
                <div style={{ fontWeight: 600, fontSize: 15, color: 'var(--slate-800)', marginBottom: 4 }}>
                  Arrastra tu archivo CSV aquí o haz clic para seleccionarlo
                </div>
                <div className="muted small" style={{ marginBottom: 16 }}>
                  Exportado directamente desde la banca en línea de tu entidad bancaria (Banreservas, Banco Popular, BHD, etc.)
                </div>
                <input
                  type="file"
                  accept=".csv,text/csv,text/plain"
                  onChange={async (e) => {
                    const file = e.target.files?.[0];
                    if (!file) return;
                    const content = await file.text();
                    setStatementText(content);
                    await importStatement(content);
                  }}
                />
              </div>

              <div style={{ display: 'flex', flexDirection: 'column', gap: 8 }}>
                <label className="label" style={{ fontWeight: 600, fontSize: 13 }}>Presets de Bancos Dominicanos:</label>
                <div className="grid g3" style={{ gap: 10 }}>
                  <button
                    type="button"
                    className="card btn ghost"
                    style={{ padding: '10px 12px', textAlign: 'left', display: 'flex', flexDirection: 'column', alignItems: 'flex-start', gap: 4, height: 'auto', border: '1px solid var(--line)' }}
                    onClick={() => {
                      const sample = 'Fecha,Referencia/Descripción,Monto\n2026-10-14,DEP ELECTRONICO POPULAR,48500.00\n2026-10-15,PAGO SERVICIO ELECTRICIDAD,-4200.00\n2026-10-16,COMISION CHEQUE DEVUELTO,-350.00\n2026-10-18,TRANSF INTERBANCARIA RECIBIDA,18200.00';
                      setStatementText(sample);
                    }}
                  >
                    <span style={{ fontWeight: 600, fontSize: 13, color: 'var(--brand)' }}>Banco Popular</span>
                    <span className="muted small" style={{ fontSize: 11 }}>Cargar extracto de prueba</span>
                  </button>
                  <button
                    type="button"
                    className="card btn ghost"
                    style={{ padding: '10px 12px', textAlign: 'left', display: 'flex', flexDirection: 'column', alignItems: 'flex-start', gap: 4, height: 'auto', border: '1px solid var(--line)' }}
                    onClick={() => {
                      const sample = 'Fecha,Referencia/Descripción,Monto\n2026-10-12,TRANSFERENCIA ACH BANRESERVAS,32000.00\n2026-10-14,CARGO POR MANEJO DE CUENTA,-150.00\n2026-10-15,PAGO IMPUESTOS DGII,-15600.00\n2026-10-17,DEPOSITO EN EFECTIVO SUCURSAL,65000.00';
                      setStatementText(sample);
                    }}
                  >
                    <span style={{ fontWeight: 600, fontSize: 13, color: '#15803D' }}>Banreservas</span>
                    <span className="muted small" style={{ fontSize: 11 }}>Cargar extracto de prueba</span>
                  </button>
                  <button
                    type="button"
                    className="card btn ghost"
                    style={{ padding: '10px 12px', textAlign: 'left', display: 'flex', flexDirection: 'column', alignItems: 'flex-start', gap: 4, height: 'auto', border: '1px solid var(--line)' }}
                    onClick={() => {
                      const sample = 'Fecha,Referencia/Descripción,Monto\n2026-10-11,COBRO POS TARJETA BHD,27450.00\n2026-10-13,TRANSFERENCIA A TERCEROS BHD,-8900.00\n2026-10-14,PAGO NOMINA EMPRESARIAL,-52000.00\n2026-10-16,ABONO A PRESTAMO COMERCIAL,-18500.00';
                      setStatementText(sample);
                    }}
                  >
                    <span style={{ fontWeight: 600, fontSize: 13, color: '#D97706' }}>Banco BHD</span>
                    <span className="muted small" style={{ fontSize: 11 }}>Cargar extracto de prueba</span>
                  </button>
                </div>
              </div>

              <div className="field">
                <div className="row justify-between" style={{ marginBottom: 6 }}>
                  <label className="label" style={{ fontWeight: 600, fontSize: 13 }}>O pega el texto del extracto bancario:</label>
                  <button
                    type="button"
                    className="btn ghost sm"
                    style={{ fontSize: 12, padding: '2px 8px' }}
                    onClick={() => {
                      const sample = 'Fecha,Referencia/Descripción,Monto\n2026-10-10,DEP TRANSFERENCIA BANCO,25000.00\n2026-10-12,COMISION MANTENIMIENTO,-150.00\n2026-10-14,PAGO NOMINA ELECTRÓNICA,-45000.00';
                      setStatementText(sample);
                    }}>
                    Cargar plantilla de ejemplo
                  </button>
                </div>
                <textarea
                  className="input mono"
                  rows={6}
                  style={{ fontSize: 12, lineHeight: 1.6 }}
                  value={statementText}
                  onChange={(e) => setStatementText(e.target.value)}
                  placeholder={'Fecha,Referencia/Descripción,Monto\n2026-10-14,Depósito de cliente,15000.00\n2026-10-14,Comisión de cuenta,-150.00'}
                />
              </div>
            </>
          ) : (
            <>
              {/* Resumen ejecutivo de cruce */}
              <div className="recon-metrics">
                <div className="recon-metric-card">
                  <span className="muted small">Líneas en extracto</span>
                  <span className="font-semibold mono" style={{ fontSize: 18, color: 'var(--slate-800)' }}>
                    {statementRows.length}
                  </span>
                </div>
                <div className="recon-metric-card matched">
                  <span className="small" style={{ color: '#15803D', fontWeight: 600 }}>Coincidencias automáticas</span>
                  <span className="font-semibold mono" style={{ fontSize: 18, color: '#15803D' }}>
                    {statementRows.filter(r => !!r.matched_id).length}
                  </span>
                </div>
                <div className="recon-metric-card unmatched">
                  <span className="small" style={{ color: '#B45309', fontWeight: 600 }}>Pendientes de asignación</span>
                  <span className="font-semibold mono" style={{ fontSize: 18, color: '#B45309' }}>
                    {statementRows.filter(r => !r.selected_id).length}
                  </span>
                </div>
                <div className="recon-metric-card">
                  <span className="muted small">Monto neto a conciliar</span>
                  <span className="font-semibold mono" style={{ fontSize: 18, color: 'var(--slate-800)' }}>
                    {money(statementRows.filter(r => !!r.selected_id).reduce((s, r) => s + (r.amount || 0), 0))}
                  </span>
                </div>
              </div>

              <div className="row wrap justify-between" style={{ alignItems: 'center', marginBottom: -4 }}>
                <div style={{ fontSize: 13, color: 'var(--slate-600)' }}>
                  Verifica las asociaciones sugeridas en base al monto y fecha (±3 días). Puedes reasignar o desmarcar cualquier registro antes de confirmar.
                </div>
                <button
                  type="button"
                  className="btn sm"
                  style={{ gap: 6, fontWeight: 600 }}
                  onClick={autoMatchExact}
                  title="Auto-conciliar automáticamente movimientos con montos idénticos"
                >
                  <Sparkles size={14} /> Auto-vincular coincidencias exactas
                </button>
              </div>

              <div className="table-wrap" style={{ maxHeight: 420, overflowY: 'auto', border: '1px solid var(--line)', borderRadius: 'var(--radius-md)' }}>
                <table className="table">
                  <thead style={{ position: 'sticky', top: 0, background: 'var(--card)', zIndex: 2 }}>
                    <tr>
                      <th style={{ width: 100 }}>Fecha</th>
                      <th>Detalle en Extracto Bancario</th>
                      <th className="num" style={{ width: 130 }}>Monto</th>
                      <th style={{ width: 140 }}>Estado</th>
                      <th style={{ minWidth: 280 }}>Movimiento en Rubi</th>
                      <th className="center" style={{ width: 80 }}>Conciliar</th>
                    </tr>
                  </thead>
                  <tbody>
                    {statementRows.map((line, index) => {
                      const isMatched = !!line.matched_id;
                      const hasSelected = !!line.selected_id;
                      const selectedTx = transactions.find((t: any) => t.id === Number(line.selected_id));

                      return (
                        <tr key={`${line.date}-${index}`} style={{ background: hasSelected ? (isMatched ? '#F0FDF4' : '#F8FAFC') : undefined }}>
                          <td className="mono nowrap font-semibold" style={{ fontSize: 12 }}>
                            {fdate(line.date)}
                          </td>
                          <td>
                            <div style={{ fontWeight: 550, color: 'var(--slate-900)' }}>{line.description || '—'}</div>
                            <div className="muted small">Línea {index + 1} del extracto</div>
                          </td>
                          <td className="num mono font-semibold">
                            <span style={{ color: line.amount >= 0 ? '#047857' : '#DC2626' }}>
                              {line.amount >= 0 ? `+${money(line.amount)}` : money(line.amount)}
                            </span>
                          </td>
                          <td>
                            {isMatched ? (
                              <span className="recon-badge-matched">
                                <Sparkles size={12} /> Auto-cruce
                              </span>
                            ) : (
                              <span className="recon-badge-unmatched">
                                Manual
                              </span>
                            )}
                          </td>
                          <td>
                            <select
                              className="input"
                              style={{ fontSize: 12, padding: '6px 10px', width: '100%' }}
                              value={line.selected_id || ''}
                              onChange={(e) => {
                                const val = e.target.value ? Number(e.target.value) : '';
                                setStatementRows((rows) =>
                                  rows?.map((r, i) => i === index ? { ...r, selected_id: val } : r) || null
                                );
                              }}
                            >
                              <option value="">(Sin coincidencia en libros)</option>
                              {transactions
                                .filter((t: any) => !t.reconciled || t.id === Number(line.selected_id))
                                .map((t: any) => (
                                  <option key={t.id} value={t.id}>
                                    {fdate(t.date)} · {money(t.amount)} · {t.description.slice(0, 40)}
                                  </option>
                                ))}
                            </select>
                            {selectedTx && (
                              <div className="muted small" style={{ marginTop: 4, display: 'flex', alignItems: 'center', gap: 6 }}>
                                <CheckCircle2 size={12} style={{ color: '#16A34A' }} />
                                <span>Ref: {selectedTx.ref_type || 'manual'} · Saldo en libro: {money(selectedTx.amount)}</span>
                              </div>
                            )}
                          </td>
                          <td className="center">
                            <input
                              type="checkbox"
                              style={{ width: 18, height: 18, accentColor: 'var(--brand)', cursor: 'pointer' }}
                              checked={!!line.selected_id}
                              disabled={!line.selected_id && !line.matched_id}
                              onChange={(e) => {
                                setStatementRows((rows) =>
                                  rows?.map((r, i) =>
                                    i === index ? { ...r, selected_id: e.target.checked ? r.matched_id || '' : '' } : r
                                  ) || null
                                );
                              }}
                              aria-label="Seleccionar para conciliar"
                            />
                          </td>
                        </tr>
                      );
                    })}
                  </tbody>
                </table>
              </div>
            </>
          )}
        </div>
      </Modal>}
      {dialog}
    </>
  );
}
