import { FormEvent, useState } from 'react';
import { useNavigate } from 'react-router-dom';
import { Undo2 } from 'lucide-react';
import { api } from '../lib/api';
import { fdate, money, today } from '../lib/format';
import { Combo, ErrorBox, Field, Loading, Modal, useFetch, useToast } from './ui';

type Line = { line_id: number; item_id: number | null; description: string; quantity: number; returned: number; available: number; price: number; discount_pct: number; tax_rate: number };
type Info = { invoice: { id: number; number: string; date: string; contact_name: string; total: number; paid: number; pending: number }; lines: Line[]; accounts: { id: number; name: string; type: string }[] };

/** Devolución de mercancía sobre una factura: nota de crédito + inventario + reembolso o crédito a favor. */
function ReturnForm({ invoiceId, onClose, onDone }: { invoiceId: number; onClose: () => void; onDone: () => void }) {
  const toast = useToast();
  const nav = useNavigate();
  const { data: info, error } = useFetch<Info>(`/returns/invoice/${invoiceId}`);
  const [qty, setQty] = useState<Record<number, string>>({});
  const [resolution, setResolution] = useState<'refund' | 'credit'>('refund');
  const [accountId, setAccountId] = useState<number | ''>('');
  const [method, setMethod] = useState('cash');
  const [reason, setReason] = useState('');
  const [date, setDate] = useState(today());
  const [err, setErr] = useState('');
  const [busy, setBusy] = useState(false);
  if (error) return <ErrorBox error={error} />;
  if (!info) return <Loading />;

  const lineTotal = (l: Line, q: number) => q * l.price * (1 - (l.discount_pct || 0) / 100) * (1 + (l.tax_rate || 0) / 100);
  const picked = info.lines.map((l) => ({ l, q: Math.min(l.available, Math.max(0, Number(qty[l.line_id]) || 0)) })).filter((x) => x.q > 0);
  const creditTotal = Math.round(picked.reduce((s, x) => s + lineTotal(x.l, x.q), 0) * 100) / 100;
  const excess = Math.max(0, Math.round((creditTotal - Math.max(0, info.invoice.pending)) * 100) / 100);
  const anyAvailable = info.lines.some((l) => l.available > 0);
  const account = accountId || info.accounts.find((a) => a.type === 'cash')?.id || info.accounts[0]?.id || '';

  const submit = async (e: FormEvent) => {
    e.preventDefault();
    setErr('');
    if (!picked.length) return setErr('Indica cuántas unidades devuelve el cliente.');
    if (excess > 0 && !account) return setErr('Selecciona la caja o cuenta del reembolso.');
    setBusy(true);
    try {
      const r = await api.post<any>(`/returns/invoice/${invoiceId}`, {
        lines: picked.map((x) => ({ line_id: x.l.line_id, quantity: x.q })), resolution, account_id: account || undefined, method, reason: reason || undefined, date,
      });
      toast(r.resolution === 'refund' ? `Devolución registrada · reembolso de ${money(r.excess)}` : r.resolution === 'credit' ? `Devolución registrada · crédito a favor de ${money(r.excess)}` : 'Devolución registrada · se descontó del saldo de la factura');
      onDone();
      nav(`/ingresos/notas-credito/${r.credit_note_id}`);
    } catch (ex: any) { setErr(ex.message); } finally { setBusy(false); }
  };

  return (
    <form className="stack" onSubmit={submit}>
      <ErrorBox error={err} />
      <div className="muted small">
        Factura <b>{info.invoice.number}</b> · {info.invoice.contact_name} · {fdate(info.invoice.date)} · Total {money(info.invoice.total)} · Cobrado {money(info.invoice.paid)}
      </div>
      {!anyAvailable ? <div className="alert info">Todo lo vendido en esta factura ya fue devuelto.</div> : (
        <div className="table-wrap">
          <table className="table">
            <thead><tr><th>Producto</th><th className="num">Vendido</th><th className="num">Ya devuelto</th><th className="num" style={{ width: 120 }}>Devuelve</th><th className="num">Monto</th></tr></thead>
            <tbody>
              {info.lines.map((l) => {
                const q = Math.min(l.available, Math.max(0, Number(qty[l.line_id]) || 0));
                return (
                  <tr key={l.line_id}>
                    <td>{l.description}</td>
                    <td className="num">{l.quantity}</td>
                    <td className="num">{l.returned || '—'}</td>
                    <td className="num">
                      <input className="input sm num" type="number" min={0} max={l.available} step="any" disabled={l.available <= 0} aria-label={`Unidades a devolver de ${l.description}`}
                        value={qty[l.line_id] ?? ''} placeholder="0" onChange={(e) => setQty({ ...qty, [l.line_id]: e.target.value })} />
                    </td>
                    <td className="num">{q > 0 ? money(lineTotal(l, q)) : '—'}</td>
                  </tr>
                );
              })}
            </tbody>
            <tfoot><tr><td colSpan={4}>Total de la nota de crédito (aprox., con impuestos)</td><td className="num"><b>{money(creditTotal)}</b></td></tr></tfoot>
          </table>
        </div>
      )}

      {picked.length > 0 && (
        excess > 0 ? (
          <fieldset className="stack" style={{ border: '1px solid var(--line)', borderRadius: 10, padding: 12 }}>
            <legend style={{ padding: '0 6px', fontWeight: 600 }}>El cliente ya pagó {money(excess)} de esta devolución. ¿Qué haces con ese dinero?</legend>
            <label className="check"><input type="radio" name="res" checked={resolution === 'refund'} onChange={() => setResolution('refund')} /> <span><b>Reembolsar</b> · sale de caja o banco y se devuelve al cliente</span></label>
            <label className="check"><input type="radio" name="res" checked={resolution === 'credit'} onChange={() => setResolution('credit')} /> <span><b>Dejar como crédito a favor</b> · queda como anticipo del cliente para su próxima factura</span></label>
            <div className="grid g2">
              <Field label={resolution === 'refund' ? 'Sale de la cuenta *' : 'Cuenta de referencia *'}>
                <select className="input" value={account} onChange={(e) => setAccountId(Number(e.target.value) || '')}>
                  {info.accounts.map((a) => <option key={a.id} value={a.id}>{a.name}</option>)}
                </select>
              </Field>
              <Field label="Método">
                <select className="input" value={method} onChange={(e) => setMethod(e.target.value)}>
                  <option value="cash">Efectivo</option><option value="transfer">Transferencia</option><option value="check">Cheque</option><option value="card">Tarjeta</option><option value="other">Otro</option>
                </select>
              </Field>
            </div>
          </fieldset>
        ) : <div className="alert info">La factura tiene saldo pendiente: la devolución se descuenta de lo que el cliente debe. No hay dinero que reembolsar.</div>
      )}

      <div className="grid g2">
        <Field label="Fecha"><input className="input" type="date" value={date} onChange={(e) => setDate(e.target.value)} /></Field>
        <Field label="Motivo (opcional)"><input className="input" value={reason} onChange={(e) => setReason(e.target.value)} placeholder="Defectuoso, error de pedido…" /></Field>
      </div>
      <div className="row" style={{ justifyContent: 'flex-end', gap: 8 }}>
        <button type="button" className="btn" onClick={onClose}>Cancelar</button>
        <button className="btn primary" disabled={busy || !picked.length}>{busy ? 'Registrando…' : 'Registrar devolución'}</button>
      </div>
    </form>
  );
}

/** Con `invoiceId` abre directo el formulario; sin él, primero se elige la factura (acceso desde el tablero). */
export function ReturnModal({ invoiceId, onClose, onDone }: { invoiceId?: number; onClose: () => void; onDone?: () => void }) {
  const [picked, setPicked] = useState<number | null>(invoiceId ?? null);
  return (
    <Modal title={<span className="row" style={{ gap: 8 }}><Undo2 size={18} /> Registrar devolución</span>} onClose={onClose} size="lg">
      {picked ? <ReturnForm invoiceId={picked} onClose={onClose} onDone={() => { onDone?.(); onClose(); }} /> : <InvoicePicker onPick={setPicked} />}
    </Modal>
  );
}

function InvoicePicker({ onPick }: { onPick: (id: number) => void }) {
  const { data: recent, error } = useFetch<any[]>('/sales/invoice?limit=25');
  return (
    <div className="stack">
      <div className="muted small">Busca la factura del producto que el cliente devuelve (por número o por cliente).</div>
      <ErrorBox error={error} />
      {!recent ? <Loading /> : (
        <Combo
          items={recent.filter((i) => i.status !== 'void' && i.status !== 'draft')}
          value={null}
          onChange={(i) => i && onPick(i.id)}
          label={(i) => `${i.number} · ${i.contact_name}`}
          meta={(i) => `${fdate(i.date)} · ${money(i.total)}`}
          placeholder="Buscar factura o cliente…"
          ariaLabel="Buscar factura"
          search={async (q) => (await api.get<any[]>(`/sales/invoice?limit=20${q ? `&q=${encodeURIComponent(q)}` : ''}`)).filter((i) => i.status !== 'void' && i.status !== 'draft')}
        />
      )}
    </div>
  );
}
