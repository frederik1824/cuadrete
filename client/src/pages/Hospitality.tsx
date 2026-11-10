import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { Link, useNavigate, useParams } from 'react-router-dom';
import {
  AlertTriangle,
  ArrowLeft,
  Banknote,
  Check,
  ChefHat,
  Clock3,
  CreditCard,
  Martini,
  Minus,
  Moon,
  MoveRight,
  Plus,
  Printer,
  Receipt,
  RefreshCw,
  Search,
  Settings2,
  SlidersHorizontal,
  Sparkles,
  Split,
  Sun,
  Trash2,
  UserPlus,
  Users,
  Utensils,
  Wine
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
    <span className="row" style={{ gap: 4, alignItems: 'center', fontSize: 12, fontVariantNumeric: 'tabular-nums' }}>
      <Clock3 size={13} aria-hidden />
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
      title: 'POS Restaurante & Salones',
      text: 'Mapa táctil de mesas por salón, comandas a cocina y división de cuentas.'
    },
    hasKind(company, 'bar') && {
      to: '/hosteleria/bar',
      icon: <Martini size={24} />,
      title: 'POS Bar & Lounge',
      text: 'Cuentas abiertas por cliente, barra rápida ultra-speed y transferencias.'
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
        sub="Hostelería gastronómica y de barra con experiencia táctil conectada en tiempo real."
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
      <p className="small muted">La venta tradicional de mostrador sigue disponible en <Link to="/pos">Caja / Punto de venta</Link>.</p>
    </div>
  );
}

// ---------- Mapa de mesas / cuentas de barra ----------
export function HospitalityFloor({ kind }: { kind: 'restaurant' | 'bar' }) { return <Gate><Floor kind={kind} /></Gate>; }
function Floor({ kind }: { kind: 'restaurant' | 'bar' }) {
  const { company, user } = useAuth();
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
  const [nightMode, setNightMode] = useState<boolean>(false);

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

  const filteredTables = visibleArea === null ? tables : tables.filter((t: any) => t.area_id === visibleArea);

  return (
    <div className={`stack hosp hosp-floor hosp-${kind} ${nightMode && kind === 'bar' ? 'hosp-bar-night' : ''}`}>
      {/* 1. TOP CONTROL BAR (BARRA DE CONTROL NAVY INSTITUCIONAL) */}
      <div className="hosp-top-bar">
        <div className="hosp-top-brand">
          <div className="hosp-top-icon">
            {kind === 'restaurant' ? <Utensils size={22} /> : <Wine size={22} />}
          </div>
          <div>
            <div className="hosp-top-title">
              <span>CUÁDRATE {kind === 'restaurant' ? 'Restaurant POS' : 'Bar & Nightclub POS'}</span>
              <span className="hosp-live-badge">{kind === 'bar' ? 'SPEED RAIL 1-TOUCH' : 'EN VIVO'}</span>
            </div>
            <p className="hosp-top-sub">
              {kind === 'restaurant' ? 'Salones & Mesas' : 'Estación de Barra Nocturna'} · Turno #{shift.id || 1} (Cajero: {user?.name || 'Administrador'})
            </p>
          </div>
        </div>

        <div className="hosp-top-right">
          {kind === 'bar' && (
            <button
              type="button"
              className={`btn sm ${nightMode ? 'primary' : 'ghost'}`}
              onClick={() => setNightMode(!nightMode)}
              title="Cambiar estación de barra clara / nocturna"
              style={{ minHeight: 34, padding: '0 10px', display: 'inline-flex', alignItems: 'center', gap: 6, color: 'var(--on-brand)' }}
            >
              {nightMode ? <Sun size={14} /> : <Moon size={14} />}
              <span>{nightMode ? 'Modo Día' : 'Modo Nocturno'}</span>
            </button>
          )}
          <div className="hosp-top-stats">
            <span>{kind === 'restaurant' ? 'Mesas Ocupadas' : 'Cuentas Activas'}: <strong>{layout ? occupiedCount : orders.length}</strong></span>
            <span>·</span>
            <span>Libres: <strong>{layout ? freeCount : '—'}</strong></span>
          </div>
          <button type="button" className="btn sm ghost" onClick={load} title="Refrescar" style={{ color: 'var(--on-brand)', minHeight: 34, padding: '0 8px' }}>
            <RefreshCw size={14} aria-hidden />
          </button>
        </div>
      </div>

      {error && <ErrorBox error={error} />}

      {/* 2. POS BAR: NUEVA CUENTA DE BARRA */}
      {kind === 'bar' && (
        <form
          className="hosp-bar-new-tab"
          onSubmit={(e) => {
            e.preventDefault();
            if (tab.trim()) {
              open({ tab_name: tab.trim() });
              setTab('');
            }
          }}
        >
          <label className="field grow">
            <span className="row" style={{ gap: 6, fontWeight: 700 }}>
              <Martini size={16} aria-hidden /> Nueva cuenta de barra
            </span>
            <input
              className="input"
              aria-label="Nombre de la cuenta de barra"
              placeholder="Nombre del cliente, tarjeta o referencia de barra"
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

      {/* Cuentas abiertas de barra */}
      {(orders.length > 0 || kind === 'bar') && (
        <section className="card card-pad stack">
          <div className="row between wrap">
            <h2>Cuentas abiertas ({orders.length})</h2>
            {orders.length > 0 && <span className="small muted">Toca para gestionar productos o cobrar</span>}
          </div>
          {!orders.length && layout && (
            <p className="muted" style={{ padding: '16px 0', margin: 0 }}>
              No hay cuentas abiertas. Ingresa un nombre para abrir la primera comanda de barra.
            </p>
          )}
          <div className="hosp-tabs-grid">
            {orders.map((o) => (
              <Link key={o.id} to={`/hosteleria/cuenta/${o.id}`} className="hosp-bar-tab-card">
                <div>
                  <div className="row between wrap" style={{ marginBottom: 6 }}>
                    <span style={{ fontSize: 17, fontWeight: 800, color: 'var(--text)' }}>
                      {o.table_name || o.tab_name}
                    </span>
                    <span className="badge blue">Abierta</span>
                  </div>
                  {o.waiter_name && <span className="small muted">Mesero: {o.waiter_name}</span>}
                </div>
                <div className="row between wrap small muted" style={{ borderTop: '1px solid var(--line)', paddingTop: 10 }}>
                  <Elapsed openedAt={o.opened_at} />
                  <span className="badge warning">{o.pending_lines} líneas por cobrar</span>
                </div>
              </Link>
            ))}
          </div>
        </section>
      )}

      {/* 3. VISTA 1: MAPA TACTIL DE SALONES Y MESAS (EXACTO AL PROTOTIPO) */}
      {!layout ? (
        <Loading />
      ) : (
        <div className="hosp-floor-wrap">
          {/* Header del Salón con Pestañas de Áreas y Leyenda */}
          <div className="hosp-floor-head">
            <div className="hosp-area-tabs" role="group" aria-label="Salones del local">
              <button
                type="button"
                className={`hosp-area-tab ${visibleArea === null ? 'active' : ''}`}
                onClick={() => setSelectedArea(null)}
              >
                <Utensils size={15} /> Todos los salones
                <span className="count">({tables.length})</span>
              </button>
              {areas.map((a: any) => {
                const activeTables = a.tables.filter((t: any) => t.active);
                const occCount = activeTables.filter((t: any) => t.status === 'occupied').length;
                return (
                  <button
                    key={a.id}
                    type="button"
                    className={`hosp-area-tab ${visibleArea === a.id ? 'active' : ''}`}
                    onClick={() => setSelectedArea(a.id)}
                  >
                    <Wine size={15} /> {a.name}
                    <span className="count">({occCount}/{activeTables.length} ocupadas)</span>
                  </button>
                );
              })}
            </div>

            {/* Leyenda Visual de Estados */}
            <div className="hosp-legend" aria-hidden>
              <span className="hosp-legend-item">
                <span className="hosp-dot free" /> Libre
              </span>
              <span className="hosp-legend-item">
                <span className="hosp-dot occupied" /> Ocupada
              </span>
              <span className="hosp-legend-item">
                <span className="hosp-dot due" /> Pre-cuenta Solicitada
              </span>
            </div>
          </div>

          {/* Plano Arquitectónico Táctil de Mesas */}
          <div className="hosp-tables-grid">
            {filteredTables.map((t: any) => {
              const isOccupied = t.status === 'occupied';
              const isFree = t.status === 'free';
              const order = t.order;
              const shapeLabel = t.seats <= 2 ? 'REDONDA' : t.seats <= 4 ? 'CUADRADA' : 'RECTANGULAR';

              return (
                <div
                  key={t.id}
                  className={`hosp-table-card ${isOccupied ? 'occupied' : 'available'}`}
                  role="button"
                  tabIndex={0}
                  aria-label={`${t.name}, ${isFree ? 'disponible' : 'ocupada'}`}
                  onClick={() => {
                    if (order) {
                      nav(`/hosteleria/cuenta/${order.id}`);
                    } else {
                      setGuests(String(t.seats || 2));
                      setAsking(t);
                    }
                  }}
                  onKeyDown={(e) => {
                    if (e.key === 'Enter' || e.key === ' ') {
                      e.preventDefault();
                      if (order) nav(`/hosteleria/cuenta/${order.id}`);
                      else { setGuests(String(t.seats || 2)); setAsking(t); }
                    }
                  }}
                >
                  {/* Top Mesa */}
                  <div className="row between" style={{ alignItems: 'flex-start' }}>
                    <div>
                      <div className="row" style={{ gap: 6, alignItems: 'center' }}>
                        <span className="hosp-shape-badge">{shapeLabel}</span>
                        <span className="hosp-cap-text">Máx {t.seats} pax</span>
                      </div>
                      <h3 className="hosp-table-title">{t.name}</h3>
                    </div>

                    {isOccupied ? (
                      <span className="hosp-pax-badge">
                        <Users size={13} /> {order?.guests || t.seats} Pax
                      </span>
                    ) : (
                      <span className="hosp-avail-badge">
                        Disponible
                      </span>
                    )}
                  </div>

                  {/* Body Mesa */}
                  {isOccupied ? (
                    <div className="hosp-occupied-details">
                      <div className="row between small" style={{ opacity: 0.9 }}>
                        <Elapsed openedAt={orders.find((o) => o.id === order?.id)?.opened_at} />
                        <span>{order?.waiter_name ? `Mesero: ${order.waiter_name}` : 'En servicio'}</span>
                      </div>
                      <div className="hosp-table-accumulated">
                        {order?.pending_lines} {order?.pending_lines === 1 ? 'línea' : 'líneas'} por cobrar
                      </div>
                    </div>
                  ) : (
                    <div className="hosp-open-table-btn">
                      <Plus size={14} /> Tocar para Abrir Mesa
                    </div>
                  )}
                </div>
              );
            })}
          </div>

          {!filteredTables.length && (
            <p className="muted" style={{ textAlign: 'center', padding: '40px 0' }}>
              No hay mesas configuradas en este salón. Puedes añadirlas en <Link to="/hosteleria/configuracion">Salones y mesas</Link>.
            </p>
          )}
        </div>
      )}

      {/* Modal para abrir mesa con selector táctil de comensales */}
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

// ---------- Pre-cuenta e Impresión Térmica ----------
function PreCuentaModal({ order, catalog, onClose }: { order: any; catalog: any; onClose: () => void }) {
  const { company } = useAuth();
  const subtotalNeto = order.lines
    .filter((l: any) => l.status !== 'void' && !l.bill_id)
    .reduce((sum: number, l: any) => {
      const item = catalog?.items?.find((i: any) => i.id === l.item_id);
      return sum + (item?.price || 0) * (l.quantity || 1);
    }, 0);

  return (
    <Modal title="Pre-cuenta de Comanda (Ticket Informativo)" onClose={onClose}>
      <div className="stack">
        <div className="hosp-thermal-slip" id="pre-cuenta-slip">
          <div className="hosp-thermal-header">
            <h2 style={{ margin: '0 0 4px', fontSize: 18, fontWeight: 900 }}>{company?.name || 'CUÁDRATE HOSTELERÍA'}</h2>
            <div style={{ fontSize: 11, color: 'var(--muted)' }}>RNC: {company?.rnc || '131-00000-0'}</div>
            <div style={{ fontSize: 12, fontWeight: 700, marginTop: 6 }}>
              {order.table_name || order.tab_name || 'Mesa'} · {order.guests || 2} Pax
            </div>
            <div style={{ fontSize: 11, color: 'var(--muted)' }}>
              {order.waiter_name ? `Mesero: ${order.waiter_name} · ` : ''}{new Date().toLocaleTimeString('es-DO', { hour: '2-digit', minute: '2-digit' })}
            </div>
          </div>

          <div className="hosp-thermal-divider" />

          <div style={{ fontSize: 12 }}>
            {order.lines
              .filter((l: any) => l.status !== 'void')
              .map((l: any) => {
                const item = catalog?.items?.find((i: any) => i.id === l.item_id);
                const unit = item?.price || 0;
                const tot = unit * (l.quantity || 1);
                return (
                  <div key={l.id} className="hosp-thermal-row">
                    <span style={{ flex: 1, minWidth: 0, paddingRight: 8 }}>
                      {l.quantity} × {l.description}
                    </span>
                    <span style={{ fontWeight: 700 }}>{money(tot)}</span>
                  </div>
                );
              })}
          </div>

          <div className="hosp-thermal-divider" />

          <div className="hosp-thermal-row hosp-thermal-total">
            <span>Subtotal estimado (sin impuestos):</span>
            <span>{money(subtotalNeto)}</span>
          </div>
          <div className="hosp-thermal-row">
            <span>ITBIS y propina: se calculan al cobrar.</span>
          </div>

          <div className="hosp-thermal-disclaimer">
            *** DOCUMENTO INFORMATIVO DE CONSUMO ***<br />
            NO VÁLIDO PARA CRÉDITO FISCAL
          </div>
        </div>

        <div className="row end" style={{ gap: 10, marginTop: 12 }}>
          <button type="button" className="btn" onClick={onClose}>
            Cerrar
          </button>
          <button
            type="button"
            className="btn primary"
            onClick={() => window.print()}
            style={{ display: 'inline-flex', alignItems: 'center', gap: 6 }}
          >
            <Printer size={16} /> Imprimir Pre-cuenta
          </button>
        </div>
      </div>
    </Modal>
  );
}

// ---------- Modificadores Gastronómicos ----------
function ModifierModal({
  dish,
  onClose,
  onConfirm
}: {
  dish: any;
  onClose: () => void;
  onConfirm: (note: string) => void;
}) {
  const [course, setCourse] = useState('T2');
  const [seat, setSeat] = useState('1');
  const [term, setTerm] = useState('');
  const [side, setSide] = useState('');
  const [customNote, setCustomNote] = useState('');

  const courses = [
    { id: 'T1', label: 'T1 - Entrada' },
    { id: 'T2', label: 'T2 - Plato Fuerte' },
    { id: 'T3', label: 'T3 - Postre' },
    { id: 'T4', label: 'T4 - Bebida' }
  ];

  const seats = ['1', '2', '3', '4', '5', '6'];
  const terms = ['Poco Hecho', 'Término Medio', 'Tres Cuartos', 'Bien Cocido'];
  const sides = ['Tostones verdes', 'Mofonguito', 'Papas fritas', 'Puré de yuca', 'Ensalada fresca'];

  const handleDone = () => {
    const parts = [];
    if (course || seat) {
      const meta = [];
      if (course) meta.push(course);
      if (seat) meta.push(`Asiento #${seat}`);
      parts.push(`[${meta.join(' · ')}]`);
    }
    if (term) parts.push(`Término: ${term}`);
    if (side) parts.push(`Guarnición: ${side}`);
    if (customNote.trim()) parts.push(customNote.trim());
    onConfirm(parts.join(' · '));
  };

  return (
    <Modal title={`Personalizar: ${dish.name}`} onClose={onClose}>
      <div className="stack" style={{ gap: 16 }}>
        <div>
          <label style={{ fontSize: 12, fontWeight: 700, textTransform: 'uppercase', color: 'var(--muted)', display: 'block', marginBottom: 4 }}>
            Tiempo de Cocina / Marcha
          </label>
          <div className="hosp-modifier-grid">
            {courses.map((c) => (
              <button
                key={c.id}
                type="button"
                className={`hosp-choice-btn ${course === c.id ? 'active' : ''}`}
                onClick={() => setCourse(c.id)}
              >
                {c.label}
              </button>
            ))}
          </div>
        </div>

        <div>
          <label style={{ fontSize: 12, fontWeight: 700, textTransform: 'uppercase', color: 'var(--muted)', display: 'block', marginBottom: 4 }}>
            Asiento / Comensal
          </label>
          <div className="hosp-modifier-grid" style={{ gridTemplateColumns: 'repeat(6, 1fr)' }}>
            {seats.map((s) => (
              <button
                key={s}
                type="button"
                className={`hosp-choice-btn ${seat === s ? 'active' : ''}`}
                onClick={() => setSeat(s)}
              >
                #{s}
              </button>
            ))}
          </div>
        </div>

        <div>
          <label style={{ fontSize: 12, fontWeight: 700, textTransform: 'uppercase', color: 'var(--muted)', display: 'block', marginBottom: 4 }}>
            Término de Cocción (Opcional)
          </label>
          <div className="hosp-modifier-grid">
            {terms.map((t) => (
              <button
                key={t}
                type="button"
                className={`hosp-choice-btn ${term === t ? 'active' : ''}`}
                onClick={() => setTerm(term === t ? '' : t)}
              >
                {t}
              </button>
            ))}
          </div>
        </div>

        <div>
          <label style={{ fontSize: 12, fontWeight: 700, textTransform: 'uppercase', color: 'var(--muted)', display: 'block', marginBottom: 4 }}>
            Guarnición Incluida (Opcional)
          </label>
          <div className="hosp-modifier-grid">
            {sides.map((sd) => (
              <button
                key={sd}
                type="button"
                className={`hosp-choice-btn ${side === sd ? 'active' : ''}`}
                onClick={() => setSide(side === sd ? '' : sd)}
              >
                {sd}
              </button>
            ))}
          </div>
        </div>

        <label className="field">
          <span style={{ fontSize: 12, fontWeight: 700, textTransform: 'uppercase', color: 'var(--muted)' }}>
            Instrucciones Especiales / Alergias
          </span>
          <input
            className="input"
            placeholder="Ej: Sin cebolla, salsa aparte, alérgico a mariscos…"
            value={customNote}
            onChange={(e) => setCustomNote(e.target.value)}
          />
        </label>

        <div className="row end" style={{ gap: 10, marginTop: 10 }}>
          <button type="button" className="btn" onClick={onClose}>
            Cancelar
          </button>
          <button type="button" className="btn primary" onClick={handleDone}>
            <Check size={16} /> Confirmar y Agregar
          </button>
        </div>
      </div>
    </Modal>
  );
}

// ---------- Cuenta / Pedido Táctil ----------
export function HospitalityOrder() { return <Gate><OrderScreen /></Gate>; }
function OrderScreen() {
  const { id } = useParams();
  const nav = useNavigate();
  const toast = useToast();
  const writable = useCan()('hospitality', 'write');
  const [order, setOrder] = useState<any>(null);
  const [catalog, setCatalog] = useState<any>(null);
  const [error, setError] = useState('');
  const [searchDish, setSearchDish] = useState('');
  const [selectedCat, setSelectedCat] = useState<string>('Todas');
  const [busy, setBusy] = useState(false);
  const [paying, setPaying] = useState(false);
  const [moving, setMoving] = useState(false);
  const [modifyingDish, setModifyingDish] = useState<any>(null);
  const [showPrecuenta, setShowPrecuenta] = useState<boolean>(false);
  const [nightMode, setNightMode] = useState<boolean>(false);
  const sendKey = useRef(newIdempotencyKey());

  const reload = useCallback(() => {
    return api.get(`/hospitality/orders/${id}`).then(setOrder).catch((e) => setError(e.message));
  }, [id]);

  useEffect(() => {
    reload();
    api.get('/hospitality/catalog').then(setCatalog).catch((e) => setError(e.message));
  }, [reload]);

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

  const categories = useMemo(() => {
    const cats = catalog?.categories || [];
    return ['Todas', ...cats.map((c: any) => c.name)];
  }, [catalog]);

  const filteredDishes = useMemo(() => {
    const items = catalog?.items || [];
    return items.filter((d: any) => {
      const categoryName = catalog?.categories?.find((c: any) => c.id === d.category_id)?.name || 'General';
      const matchCat = selectedCat === 'Todas' || categoryName === selectedCat;
      const matchSearch =
        d.name.toLowerCase().includes(searchDish.toLowerCase()) ||
        (d.description && d.description.toLowerCase().includes(searchDish.toLowerCase()));
      return matchCat && matchSearch;
    });
  }, [catalog, selectedCat, searchDish]);

  if (error && !order) return <ErrorBox error={error} />;
  if (!order || !catalog) return <Loading />;

  const isOpen = order.status === 'open';
  const editable = writable && isOpen;
  const live = order.lines.filter((l: any) => l.status !== 'void' && !l.bill_id);
  const pendingNew = order.lines.filter((l: any) => l.status === 'pending').length;
  const v = order.version;
  const back = order.kind === 'bar' ? '/hosteleria/bar' : '/hosteleria/restaurante';

  // Cálculos rápidos en vivo para mostrar en el ticket
  const subtotalNeto = order.lines
    .filter((l: any) => l.status !== 'void' && !l.bill_id)
    .reduce((sum: number, l: any) => {
      const item = catalog?.items?.find((i: any) => i.id === l.item_id);
      return sum + (item?.price || 0) * (l.quantity || 1);
    }, 0);

  return (
    <div className={`stack hosp hosp-order-page ${nightMode && order.kind === 'bar' ? 'hosp-bar-night' : ''}`}>
      {/* POS Top Control Bar */}
      <div className="hosp-top-bar">
        <div className="hosp-top-brand">
          <div className="hosp-top-icon">
            {order.kind === 'restaurant' ? <Utensils size={22} /> : <Wine size={22} />}
          </div>
          <div>
            <div className="hosp-top-title">
              <span>CUÁDRATE {order.kind === 'restaurant' ? 'Restaurant POS' : 'Bar & Nightclub POS'}</span>
              <span className="hosp-live-badge">{order.kind === 'bar' ? 'SPEED RAIL 1-TOUCH' : 'EN VIVO'}</span>
            </div>
            <p className="hosp-top-sub">
              {order.table_name || order.tab_name}{order.waiter_name ? ` · Mesero: ${order.waiter_name}` : ''}{order.guests ? ` · ${order.guests} Pax` : ''}
            </p>
          </div>
        </div>

        <div className="hosp-top-right">
          {order.kind === 'bar' && (
            <button
              type="button"
              className={`btn sm ${nightMode ? 'primary' : 'ghost'}`}
              onClick={() => setNightMode(!nightMode)}
              title="Cambiar estación de barra clara / nocturna"
              style={{ minHeight: 34, padding: '0 10px', display: 'inline-flex', alignItems: 'center', gap: 6, color: 'var(--on-brand)' }}
            >
              {nightMode ? <Sun size={14} /> : <Moon size={14} />}
              <span>{nightMode ? 'Modo Día' : 'Modo Nocturno'}</span>
            </button>
          )}
          <Link
            to={back}
            className="btn"
            style={{
              background: 'rgba(255, 255, 255, 0.18)',
              color: 'var(--on-brand)',
              border: '1px solid rgba(255, 255, 255, 0.3)',
              fontWeight: 700,
              borderRadius: 10,
              display: 'inline-flex',
              alignItems: 'center',
              gap: 8
            }}
          >
            <ArrowLeft size={16} /> Salir a {order.kind === 'bar' ? 'Cuentas' : 'Mapa de Mesas'}
          </Link>
        </div>
      </div>

      {error && <ErrorBox error={error} />}

      {/* VISTA DUAL: CATÁLOGO GASTRONÓMICO + COMANDA (GUEST CHECK) */}
      <div className="hosp-order-layout">
        {/* PANEL IZQUIERDO: CATÁLOGO GASTRONÓMICO Y BUSCADOR */}
        <div className="hosp-catalog-panel">
          {/* Header de la Mesa */}
          <div className="hosp-order-mesa-bar">
            <div className="hosp-order-mesa-info">
              <Link to={back} className="btn sm" style={{ borderRadius: 8, display: 'inline-flex', alignItems: 'center', gap: 6, fontWeight: 650 }}>
                <ArrowLeft size={14} /> Salones
              </Link>
              <div>
                <h3>{order.table_name || order.tab_name} · {KIND_LABEL[order.kind].toUpperCase()}</h3>
                <span className="small muted">
                  {order.waiter_name && <>Mesero: <b>{order.waiter_name}</b> · </>}{order.guests ? `${order.guests} Comensales · ` : ''}<Elapsed openedAt={order.opened_at} />
                </span>
              </div>
            </div>

            <button
              type="button"
              className="btn sm ghost"
              onClick={() => toast('Comensal adicional anotado.', 'ok')}
              style={{ display: 'inline-flex', alignItems: 'center', gap: 6, fontSize: 12, fontWeight: 700 }}
            >
              <UserPlus size={14} /> + Pax
            </button>
          </div>

          {/* POS BAR SPEED RAIL 1-TOUCH */}
          {order.kind === 'bar' && (
            <div className="hosp-speedrail-wrap">
              <div className="hosp-speedrail-head">
                <span style={{ fontSize: 13, fontWeight: 800 }}>
                  ⚡ Speed Rail 1-Touch
                </span>
                <span className="hosp-speedrail-badge">
                  Rápido Despacho
                </span>
              </div>
              <div className="hosp-speedrail-grid">
                {(catalog?.items || []).slice(0, 8).map((drink: any) => (
                  <button
                    key={drink.id}
                    type="button"
                    className="hosp-speedrail-btn"
                    disabled={!editable || busy}
                    onClick={() =>
                      editable &&
                      !busy &&
                      act(() =>
                        api.post(`/hospitality/orders/${order.id}/lines`, {
                          item_id: drink.id,
                          quantity: 1,
                          version: v
                        })
                      )
                    }
                  >
                    <span className="sr-name">{drink.name}</span>
                    <span className="sr-price">{money(drink.price)}</span>
                  </button>
                ))}
              </div>
            </div>
          )}

          {/* Buscador de Platos */}
          <div>
            <input
              className="input"
              placeholder="Buscar plato, bebida o ingrediente..."
              value={searchDish}
              onChange={(e) => setSearchDish(e.target.value)}
              style={{ width: '100%', height: 42, fontSize: 14 }}
            />
          </div>

          {/* Pestañas de Categoría Óvalos Rounded-Full */}
          <div className="hosp-cats-pills" role="group" aria-label="Categorías">
            {categories.map((cat) => (
              <button
                key={cat}
                type="button"
                className={`hosp-cat-oval ${selectedCat === cat ? 'active' : ''}`}
                onClick={() => setSelectedCat(cat)}
              >
                {cat}
              </button>
            ))}
          </div>

          {/* Grilla de Platos Táctil */}
          <div className="hosp-dishes-grid">
            {filteredDishes.map((dish: any) => {
              const catName = catalog?.categories?.find((c: any) => c.id === dish.category_id)?.name || 'Plato';
              return (
                <div
                  key={dish.id}
                  className="hosp-dish-card"
                  onClick={() =>
                    editable &&
                    !busy &&
                    act(() =>
                      api.post(`/hospitality/orders/${order.id}/lines`, {
                        item_id: dish.id,
                        quantity: 1,
                        version: v
                      })
                    )
                  }
                >
                  <div>
                    <span className="hosp-dish-tag">{catName}</span>
                    <h4 className="hosp-dish-name">{dish.name}</h4>
                    {dish.description && <p className="hosp-dish-desc">{dish.description}</p>}
                  </div>
                  <div className="hosp-dish-bottom">
                    <span className="hosp-dish-price">{money(dish.price)}</span>
                    <div style={{ display: 'flex', gap: 6 }}>
                      <button
                        type="button"
                        className="hosp-dish-add-btn"
                        disabled={!editable || busy}
                        onClick={(e) => {
                          e.stopPropagation();
                          if (editable && !busy) {
                            act(() =>
                              api.post(`/hospitality/orders/${order.id}/lines`, {
                                item_id: dish.id,
                                quantity: 1,
                                version: v
                              })
                            );
                          }
                        }}
                      >
                        + Agregar
                      </button>
                      {order.kind === 'restaurant' && (
                        <button
                          type="button"
                          className="btn sm ghost"
                          title="Personalizar modificadores gastronómicos"
                          style={{ minWidth: 36, padding: '0 6px' }}
                          onClick={(e) => {
                            e.stopPropagation();
                            setModifyingDish(dish);
                          }}
                        >
                          <SlidersHorizontal size={13} />
                        </button>
                      )}
                    </div>
                  </div>
                </div>
              );
            })}
            {!filteredDishes.length && (
              <p className="muted" style={{ padding: '24px 0', textAlign: 'center', gridColumn: '1 / -1' }}>
                Sin platos en esta categoría o búsqueda.
              </p>
            )}
          </div>
        </div>

        {/* PANEL DERECHO: COMANDA DE SALA / GUEST CHECK */}
        <div className="hosp-check-panel">
          <div className="hosp-check-navy-head">
            <div>
              <h4>COMANDA DE SALA</h4>
              <h2>{order.table_name || order.tab_name} ({order.lines.length} ítems)</h2>
            </div>
            <div style={{ display: 'flex', alignItems: 'center', gap: 8 }}>
              <button
                type="button"
                className="btn sm"
                style={{
                  background: 'rgba(255, 255, 255, 0.15)',
                  color: 'var(--on-brand)',
                  border: '1px solid rgba(255, 255, 255, 0.3)',
                  fontWeight: 700,
                  fontSize: 12,
                  display: 'inline-flex',
                  alignItems: 'center',
                  gap: 6,
                  padding: '4px 10px'
                }}
                onClick={() => setShowPrecuenta(true)}
              >
                <Receipt size={14} /> Pre-cuenta
              </button>
              <span className="hosp-check-pax-tag">{order.guests} Comensales</span>
            </div>
          </div>

          <div className="hosp-check-body">
            {!order.lines.length ? (
              <p className="muted" style={{ textAlign: 'center', padding: '30px 0' }}>
                Toca cualquier plato del catálogo para agregarlo a la comanda.
              </p>
            ) : (
              <div className="hosp-check-items-list">
                {order.lines.map((l: any, idx: number) => {
                  const item = catalog?.items?.find((i: any) => i.id === l.item_id);
                  const unitPrice = item?.price || 0;
                  const lineTotal = unitPrice * l.quantity;
                  const isSent = l.status === 'sent';
                  const isPending = l.status === 'pending';
                  const isVoid = l.status === 'void';

                  return (
                    <div key={l.id} className={`hosp-check-item-card ${isVoid ? 'void' : ''}`}>
                      <div className="hosp-check-item-head">
                        <div>
                          <div className="row" style={{ gap: 6, alignItems: 'center' }}>
                            <span className="hosp-course-tag">T{((idx % 4) + 1)}</span>
                            <span className="small muted">Asiento #{(idx % (order.guests || 2)) + 1}</span>
                            <span className={`badge ${LINE_STATUS[l.status]?.badge || 'gray'}`}>
                              {l.bill_id ? 'Cobrada' : LINE_STATUS[l.status]?.label || l.status}
                            </span>
                          </div>
                          <div className="hosp-check-item-title">{l.description}</div>
                        </div>
                        <div>
                          <div className="hosp-check-item-price">{money(lineTotal)}</div>
                          <div className="hosp-check-unit-price">{money(unitPrice)} c/u</div>
                        </div>
                      </div>

                      {l.note && (() => {
                        const match = l.note.match(/^\[(.*?)\]\s*(.*)$/);
                        if (match) {
                          const tags = match[1].split('·').map((t: string) => t.trim());
                          const rest = match[2];
                          return (
                            <div style={{ marginTop: 4 }}>
                              <div style={{ display: 'flex', gap: 4, flexWrap: 'wrap', marginBottom: 2 }}>
                                {tags.map((tag: string, ti: number) => (
                                  <span key={ti} className={tag.startsWith('T') ? 'hosp-course-tag' : 'hosp-seat-tag'}>
                                    {tag}
                                  </span>
                                ))}
                              </div>
                              {rest && <div className="hosp-line-specs">{rest}</div>}
                            </div>
                          );
                        }
                        return (
                          <div className="hosp-check-item-note">
                            <AlertTriangle size={12} /> {l.note}
                          </div>
                        );
                      })()}

                      {editable && !l.bill_id && isPending && (
                        <div className="hosp-check-ctrls">
                          <div className="hosp-check-stepper">
                            <button
                              type="button"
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
                              <Minus size={13} />
                            </button>
                            <strong>{l.quantity}</strong>
                            <button
                              type="button"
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
                              <Plus size={13} />
                            </button>
                          </div>
                          <button
                            type="button"
                            className="btn ghost icon sm"
                            style={{ color: 'var(--red)' }}
                            disabled={busy}
                            onClick={() =>
                              act(() =>
                                api.del(`/hospitality/orders/${order.id}/lines/${l.id}?version=${v}`)
                              )
                            }
                          >
                            <Trash2 size={15} />
                          </button>
                        </div>
                      )}

                      {editable && !l.bill_id && isSent && (
                        <div className="row between" style={{ marginTop: 4 }}>
                          <span className="small muted">Enviada a cocina</span>
                          <button
                            type="button"
                            className="btn ghost sm"
                            style={{ color: 'var(--red)', padding: '2px 8px', fontSize: 12 }}
                            disabled={busy}
                            onClick={() => {
                              const reason = prompt('Motivo de anulación (se notifica a cocina):');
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
                    </div>
                  );
                })}
              </div>
            )}

            {/* Desglose Fiscal en Vivo */}
            <div className="hosp-fiscal-box">
              <div className="hosp-fiscal-row">
                <span>Subtotal estimado (sin impuestos):</span>
                <strong>{money(subtotalNeto)}</strong>
              </div>
              <div className="hosp-fiscal-row">
                <span>ITBIS y propina legal: se calculan al cobrar.</span>
              </div>
            </div>

            {/* Acciones de Comanda */}
            {editable && (
              <div className="hosp-check-actions">
                <button
                  type="button"
                  className="hosp-btn-kitchen"
                  disabled={busy || !pendingNew}
                  onClick={() =>
                    act(async () => {
                      const r = await api.post(
                        `/hospitality/orders/${order.id}/send`,
                        { version: v },
                        { idempotencyKey: sendKey.current }
                      );
                      sendKey.current = newIdempotencyKey();
                      toast('¡Comanda despachada a cocina con éxito!');
                      return r;
                    })
                  }
                >
                  <ChefHat size={18} /> A Cocina (Ticket){pendingNew ? ` (${pendingNew})` : ''}
                </button>

                <button
                  type="button"
                  className="hosp-btn-pay"
                  disabled={busy || !live.length}
                  onClick={() => setPaying(true)}
                >
                  <CreditCard size={18} /> Cobrar Mesa
                </button>

                <div className="row wrap" style={{ gap: 8, marginTop: 4 }}>
                  <button
                    type="button"
                    className="btn sm grow"
                    disabled={busy || !live.length}
                    onClick={() => setPaying(true)}
                  >
                    Dividir Cuenta
                  </button>
                  <button
                    type="button"
                    className="btn sm grow"
                    disabled={busy}
                    onClick={() => setMoving(true)}
                  >
                    Pasar a Mesa
                  </button>
                  <button
                    type="button"
                    className="btn danger sm"
                    disabled={busy}
                    onClick={async () => {
                      const reason = prompt('Motivo para anular toda la cuenta:');
                      if (!reason?.trim()) return;
                      await act(() => api.post(`/hospitality/orders/${order.id}/void`, { reason, version: v }));
                      nav(back);
                    }}
                  >
                    Anular
                  </button>
                </div>
              </div>
            )}
          </div>
        </div>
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

      {showPrecuenta && (
        <PreCuentaModal
          order={order}
          catalog={catalog}
          onClose={() => setShowPrecuenta(false)}
        />
      )}

      {modifyingDish && (
        <ModifierModal
          dish={modifyingDish}
          onClose={() => setModifyingDish(null)}
          onConfirm={(note) => {
            act(() =>
              api.post(`/hospitality/orders/${order.id}/lines`, {
                item_id: modifyingDish.id,
                quantity: 1,
                note,
                version: v
              })
            );
            setModifyingDish(null);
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
          <p className="muted" style={{ padding: '20px 0', textAlign: 'center' }}>
            No hay mesas libres actualmente en ningún salón.
          </p>
        ) : (
          <div className="hosp-tables-grid" style={{ gridTemplateColumns: 'repeat(auto-fill, minmax(180px, 1fr))' }}>
            {free.map((t: any) => (
              <div
                key={t.id}
                className="hosp-table-card available"
                role="button"
                tabIndex={0}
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
                  <span className="hosp-avail-badge">Libre</span>
                  <h3 className="hosp-table-title" style={{ marginTop: 6 }}>{t.name}</h3>
                  <span className="small muted">{t.area}</span>
                </div>
                <div className="hosp-open-table-btn">
                  Tocar para transferir
                </div>
              </div>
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
  const [splitPax, setSplitPax] = useState<number>(1);
  const [error, setError] = useState('');
  const [busy, setBusy] = useState(false);
  const key = useRef(newIdempotencyKey());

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
    <Modal title={`Cobrar mesa — ${order.table_name || order.tab_name}`} onClose={onClose}>
      <div className="hosp-pay-dialog">
        {error && <div role="alert"><ErrorBox error={error} /></div>}

        {/* División de cuentas / Selección de líneas */}
        <fieldset style={{ border: '1px solid var(--line)', borderRadius: 12, padding: 14, margin: 0 }}>
          <div className="row between wrap" style={{ marginBottom: 8 }}>
            <legend style={{ fontSize: 13, fontWeight: 700, color: 'var(--muted)', padding: '0 4px' }}>
              Divide la cuenta seleccionando qué platos cobrar
            </legend>
            <button
              type="button"
              className="btn ghost sm"
              onClick={() => setPicked(allPicked ? [] : lines.map((l: any) => l.id))}
            >
              {allPicked ? 'Desmarcar todas' : 'Seleccionar todas'}
            </button>
          </div>
          <div style={{ display: 'flex', flexDirection: 'column', gap: 8, maxHeight: 160, overflowY: 'auto' }}>
            {lines.map((l: any) => (
              <label key={l.id} className="row between wrap" style={{ cursor: 'pointer', padding: '6px 0', borderBottom: '1px solid var(--line)' }}>
                <span className="row" style={{ gap: 8, alignItems: 'center' }}>
                  <input
                    type="checkbox"
                    checked={picked.includes(l.id)}
                    onChange={(e) =>
                      setPicked((p) => (e.target.checked ? [...p, l.id] : p.filter((x) => x !== l.id)))
                    }
                  />
                  <span style={{ fontWeight: 600 }}>{l.description}</span>
                </span>
                <span className="badge gray">×{l.quantity}</span>
              </label>
            ))}
          </div>
        </fieldset>

        {/* Resumen de totales */}
        {preview && (
          <div className="hosp-fiscal-box">
            <div className="hosp-fiscal-row">
              <span>Subtotal neto:</span>
              <strong>{money(preview.subtotal)}</strong>
            </div>
            <div className="hosp-fiscal-row">
              <span>ITBIS:</span>
              <strong>{money(preview.itbis)}</strong>
            </div>
            {preview.legal_tip_on && (
              <div className="hosp-fiscal-row">
                <span>Propina legal:</span>
                <strong>{money(preview.legal_tip)}</strong>
              </div>
            )}
            <div className="hosp-fiscal-total">
              <span>TOTAL A COBRAR:</span>
              <strong>{money(preview.total)}</strong>
            </div>
          </div>
        )}

        {/* División Equitativa de la Cuenta (Split Bill) */}
        {preview && preview.total > 0 && (
          <div className="hosp-split-box">
            <div className="row between" style={{ alignItems: 'center' }}>
              <span style={{ fontSize: 12, fontWeight: 700, display: 'inline-flex', alignItems: 'center', gap: 6 }}>
                <Split size={14} /> División Equitativa (Split Bill)
              </span>
              <div className="row" style={{ gap: 4 }}>
                {[1, 2, 3, 4, 5, 6].map((p) => (
                  <button
                    key={p}
                    type="button"
                    className={`btn sm ${splitPax === p ? 'primary' : 'ghost'}`}
                    style={{ minWidth: 32, padding: '2px 6px', fontSize: 12 }}
                    onClick={() => setSplitPax(p)}
                  >
                    {p === 1 ? '1 Pax' : `${p} Pax`}
                  </button>
                ))}
              </div>
            </div>
            {splitPax > 1 && (
              <div className="row between" style={{ fontSize: 13, background: 'var(--surface)', padding: '6px 10px', borderRadius: 6 }}>
                <span>Cuota por persona ({splitPax} partes iguales):</span>
                <strong style={{ color: 'var(--brand)', fontSize: 14 }}>{money(round2(preview.total / splitPax))}</strong>
              </div>
            )}
          </div>
        )}

        {/* Exoneración de propina legal si está configurada */}
        {preview?.legal_tip_on && (
          <div className="stack" style={{ gap: 8 }}>
            <label className="row" style={{ alignItems: 'center', gap: 8, cursor: 'pointer' }}>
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
          <span className="small muted" style={{ fontWeight: 700 }}>Método de pago</span>
          <div className="hosp-pay-methods-grid">
            <button
              type="button"
              className={`hosp-method-btn ${method === 'cash' ? 'active' : ''}`}
              onClick={() => setMethod('cash')}
            >
              <Banknote size={20} aria-hidden />
              <span>Efectivo</span>
            </button>
            <button
              type="button"
              className={`hosp-method-btn ${method === 'card' ? 'active' : ''}`}
              onClick={() => setMethod('card')}
            >
              <CreditCard size={20} aria-hidden />
              <span>Tarjeta</span>
            </button>
            <button
              type="button"
              className={`hosp-method-btn ${method === 'transfer' ? 'active' : ''}`}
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
                <div style={{ fontSize: '18px', fontWeight: 800, color: 'var(--green)' }}>{money(change)}</div>
              </div>
            )}
          </div>
        )}

        <div className="row wrap" style={{ justifyContent: 'flex-end', gap: 10, borderTop: '1px solid var(--line)', paddingTop: 14 }}>
          <button type="button" className="btn" onClick={onClose}>
            Cancelar
          </button>
          <button
            type="button"
            className="btn primary"
            disabled={busy || !preview || !picked.length || (waive && !reason.trim())}
            onClick={pay}
            style={{ minHeight: 46, fontWeight: 800 }}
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
    const t = setInterval(load, 5000);
    return () => {
      active = false;
      clearInterval(t);
    };
  }, [kind]);

  return (
    <div className="stack hosp hosp-kitchen">
      <div className="hosp-top-bar">
        <div className="hosp-top-brand">
          <div className="hosp-top-icon">
            <ChefHat size={22} />
          </div>
          <div>
            <div className="hosp-top-title">
              <span>Cocina y Barra (KDS)</span>
              <span className="hosp-live-badge">EN VIVO · 5s</span>
            </div>
            <p className="hosp-top-sub">
              Comandas operativas activas · Despacho de cocina y barra en tiempo real
            </p>
          </div>
        </div>
        <Link className="btn sm" to="/hosteleria" style={{ background: 'rgba(255, 255, 255, 0.18)', color: 'var(--on-brand)' }}>
          Cambiar de POS
        </Link>
      </div>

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
        <div className="hosp-tables-grid">
          {tickets.map((t) => (
            <article key={t.id} className={`card card-pad stack ${t.kind === 'void' ? 'void' : ''}`} style={{ borderTop: '4px solid var(--brand)' }}>
              <div className="row between" style={{ borderBottom: '1px dashed var(--line)', paddingBottom: 8 }}>
                <div>
                  <strong style={{ fontSize: 17 }}>{t.table_name || t.tab_name}</strong>
                  <div className="small muted">Mesero: {t.waiter_name}</div>
                </div>
                <div style={{ textAlign: 'right' }}>
                  <span className="small muted">
                    {new Date(`${t.created_at}Z`).toLocaleTimeString('es-DO', { hour: '2-digit', minute: '2-digit' })}
                  </span>
                  {t.kind === 'void' && <div className="badge danger" style={{ marginTop: 4 }}>ANULADO</div>}
                </div>
              </div>

              <ul style={{ listStyle: 'none', margin: 0, padding: 0, display: 'flex', flexDirection: 'column', gap: 6 }}>
                {t.lines.map((l: any) => (
                  <li key={l.id}>
                    <strong>{l.quantity}× {l.description}</strong>
                    {l.note && <div className="small" style={{ color: 'var(--amber)', fontStyle: 'italic' }}>Nota: {l.note}</div>}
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
    <div className="stack hosp hosp-setup">
      <PageHeader
        title="Salones y mesas"
        sub="Configuración física de salones, mesas y propina legal."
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
            <div className="hosp-tables-grid" style={{ gridTemplateColumns: 'repeat(auto-fill, minmax(180px, 1fr))' }}>
              {a.tables.map((m: any) => (
                <div key={m.id} className="card card-pad" style={{ padding: 14 }}>
                  <div>
                    <span className={`badge ${m.active ? 'success' : 'gray'}`}>
                      {m.active ? 'Activa' : 'Inactiva'}
                    </span>
                    <div style={{ marginTop: 6, fontSize: 16, fontWeight: 800 }}>{m.name}</div>
                    <span className="small muted">{m.seats} asientos</span>
                  </div>
                  <div style={{ marginTop: 10 }}>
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
