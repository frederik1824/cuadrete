import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { Link, useNavigate, useParams } from 'react-router-dom';
import {
  ArrowLeft,
  Banknote,
  ChefHat,
  Clock3,
  CreditCard,
  Martini,
  Minus,
  MoveRight,
  Plus,
  RefreshCw,
  Search,
  Settings2,
  Trash2,
  Users,
  Utensils
} from 'lucide-react';
import { api, newIdempotencyKey } from '../lib/api';
import { money, round2 } from '../lib/format';
import { useCan } from '../lib/permissions';
import { useModule } from '../lib/modules';
import { useAuth } from '../lib/auth';
import { ErrorBox, Loading, Modal, PageHeader, SearchInput, useToast } from '../components/ui';
import '../hospitality.css';

// NM6b. El servidor es la fuente de verdad: precios, propina y totales salen de él (vista previa = cobro).
const KIND_LABEL: Record<string, string> = { restaurant: 'Restaurante', bar: 'Bar' };
const LINE_STATUS: Record<string, { label: string; badge: string }> = {
  pending: { label: 'Nueva', badge: 'gray' },
  sent: { label: 'Enviada', badge: 'blue' },
  void: { label: 'Anulada', badge: 'danger' }
};

// SQLite guarda UTC sin sufijo. No se muestra una duración si falta la fecha real.
function Elapsed({ openedAt }: { openedAt?: string }) {
  if (!openedAt) return null;
  const start = Date.parse(/(?:Z|[+-]\d{2}:\d{2})$/.test(openedAt) ? openedAt : `${openedAt.replace(' ', 'T')}Z`);
  if (!Number.isFinite(start)) return null;
  const minutes = Math.max(0, Math.floor((Date.now() - start) / 60000));
  return (
    <span className="hosp-elapsed">
      <Clock3 size={14} aria-hidden />
      {minutes < 60 ? `${minutes} min` : `${Math.floor(minutes / 60)} h ${minutes % 60} min`}
    </span>
  );
}

function Gate({ children }: { children: React.ReactNode }) {
  if (!useModule('hospitality_restaurant', 'hospitality_bar')) return (
    <div className="card card-pad stack hosp-notice">
      <div className="hosp-card-icon" style={{ margin: '0 auto' }}>
        <Utensils size={28} aria-hidden />
      </div>
      <h2>Módulo no contratado</h2>
      <p className="muted">El POS de restaurante y bar no está activado para tu empresa. Contacta a soporte para activarlo.</p>
      <Link className="btn primary" to="/ayuda/nuevo">Contactar a soporte</Link>
    </div>
  );
  return <>{children}</>;
}
const hasKind = (company: any, kind: string) => company?.modules?.[kind === 'bar' ? 'hospitality_bar' : 'hospitality_restaurant'] === true;

/** Turno abierto del usuario (se abre en el POS de caja). */
function useShift() {
  const [shift, setShift] = useState<any | undefined>(undefined);
  useEffect(() => {
    api.get('/pos/shifts/current').then(setShift).catch(() => setShift(null));
  }, []);
  return shift;
}

function NoShift() {
  return (
    <div className="card card-pad stack hosp-notice">
      <div className="hosp-card-icon" style={{ margin: '0 auto' }}>
        <Clock3 size={28} aria-hidden />
      </div>
      <h2>Abre un turno de caja</h2>
      <p className="muted">Para tomar y cobrar cuentas necesitas un turno abierto. El turno se abre en el punto de venta de caja.</p>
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
    hasKind(company, 'restaurant') && {
      to: '/hosteleria/restaurante',
      icon: <Utensils size={24} />,
      title: 'POS Restaurante',
      text: 'Mesas por salón, comandas a cocina y división de cuentas.'
    },
    hasKind(company, 'bar') && {
      to: '/hosteleria/bar',
      icon: <Martini size={24} />,
      title: 'POS Bar',
      text: 'Cuentas abiertas por cliente, barra rápida y transferencia a mesa.'
    },
    {
      to: '/hosteleria/cocina',
      icon: <ChefHat size={24} />,
      title: 'Cocina y barra (KDS)',
      text: 'Pantalla de comandas en tiempo real con actualización continua.'
    },
    admin && {
      to: '/hosteleria/configuracion',
      icon: <Settings2 size={24} />,
      title: 'Salones y mesas',
      text: 'Configura distribución de mesas, áreas y propina legal del 10 %.'
    },
  ].filter(Boolean) as any[];

  return (
    <div className="stack hosp">
      <PageHeader
        title="Puntos de venta especializados"
        sub="Hostelería gastronómica y de barra conectada en tiempo real."
      />
      <div className="hosp-cards">
        {cards.map((c) => (
          <Link key={c.to} to={c.to} className="hosp-card">
            <div className="hosp-card-icon">{c.icon}</div>
            <strong>{c.title}</strong>
            <span className="small muted">{c.text}</span>
          </Link>
        ))}
      </div>
      <p className="small muted">La venta rápida de mostrador sigue disponible en <Link to="/pos">Caja / Punto de venta</Link>.</p>
    </div>
  );
}

// ---------- Mapa de mesas / cuentas de barra ----------
export function HospitalityFloor({ kind }: { kind: 'restaurant' | 'bar' }) { return <Gate><Floor kind={kind} /></Gate>; }
function Floor({ kind }: { kind: 'restaurant' | 'bar' }) {
  const { company } = useAuth();
  const nav = useNavigate();
  const toast = useToast();
  const shift = useShift();
  const [layout, setLayout] = useState<any>(null);
  const [orders, setOrders] = useState<any[]>([]);
  const [error, setError] = useState('');
  const [selectedArea, setSelectedArea] = useState<number | null>(null);
  const [asking, setAsking] = useState<any>(null);
  const [guests, setGuests] = useState('2');
  const [tab, setTab] = useState('');

  const load = useCallback(() => {
    Promise.all([api.get('/hospitality/layout'), api.get<any[]>('/hospitality/orders?status=open')])
      .then(([l, o]) => {
        setLayout(l);
        setOrders(o.filter((x) => x.kind === kind));
      })
      .catch((e) => setError(e.message));
  }, [kind]);

  useEffect(() => {
    load();
    const t = setInterval(load, 10000);
    return () => clearInterval(t);
  }, [load]);

  const areas = (layout?.areas || []).filter((a: any) => a.active && a.tables.some((t: any) => t.active));
  const tables = areas.flatMap((a: any) => a.tables.filter((t: any) => t.active));
  const visibleArea = areas.some((a: any) => a.id === selectedArea) ? selectedArea : null;

  const occupiedCount = tables.filter((t: any) => t.status === 'occupied').length;
  const freeCount = tables.filter((t: any) => t.status === 'free').length;
  const occupancyRate = tables.length > 0 ? Math.round((occupiedCount / tables.length) * 100) : 0;

  if (!hasKind(company, kind)) return <ErrorBox error={`El POS ${KIND_LABEL[kind]} no está contratado.`} />;
  if (shift === undefined) return <Loading />;
  if (!shift) return <NoShift />;

  const open = async (body: Record<string, unknown>) => {
    try {
      const o = await api.post('/hospitality/orders', { kind, shift_id: shift.id, ...body });
      nav(`/hosteleria/cuenta/${o.id}`);
    } catch (e: any) {
      toast(e.message, 'error');
      load();
    }
  };

  return (
    <div className={`stack hosp hosp-workspace hosp-floor hosp-${kind}`}>
      <PageHeader
        title={`POS ${KIND_LABEL[kind]}`}
        sub={`Turno abierto #${shift.id || ''} · ${orders.length} ${orders.length === 1 ? 'cuenta activa' : 'cuentas activas'}`}
        actions={
          <div className="row wrap">
            <button type="button" className="btn sm" onClick={load} title="Refrescar mesas">
              <RefreshCw size={15} aria-hidden /> Refrescar
            </button>
            <Link className="btn sm" to="/hosteleria">Cambiar de POS</Link>
          </div>
        }
      />
      {error && <ErrorBox error={error} />}

      {/* KPI Stats Banner */}
      <div className="hosp-kpis" aria-label="Resumen operativo del turno">
        {kind === 'restaurant' ? (
          <>
            <div className="hosp-kpi">
              <span className="hosp-kpi-label"><Utensils size={14} aria-hidden /> Mesas totales</span>
              <span className="hosp-kpi-val">{layout ? tables.length : '—'}</span>
              <span className="hosp-kpi-sub">{areas.length} salones activos</span>
            </div>
            <div className="hosp-kpi">
              <span className="hosp-kpi-label"><Users size={14} aria-hidden /> Mesas ocupadas</span>
              <span className="hosp-kpi-val" style={{ color: 'var(--blue)' }}>{layout ? occupiedCount : '—'}</span>
              <span className="hosp-kpi-sub">{occupancyRate}% de ocupación</span>
            </div>
            <div className="hosp-kpi">
              <span className="hosp-kpi-label"><Users size={14} aria-hidden /> Mesas libres</span>
              <span className="hosp-kpi-val" style={{ color: 'var(--green)' }}>{layout ? freeCount : '—'}</span>
              <span className="hosp-kpi-sub">Listas para servicio</span>
            </div>
            <div className="hosp-kpi">
              <span className="hosp-kpi-label"><Clock3 size={14} aria-hidden /> Cuentas abiertas</span>
              <span className="hosp-kpi-val" style={{ color: 'var(--amber)' }}>{layout ? orders.length : '—'}</span>
              <span className="hosp-kpi-sub">Comandas en proceso</span>
            </div>
          </>
        ) : (
          <>
            <div className="hosp-kpi">
              <span className="hosp-kpi-label"><Martini size={14} aria-hidden /> Cuentas de barra</span>
              <span className="hosp-kpi-val" style={{ color: 'var(--amber)' }}>{layout ? orders.length : '—'}</span>
              <span className="hosp-kpi-sub">Abiertas en este turno</span>
            </div>
            <div className="hosp-kpi">
              <span className="hosp-kpi-label"><Utensils size={14} aria-hidden /> Mesas salón</span>
              <span className="hosp-kpi-val">{layout ? tables.length : '—'}</span>
              <span className="hosp-kpi-sub">{occupiedCount} ocupadas / {freeCount} libres</span>
            </div>
            <div className="hosp-kpi">
              <span className="hosp-kpi-label"><Clock3 size={14} aria-hidden /> Estado del turno</span>
              <span className="hosp-kpi-val" style={{ color: 'var(--green)', fontSize: '20px' }}>Activo</span>
              <span className="hosp-kpi-sub">Caja abierta</span>
            </div>
          </>
        )}
      </div>

      {/* Bar: Crear cuenta rápida */}
      {kind === 'bar' && (
        <form
          className="hosp-new-tab"
          onSubmit={(e) => {
            e.preventDefault();
            if (tab.trim()) {
              open({ tab_name: tab.trim() });
              setTab('');
            }
          }}
        >
          <label className="field grow">
            <span className="row" style={{ gap: 6 }}>
              <Martini size={15} aria-hidden /> <strong>Nueva cuenta de barra</strong>
            </span>
            <input
              className="input"
              aria-label="Nombre de la cuenta de barra"
              placeholder="Nombre del cliente, asiento o referencia de barra"
              value={tab}
              onChange={(e) => setTab(e.target.value)}
              maxLength={60}
            />
          </label>
          <button className="btn primary" disabled={!tab.trim()}>
            <Plus size={18} aria-hidden /> Abrir cuenta
          </button>
        </form>
      )}

      {/* Lista de cuentas abiertas */}
      {(orders.length > 0 || kind === 'bar') && (
        <section className="card card-pad stack hosp-open-accounts">
          <div className="row between wrap">
            <h2>Cuentas abiertas ({orders.length})</h2>
            {orders.length > 0 && <span className="small muted">Toca para gestionar productos o cobrar</span>}
          </div>
          {!orders.length && layout && (
            <p className="muted hosp-empty">No hay cuentas abiertas actualmente. Escribe un nombre para abrir la primera.</p>
          )}
          <div className="hosp-tabs">
            {orders.map((o) => (
              <Link key={o.id} to={`/hosteleria/cuenta/${o.id}`} className="hosp-tab">
                <div>
                  <div className="row between wrap" style={{ marginBottom: 6 }}>
                    <span className="hosp-tab-title">{o.table_name || o.tab_name}</span>
                    <span className="badge blue">Abierta</span>
                  </div>
                  {o.waiter_name && <span className="small muted">Atendido por {o.waiter_name}</span>}
                </div>
                <div className="hosp-tab-detail">
                  <Elapsed openedAt={o.opened_at} />
                  <span className="hosp-table-balance">{o.pending_lines} líneas por cobrar</span>
                </div>
              </Link>
            ))}
          </div>
        </section>
      )}

      {/* Salones y mesas */}
      {!layout ? (
        <Loading />
      ) : (
        <>
          {areas.length > 0 && (
            <div className="hosp-areas" role="group" aria-label="Salones del local">
              <button
                type="button"
                className={`hosp-area-btn ${visibleArea === null ? 'active' : ''}`}
                aria-pressed={visibleArea === null}
                onClick={() => setSelectedArea(null)}
              >
                Todos los salones
                <span className="hosp-area-count">{tables.length}</span>
              </button>
              {areas.map((a: any) => {
                const activeTables = a.tables.filter((t: any) => t.active);
                const occupiedInArea = activeTables.filter((t: any) => t.status === 'occupied').length;
                return (
                  <button
                    key={a.id}
                    type="button"
                    className={`hosp-area-btn ${visibleArea === a.id ? 'active' : ''}`}
                    aria-pressed={visibleArea === a.id}
                    onClick={() => setSelectedArea(a.id)}
                  >
                    {a.name}
                    <span className="hosp-area-count">{occupiedInArea}/{activeTables.length}</span>
                  </button>
                );
              })}
            </div>
          )}

          {areas
            .filter((a: any) => visibleArea === null || a.id === visibleArea)
            .map((a: any) => {
              const activeTables = a.tables.filter((t: any) => t.active);
              const occCount = activeTables.filter((t: any) => t.status === 'occupied').length;
              return (
                <section key={a.id} className="card card-pad stack hosp-room">
                  <div className="hosp-room-head">
                    <h2>{a.name}</h2>
                    <span className="small muted">{occCount} ocupadas de {activeTables.length} mesas</span>
                  </div>
                  <div className="hosp-tables">
                    {activeTables.map((t: any) => {
                      const isFree = t.status === 'free';
                      return (
                        <button
                          key={t.id}
                          type="button"
                          className={`hosp-table ${t.status}`}
                          aria-label={`${t.name}, ${isFree ? 'libre' : 'ocupada'}`}
                          onClick={() => {
                            if (t.order) {
                              nav(`/hosteleria/cuenta/${t.order.id}`);
                            } else {
                              setGuests(String(t.seats || 2));
                              setAsking(t);
                            }
                          }}
                        >
                          <div>
                            <div className="hosp-table-top">
                              <span className={`badge ${isFree ? 'success' : 'blue'}`}>
                                {isFree ? 'Libre' : 'Ocupada'}
                              </span>
                              <span className="hosp-table-seats">
                                <Users size={13} aria-hidden /> {t.seats}
                              </span>
                            </div>
                            <div className="hosp-table-name">{t.name}</div>
                            {isFree && <span className="hosp-table-action">Tocar para abrir</span>}
                          </div>
                          {t.order && (
                            <div className="hosp-table-bottom">
                              <div className="row between wrap">
                                <span className="small muted">{t.order.guests} pax</span>
                                <Elapsed openedAt={orders.find((o) => o.id === t.order.id)?.opened_at} />
                              </div>
                              <span className="hosp-table-balance">
                                {t.order.pending_lines} {t.order.pending_lines === 1 ? 'línea' : 'líneas'} por cobrar
                              </span>
                            </div>
                          )}
                        </button>
                      );
                    })}
                  </div>
                </section>
              );
            })}

          {!areas.length && kind === 'restaurant' && (
            <p className="muted hosp-empty">
              No hay mesas activas configuradas. Un administrador puede crearlas en{' '}
              <Link to="/hosteleria/configuracion">Salones y mesas</Link>.
            </p>
          )}
        </>
      )}

      {/* Modal para abrir mesa */}
      {asking && (
        <Modal title={`Abrir ${asking.name}`} onClose={() => setAsking(null)}>
          <form
            className="stack hosp-dialog"
            onSubmit={(e) => {
              e.preventDefault();
              const target = asking;
              setAsking(null);
              open({ table_id: target.id, guests: Number(guests) || 1 });
            }}
          >
            <label className="field">
              <span>Número de comensales (pax)</span>
              <div className="row" style={{ gap: 8 }}>
                <button
                  type="button"
                  className="btn"
                  onClick={() => setGuests((g) => String(Math.max(1, (Number(g) || 1) - 1)))}
                  aria-label="Menos comensales"
                >
                  <Minus size={16} />
                </button>
                <input
                  className="input num grow"
                  type="number"
                  min={1}
                  max={200}
                  autoFocus
                  value={guests}
                  onChange={(e) => setGuests(e.target.value)}
                />
                <button
                  type="button"
                  className="btn"
                  onClick={() => setGuests((g) => String((Number(g) || 1) + 1))}
                  aria-label="Más comensales"
                >
                  <Plus size={16} />
                </button>
              </div>
            </label>
            <div className="row wrap hosp-pay-actions">
              <button type="button" className="btn" onClick={() => setAsking(null)}>
                Cancelar
              </button>
              <button className="btn primary">Abrir mesa y ordenar</button>
            </div>
          </form>
        </Modal>
      )}
    </div>
  );
}

// ---------- Cuenta / Pedido ----------
export function HospitalityOrder() { return <Gate><OrderScreen /></Gate>; }
function OrderScreen() {
  const { id } = useParams();
  const nav = useNavigate();
  const toast = useToast();
  const writable = useCan()('hospitality', 'write');
  const [order, setOrder] = useState<any>(null);
  const [catalog, setCatalog] = useState<any>(null);
  const [error, setError] = useState('');
  const [q, setQ] = useState('');
  const [cat, setCat] = useState<number | null>(null);
  const [busy, setBusy] = useState(false);
  const [paying, setPaying] = useState(false);
  const [moving, setMoving] = useState(false);
  const sendKey = useRef(newIdempotencyKey());

  const reload = useCallback(() => {
    return api.get(`/hospitality/orders/${id}`).then(setOrder).catch((e) => setError(e.message));
  }, [id]);

  useEffect(() => {
    reload();
    api.get('/hospitality/catalog').then(setCatalog).catch((e) => setError(e.message));
  }, [reload]);

  // Toda operación manda la versión vista; si otro usuario cambió la cuenta, se recarga.
  const act = async (fn: () => Promise<any>) => {
    setBusy(true);
    try {
      const r = await fn();
      if (r?.lines) setOrder(r);
      else if (r?.order) setOrder(r.order);
    } catch (e: any) {
      toast(e.message, 'error');
      await reload();
    } finally {
      setBusy(false);
    }
  };

  const items = useMemo(() => {
    return (catalog?.items || [])
      .filter((i: any) => (!cat || i.category_id === cat) && (!q || i.name.toLowerCase().includes(q.toLowerCase())))
      .slice(0, 120);
  }, [catalog, cat, q]);

  if (error && !order) return <ErrorBox error={error} />;
  if (!order || !catalog) return <Loading />;

  const isOpen = order.status === 'open';
  const editable = writable && isOpen;
  const live = order.lines.filter((l: any) => l.status !== 'void' && !l.bill_id);
  const pendingNew = order.lines.filter((l: any) => l.status === 'pending').length;
  const v = order.version;
  const back = order.kind === 'bar' ? '/hosteleria/bar' : '/hosteleria/restaurante';

  return (
    <div className="stack hosp hosp-workspace">
      <PageHeader
        title={
          <div className="row wrap" style={{ alignItems: 'center', gap: 10 }}>
            <span>Cuenta de {order.table_name || order.tab_name}</span>
            <span className={`badge ${isOpen ? 'success' : order.status === 'closed' ? 'gray' : 'danger'}`}>
              {isOpen ? 'Abierta' : order.status === 'closed' ? 'Cobrada' : 'Anulada'}
            </span>
          </div>
        }
        sub={`${KIND_LABEL[order.kind]} · ${order.guests} ${order.guests === 1 ? 'comensal' : 'comensales'} · ${live.length} líneas vivas`}
        actions={
          <Link className="btn" to={back}>
            <ArrowLeft size={16} aria-hidden /> Volver a {order.kind === 'bar' ? 'barra' : 'mesas'}
          </Link>
        }
      />
      {error && <ErrorBox error={error} />}

      <div className={`hosp-order ${!editable ? 'hosp-order-readonly' : ''}`}>
        {/* Catálogo / Menú táctil */}
        {editable && (
          <section className="card card-pad stack hosp-menu" aria-label="Menú y Catálogo">
            <div className="hosp-menu-head">
              <h2>Menú y Catálogo</h2>
              <span className="small muted">{items.length} productos</span>
            </div>
            <SearchInput value={q} onChange={setQ} placeholder="Buscar plato, bebida o ingrediente…" aria-label="Buscar producto" />
            <div className="hosp-cats" role="group" aria-label="Categorías de menú">
              <button
                type="button"
                className={`btn sm ${!cat ? 'primary' : ''}`}
                aria-pressed={!cat}
                onClick={() => setCat(null)}
              >
                Todos
              </button>
              {catalog.categories.map((c: any) => (
                <button
                  key={c.id}
                  type="button"
                  className={`btn sm ${cat === c.id ? 'primary' : ''}`}
                  aria-pressed={cat === c.id}
                  onClick={() => setCat(c.id)}
                >
                  {c.name}
                </button>
              ))}
            </div>
            <div className="hosp-items">
              {items.map((i: any) => (
                <button
                  key={i.id}
                  type="button"
                  className="hosp-item"
                  disabled={busy}
                  onClick={() =>
                    act(() =>
                      api.post(`/hospitality/orders/${order.id}/lines`, {
                        item_id: i.id,
                        quantity: 1,
                        version: v
                      })
                    )
                  }
                >
                  <strong>{i.name}</strong>
                  <div className="row between" style={{ alignItems: 'baseline' }}>
                    <span className="hosp-item-price">{money(i.price)}</span>
                    {i.unit && <span className="small muted">{i.unit}</span>}
                  </div>
                </button>
              ))}
              {!items.length && <p className="muted hosp-empty">Sin productos en esta categoría o búsqueda.</p>}
            </div>
          </section>
        )}

        {/* Comanda / Pedido */}
        <section className="card card-pad stack hosp-lines" aria-label="Cuenta y comanda">
          <div className="hosp-order-heading">
            <div className="row" style={{ gap: 8, alignItems: 'center' }}>
              <h2>Pedido</h2>
              <span className="badge gray">{order.lines.length} {order.lines.length === 1 ? 'ítem' : 'ítems'}</span>
            </div>
            <Elapsed openedAt={order.opened_at} />
          </div>

          {!order.lines.length ? (
            <p className="muted hosp-empty">Toca cualquier producto del catálogo para añadirlo a la cuenta.</p>
          ) : (
            <ul className="hosp-line-list">
              {order.lines.map((l: any) => {
                const isPending = l.status === 'pending';
                const isSent = l.status === 'sent';
                const isVoid = l.status === 'void';
                return (
                  <li key={l.id} className={`hosp-line ${isVoid ? 'void' : ''}`}>
                    <div className="hosp-line-head">
                      <span className="hosp-line-title">{l.description}</span>
                      <div className="row" style={{ gap: 6, alignItems: 'center' }}>
                        <span className={`badge ${LINE_STATUS[l.status]?.badge || 'gray'}`}>
                          {l.bill_id ? 'Cobrada' : LINE_STATUS[l.status]?.label || l.status}
                        </span>
                        <span className="hosp-stepper-val">×{l.quantity}</span>
                      </div>
                    </div>

                    {l.note && <div className="small muted" style={{ fontStyle: 'italic' }}>Nota: {l.note}</div>}

                    {/* Controles para líneas pendientes de enviar */}
                    {editable && !l.bill_id && isPending && (
                      <div className="hosp-line-ctrls">
                        <div className="hosp-stepper">
                          <button
                            type="button"
                            className="btn"
                            aria-label={`Menos ${l.description}`}
                            disabled={busy || l.quantity <= 1}
                            onClick={() =>
                              act(() =>
                                api.put(`/hospitality/orders/${order.id}/lines/${l.id}`, {
                                  quantity: l.quantity - 1,
                                  version: v
                                })
                              )
                            }
                          >
                            <Minus size={14} />
                          </button>
                          <span className="hosp-stepper-val">{l.quantity}</span>
                          <button
                            type="button"
                            className="btn"
                            aria-label={`Más ${l.description}`}
                            disabled={busy}
                            onClick={() =>
                              act(() =>
                                api.put(`/hospitality/orders/${order.id}/lines/${l.id}`, {
                                  quantity: l.quantity + 1,
                                  version: v
                                })
                              )
                            }
                          >
                            <Plus size={14} />
                          </button>
                        </div>
                        <input
                          className="input sm grow"
                          aria-label={`Nota para ${l.description}`}
                          placeholder="Nota (sin cebolla, término medio…)"
                          defaultValue={l.note || ''}
                          maxLength={200}
                          onBlur={(e) => {
                            if ((e.target.value || null) !== (l.note || null)) {
                              act(() =>
                                api.put(`/hospitality/orders/${order.id}/lines/${l.id}`, {
                                  note: e.target.value,
                                  version: v
                                })
                              );
                            }
                          }}
                        />
                        <button
                          type="button"
                          className="btn ghost sm"
                          aria-label={`Quitar ${l.description}`}
                          disabled={busy}
                          onClick={() =>
                            act(() =>
                              api.del(`/hospitality/orders/${order.id}/lines/${l.id}?version=${v}`)
                            )
                          }
                        >
                          <Trash2 size={16} />
                        </button>
                      </div>
                    )}

                    {/* Botón anular para líneas ya enviadas a cocina */}
                    {editable && !l.bill_id && isSent && (
                      <div className="row between" style={{ marginTop: 4 }}>
                        <span className="small muted">Enviada a cocina</span>
                        <button
                          type="button"
                          className="btn ghost sm"
                          style={{ color: 'var(--red)' }}
                          disabled={busy}
                          onClick={() => {
                            const reason = prompt('Motivo de la anulación (se avisa a cocina):');
                            if (reason?.trim()) {
                              act(() =>
                                api.post(`/hospitality/orders/${order.id}/lines/${l.id}/void`, {
                                  reason,
                                  version: v
                                })
                              );
                            }
                          }}
                        >
                          Anular línea
                        </button>
                      </div>
                    )}
                  </li>
                );
              })}
            </ul>
          )}

          {editable && (
            <div className="small muted hosp-payment-hint">
              El total, ITBIS y propina legal se calculan al momento de cobrar. Puedes dividir la cuenta seleccionando líneas.
            </div>
          )}

          {editable && (
            <div className="hosp-actions">
              <button
                type="button"
                className="btn hosp-send-btn"
                disabled={busy || !pendingNew}
                onClick={() =>
                  act(async () => {
                    const r = await api.post(
                      `/hospitality/orders/${order.id}/send`,
                      { version: v },
                      { idempotencyKey: sendKey.current }
                    );
                    sendKey.current = newIdempotencyKey();
                    toast('Comanda enviada a cocina');
                    return r;
                  })
                }
              >
                Enviar comanda a cocina {pendingNew ? `(${pendingNew} nuevas)` : ''}
              </button>
              <button
                type="button"
                className="btn primary"
                disabled={busy || !live.length}
                onClick={() => setPaying(true)}
              >
                Cobrar cuenta
              </button>
              <button
                type="button"
                className="btn"
                disabled={busy}
                onClick={() => setMoving(true)}
              >
                Pasar a mesa
              </button>
              <button
                type="button"
                className="btn danger"
                style={{ gridColumn: '1 / -1' }}
                disabled={busy}
                onClick={async () => {
                  const reason = prompt('Motivo para anular toda la cuenta:');
                  if (!reason?.trim()) return;
                  await act(() => api.post(`/hospitality/orders/${order.id}/void`, { reason, version: v }));
                  nav(back);
                }}
              >
                Anular cuenta completa
              </button>
            </div>
          )}
        </section>
      </div>

      {paying && (
        <PayModal
          order={order}
          onClose={() => setPaying(false)}
          onDone={(r) => {
            setPaying(false);
            toast(`Factura ${r.number} registrada exitosamente`);
            if (r.order_closed) nav(back);
            else reload();
          }}
        />
      )}
      {moving && (
        <MoveModal
          order={order}
          onClose={() => setMoving(false)}
          onDone={() => {
            setMoving(false);
            reload();
          }}
        />
      )}
    </div>
  );
}

function MoveModal({ order, onClose, onDone }: { order: any; onClose: () => void; onDone: () => void }) {
  const toast = useToast();
  const [layout, setLayout] = useState<any>(null);
  useEffect(() => {
    api.get('/hospitality/layout').then(setLayout);
  }, []);
  const free = (layout?.areas || []).flatMap((a: any) =>
    a.tables
      .filter((t: any) => t.active && t.status === 'free')
      .map((t: any) => ({ ...t, area: a.name }))
  );

  return (
    <Modal title={`Pasar cuenta de ${order.table_name || order.tab_name} a otra mesa`} onClose={onClose}>
      <div className="stack hosp-dialog">
        {!layout ? (
          <Loading />
        ) : !free.length ? (
          <p className="muted hosp-empty">No hay mesas libres actualmente en ningún salón.</p>
        ) : (
          <div className="hosp-tables hosp-dialog">
            {free.map((t: any) => (
              <button
                key={t.id}
                type="button"
                className="hosp-table free"
                onClick={async () => {
                  try {
                    await api.post(`/hospitality/orders/${order.id}/transfer`, {
                      table_id: t.id,
                      version: order.version
                    });
                    toast(`Cuenta transferida a ${t.name}`);
                    onDone();
                  } catch (e: any) {
                    toast(e.message, 'error');
                  }
                }}
              >
                <div>
                  <span className="badge success">Libre</span>
                  <div className="hosp-table-name" style={{ marginTop: 6 }}>{t.name}</div>
                  <span className="small muted">{t.area}</span>
                </div>
                <div className="hosp-table-bottom">
                  <span className="small muted">{t.seats} asientos</span>
                  <span className="hosp-table-action">Tocar para transferir</span>
                </div>
              </button>
            ))}
          </div>
        )}
      </div>
    </Modal>
  );
}

function PayModal({ order, onClose, onDone }: { order: any; onClose: () => void; onDone: (r: any) => void }) {
  const lines = order.lines.filter((l: any) => l.status !== 'void' && !l.bill_id);
  const [picked, setPicked] = useState<number[]>(lines.map((l: any) => l.id));
  const [waive, setWaive] = useState(false);
  const [reason, setReason] = useState('');
  const [method, setMethod] = useState('cash');
  const [tendered, setTendered] = useState('');
  const [preview, setPreview] = useState<any>(null);
  const [error, setError] = useState('');
  const [busy, setBusy] = useState(false);
  const key = useRef(newIdempotencyKey()); // una clave por intento de cobro: un reintento no duplica la factura

  useEffect(() => {
    if (!picked.length) {
      setPreview(null);
      return;
    }
    let active = true;
    api.get(`/hospitality/orders/${order.id}/preview?line_ids=${picked.join(',')}${waive ? '&no_legal_tip=1' : ''}`)
      .then((p) => {
        if (active) {
          setPreview(p);
          setError('');
        }
      })
      .catch((e) => {
        if (active) setError(e.message);
      });
    return () => {
      active = false;
    };
  }, [picked, waive, order.id]);

  const pay = async () => {
    setBusy(true);
    setError('');
    try {
      const body: any = {
        version: order.version,
        line_ids: picked,
        payments: [{ method, amount: preview.total }],
        no_legal_tip: waive,
        tip_waiver_reason: waive ? reason : undefined
      };
      if (method === 'cash' && tendered) body.cash_tendered = Number(tendered);
      onDone(await api.post(`/hospitality/orders/${order.id}/pay`, body, { idempotencyKey: key.current }));
    } catch (e: any) {
      setError(e.message);
    } finally {
      setBusy(false);
    }
  };

  const change = method === 'cash' && tendered && preview ? round2(Number(tendered) - preview.total) : null;
  const allPicked = picked.length === lines.length;

  return (
    <Modal title={`Cobrar cuenta — ${order.table_name || order.tab_name}`} onClose={onClose}>
      <div className="stack hosp-dialog hosp-pay">
        {error && <div role="alert"><ErrorBox error={error} /></div>}

        {/* División de cuentas / Selección de líneas */}
        <fieldset className="stack hosp-pay-lines">
          <div className="row between wrap">
            <legend className="small muted">
              Líneas a cobrar (divide la cuenta seleccionando ítems)
            </legend>
            <button
              type="button"
              className="btn ghost sm"
              onClick={() => setPicked(allPicked ? [] : lines.map((l: any) => l.id))}
            >
              {allPicked ? 'Desmarcar todas' : 'Seleccionar todas'}
            </button>
          </div>
          {lines.map((l: any) => (
            <label key={l.id} className="row between wrap">
              <span className="row" style={{ gap: 8, alignItems: 'center' }}>
                <input
                  type="checkbox"
                  checked={picked.includes(l.id)}
                  onChange={(e) =>
                    setPicked((p) => (e.target.checked ? [...p, l.id] : p.filter((x) => x !== l.id)))
                  }
                />
                <span>{l.description}</span>
              </span>
              <span className="badge gray">×{l.quantity}</span>
            </label>
          ))}
        </fieldset>

        {/* Resumen de totales */}
        {preview && (
          <dl className="hosp-totals">
            <div>
              <dt>Subtotal</dt>
              <dd>{money(preview.subtotal)}</dd>
            </div>
            <div>
              <dt>ITBIS</dt>
              <dd>{money(preview.itbis)}</dd>
            </div>
            {preview.legal_tip_on && (
              <div>
                <dt>Propina legal (10 %)</dt>
                <dd>{money(preview.legal_tip)}</dd>
              </div>
            )}
            <div className="total">
              <dt>Total a pagar</dt>
              <dd>{money(preview.total)}</dd>
            </div>
          </dl>
        )}

        {/* Exoneración de propina legal si está configurada */}
        {preview?.legal_tip_on && (
          <div className="stack" style={{ gap: 8 }}>
            <label className="row" style={{ alignItems: 'center', gap: 8 }}>
              <input type="checkbox" checked={waive} onChange={(e) => setWaive(e.target.checked)} />
              <span>Quitar la propina legal en esta cuenta</span>
            </label>
            {waive && (
              <label className="field">
                <span>Motivo de exoneración (obligatorio, queda auditado)</span>
                <input
                  className="input"
                  placeholder="Ej: Consumo para llevar, acuerdo comercial…"
                  value={reason}
                  maxLength={200}
                  onChange={(e) => setReason(e.target.value)}
                />
              </label>
            )}
          </div>
        )}

        {/* Métodos de pago */}
        <div className="stack" style={{ gap: 8 }}>
          <span className="small muted">Método de pago</span>
          <div className="hosp-pay-methods">
            <button
              type="button"
              className={`hosp-pay-method-btn ${method === 'cash' ? 'active' : ''}`}
              onClick={() => setMethod('cash')}
            >
              <Banknote size={20} aria-hidden />
              <span>Efectivo</span>
            </button>
            <button
              type="button"
              className={`hosp-pay-method-btn ${method === 'card' ? 'active' : ''}`}
              onClick={() => setMethod('card')}
            >
              <CreditCard size={20} aria-hidden />
              <span>Tarjeta</span>
            </button>
            <button
              type="button"
              className={`hosp-pay-method-btn ${method === 'transfer' ? 'active' : ''}`}
              onClick={() => setMethod('transfer')}
            >
              <MoveRight size={20} aria-hidden />
              <span>Transferencia</span>
            </button>
          </div>
        </div>

        {method === 'cash' && (
          <div className="row wrap" style={{ alignItems: 'flex-end', gap: 12 }}>
            <label className="field grow">
              <span>Efectivo recibido</span>
              <input
                className="input num"
                type="number"
                min={0}
                step="any"
                placeholder="0.00"
                value={tendered}
                onChange={(e) => setTendered(e.target.value)}
              />
            </label>
            {change != null && change >= 0 && (
              <div className="card card-pad" style={{ padding: '10px 16px', background: 'var(--green-bg)', borderColor: 'var(--green-border)' }}>
                <span className="small muted" style={{ color: 'var(--green)' }}>Cambio / Devuelta</span>
                <div style={{ fontSize: '18px', fontWeight: 750, color: 'var(--green)' }}>{money(change)}</div>
              </div>
            )}
          </div>
        )}

        <div className="row wrap hosp-pay-actions">
          <button type="button" className="btn" onClick={onClose}>
            Cancelar
          </button>
          <button
            type="button"
            className="btn primary"
            disabled={busy || !preview || !picked.length || (waive && !reason.trim())}
            onClick={pay}
          >
            {busy ? 'Cobrando…' : `Cobrar ${preview ? money(preview.total) : ''}`}
          </button>
        </div>
      </div>
    </Modal>
  );
}

// ---------- Cocina y barra (KDS) ----------
export function HospitalityKitchen() { return <Gate><Kitchen /></Gate>; }
function Kitchen() {
  const [kind, setKind] = useState('');
  const [tickets, setTickets] = useState<any[] | null>(null);
  const [error, setError] = useState('');

  useEffect(() => {
    let active = true;
    const load = () =>
      api.get<any[]>(`/hospitality/tickets${kind ? `?kind=${kind}` : ''}`)
        .then((t) => active && setTickets(t))
        .catch((e) => active && setError(e.message));

    load();
    const t = setInterval(load, 5000); // sondeo cada 5 s, sin WebSockets (1 vCPU)
    return () => {
      active = false;
      clearInterval(t);
    };
  }, [kind]);

  return (
    <div className="stack hosp hosp-workspace hosp-kitchen">
      <PageHeader
        title="Cocina y barra (KDS)"
        sub="Comandas activas enviadas por mozos y camareros. Actualización en tiempo real."
        actions={<Link className="btn" to="/hosteleria">Cambiar de POS</Link>}
      />
      <div className="tabs" role="tablist">
        {[
          ['', 'Todas las comandas'],
          ['restaurant', 'Restaurante'],
          ['bar', 'Barra']
        ].map(([k, l]) => (
          <button
            key={k}
            role="tab"
            aria-selected={kind === k}
            className={kind === k ? 'active' : ''}
            onClick={() => setKind(k)}
          >
            {l}
          </button>
        ))}
      </div>
      {error && <ErrorBox error={error} />}

      {!tickets ? (
        <Loading />
      ) : !tickets.length ? (
        <div className="card card-pad stack hosp-notice">
          <ChefHat size={32} aria-hidden style={{ margin: '0 auto', color: 'var(--muted)' }} />
          <h2>No hay comandas pendientes</h2>
          <p className="muted">Las órdenes enviadas desde el POS de restaurante o bar aparecerán automáticamente aquí.</p>
        </div>
      ) : (
        <div className="hosp-tickets">
          {tickets.map((t) => (
            <article key={t.id} className={`hosp-ticket ${t.kind === 'void' ? 'void' : ''}`}>
              <div className="hosp-ticket-head">
                <div>
                  <div className="hosp-ticket-title">{t.table_name || t.tab_name}</div>
                  <span className="small muted">Atendido por {t.waiter_name}</span>
                </div>
                <div style={{ textAlign: 'right' }}>
                  <span className="small muted">
                    {new Date(`${t.created_at}Z`).toLocaleTimeString('es-DO', { hour: '2-digit', minute: '2-digit' })}
                  </span>
                  {t.kind === 'void' && (
                    <div style={{ marginTop: 4 }}>
                      <span className="badge danger">ANULADO</span>
                    </div>
                  )}
                </div>
              </div>

              <ul>
                {t.lines.map((l: any) => (
                  <li key={l.id}>
                    <div className="row between" style={{ alignItems: 'baseline' }}>
                      <strong>{l.quantity}× {l.description}</strong>
                    </div>
                    {l.note && <span className="hosp-ticket-note">Nota: {l.note}</span>}
                  </li>
                ))}
              </ul>
            </article>
          ))}
        </div>
      )}
    </div>
  );
}

// ---------- Configuración de Salones y Mesas ----------
export function HospitalitySetup() { return <Gate><Setup /></Gate>; }
function Setup() {
  const toast = useToast();
  const [layout, setLayout] = useState<any>(null);
  const [settings, setSettings] = useState<any>(null);
  const [error, setError] = useState('');
  const [area, setArea] = useState('');
  const [t, setT] = useState({ area_id: '', name: '', seats: '4' });

  const load = () =>
    Promise.all([api.get('/hospitality/layout'), api.get('/hospitality/settings')])
      .then(([l, s]) => {
        setLayout(l);
        setSettings(s);
      })
      .catch((e) => setError(e.message));

  useEffect(() => {
    load();
  }, []);

  const run = async (fn: () => Promise<any>, ok?: string) => {
    try {
      await fn();
      if (ok) toast(ok);
      await load();
    } catch (e: any) {
      toast(e.message, 'error');
    }
  };

  if (!layout || !settings) return error ? <ErrorBox error={error} /> : <Loading />;

  return (
    <div className="stack hosp hosp-workspace hosp-setup">
      <PageHeader
        title="Salones y mesas"
        sub="Configuración de espacios físicos, capacidad y propina legal."
        actions={<Link className="btn" to="/hosteleria">Volver a hostelería</Link>}
      />

      {/* Propina legal */}
      <section className="card card-pad stack">
        <h2>Propina legal (10 %)</h2>
        <label className="row" style={{ alignItems: 'center', gap: 10 }}>
          <input
            type="checkbox"
            checked={settings.legal_tip}
            onChange={(e) =>
              run(() => api.put('/hospitality/settings', { legal_tip: e.target.checked }), 'Ajuste guardado')
            }
          />
          <span>
            Aplicar la propina legal del 10 % automáticamente al cobrar (calculada sobre el subtotal sin ITBIS)
          </span>
        </label>
        <p className="small muted">
          Se puede quitar puntualmente en cualquier cuenta justificando el motivo en el cobro.
        </p>
      </section>

      {/* Salones */}
      <section className="card card-pad stack">
        <h2>Salones y Áreas</h2>
        <form
          className="row wrap"
          onSubmit={(e) => {
            e.preventDefault();
            if (area.trim()) {
              run(async () => {
                await api.post('/hospitality/areas', { name: area });
                setArea('');
              }, 'Salón creado');
            }
          }}
        >
          <input
            className="input grow"
            aria-label="Nombre del salón"
            placeholder="Nombre del salón (Terraza, Salón principal, VIP…)"
            value={area}
            onChange={(e) => setArea(e.target.value)}
            maxLength={80}
          />
          <button className="btn primary" disabled={!area.trim()}>
            Añadir salón
          </button>
        </form>
      </section>

      {/* Mesas */}
      <section className="card card-pad stack">
        <h2>Mesas por Salón</h2>
        <form
          className="row wrap"
          onSubmit={(e) => {
            e.preventDefault();
            run(async () => {
              await api.post('/hospitality/tables', {
                area_id: Number(t.area_id),
                name: t.name,
                seats: Number(t.seats)
              });
              setT({ ...t, name: '' });
            }, 'Mesa creada');
          }}
        >
          <select
            className="input"
            aria-label="Salón"
            required
            value={t.area_id}
            onChange={(e) => setT({ ...t, area_id: e.target.value })}
          >
            <option value="">Selecciona salón…</option>
            {layout.areas.map((a: any) => (
              <option key={a.id} value={a.id}>
                {a.name}
              </option>
            ))}
          </select>
          <input
            className="input grow"
            aria-label="Nombre de la mesa"
            placeholder="Ej: Mesa 1"
            required
            value={t.name}
            onChange={(e) => setT({ ...t, name: e.target.value })}
            maxLength={40}
          />
          <input
            className="input num"
            aria-label="Asientos"
            type="number"
            min={1}
            max={100}
            value={t.seats}
            onChange={(e) => setT({ ...t, seats: e.target.value })}
          />
          <button className="btn primary">Añadir mesa</button>
        </form>

        {layout.areas.map((a: any) => (
          <div key={a.id} className="stack" style={{ gap: 10, marginTop: 12 }}>
            <h3 className="small muted" style={{ textTransform: 'uppercase', letterSpacing: '0.5px' }}>
              {a.name} ({a.tables.length} mesas)
            </h3>
            <div className="hosp-tables">
              {a.tables.map((m: any) => (
                <div key={m.id} className={`hosp-table ${m.active ? 'free' : 'off'}`}>
                  <div>
                    <span className={`badge ${m.active ? 'success' : 'gray'}`}>
                      {m.active ? 'Activa' : 'Inactiva'}
                    </span>
                    <div className="hosp-table-name" style={{ marginTop: 6 }}>{m.name}</div>
                    <span className="small muted">{m.seats} asientos</span>
                  </div>
                  <div className="hosp-table-bottom">
                    <button
                      type="button"
                      className="btn ghost sm"
                      onClick={() =>
                        run(() => api.put(`/hospitality/tables/${m.id}`, { active: !m.active }))
                      }
                    >
                      {m.active ? 'Desactivar' : 'Activar'}
                    </button>
                  </div>
                </div>
              ))}
            </div>
          </div>
        ))}
      </section>
    </div>
  );
}
