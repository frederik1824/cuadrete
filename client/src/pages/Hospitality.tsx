import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { Link, useNavigate, useParams } from 'react-router-dom';
import { ChefHat, Clock3, Martini, Minus, Plus, Settings2, Trash2, Utensils } from 'lucide-react';
import { api, newIdempotencyKey } from '../lib/api';
import { money, round2 } from '../lib/format';
import { useCan } from '../lib/permissions';
import { useModule } from '../lib/modules';
import { useAuth } from '../lib/auth';
import { ErrorBox, Loading, Modal, PageHeader, SearchInput, useToast } from '../components/ui';
import '../hospitality.css';

// NM6b. El servidor es la fuente de verdad: precios, propina y totales salen de él (vista previa = cobro).
const KIND_LABEL: Record<string, string> = { restaurant: 'Restaurante', bar: 'Bar' };
const LINE_STATUS: Record<string, { label: string; badge: string }> = { pending: { label: 'Nueva', badge: 'gray' }, sent: { label: 'Enviada', badge: 'blue' }, void: { label: 'Anulada', badge: 'danger' } };

// SQLite guarda UTC sin sufijo. No se muestra una duración si falta la fecha real.
function Elapsed({ openedAt }: { openedAt?: string }) {
  if (!openedAt) return null;
  const start = Date.parse(/(?:Z|[+-]\d{2}:\d{2})$/.test(openedAt) ? openedAt : `${openedAt.replace(' ', 'T')}Z`);
  if (!Number.isFinite(start)) return null;
  const minutes = Math.max(0, Math.floor((Date.now() - start) / 60000));
  return <span className="hosp-elapsed"><Clock3 size={14} aria-hidden />{minutes < 60 ? `${minutes} min` : `${Math.floor(minutes / 60)} h ${minutes % 60} min`}</span>;
}

function Gate({ children }: { children: React.ReactNode }) {
  if (!useModule('hospitality_restaurant', 'hospitality_bar')) return (
    <div className="card card-pad stack" style={{ maxWidth: 560, margin: '48px auto', textAlign: 'center' }}>
      <Utensils size={32} aria-hidden style={{ margin: '0 auto' }} />
      <h1>Módulo no contratado</h1>
      <p className="muted">El POS de restaurante y bar no está activado para tu empresa. Contacta a soporte para activarlo.</p>
      <Link className="btn" to="/ayuda/nuevo">Contactar a soporte</Link>
    </div>
  );
  return <>{children}</>;
}
const hasKind = (company: any, kind: string) => company?.modules?.[kind === 'bar' ? 'hospitality_bar' : 'hospitality_restaurant'] === true;

/** Turno abierto del usuario (se abre en el POS de caja). */
function useShift() {
  const [shift, setShift] = useState<any | undefined>(undefined);
  useEffect(() => { api.get('/pos/shifts/current').then(setShift).catch(() => setShift(null)); }, []);
  return shift;
}
function NoShift() {
  return (
    <div className="card card-pad stack hosp-notice">
      <h2>Abre un turno de caja</h2>
      <p className="muted">Para tomar y cobrar cuentas necesitas un turno abierto. El turno se abre en el punto de venta.</p>
      <div><Link className="btn primary" to="/pos">Ir al punto de venta</Link></div>
    </div>
  );
}

// ---------- Inicio con tarjetas ----------
export function HospitalityHome() { return <Gate><Home /></Gate>; }
function Home() {
  const { company, user } = useAuth();
  const admin = user?.role === 'admin';
  const cards = [
    hasKind(company, 'restaurant') && { to: '/hosteleria/restaurante', icon: <Utensils size={28} />, title: 'POS Restaurante', text: 'Mesas, pedidos, comandas y cuentas divididas.' },
    hasKind(company, 'bar') && { to: '/hosteleria/bar', icon: <Martini size={28} />, title: 'POS Bar', text: 'Cuentas abiertas por cliente, venta rápida y transferencia a mesa.' },
    { to: '/hosteleria/cocina', icon: <ChefHat size={28} />, title: 'Cocina y barra', text: 'Comandas enviadas, en tiempo real.' },
    admin && { to: '/hosteleria/configuracion', icon: <Settings2 size={28} />, title: 'Salones y mesas', text: 'Configura salones, mesas y la propina legal.' },
  ].filter(Boolean) as any[];
  return (
    <div className="stack hosp">
      <PageHeader title="Puntos de venta especializados" sub="Elige el punto de venta con el que vas a trabajar." />
      <div className="hosp-cards">
        {cards.map((c) => <Link key={c.to} to={c.to} className="card card-pad hosp-card">{c.icon}<strong>{c.title}</strong><span className="small muted">{c.text}</span></Link>)}
      </div>
      <p className="small muted">La venta rápida de mostrador sigue en <Link to="/pos">Caja / Punto de venta</Link>.</p>
    </div>
  );
}

// ---------- Mapa de mesas / cuentas de barra ----------
export function HospitalityFloor({ kind }: { kind: 'restaurant' | 'bar' }) { return <Gate><Floor kind={kind} /></Gate>; }
function Floor({ kind }: { kind: 'restaurant' | 'bar' }) {
  const { company } = useAuth();
  const nav = useNavigate(); const toast = useToast();
  const shift = useShift();
  const [layout, setLayout] = useState<any>(null), [orders, setOrders] = useState<any[]>([]), [error, setError] = useState('');
  const [selectedArea, setSelectedArea] = useState<number | null>(null);
  const [asking, setAsking] = useState<any>(null), [guests, setGuests] = useState('2'), [tab, setTab] = useState('');
  const load = useCallback(() => Promise.all([api.get('/hospitality/layout'), api.get<any[]>('/hospitality/orders?status=open')])
    .then(([l, o]) => { setLayout(l); setOrders(o.filter((x) => x.kind === kind)); }).catch((e) => setError(e.message)), [kind]);
  useEffect(() => { load(); const t = setInterval(load, 10000); return () => clearInterval(t); }, [load]);
  const areas = (layout?.areas || []).filter((a: any) => a.active && a.tables.some((t: any) => t.active));
  const tables = areas.flatMap((a: any) => a.tables.filter((t: any) => t.active));
  const visibleArea = areas.some((a: any) => a.id === selectedArea) ? selectedArea : null;
  if (!hasKind(company, kind)) return <ErrorBox error={`El POS ${KIND_LABEL[kind]} no está contratado.`} />;
  if (shift === undefined) return <Loading />;
  if (!shift) return <NoShift />;
  const open = async (body: Record<string, unknown>) => {
    try { const o = await api.post('/hospitality/orders', { kind, shift_id: shift.id, ...body }); nav(`/hosteleria/cuenta/${o.id}`); } catch (e: any) { toast(e.message, 'error'); load(); }
  };
  return (
    <div className={`stack hosp hosp-workspace hosp-floor hosp-${kind}`}>
      <PageHeader title={`POS ${KIND_LABEL[kind]}`} sub={`Turno abierto · ${orders.length} ${orders.length === 1 ? 'cuenta abierta' : 'cuentas abiertas'}`} actions={<Link className="btn" to="/hosteleria">Cambiar de POS</Link>} />
      {error && <ErrorBox error={error} />}
      <div className="hosp-summary" aria-label="Resumen del turno">
        {kind === 'restaurant' && <><span>Mesas ocupadas <strong>{layout ? tables.filter((t: any) => t.status === 'occupied').length : '—'}</strong></span><span>Mesas libres <strong>{layout ? tables.filter((t: any) => t.status === 'free').length : '—'}</strong></span></>}
        <span>Cuentas abiertas <strong>{layout ? orders.length : '—'}</strong></span>
      </div>
      {kind === 'bar' && <form className="card card-pad hosp-new-tab" onSubmit={(e) => { e.preventDefault(); if (tab.trim()) open({ tab_name: tab.trim() }); }}>
        <label className="field grow"><span>Nueva cuenta de barra</span><input className="input" aria-label="Nombre de la cuenta" placeholder="Nombre del cliente o tarjeta" value={tab} onChange={(e) => setTab(e.target.value)} maxLength={60} /></label>
        <button className="btn primary" disabled={!tab.trim()}><Plus size={18} aria-hidden /> Abrir cuenta</button>
      </form>}
      {(orders.length > 0 || kind === 'bar') && <section className="card card-pad stack hosp-open-accounts"><h2>Cuentas abiertas</h2>
        {!orders.length && layout && <p className="muted hosp-empty">No hay cuentas abiertas. Escribe un nombre para abrir la primera.</p>}
        <div className="hosp-tabs">{orders.map((o) => (
          <Link key={o.id} to={`/hosteleria/cuenta/${o.id}`} className="hosp-tab">
            <div className="row between wrap"><strong>{o.table_name || o.tab_name}</strong><span className="badge blue">Abierta</span></div>
            {o.waiter_name && <span className="small muted">{o.waiter_name}</span>}
            <div className="hosp-tab-detail"><Elapsed openedAt={o.opened_at} /><span>{o.pending_lines} líneas por cobrar</span></div>
          </Link>))}</div></section>}
      {!layout ? <Loading /> : <>
        {areas.length > 0 && <div className="hosp-cats hosp-areas" role="group" aria-label="Salones">
          <button className={`btn ${visibleArea === null ? 'primary' : ''}`} aria-pressed={visibleArea === null} onClick={() => setSelectedArea(null)}>Todos los salones</button>
          {areas.map((a: any) => <button key={a.id} className={`btn ${visibleArea === a.id ? 'primary' : ''}`} aria-pressed={visibleArea === a.id} onClick={() => setSelectedArea(a.id)}>{a.name} <span className="small">{a.tables.filter((t: any) => t.active && t.status === 'occupied').length}/{a.tables.filter((t: any) => t.active).length} ocupadas</span></button>)}
        </div>}
        {areas.filter((a: any) => visibleArea === null || a.id === visibleArea).map((a: any) => (
          <section key={a.id} className="card card-pad stack hosp-room"><h2>{a.name}</h2>
            <div className="hosp-tables">{a.tables.filter((t: any) => t.active).map((t: any) => (
              <button key={t.id} type="button" className={`hosp-table ${t.status}`} aria-label={`${t.name}, ${t.status === 'free' ? 'libre' : 'ocupada'}`}
                onClick={() => (t.order ? nav(`/hosteleria/cuenta/${t.order.id}`) : (setGuests('2'), setAsking(t)))}>
                <span className="hosp-table-state">{t.status === 'free' ? 'Libre' : 'Ocupada'}</span>
                <strong>{t.name}</strong><span className="small">{t.status === 'free' ? `${t.seats} asientos` : `${t.order.guests} comensales`}</span>
                {t.order && <><Elapsed openedAt={orders.find((o) => o.id === t.order.id)?.opened_at} /><span className="hosp-table-balance">{t.order.pending_lines} líneas por cobrar</span></>}
              </button>))}</div></section>))}
        {!areas.length && kind === 'restaurant' && <p className="muted hosp-empty">No hay mesas activas. Un administrador puede configurarlas en <Link to="/hosteleria/configuracion">Salones y mesas</Link>.</p>}
      </>}
      {asking && <Modal title={`Abrir ${asking.name}`} onClose={() => setAsking(null)}>
        <form className="stack hosp-dialog" onSubmit={(e) => { e.preventDefault(); const t = asking; setAsking(null); open({ table_id: t.id, guests: Number(guests) || 1 }); }}>
          <label className="field"><span>Comensales</span><input className="input num" type="number" min={1} max={200} autoFocus value={guests} onChange={(e) => setGuests(e.target.value)} /></label>
          <div className="row wrap hosp-pay-actions"><button type="button" className="btn" onClick={() => setAsking(null)}>Cancelar</button><button className="btn primary">Abrir mesa</button></div>
        </form></Modal>}
    </div>
  );
}

// ---------- Cuenta ----------
export function HospitalityOrder() { return <Gate><OrderScreen /></Gate>; }
function OrderScreen() {
  const { id } = useParams();
  const nav = useNavigate(); const toast = useToast();
  const writable = useCan()('hospitality', 'write');
  const [order, setOrder] = useState<any>(null), [catalog, setCatalog] = useState<any>(null), [error, setError] = useState('');
  const [q, setQ] = useState(''), [cat, setCat] = useState<number | null>(null), [busy, setBusy] = useState(false);
  const [paying, setPaying] = useState(false), [moving, setMoving] = useState(false);
  const sendKey = useRef(newIdempotencyKey());
  const reload = useCallback(() => api.get(`/hospitality/orders/${id}`).then(setOrder).catch((e) => setError(e.message)), [id]);
  useEffect(() => { reload(); api.get('/hospitality/catalog').then(setCatalog).catch((e) => setError(e.message)); }, [reload]);
  // Toda operación manda la versión vista; si otro usuario cambió la cuenta, se recarga.
  const act = async (fn: () => Promise<any>) => {
    setBusy(true);
    try { const r = await fn(); if (r?.lines) setOrder(r); else if (r?.order) setOrder(r.order); } catch (e: any) { toast(e.message, 'error'); await reload(); } finally { setBusy(false); }
  };
  const items = useMemo(() => (catalog?.items || []).filter((i: any) => (!cat || i.category_id === cat) && (!q || i.name.toLowerCase().includes(q.toLowerCase()))).slice(0, 120), [catalog, cat, q]);
  if (error && !order) return <ErrorBox error={error} />;
  if (!order || !catalog) return <Loading />;
  const isOpen = order.status === 'open', editable = writable && isOpen;
  const live = order.lines.filter((l: any) => l.status !== 'void' && !l.bill_id);
  const pendingNew = order.lines.filter((l: any) => l.status === 'pending').length;
  const v = order.version;
  const back = order.kind === 'bar' ? '/hosteleria/bar' : '/hosteleria/restaurante';
  return (
    <div className="stack hosp hosp-workspace">
      <PageHeader title={<span className="row wrap">Cuenta de {order.table_name || order.tab_name} <span className={`badge ${isOpen ? 'success' : 'gray'}`}>{isOpen ? 'Abierta' : order.status === 'closed' ? 'Cobrada' : 'Anulada'}</span></span>}
        sub={`${KIND_LABEL[order.kind]} · ${order.guests} ${order.guests === 1 ? 'comensal' : 'comensales'}`} actions={<Link className="btn" to={back}>Volver</Link>} />
      {error && <ErrorBox error={error} />}
      <div className={`hosp-order ${!editable ? 'hosp-order-readonly' : ''}`}>
        {editable && <section className="card card-pad stack hosp-menu" aria-label="Menú">
          <h2>Catálogo</h2>
          <SearchInput value={q} onChange={setQ} placeholder="Buscar producto" aria-label="Buscar producto" />
          <div className="hosp-cats" role="group" aria-label="Categorías"><button className={`btn sm ${!cat ? 'primary' : ''}`} aria-pressed={!cat} onClick={() => setCat(null)}>Todos</button>
            {catalog.categories.map((c: any) => <button key={c.id} className={`btn sm ${cat === c.id ? 'primary' : ''}`} aria-pressed={cat === c.id} onClick={() => setCat(c.id)}>{c.name}</button>)}</div>
          <div className="hosp-items">{items.map((i: any) => (
            <button key={i.id} type="button" className="hosp-item" disabled={busy} onClick={() => act(() => api.post(`/hospitality/orders/${order.id}/lines`, { item_id: i.id, quantity: 1, version: v }))}>
              <strong>{i.name}</strong><span className="small">{money(i.price)}</span></button>))}
            {!items.length && <p className="muted">Sin productos.</p>}</div>
        </section>}
        <section className="card card-pad stack hosp-lines" aria-label="Cuenta">
          <div className="hosp-order-heading"><h2>Pedido</h2><Elapsed openedAt={order.opened_at} /></div>
          {!order.lines.length ? <p className="muted">Toca un producto del menú para añadirlo.</p> : <ul className="hosp-line-list">{order.lines.map((l: any) => (
            <li key={l.id} className={`hosp-line ${l.status === 'void' ? 'void' : ''}`}>
              <div className="row between wrap"><strong>{l.description}</strong>
                <span className="row"><span className={`badge ${LINE_STATUS[l.status].badge}`}>{l.bill_id ? 'Cobrada' : LINE_STATUS[l.status].label}</span><span>×{l.quantity}</span></span></div>
              {l.note && <div className="small muted">{l.note}</div>}
              {editable && !l.bill_id && l.status === 'pending' && <div className="row wrap">
                <button className="btn sm" aria-label={`Menos ${l.description}`} disabled={busy || l.quantity <= 1} onClick={() => act(() => api.put(`/hospitality/orders/${order.id}/lines/${l.id}`, { quantity: l.quantity - 1, version: v }))}><Minus size={14} /></button>
                <button className="btn sm" aria-label={`Más ${l.description}`} disabled={busy} onClick={() => act(() => api.put(`/hospitality/orders/${order.id}/lines/${l.id}`, { quantity: l.quantity + 1, version: v }))}><Plus size={14} /></button>
                <input className="input sm grow" aria-label={`Nota de ${l.description}`} placeholder="Nota (sin cebolla, término medio…)" defaultValue={l.note || ''} maxLength={200}
                  onBlur={(e) => { if ((e.target.value || null) !== (l.note || null)) act(() => api.put(`/hospitality/orders/${order.id}/lines/${l.id}`, { note: e.target.value, version: v })); }} />
                <button className="btn ghost sm" aria-label={`Quitar ${l.description}`} disabled={busy} onClick={() => act(() => api.del(`/hospitality/orders/${order.id}/lines/${l.id}?version=${v}`))}><Trash2 size={15} /></button></div>}
              {editable && !l.bill_id && l.status === 'sent' && <div><button className="btn ghost sm" disabled={busy} onClick={() => { const reason = prompt('Motivo de la anulación (se avisa a cocina)'); if (reason?.trim()) act(() => api.post(`/hospitality/orders/${order.id}/lines/${l.id}/void`, { reason, version: v })); }}>Anular</button></div>}
            </li>))}</ul>}
          {editable && <p className="small muted hosp-payment-hint">El total, ITBIS y propina legal se muestran al cobrar. Puedes dividir la cuenta seleccionando las líneas.</p>}
          {editable && <div className="row wrap hosp-actions">
            <button className="btn" disabled={busy || !pendingNew} onClick={() => act(async () => { const r = await api.post(`/hospitality/orders/${order.id}/send`, { version: v }, { idempotencyKey: sendKey.current }); sendKey.current = newIdempotencyKey(); toast('Comanda enviada'); return r; })}>Enviar comanda{pendingNew ? ` (${pendingNew})` : ''}</button>
            <button className="btn primary" disabled={busy || !live.length} onClick={() => setPaying(true)}>Cobrar</button>
            <button className="btn" disabled={busy} onClick={() => setMoving(true)}>Pasar a mesa</button>
            <button className="btn danger" disabled={busy} onClick={async () => { const reason = prompt('Motivo para anular la cuenta'); if (!reason?.trim()) return; await act(() => api.post(`/hospitality/orders/${order.id}/void`, { reason, version: v })); nav(back); }}>Anular cuenta</button>
          </div>}
        </section>
      </div>
      {paying && <PayModal order={order} onClose={() => setPaying(false)} onDone={(r) => { setPaying(false); toast(`Factura ${r.number} registrada`); if (r.order_closed) nav(back); else reload(); }} />}
      {moving && <MoveModal order={order} onClose={() => setMoving(false)} onDone={() => { setMoving(false); reload(); }} />}
    </div>
  );
}

function MoveModal({ order, onClose, onDone }: { order: any; onClose: () => void; onDone: () => void }) {
  const toast = useToast();
  const [layout, setLayout] = useState<any>(null);
  useEffect(() => { api.get('/hospitality/layout').then(setLayout); }, []);
  const free = (layout?.areas || []).flatMap((a: any) => a.tables.filter((t: any) => t.active && t.status === 'free').map((t: any) => ({ ...t, area: a.name })));
  return (
    <Modal title="Pasar la cuenta a una mesa" onClose={onClose}>
      {!layout ? <Loading /> : !free.length ? <p className="muted">No hay mesas libres.</p> : <div className="hosp-tables hosp-dialog">{free.map((t: any) => (
        <button key={t.id} className="hosp-table free" onClick={async () => { try { await api.post(`/hospitality/orders/${order.id}/transfer`, { table_id: t.id, version: order.version }); onDone(); } catch (e: any) { toast(e.message, 'error'); } }}>
          <strong>{t.name}</strong><span className="small">{t.area}</span><span className="small">Libre · {t.seats} asientos</span></button>))}</div>}
    </Modal>
  );
}

function PayModal({ order, onClose, onDone }: { order: any; onClose: () => void; onDone: (r: any) => void }) {
  const lines = order.lines.filter((l: any) => l.status !== 'void' && !l.bill_id);
  const [picked, setPicked] = useState<number[]>(lines.map((l: any) => l.id));
  const [waive, setWaive] = useState(false), [reason, setReason] = useState('');
  const [method, setMethod] = useState('cash'), [tendered, setTendered] = useState('');
  const [preview, setPreview] = useState<any>(null), [error, setError] = useState(''), [busy, setBusy] = useState(false);
  const key = useRef(newIdempotencyKey()); // una clave por intento de cobro: un reintento no duplica la factura
  useEffect(() => {
    if (!picked.length) { setPreview(null); return; }
    let active = true;
    api.get(`/hospitality/orders/${order.id}/preview?line_ids=${picked.join(',')}${waive ? '&no_legal_tip=1' : ''}`).then((p) => { if (active) { setPreview(p); setError(''); } }).catch((e) => { if (active) setError(e.message); });
    return () => { active = false; };
  }, [picked, waive, order.id]);
  const pay = async () => {
    setBusy(true); setError('');
    try {
      const body: any = { version: order.version, line_ids: picked, payments: [{ method, amount: preview.total }], no_legal_tip: waive, tip_waiver_reason: waive ? reason : undefined };
      if (method === 'cash' && tendered) body.cash_tendered = Number(tendered);
      onDone(await api.post(`/hospitality/orders/${order.id}/pay`, body, { idempotencyKey: key.current }));
    } catch (e: any) { setError(e.message); } finally { setBusy(false); }
  };
  const change = method === 'cash' && tendered && preview ? round2(Number(tendered) - preview.total) : null;
  return (
    <Modal title="Cobrar cuenta" onClose={onClose}>
      <div className="stack hosp-dialog hosp-pay">
        {error && <div role="alert"><ErrorBox error={error} /></div>}
        <fieldset className="stack hosp-pay-lines"><legend className="small muted">Qué se cobra (divide la cuenta eligiendo líneas)</legend>
          {lines.map((l: any) => <label key={l.id} className="row"><input type="checkbox" checked={picked.includes(l.id)} onChange={(e) => setPicked((p) => (e.target.checked ? [...p, l.id] : p.filter((x) => x !== l.id)))} /> {l.description} ×{l.quantity}</label>)}
        </fieldset>
        {preview && <dl className="hosp-totals"><div><dt>Subtotal</dt><dd>{money(preview.subtotal)}</dd></div><div><dt>ITBIS</dt><dd>{money(preview.itbis)}</dd></div>
          {preview.legal_tip_on && <div><dt>Propina legal 10 %</dt><dd>{money(preview.legal_tip)}</dd></div>}<div className="total"><dt>Total</dt><dd>{money(preview.total)}</dd></div></dl>}
        {preview?.legal_tip_on && <><label className="row"><input type="checkbox" checked={waive} onChange={(e) => setWaive(e.target.checked)} /> Quitar la propina legal en esta cuenta</label>
          {waive && <label className="field"><span>Motivo (obligatorio, queda auditado)</span><input className="input" value={reason} maxLength={200} onChange={(e) => setReason(e.target.value)} /></label>}</>}
        <div className="row wrap">
          <label className="field"><span>Método de pago</span><select className="input" value={method} onChange={(e) => setMethod(e.target.value)}><option value="cash">Efectivo</option><option value="card">Tarjeta</option><option value="transfer">Transferencia</option></select></label>
          {method === 'cash' && <label className="field"><span>Efectivo recibido</span><input className="input num" type="number" min={0} step="any" value={tendered} onChange={(e) => setTendered(e.target.value)} /></label>}
          {change != null && change >= 0 && <div><div className="small muted">Cambio</div><strong>{money(change)}</strong></div>}
        </div>
        <div className="row wrap hosp-pay-actions"><button className="btn" onClick={onClose}>Cancelar</button>
          <button className="btn primary" disabled={busy || !preview || !picked.length || (waive && !reason.trim())} onClick={pay}>{busy ? 'Cobrando…' : `Cobrar ${preview ? money(preview.total) : ''}`}</button></div>
      </div>
    </Modal>
  );
}

// ---------- Cocina y barra ----------
export function HospitalityKitchen() { return <Gate><Kitchen /></Gate>; }
function Kitchen() {
  const [kind, setKind] = useState(''), [tickets, setTickets] = useState<any[] | null>(null), [error, setError] = useState('');
  useEffect(() => {
    let active = true;
    const load = () => api.get<any[]>(`/hospitality/tickets${kind ? `?kind=${kind}` : ''}`).then((t) => active && setTickets(t)).catch((e) => active && setError(e.message));
    load(); const t = setInterval(load, 5000); // sondeo cada 5 s, sin WebSockets (1 vCPU)
    return () => { active = false; clearInterval(t); };
  }, [kind]);
  return (
    <div className="stack hosp hosp-workspace hosp-kitchen">
      <PageHeader title="Cocina y barra" sub="Comandas de cuentas abiertas; se actualiza cada 5 segundos." actions={<Link className="btn" to="/hosteleria">Cambiar de POS</Link>} />
      <div className="tabs" role="tablist">{[['', 'Todas'], ['restaurant', 'Restaurante'], ['bar', 'Bar']].map(([k, l]) => <button key={k} role="tab" aria-selected={kind === k} className={kind === k ? 'active' : ''} onClick={() => setKind(k)}>{l}</button>)}</div>
      {error && <ErrorBox error={error} />}
      {!tickets ? <Loading /> : !tickets.length ? <p className="muted">No hay comandas pendientes.</p> : <div className="hosp-tickets">{tickets.map((t) => (
        <article key={t.id} className={`card card-pad stack hosp-ticket ${t.kind === 'void' ? 'void' : ''}`}>
          <div className="row between"><strong>{t.table_name || t.tab_name}</strong><span className="small muted">{new Date(`${t.created_at}Z`).toLocaleTimeString('es-DO', { hour: '2-digit', minute: '2-digit' })}</span></div>
          {t.kind === 'void' && <span className="badge danger">ANULADO</span>}
          <ul>{t.lines.map((l: any) => <li key={l.id}><strong>{l.quantity}×</strong> {l.description}{l.note ? <em className="small muted"> · {l.note}</em> : null}</li>)}</ul>
          <span className="small muted">{t.waiter_name}</span>
        </article>))}</div>}
    </div>
  );
}

// ---------- Configuración ----------
export function HospitalitySetup() { return <Gate><Setup /></Gate>; }
function Setup() {
  const toast = useToast();
  const [layout, setLayout] = useState<any>(null), [settings, setSettings] = useState<any>(null), [error, setError] = useState('');
  const [area, setArea] = useState(''), [t, setT] = useState({ area_id: '', name: '', seats: '4' });
  const load = () => Promise.all([api.get('/hospitality/layout'), api.get('/hospitality/settings')]).then(([l, s]) => { setLayout(l); setSettings(s); }).catch((e) => setError(e.message));
  useEffect(() => { load(); }, []);
  const run = async (fn: () => Promise<any>, ok?: string) => { try { await fn(); if (ok) toast(ok); await load(); } catch (e: any) { toast(e.message, 'error'); } };
  if (!layout || !settings) return error ? <ErrorBox error={error} /> : <Loading />;
  return (
    <div className="stack hosp hosp-workspace hosp-setup">
      <PageHeader title="Salones y mesas" sub="Solo administradores." actions={<Link className="btn" to="/hosteleria">Volver</Link>} />
      <section className="card card-pad stack"><h2>Propina legal</h2>
        <label className="row"><input type="checkbox" checked={settings.legal_tip} onChange={(e) => run(() => api.put('/hospitality/settings', { legal_tip: e.target.checked }), 'Ajuste guardado')} />
          Aplicar la propina legal del 10 % automáticamente al cobrar (sobre el subtotal sin ITBIS)</label>
        <p className="small muted">Se puede quitar en una cuenta indicando el motivo. Confirma con tu contador antes de activarla.</p></section>
      <section className="card card-pad stack"><h2>Salones</h2>
        <form className="row wrap" onSubmit={(e) => { e.preventDefault(); if (area.trim()) run(async () => { await api.post('/hospitality/areas', { name: area }); setArea(''); }, 'Salón creado'); }}>
          <input className="input grow" aria-label="Nombre del salón" placeholder="Nombre del salón (Terraza, Salón principal…)" value={area} onChange={(e) => setArea(e.target.value)} maxLength={80} /><button className="btn primary" disabled={!area.trim()}>Añadir salón</button></form></section>
      <section className="card card-pad stack"><h2>Mesas</h2>
        <form className="row wrap" onSubmit={(e) => { e.preventDefault(); run(async () => { await api.post('/hospitality/tables', { area_id: Number(t.area_id), name: t.name, seats: Number(t.seats) }); setT({ ...t, name: '' }); }, 'Mesa creada'); }}>
          <select className="input" aria-label="Salón" required value={t.area_id} onChange={(e) => setT({ ...t, area_id: e.target.value })}><option value="">Salón…</option>{layout.areas.map((a: any) => <option key={a.id} value={a.id}>{a.name}</option>)}</select>
          <input className="input grow" aria-label="Nombre de la mesa" placeholder="Mesa 1" required value={t.name} onChange={(e) => setT({ ...t, name: e.target.value })} maxLength={40} />
          <input className="input num" aria-label="Asientos" type="number" min={1} max={100} value={t.seats} onChange={(e) => setT({ ...t, seats: e.target.value })} /><button className="btn primary">Añadir mesa</button></form>
        {layout.areas.map((a: any) => <div key={a.id}><h3 className="small muted">{a.name}</h3><div className="hosp-tables">{a.tables.map((m: any) => (
          <div key={m.id} className={`hosp-table ${m.active ? 'free' : 'off'}`}><strong>{m.name}</strong><span className="small">{m.seats} asientos{m.active ? '' : ' · inactiva'}</span>
            <button className="btn ghost sm" onClick={() => run(() => api.put(`/hospitality/tables/${m.id}`, { active: !m.active }))}>{m.active ? 'Desactivar' : 'Activar'}</button></div>))}</div></div>)}
      </section>
    </div>
  );
}
