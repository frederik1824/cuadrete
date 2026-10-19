import { useEffect, useState } from 'react';
import { useSearchParams } from 'react-router-dom';
import { HandCoins, Plus, Undo2 } from 'lucide-react';
import { api } from '../lib/api';
import { useCan } from '../lib/permissions';
import { fdate, money, PAYMENT_METHODS, round2, today } from '../lib/format';
import { Combo, Empty, ErrorBox, Field, Loading, Modal, PageHeader, useConfirm, useFetch, useToast } from '../components/ui';
import { AnimatedMoney } from '../components/AnimatedMoney';

type Dir = 'in' | 'out';
const WORDS = {
  in: { title: 'Anticipos de clientes', contact: 'Cliente', contacts: 'client', one: 'anticipo de cliente', docs: 'facturas o notas de débito' },
  out: { title: 'Anticipos a proveedores', contact: 'Proveedor', contacts: 'provider', one: 'anticipo a proveedor', docs: 'facturas de proveedor' },
};

/** Documentos abiertos del contacto a los que se puede aplicar un anticipo. */
function useOpenDocs(dir: Dir, contactId: number | null) {
  const base = contactId ? `?contact_id=${contactId}&status=open` : null;
  const a = useFetch<any[]>(base && (dir === 'in' ? `/sales/invoice${base}` : `/purchases/bill${base}`));
  const b = useFetch<any[]>(base && dir === 'in' ? `/sales/sales_debit_note${base}` : null);
  if (!a.data || (dir === 'in' && !b.data)) return null;
  return [...a.data, ...(b.data || [])];
}

export function AdvancesList({ direction }: { direction: Dir }) {
  const can = useCan(); const writable = can(direction === 'in' ? 'sales' : 'purchases','write');
  const w = WORDS[direction];
  const [sp, setSp] = useSearchParams();
  const [open, setOpen] = useState(true);
  const { data, error, reload } = useFetch<any[]>(`/advances/${direction}${open ? '?open=1' : ''}`);
  const [creating, setCreating] = useState(sp.get('nuevo') === '1');
  const [view, setView] = useState<number | null>(null);
  const close = () => { setCreating(false); if (sp.get('nuevo')) setSp({}, { replace: true }); };

  const totalAmount = (data || []).reduce((s, a) => s + (Number(a.amount) || 0), 0);
  const totalApplied = (data || []).reduce((s, a) => s + (Number(a.applied) || 0), 0);
  const totalAvailable = (data || []).reduce((s, a) => s + (Number(a.available) || 0), 0);

  return (
    <>
      <PageHeader title={w.title}
        sub={direction === 'in' ? 'Pagos recibidos antes de facturar; aplícalos luego a sus facturas' : 'Pagos hechos a proveedores antes de recibir su factura'}
        actions={writable ? <button className="btn primary" onClick={() => setCreating(true)}><Plus size={16} /> Nuevo anticipo</button> : undefined} />
      <ErrorBox error={error} />

      <div className="doc-kpis-bar payments-kpis">
        <div className="card doc-kpi-card payment-kpi-neutral">
          <div className="doc-kpi-label">Total en Anticipos</div>
          <div className="doc-kpi-value mono"><AnimatedMoney value={totalAmount} /></div>
          <div className="doc-kpi-sub muted">{data?.length || 0} comprobantes registrados</div>
        </div>
        <div className="card doc-kpi-card payment-kpi-in">
          <div className="doc-kpi-label">Saldo Aplicado</div>
          <div className="doc-kpi-value mono payment-kpi-in-value"><AnimatedMoney value={totalApplied} /></div>
          <div className="doc-kpi-sub muted">Liquidado contra facturas</div>
        </div>
        <div className="card doc-kpi-card payment-kpi-out">
          <div className="doc-kpi-label">Saldo Disponible</div>
          <div className="doc-kpi-value mono" style={{ color: 'var(--brand)' }}><AnimatedMoney value={totalAvailable} /></div>
          <div className="doc-kpi-sub muted">Disponible para futuras aplicaciones</div>
        </div>
      </div>

      <div className="card">
        <div className="card-head">
          <div className="seg">
            <button className={open ? 'active' : ''} onClick={() => setOpen(true)}>Con saldo disponible</button>
            <button className={!open ? 'active' : ''} onClick={() => setOpen(false)}>Todos</button>
          </div>
        </div>
        {!data ? <Loading /> : !data.length ? (
          <Empty icon={<HandCoins size={44} />} title="No hay anticipos" text={`Registra un ${w.one} para aplicarlo después.`} />
        ) : (
          <div className="table-wrap"><table className="table">
            <thead><tr><th>Número</th><th>{w.contact}</th><th>Fecha</th><th>Cuenta</th><th className="num">Monto</th><th className="num">Aplicado</th><th className="num">Disponible</th></tr></thead>
            <tbody>
              {data.map((a) => (
                <tr key={a.id} className="click" onClick={() => setView(a.id)}>
                  <td style={{ fontWeight: 600 }}>{a.number}</td><td>{a.contact_name}</td><td>{fdate(a.date)}</td><td>{a.account_name}</td>
                  <td className="num mono font-semibold"><AnimatedMoney value={a.amount} /></td>
                  <td className="num mono"><AnimatedMoney value={a.applied} /></td>
                  <td className="num mono" style={{ fontWeight: 700, color: a.available > 0 ? 'var(--accent-600)' : undefined }}><AnimatedMoney value={a.available} /></td>
                </tr>
              ))}
            </tbody>
          </table></div>
        )}
      </div>
      {creating && <NewAdvanceModal direction={direction} onClose={close} onSaved={(id) => { close(); reload(); setView(id); }} />}
      {view && <AdvanceModal direction={direction} id={view} onClose={() => { setView(null); reload(); }} />}
    </>
  );
}

function NewAdvanceModal({ direction, onClose, onSaved }: { direction: Dir; onClose: () => void; onSaved: (id: number) => void }) {
  const w = WORDS[direction];
  const toast = useToast();
  const { data: contacts } = useFetch<any[]>(`/contacts?type=${w.contacts}`);
  const { data: accounts } = useFetch<any[]>('/bank-accounts');
  const [f, setF] = useState<any>({ contact_id: null, account_id: 0, date: today(), method: 'transfer', amount: '', notes: '' });
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState('');
  useEffect(() => { if (accounts?.length && !f.account_id) setF((p: any) => ({ ...p, account_id: accounts[0].id })); }, [accounts]); // eslint-disable-line react-hooks/exhaustive-deps
  const save = async () => {
    setBusy(true); setError('');
    try {
      const p = await api.post(`/payments/${direction}`, { ...f, advance: true, amount: round2(Number(f.amount)) });
      toast(`Anticipo ${p.number} registrado`);
      onSaved(p.id);
    } catch (e: any) { setError(e.message); } finally { setBusy(false); }
  };
  return (
    <Modal title={`Nuevo ${w.one}`} onClose={onClose}
      footer={<>
        <button className="btn" onClick={onClose}>Cancelar</button>
        <button className="btn primary" disabled={busy || !f.contact_id || !(Number(f.amount) > 0)} onClick={save}>Guardar</button>
      </>}>
      <div className="stack">
        <ErrorBox error={error} />
        <Field label={w.contact}>
          {contacts ? <Combo items={contacts} value={f.contact_id} onChange={(c) => setF({ ...f, contact_id: c?.id ?? null })}
            label={(c: any) => c.name} meta={(c: any) => c.identification || ''} placeholder="Buscar…" /> : <input className="input" disabled />}
        </Field>
        <div className="grid g2">
          <Field label="Monto"><input className="input" type="number" min="0" step="0.01" value={f.amount} onChange={(e) => setF({ ...f, amount: e.target.value })} /></Field>
          <Field label="Fecha"><input className="input" type="date" value={f.date} onChange={(e) => setF({ ...f, date: e.target.value })} /></Field>
          <Field label="Cuenta bancaria o caja">
            <select className="input" value={f.account_id} onChange={(e) => setF({ ...f, account_id: Number(e.target.value) })}>
              {(accounts || []).map((a) => <option key={a.id} value={a.id}>{a.name}</option>)}
            </select>
          </Field>
          <Field label="Método">
            <select className="input" value={f.method} onChange={(e) => setF({ ...f, method: e.target.value })}>
              {Object.entries(PAYMENT_METHODS).map(([k, v]) => <option key={k} value={k}>{v}</option>)}
            </select>
          </Field>
        </div>
        <Field label="Notas"><input className="input" value={f.notes} onChange={(e) => setF({ ...f, notes: e.target.value })} /></Field>
      </div>
    </Modal>
  );
}

/** Detalle del anticipo: aplicaciones, aplicar a documentos y deshacer. */
function AdvanceModal({ direction, id, onClose }: { direction: Dir; id: number; onClose: () => void }) {
  const can = useCan(); const writable = can(direction === 'in' ? 'sales' : 'purchases','write');
  const w = WORDS[direction];
  const toast = useToast();
  const { confirm, dialog } = useConfirm();
  const { data: p, error, reload } = useFetch<any>(`/payments/${direction}/${id}`);
  const docs = useOpenDocs(direction, p?.contact_id ?? null);
  const [amounts, setAmounts] = useState<Record<number, string>>({});
  const [busy, setBusy] = useState(false);
  const total = round2(Object.values(amounts).reduce((s, v) => s + (Number(v) || 0), 0));

  const apply = async () => {
    const allocations = Object.entries(amounts).filter(([, v]) => Number(v) > 0).map(([doc_id, v]) => ({ doc_id: Number(doc_id), amount: round2(Number(v)) }));
    setBusy(true);
    try {
      await api.post(`/advances/${direction}/${id}/apply`, { allocations });
      toast('Anticipo aplicado'); setAmounts({}); reload();
    } catch (e: any) { toast(e.message, 'error'); } finally { setBusy(false); }
  };
  const undo = async (a: any) => {
    if (!(await confirm(`¿Deshacer la aplicación de ${money(a.amount)} a ${a.sales_number || a.purchase_number}?`))) return;
    try { await api.del(`/advances/applications/${a.id}`); toast('Aplicación deshecha'); reload(); } catch (e: any) { toast(e.message, 'error'); }
  };
  const fill = (d: any) => {
    const others = Object.entries(amounts).filter(([k]) => Number(k) !== d.id).reduce((s, [, v]) => s + (Number(v) || 0), 0);
    setAmounts({ ...amounts, [d.id]: String(Math.max(0, Math.min(d.balance, round2((p?.available || 0) - others)))) });
  };

  return (
    <Modal title={`Anticipo ${p?.number || ''}`} size="lg" onClose={onClose}
      footer={writable && p?.available > 0 && docs?.length ? <>
        <div className="grow mono" style={{ fontWeight: 700, fontSize: 16 }}>A aplicar: <AnimatedMoney value={total} /></div>
        <button className="btn" onClick={onClose}>Cerrar</button>
        <button className="btn primary" disabled={busy || !total || total > p.available + 0.005} onClick={apply}>Aplicar</button>
      </> : undefined}>
      <ErrorBox error={error} />
      {!p ? <Loading /> : (
        <div className="stack">
          <div className="grid g3">
            <div className="card kpi"><div className="label">Monto</div><div className="value mono"><AnimatedMoney value={p.amount} /></div></div>
            <div className="card kpi"><div className="label">Aplicado</div><div className="value mono"><AnimatedMoney value={p.applied} /></div></div>
            <div className="card kpi"><div className="label">Disponible</div><div className="value mono" style={{ color: 'var(--accent-600)' }}><AnimatedMoney value={p.available} /></div></div>
          </div>
          <div className="muted small">{w.contact}: <b>{p.contact_name}</b> · {fdate(p.date)} · {PAYMENT_METHODS[p.method]} · {p.account_name}{p.status === 'void' ? ' · ANULADO' : ''}</div>

          {!!p.applications?.length && (
            <>
              <div className="section-title">Aplicaciones</div>
              <table className="table">
                <thead><tr><th>Documento</th><th>Fecha</th><th className="num">Monto</th><th /></tr></thead>
                <tbody>
                  {p.applications.map((a: any) => (
                    <tr key={a.id}>
                      <td>{a.sales_number || a.purchase_number}</td><td>{fdate(a.date)}</td><td className="num mono font-semibold"><AnimatedMoney value={a.amount} /></td>
                      <td className="right">{writable && <button className="btn ghost sm" onClick={() => undo(a)}><Undo2 size={14} /> Deshacer</button>}</td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </>
          )}

          {writable && p.available > 0 && p.status !== 'void' && (
            <>
              <div className="section-title">Aplicar a {w.docs} pendientes</div>
              {!docs ? <Loading /> : !docs.length ? <div className="alert info">{p.contact_name} no tiene documentos pendientes.</div> : (
                <table className="table">
                  <thead><tr><th>Documento</th><th>Vence</th><th className="num">Saldo</th><th className="num" style={{ width: 170 }}>Aplicar</th></tr></thead>
                  <tbody>
                    {docs.map((d) => (
                      <tr key={d.id}>
                        <td>{d.ncf || d.number}</td><td>{fdate(d.due_date)}</td><td className="num">{money(d.balance)}</td>
                        <td><div className="row" style={{ gap: 4 }}>
                          <input className="input sm num" type="number" min={0} max={d.balance} step="any" value={amounts[d.id] ?? ''}
                            onChange={(e) => setAmounts({ ...amounts, [d.id]: e.target.value })} />
                          {writable && <button className="btn ghost sm" onClick={() => fill(d)}>Máx.</button>}
                        </div></td>
                      </tr>
                    ))}
                  </tbody>
                </table>
              )}
            </>
          )}
        </div>
      )}
      {dialog}
    </Modal>
  );
}

/** Botón en la factura: aplica un anticipo disponible del mismo contacto. */
export function ApplyAdvanceButton({ direction, doc, onApplied, asMenuItem, onTrigger }: {
  direction: Dir; doc: any; onApplied: () => void; asMenuItem?: boolean; onTrigger?: () => void;
}) {
  const can = useCan();
  const toast = useToast();
  const { data } = useFetch<any[]>(`/advances/${direction}?open=1&contact_id=${doc.contact_id}`);
  const [open, setOpen] = useState(false);
  const [sel, setSel] = useState<Record<number, string>>({});
  if (!data?.length || !can(direction === 'in' ? 'sales' : 'purchases','write')) return null;
  const available = round2(data.reduce((s, a) => s + a.available, 0));
  const apply = async () => {
    try {
      for (const [pid, v] of Object.entries(sel)) {
        if (Number(v) > 0) await api.post(`/advances/${direction}/${pid}/apply`, { allocations: [{ doc_id: doc.id, amount: round2(Number(v)) }] });
      }
      toast('Anticipo aplicado'); setOpen(false); onApplied();
    } catch (e: any) { toast(e.message, 'error'); }
  };
  const start = () => {
    onTrigger?.();
    // Propuesta: usar los anticipos más antiguos hasta cubrir el saldo
    let left = doc.balance;
    const s: Record<number, string> = {};
    for (const a of [...data].reverse()) { const v = round2(Math.min(a.available, left)); if (v > 0) { s[a.id] = String(v); left = round2(left - v); } }
    setSel(s); setOpen(true);
  };
  const total = round2(Object.values(sel).reduce((s, v) => s + (Number(v) || 0), 0));
  return (
    <>
      <button className={asMenuItem ? undefined : 'btn'} onClick={start} title={`Disponible: ${money(available)}`}>
        <HandCoins size={15} /> Aplicar anticipo {asMenuItem ? `(${money(available)})` : ''}
      </button>
      {open && (
        <Modal title="Aplicar anticipo" onClose={() => setOpen(false)}
          footer={<>
            <div className="grow" style={{ fontWeight: 600 }}>Total: {money(total)}</div>
            <button className="btn" onClick={() => setOpen(false)}>Cancelar</button>
            <button className="btn primary" disabled={!total || total > doc.balance + 0.005} onClick={apply}>Aplicar</button>
          </>}>
          <div className="stack">
            <div className="muted small">Saldo del documento: <b>{money(doc.balance)}</b></div>
            <table className="table">
              <thead><tr><th>Anticipo</th><th>Fecha</th><th className="num">Disponible</th><th className="num" style={{ width: 140 }}>Aplicar</th></tr></thead>
              <tbody>
                {data.map((a) => (
                  <tr key={a.id}>
                    <td>{a.number}</td><td>{fdate(a.date)}</td><td className="num">{money(a.available)}</td>
                    <td><input className="input sm num" type="number" min={0} max={a.available} step="any" value={sel[a.id] ?? ''}
                      onChange={(e) => setSel({ ...sel, [a.id]: e.target.value })} /></td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        </Modal>
      )}
    </>
  );
}
