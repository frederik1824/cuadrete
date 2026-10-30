import { FormEvent, useState } from 'react';
import { Clock, Pause, Percent, ShieldCheck, Tag, Trash2 } from 'lucide-react';
import { api } from '../lib/api';
import { fdate, fdatetime, money, num } from '../lib/format';
import { Combo, ErrorBox, Field, Loading, Modal, useConfirm, useFetch, useToast } from './ui';

export type PosSettings = { max_discount_pct: number; allow_price_edit: number; pin_returns: number; allow_credit: number; tip_pct: number; has_pin: boolean; is_admin: boolean };
export type SupervisorAction = 'discount' | 'price' | 'return' | 'void' | 'credit';
const ACTION_LABEL: Record<SupervisorAction, string> = { discount: 'aplicar este descuento', price: 'cambiar el precio', return: 'registrar la devolución', void: 'anular la venta', credit: 'vender a crédito por encima del límite del cliente' };

/** Pide el PIN de un supervisor y devuelve una autorización de un solo propósito (válida 10 minutos). */
export function SupervisorModal({ action, detail, shiftId, onClose, onAuthorized }: { action: SupervisorAction; detail?: string; shiftId?: number; onClose: () => void; onAuthorized: (token: string) => void }) {
  const [pin, setPin] = useState('');
  const [err, setErr] = useState('');
  const [busy, setBusy] = useState(false);
  const submit = async (e: FormEvent) => {
    e.preventDefault(); setErr(''); setBusy(true);
    try { const r = await api.post<{ token: string }>('/pos/authorize', { pin, action, detail, shift_id: shiftId }); onAuthorized(r.token); }
    catch (ex: any) { setErr(ex.message); setPin(''); } finally { setBusy(false); }
  };
  return (
    <Modal title={<span className="row" style={{ gap: 8 }}><ShieldCheck size={18} /> Autorización de supervisor</span>} onClose={onClose}>
      <form className="stack" onSubmit={submit}>
        <ErrorBox error={err} />
        <div className="muted small">Un supervisor debe ingresar su PIN para {ACTION_LABEL[action]}{detail ? ` (${detail})` : ''}.</div>
        <Field label="PIN del supervisor">
          <input className="input" type="password" inputMode="numeric" autoComplete="off" autoFocus maxLength={8} value={pin} onChange={(e) => setPin(e.target.value.replace(/\D/g, ''))} aria-label="PIN del supervisor" />
        </Field>
        <div className="row" style={{ justifyContent: 'flex-end', gap: 8 }}>
          <button type="button" className="btn" onClick={onClose}>Cancelar</button>
          <button className="btn primary" disabled={busy || pin.length < 4}>{busy ? 'Verificando…' : 'Autorizar'}</button>
        </div>
      </form>
    </Modal>
  );
}

/** Edición de una línea del carrito: cantidad, precio, descuento y nota. */
export function LineEditModal({ name, listPrice, taxRate, line, canEditPrice, onClose, onSave }: {
  name: string; listPrice: number; taxRate: number; line: { quantity: number; price?: number; discount_pct: number; note?: string };
  canEditPrice: boolean; onClose: () => void; onSave: (v: { quantity: number; price?: number; discount_pct: number; note?: string }) => void;
}) {
  const [quantity, setQuantity] = useState(String(line.quantity));
  const [price, setPrice] = useState(String(line.price ?? listPrice));
  const [discount, setDiscount] = useState(String(line.discount_pct || 0));
  const [note, setNote] = useState(line.note || '');
  const q = Number(quantity) || 0, p = Number(price) || 0, d = Math.min(100, Math.max(0, Number(discount) || 0));
  const total = Math.round(q * p * (1 - d / 100) * (1 + taxRate / 100) * 100) / 100;
  const submit = (e: FormEvent) => { e.preventDefault(); if (q > 0) onSave({ quantity: q, price: Math.abs(p - listPrice) > 0.004 ? p : undefined, discount_pct: d, note: note.trim() || undefined }); };
  return (
    <Modal title={name} onClose={onClose}>
      <form className="stack" onSubmit={submit}>
        <div className="grid g3">
          <Field label="Cantidad"><input className="input num" type="number" min="0" step="any" autoFocus value={quantity} onChange={(e) => setQuantity(e.target.value)} /></Field>
          <Field label="Precio (sin impuesto)"><input className="input num" type="number" min="0" step="any" value={price} onChange={(e) => setPrice(e.target.value)} /></Field>
          <Field label="Descuento %"><input className="input num" type="number" min="0" max="100" step="any" value={discount} onChange={(e) => setDiscount(e.target.value)} /></Field>
        </div>
        {!canEditPrice && Math.abs(p - listPrice) > 0.004 && <div className="alert info">Cambiar el precio requiere la autorización de un supervisor al cobrar.</div>}
        <Field label="Nota de la línea (opcional)"><input className="input" value={note} onChange={(e) => setNote(e.target.value)} placeholder="Ej. empacar aparte" /></Field>
        <div className="muted small">Total de la línea con impuestos: <b>{money(total)}</b></div>
        <div className="row" style={{ justifyContent: 'flex-end', gap: 8 }}>
          <button type="button" className="btn" onClick={onClose}>Cancelar</button>
          <button className="btn primary" disabled={q <= 0}>Aplicar</button>
        </div>
      </form>
    </Modal>
  );
}

export type GlobalDiscount = { type: 'pct' | 'amt'; value: number } | null;

/** Descuento sobre toda la venta, en % o en monto. */
export function DiscountModal({ current, base, maxPct, isAdmin, onClose, onApply }: { current: GlobalDiscount; base: number; maxPct: number; isAdmin: boolean; onClose: () => void; onApply: (d: GlobalDiscount) => void }) {
  const [type, setType] = useState<'pct' | 'amt'>(current?.type || 'pct');
  const [value, setValue] = useState(current ? String(current.value) : '');
  const v = Number(value) || 0;
  const pct = type === 'pct' ? v : base > 0 ? (v / base) * 100 : 0;
  const over = !isAdmin && pct > maxPct + 0.001;
  return (
    <Modal title={<span className="row" style={{ gap: 8 }}><Percent size={18} /> Descuento a la venta</span>} onClose={onClose}>
      <form className="stack" onSubmit={(e) => { e.preventDefault(); onApply(v > 0 ? { type, value: v } : null); }}>
        <div className="seg" style={{ alignSelf: 'flex-start' }}>
          <button type="button" className={type === 'pct' ? 'active' : ''} onClick={() => setType('pct')}>Porcentaje</button>
          <button type="button" className={type === 'amt' ? 'active' : ''} onClick={() => setType('amt')}>Monto</button>
        </div>
        <Field label={type === 'pct' ? 'Descuento (%)' : 'Descuento (RD$, antes de impuestos)'}>
          <input className="input num" type="number" min="0" step="any" autoFocus value={value} onChange={(e) => setValue(e.target.value)} />
        </Field>
        <div className="muted small">Equivale a {num(pct, 1)} % de la venta antes de impuestos ({money(base)}). {isAdmin ? '' : `Tu límite sin supervisor es ${num(maxPct, 0)} %.`}</div>
        {over && <div className="alert info">Supera tu límite: al cobrar se pedirá el PIN de un supervisor.</div>}
        <div className="row" style={{ justifyContent: 'space-between', gap: 8 }}>
          <button type="button" className="btn ghost" onClick={() => onApply(null)}>Quitar descuento</button>
          <div className="row" style={{ gap: 8 }}><button type="button" className="btn" onClick={onClose}>Cancelar</button><button className="btn primary">Aplicar</button></div>
        </div>
      </form>
    </Modal>
  );
}

export type HeldSale = { id: number; label: string | null; created_at: string; user_name: string; payload: any };

/** Ventas en espera de la caja: recuperar o descartar. */
export function HeldModal({ registerId, onClose, onRecover }: { registerId: number; onClose: () => void; onRecover: (h: HeldSale) => void }) {
  const toast = useToast();
  const { data, error, reload } = useFetch<HeldSale[]>(`/pos/held?register_id=${registerId}`);
  const drop = async (id: number) => { try { await api.del(`/pos/held/${id}`); reload(); } catch (e: any) { toast(e.message, 'error'); } };
  return (
    <Modal title={<span className="row" style={{ gap: 8 }}><Pause size={18} /> Ventas en espera</span>} onClose={onClose}>
      <ErrorBox error={error} />
      {!data ? <Loading /> : !data.length ? <div className="empty small">No hay ventas en espera.</div> : (
        <div className="stack">
          {data.map((h) => {
            const count = (h.payload.lines || []).reduce((s: number, l: any) => s + (Number(l.quantity) || 0), 0);
            return (
              <div key={h.id} className="card card-pad row" style={{ justifyContent: 'space-between', gap: 12 }}>
                <div>
                  <b>{h.label || `Venta #${h.id}`}</b>
                  <div className="muted small row" style={{ gap: 6 }}><Clock size={12} /> {fdatetime(h.created_at)} · {num(count)} artículos · {h.user_name}{h.payload.contact_name ? ` · ${h.payload.contact_name}` : ''}</div>
                </div>
                <div className="row" style={{ gap: 6 }}>
                  <button className="btn primary sm" onClick={() => onRecover(h)}>Recuperar</button>
                  <button className="btn ghost icon sm" aria-label="Descartar" onClick={() => drop(h.id)}><Trash2 size={15} /></button>
                </div>
              </div>
            );
          })}
        </div>
      )}
    </Modal>
  );
}

/** Controles del POS (solo administrador): límites, permisos y PIN de supervisor. */
export function PosControlsModal({ onClose }: { onClose: () => void }) {
  const toast = useToast();
  const { data, reload } = useFetch<PosSettings>('/pos/settings');
  const [form, setForm] = useState<Partial<PosSettings> | null>(null);
  const [pin, setPin] = useState('');
  const [err, setErr] = useState('');
  const f = { ...(data || {}), ...(form || {}) } as PosSettings;
  const set = (k: keyof PosSettings, v: any) => setForm({ ...(form || {}), [k]: v });
  const save = async (e: FormEvent) => {
    e.preventDefault(); setErr('');
    try {
      await api.put('/pos/settings', { max_discount_pct: Number(f.max_discount_pct), allow_price_edit: f.allow_price_edit ? 1 : 0, pin_returns: f.pin_returns ? 1 : 0, allow_credit: f.allow_credit ? 1 : 0, tip_pct: Number(f.tip_pct) });
      if (pin) await api.put('/pos/pin', { pin });
      toast('Controles del POS guardados'); reload(); onClose();
    } catch (ex: any) { setErr(ex.message); }
  };
  return (
    <Modal title={<span className="row" style={{ gap: 8 }}><ShieldCheck size={18} /> Controles del punto de venta</span>} onClose={onClose}>
      {!data ? <Loading /> : (
        <form className="stack" onSubmit={save}>
          <ErrorBox error={err} />
          <Field label="Descuento máximo del cajero sin supervisor (%)" hint="Por encima de este valor se pide el PIN de un supervisor"><input className="input num" type="number" min="0" max="100" step="any" value={f.max_discount_pct} onChange={(e) => set('max_discount_pct', e.target.value)} /></Field>
          <label className="check"><input type="checkbox" checked={!!f.allow_price_edit} onChange={(e) => set('allow_price_edit', e.target.checked)} /> Permitir al cajero cambiar el precio de un producto (si no, pide supervisor)</label>
          <label className="check"><input type="checkbox" checked={!!f.allow_credit} onChange={(e) => set('allow_credit', e.target.checked)} /> Permitir ventas a crédito en el POS (solo a clientes identificados; el límite del cliente se respeta, salvo autorización)</label>
          <label className="check"><input type="checkbox" checked={!!f.pin_returns} onChange={(e) => set('pin_returns', e.target.checked)} /> Pedir PIN de supervisor para las devoluciones</label>
          <Field label={data.has_pin ? 'Cambiar mi PIN de supervisor (4 a 8 dígitos)' : 'Crear mi PIN de supervisor (4 a 8 dígitos)'} hint="Es el PIN que un cajero necesita que ingreses para autorizar una excepción">
            <input className="input" type="password" inputMode="numeric" autoComplete="new-password" maxLength={8} value={pin} onChange={(e) => setPin(e.target.value.replace(/\D/g, ''))} placeholder={data.has_pin ? '••••' : 'Sin PIN todavía'} />
          </Field>
          {!data.has_pin && !pin && <div className="alert info">Mientras no definas un PIN, los cajeros no podrán superar los límites.</div>}
          <div className="row" style={{ justifyContent: 'flex-end', gap: 8 }}><button type="button" className="btn" onClick={onClose}>Cancelar</button><button className="btn primary">Guardar</button></div>
        </form>
      )}
    </Modal>
  );
}

// ---------- Promociones automáticas ----------
export type Promo = { id: number; name: string; kind: 'percent' | 'bogo' | 'fixed_discount' | 'fixed_price'; fixed_discount?: number; fixed_price?: number; min_order_amount?: number; percent: number; buy_qty: number; pay_qty: number; item_id: number | null; category_id: number | null; starts_on: string | null; ends_on: string | null; active: number };

/** Mismo cálculo que el servidor (pos-extra.js): mejor promoción de la línea, como % equivalente. */
export function promoPct(promos: Promo[], item: { id: number; category_id?: number | null }, qty: number, price = 0, orderAmount = 0): number {
  let best = 0;
  for (const p of promos) {
    if (p.item_id ? p.item_id !== item.id : p.category_id ? p.category_id !== item.category_id : false) continue;
    if (Number(p.min_order_amount || 0) > orderAmount) continue;
    let pct = 0;
    if (p.kind === 'bogo') { if (p.buy_qty > 0 && qty > 0) pct = (Math.floor(qty / p.buy_qty + 1e-9) * (p.buy_qty - p.pay_qty) * 100) / qty; } else if (p.kind === 'fixed_discount') pct = price > 0 ? Math.min(price, p.fixed_discount || 0) / price * 100 : 0;
    else if (p.kind === 'fixed_price') pct = price > 0 ? Math.max(0, price - (p.fixed_price || 0)) / price * 100 : 0;
    else pct = p.percent;
    if (pct > best) best = pct;
  }
  return Math.min(100, Math.round(best * 10000) / 10000);
}
export const combinePct = (a: number, b: number) => Math.round((100 - ((100 - a) * (100 - b)) / 100) * 10000) / 10000;
export const promoLabel = (p: Promo) => p.kind === 'fixed_discount' ? `${money(p.fixed_discount || 0)} de descuento por unidad` : p.kind === 'fixed_price' ? `Precio especial: ${money(p.fixed_price || 0)}` : (p.kind === 'bogo' ? `Lleva ${num(p.buy_qty)} paga ${num(p.pay_qty)}` : `${num(p.percent)} % de descuento`);

export function PromotionsModal({ items, categories, onClose, onChanged }: { items: { id: number; name: string; reference?: string }[]; categories: { id: number; name: string }[]; onClose: () => void; onChanged: () => void }) {
  const toast = useToast();
  const { confirm, dialog } = useConfirm();
  const { data, reload } = useFetch<Promo[]>('/pos/promotions?all=1');
  const [edit, setEdit] = useState<any>(null);
  const [err, setErr] = useState('');
  const scopeName = (p: Promo) => (p.item_id ? items.find((i) => i.id === p.item_id)?.name || 'Producto' : p.category_id ? `Categoría ${categories.find((c) => c.id === p.category_id)?.name || ''}` : 'Todos los productos');
  const save = async () => {
    setErr('');
    try {
      edit.id ? await api.put(`/pos/promotions/${edit.id}`, edit) : await api.post('/pos/promotions', edit);
      toast('Promoción guardada'); setEdit(null); reload(); onChanged();
    } catch (e: any) { setErr(e.message); }
  };
  const toggle = async (p: Promo) => { await api.put(`/pos/promotions/${p.id}`, { ...p, active: p.active ? 0 : 1 }); reload(); onChanged(); };
  const remove = async (p: Promo) => {
    if (!(await confirm(`¿Eliminar la promoción "${p.name}"?`))) return;
    await api.del(`/pos/promotions/${p.id}`); reload(); onChanged();
  };
  const scope = edit?.item_id ? 'item' : edit?.category_id ? 'category' : 'all';
  const num_ = (k: string) => (e: React.ChangeEvent<HTMLInputElement>) => setEdit({ ...edit, [k]: e.target.value });
  return (
    <Modal title={<span className="row" style={{ gap: 8 }}><Tag size={18} /> Promociones automáticas</span>} size="lg" onClose={onClose}
      footer={edit ? <>
        <button className="btn" onClick={() => { setEdit(null); setErr(''); }}>Volver</button>
        <button className="btn primary" disabled={!edit.name?.trim()} onClick={save}>Guardar</button>
      </> : <button className="btn primary" onClick={() => setEdit({ name: '', kind: 'percent', percent: 10, buy_qty: 2, pay_qty: 1, item_id: null, category_id: null, starts_on: '', ends_on: '', active: 1 })}>Nueva promoción</button>}>
      <ErrorBox error={err} />
      {edit ? (
        <div className="grid g2">
          <Field label="Nombre" className="span2"><input className="input" autoFocus placeholder="Ej. Lleva 3 paga 2 en refrescos" value={edit.name} onChange={(e) => setEdit({ ...edit, name: e.target.value })} /></Field>
          <Field label="Tipo">
            <select className="input" value={edit.kind} onChange={(e) => setEdit({ ...edit, kind: e.target.value })}>
              <option value="percent">Porcentaje de descuento</option><option value="bogo">Lleva N, paga M (2x1, 3x2…)</option>
            </select>
          </Field>
          {edit.kind === 'percent'
            ? <Field label="Descuento (%)"><input className="input num" type="number" min="0" max="100" step="any" value={edit.percent} onChange={num_('percent')} /></Field>
            : <div className="grid g2" style={{ gap: 8 }}>
              <Field label="Lleva"><input className="input num" type="number" min="2" step="1" value={edit.buy_qty} onChange={num_('buy_qty')} /></Field>
              <Field label="Paga"><input className="input num" type="number" min="0" step="1" value={edit.pay_qty} onChange={num_('pay_qty')} /></Field>
            </div>}
          <Field label="Aplica a">
            <select className="input" value={scope} onChange={(e) => setEdit({ ...edit, item_id: null, category_id: e.target.value === 'category' ? (categories[0]?.id ?? null) : null, ...(e.target.value === 'item' ? { item_id: -1 } : {}) })}>
              <option value="all">Todos los productos</option><option value="category">Una categoría</option><option value="item">Un producto</option>
            </select>
          </Field>
          {scope === 'category' && <Field label="Categoría"><select className="input" value={edit.category_id ?? ''} onChange={(e) => setEdit({ ...edit, category_id: Number(e.target.value) })}>{categories.map((c) => <option key={c.id} value={c.id}>{c.name}</option>)}</select></Field>}
          {scope === 'item' && <Field label="Producto"><Combo items={items} value={edit.item_id > 0 ? edit.item_id : null} label={(i: any) => i.name} meta={(i: any) => i.reference || ''} placeholder="Busca un producto…" onChange={(i) => setEdit({ ...edit, item_id: i?.id ?? -1 })} /></Field>}
          <Field label="Desde (opcional)"><input className="input" type="date" value={edit.starts_on || ''} onChange={(e) => setEdit({ ...edit, starts_on: e.target.value })} /></Field>
          <Field label="Hasta (opcional)"><input className="input" type="date" value={edit.ends_on || ''} onChange={(e) => setEdit({ ...edit, ends_on: e.target.value })} /></Field>
          <div className="muted small span2">La promoción se aplica sola al cobrar. Si varias aplican al mismo producto, se usa la mejor (no se suman). No cuenta como descuento manual del cajero.</div>
        </div>
      ) : !data ? <Loading /> : !data.length ? <div className="muted" style={{ padding: 12 }}>Aún no hay promociones. Crea la primera, por ejemplo “Lleva 3 paga 2”.</div> : (
        <table className="table">
          <thead><tr><th>Promoción</th><th>Aplica a</th><th>Vigencia</th><th>Estado</th><th /></tr></thead>
          <tbody>
            {data.map((p) => (
              <tr key={p.id}>
                <td><b>{p.name}</b><div className="muted small">{promoLabel(p)}</div></td>
                <td>{scopeName(p)}</td>
                <td className="small">{p.starts_on || p.ends_on ? `${p.starts_on ? fdate(p.starts_on) : '…'} – ${p.ends_on ? fdate(p.ends_on) : '…'}` : 'Siempre'}</td>
                <td><button className={`badge ${p.active ? 'green' : 'gray'}`} style={{ cursor: 'pointer', border: 0 }} onClick={() => toggle(p)} title="Activar o desactivar">{p.active ? 'Activa' : 'Inactiva'}</button></td>
                <td className="right nowrap">
                  <button className="btn ghost sm" onClick={() => setEdit({ ...p, starts_on: p.starts_on || '', ends_on: p.ends_on || '' })}>Editar</button>
                  <button className="btn ghost icon sm" aria-label="Eliminar" onClick={() => remove(p)}><Trash2 size={15} /></button>
                </td>
              </tr>
            ))}
          </tbody>
        </table>
      )}
      {dialog}
    </Modal>
  );
}

// ---------- Venta por peso ----------
export function WeightModal({ name, unit, price, onClose, onConfirm }: { name: string; unit: string; price: number; onClose: () => void; onConfirm: (qty: number) => void }) {
  const [qty, setQty] = useState('');
  const [amount, setAmount] = useState('');
  const q = Number(qty) || 0;
  const submit = (e: FormEvent) => { e.preventDefault(); if (q > 0) onConfirm(q); };
  return (
    <Modal title={name} onClose={onClose}>
      <form className="stack" onSubmit={submit}>
        <div className="muted small">Precio: {money(price)} por {unit.toLowerCase()} (impuesto incluido)</div>
        <Field label={`Cantidad (${unit.toLowerCase()})`}>
          <input className="input num" type="number" min="0" step="any" autoFocus inputMode="decimal" value={qty}
            onChange={(e) => { setQty(e.target.value); setAmount(''); }} placeholder="Ej. 1.25" />
        </Field>
        <Field label="O el monto que quiere llevar (RD$)" hint="Calcula la cantidad según el precio">
          <input className="input num" type="number" min="0" step="any" inputMode="decimal" value={amount}
            onChange={(e) => { setAmount(e.target.value); const a = Number(e.target.value) || 0; setQty(a > 0 && price > 0 ? String(Math.round((a / price) * 1000) / 1000) : ''); }} placeholder="Ej. 100" />
        </Field>
        {q > 0 && <div className="pos-summary"><div><span className="muted">Total</span><b>{money(Math.round(q * price * 100) / 100)}</b></div></div>}
        <div className="row" style={{ justifyContent: 'flex-end', gap: 8 }}><button type="button" className="btn" onClick={onClose}>Cancelar</button><button className="btn primary" disabled={q <= 0}>Agregar</button></div>
      </form>
    </Modal>
  );
}
