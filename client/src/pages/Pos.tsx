import { RncSuggestInput } from '../components/RncSuggestInput';
import { useDgiiLookup } from '../lib/useDgiiLookup';
import { ContactFormModal } from './Contacts';
import { useCan } from '../lib/permissions';
import { formatFiscalIdentification, isValidFiscalBuyer, requiresFiscalBuyer, splitSearchForContact } from '../lib/fiscal-buyer';
import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { Link, useNavigate } from 'react-router-dom';
import {
  ArrowDownCircle, ArrowLeft, ArrowUpCircle, Banknote, Check, CheckCircle2, ChevronDown, ChevronUp, FileBarChart,
  CreditCard, History, Landmark, LogOut, Minus, Package, Plus, Printer, Receipt, RefreshCw,
  Pause, Pencil, Percent, ScanBarcode, Search, Settings2, ShieldCheck, ShoppingBag, Sparkles, Tag, Trash2, Undo2, UserRound, Wifi, WifiOff, X,
} from 'lucide-react';
import { api, newIdempotencyKey } from '../lib/api';
import { useAuth } from '../lib/auth';
import { fdate, fdatetime, hhmm, money, num, round2 } from '../lib/format';
import { Combo, Empty, ErrorBox, Field, Loading, Modal, StatusBadge, useConfirm, useFetch, useToast } from '../components/ui';
import { AnimatedMoney } from '../components/AnimatedMoney';
import { SendDocActions } from '../components/SendDoc';
import { combinePct, DiscountModal, GlobalDiscount, HeldModal, HeldSale, LineEditModal, PosControlsModal, PosSettings, Promo, PromotionsModal, promoLabel, promoPct, SupervisorAction, SupervisorModal, WeightModal } from '../components/PosExtras';
import { cacheCatalogOffline, countPendingSalesOffline, deletePendingSaleOffline, getCachedCatalogOffline, getPendingSalesOffline, markSaleSyncedOffline, OfflineSale, savePendingSaleOffline } from '../lib/pos-offline';

type Item = {
  id: number; name: string; reference?: string; barcode?: string; price: number; tax_rate: number; tax_ids: number[];
  category_id?: number | null; quantity: number; track_inventory: number; allow_negative: number; unit?: string; thumb?: string | null;
  fractional?: number; is_kit?: number; base_price?: number;
  price_tiers?: Array<{ min_quantity: number; max_quantity?: number | null; price: number }>;
};
type CartLine = { item: Item; quantity: number; discount_pct: number; price?: number; note?: string; manual_pct?: number; promo_pct?: number };
type Pay = { method: 'cash' | 'card' | 'transfer'; amount: string; reference?: string };

const METHOD: Record<string, { label: string; icon: JSX.Element }> = {
  cash: { label: 'Efectivo', icon: <Banknote size={16} /> },
  card: { label: 'Tarjeta', icon: <CreditCard size={16} /> },
  transfer: { label: 'Transferencia', icon: <Receipt size={16} /> },
};

const dt = fdatetime;

const withTax = (price: number, rate: number) => round2(price * (1 + (rate || 0) / 100));
const unitPrice = (l: CartLine) => {
  if (l.price !== undefined) return l.price;
  const tiers = l.item.price_tiers;
  if (tiers && tiers.length && l.quantity > 0) {
    const sorted = [...tiers].sort((a, b) => b.min_quantity - a.min_quantity);
    const match = sorted.find((t) => l.quantity >= t.min_quantity && (!t.max_quantity || l.quantity <= t.max_quantity));
    if (match) return match.price;
  }
  return l.item.price;
};
const lineNet = (l: CartLine) => round2(round2(l.quantity * unitPrice(l)) * (1 - l.discount_pct / 100));
const lineTotal = (l: CartLine) => {
  const sub = lineNet(l);
  return round2(sub + round2((sub * (l.item.tax_rate || 0)) / 100));
};
/** Aplica el descuento global (en % o monto) a cada línea, combinándolo con su propio descuento. */
const withGlobalDiscount = (cart: CartLine[], g: GlobalDiscount): CartLine[] => {
  if (!g || g.value <= 0) return cart;
  const base = round2(cart.reduce((sum, l) => sum + lineNet(l), 0));
  const gp = g.type === 'pct' ? Math.min(100, g.value) : base > 0 ? Math.min(100, (g.value / base) * 100) : 0;
  return cart.map((l) => ({ ...l, discount_pct: Math.round((100 - ((100 - l.discount_pct) * (100 - gp)) / 100) * 10000) / 10000 }));
};

export default function Pos() {
  const { user } = useAuth();
  const current = useFetch<any>('/pos/shifts/current');
  return (
    <>
      <h1 className="sr-only">Punto de Venta</h1>
      {current.loading && !current.data ? <div className="pos-shell"><Loading /></div>
        : current.error ? <div className="pos-shell"><div className="content"><ErrorBox error={current.error} /></div></div>
          : !current.data ? <OpenShift isAdmin={user?.role === 'admin'} onOpened={current.reload} />
            : <Register shift={current.data} reload={current.reload} />}
    </>
  );
}

// ---------- Apertura de turno ----------
function OpenShift({ isAdmin, onOpened }: { isAdmin: boolean; onOpened: () => void }) {
  const { data: registers, error } = useFetch<any[]>('/pos/registers');
  const toast = useToast();
  const [registerId, setRegisterId] = useState<number | null>(null);
  const [amount, setAmount] = useState('');
  const [busy, setBusy] = useState(false);
  const [config, setConfig] = useState(false);
  const usable = (registers || []).filter((r) => r.active);
  useEffect(() => { if (!registerId && usable.length) setRegisterId((usable.find((r) => !r.open_shift) || usable[0]).id); }, [registers]); // eslint-disable-line react-hooks/exhaustive-deps
  const open = async () => {
    setBusy(true);
    try {
      await api.post('/pos/shifts', { register_id: registerId, opening_amount: Number(amount) || 0 });
      toast('Turno abierto con éxito');
      onOpened();
    } catch (e: any) { toast(e.message, 'error'); } finally { setBusy(false); }
  };

  const quickBases = [0, 500, 1000, 2000, 5000];

  return (
    <div className="pos-shell">
      <PosTop />
      <div className="pos-center">
        <div className="card pos-open-card">
          <div className="pos-open-head">
            <div className="pos-open-icon">
              <Landmark size={26} />
            </div>
            <div>
              <h2 className="pos-open-title">Apertura de Turno de Caja</h2>
              <p className="pos-open-subtitle">
                Selecciona la terminal de cobro y declara el fondo fijo o base inicial de efectivo para comenzar la jornada.
              </p>
            </div>
          </div>

          <ErrorBox error={error} />
          {!registers ? <Loading /> : !usable.length ? (
            <Empty title="No hay cajas configuradas" text={isAdmin ? 'Crea una caja para empezar a vender.' : 'Pide a un administrador que configure una caja.'}
              action={isAdmin ? <button className="btn primary" onClick={() => setConfig(true)}><Plus size={16} /> Crear caja</button> : undefined} />
          ) : (
            <div className="stack" style={{ gap: 16 }}>
              <Field label="Terminal o Caja Asignada">
                <select className="input" value={registerId ?? ''} onChange={(e) => setRegisterId(Number(e.target.value))}>
                  {usable.map((r) => (
                    <option key={r.id} value={r.id}>{r.name}{r.open_shift ? ` (abierta por ${r.open_shift.user_name})` : ''}</option>
                  ))}
                </select>
              </Field>

              <Field label="Fondo Fijo Inicial (Base en Efectivo)" hint="Dinero en efectivo con el que abre la gaveta de cobro">
                <div className="pos-open-input-wrap">
                  <span className="pos-open-currency-prefix">RD$</span>
                  <input
                    className="input pos-open-amount-input"
                    type="number"
                    min="0"
                    step="0.01"
                    inputMode="decimal"
                    value={amount}
                    placeholder="0.00"
                    autoFocus
                    onChange={(e) => setAmount(e.target.value)}
                    onKeyDown={(e) => e.key === 'Enter' && open()}
                  />
                </div>
              </Field>

              {/* Botones de sugerencia rápida de base */}
              <div className="pos-quick-bases">
                <span className="muted small" style={{ width: '100%', marginBottom: 2 }}>Sugerencias rápidas:</span>
                {quickBases.map((b) => (
                  <button
                    key={b}
                    type="button"
                    className={`btn sm ${amount === String(b) ? 'primary' : 'ghost'}`}
                    onClick={() => setAmount(String(b))}
                  >
                    {b === 0 ? 'Sin base (RD$ 0)' : money(b)}
                  </button>
                ))}
              </div>

              <div className="pos-open-actions">
                <button
                  className="btn primary pos-open-submit-btn"
                  disabled={busy || !registerId}
                  onClick={open}
                  data-tour="pos-shift"
                >
                  <CheckCircle2 size={18} /> Iniciar Turno y Abrir Caja
                </button>
                {isAdmin && (
                  <button className="btn ghost" onClick={() => setConfig(true)}>
                    <Settings2 size={16} /> Administrar cajas
                  </button>
                )}
              </div>
            </div>
          )}
        </div>
      </div>
      {config && <RegistersModal onClose={() => { setConfig(false); window.location.reload(); }} />}
    </div>
  );
}

function PosTop({ children }: { children?: React.ReactNode }) {
  const { user, company, logout } = useAuth();
  const nav = useNavigate();
  const isAdmin = user?.role === 'admin';
  const roleLabel = isAdmin ? 'Admin' : (user?.role === 'cashier' ? 'Cajero' : 'Usuario');

  return (
    <header className="pos-top">
      {user?.role !== 'cashier' && (
        <Link to="/" className="btn ghost icon sm pos-back-btn" aria-label="Volver al ERP" title="Volver al panel general (ERP)">
          <ArrowLeft size={18} />
        </Link>
      )}
      <div className="pos-brand-group">
        <img src="/brand/icon.svg" alt="Devs_ERP" width={26} height={26} className="pos-brand-logo" />
        <b className="pos-brand-name hide-sm">{company?.name || 'Devs_ERP'}</b>
      </div>

      <div className="grow" />
      {children}

      <div className="pos-user-chip">
        <span className="pos-user-avatar">{user?.name?.[0]?.toUpperCase() || 'U'}</span>
        <div className="pos-user-info hide-sm">
          <span className="pos-user-name">{user?.name}</span>
          <span className="pos-user-role">{roleLabel}</span>
        </div>
      </div>

      {user?.role === 'cashier' && (
        <button
          className="btn ghost icon sm"
          aria-label="Cerrar sesión"
          title="Cerrar sesión"
          onClick={() => { logout(); nav('/login'); }}
        >
          <LogOut size={18} />
        </button>
      )}
    </header>
  );
}

// ---------- Pantalla de venta ----------
function Register({ shift, reload }: { shift: any; reload: () => void }) {
  const toast = useToast();
  const { data: serverCatalog, error, reload: reloadCatalog } = useFetch<any>(`/pos/catalog?register_id=${shift.register_id}`);
  const [offlineCatalog, setOfflineCatalog] = useState<any>(null);
  const catalog = serverCatalog || offlineCatalog;

  // Estado de conexión a internet y simulación manual
  const [isOnline, setIsOnline] = useState(navigator.onLine);
  const [manualOffline, setManualOffline] = useState(false);
  const effectiveOffline = !isOnline || manualOffline;

  // Cola de ventas offline en IndexedDB
  const [pendingCount, setPendingCount] = useState(0);
  const [pendingSales, setPendingSales] = useState<OfflineSale[]>([]);
  const [syncing, setSyncing] = useState(false);
  const [offlineTicketSale, setOfflineTicketSale] = useState<OfflineSale | null>(null);

  // Cargar catálogo cacheado si se detecta falla de conexión
  useEffect(() => {
    getCachedCatalogOffline(shift.register_id).then((cached) => {
      if (cached) setOfflineCatalog(cached);
    });
  }, [shift.register_id]);

  // Cada vez que llega el catálogo fresco del servidor, se guarda en IndexedDB
  useEffect(() => {
    if (serverCatalog) {
      cacheCatalogOffline(shift.register_id, serverCatalog);
    }
  }, [serverCatalog, shift.register_id]);

  // Actualizar contador de pendientes
  const refreshPendingCount = async () => {
    const list = await getPendingSalesOffline(shift.id);
    setPendingSales(list);
    setPendingCount(list.length);
  };

  useEffect(() => {
    refreshPendingCount();
  }, [shift.id]);

  // Escuchar eventos online/offline de la red del navegador
  useEffect(() => {
    const handleOnline = () => {
      setIsOnline(true);
      toast('Conexión a internet restablecida', 'ok');
    };
    const handleOffline = () => {
      setIsOnline(false);
      toast('Sin conexión. Conéctate para registrar ventas.', 'error');
    };

    window.addEventListener('online', handleOnline);
    window.addEventListener('offline', handleOffline);
    return () => {
      window.removeEventListener('online', handleOnline);
      window.removeEventListener('offline', handleOffline);
    };
  }, []);

  // Sincronizar automáticamente cuando vuelva la conexión si no está en modo manual
  const syncOfflineSales = async () => {
    if (effectiveOffline) {
      toast('No se puede sincronizar en modo offline.', 'error');
      return;
    }
    const pending = await getPendingSalesOffline(shift.id);
    if (!pending.length) {
      toast('No hay ventas offline pendientes de sincronizar.', 'ok');
      return;
    }
    setSyncing(true);
    try {
      const res: any = await api.post('/pos/sync-offline', {
        shift_id: shift.id,
        sales: pending
      });

      if (res.synced?.length) {
        for (const s of res.synced) {
          await markSaleSyncedOffline(s.offline_id, { invoice_id: s.invoice_id, number: s.number });
        }
        toast(`¡Sincronizadas ${res.synced.length} venta(s) offline con éxito!`, 'ok');
      }
      if (res.errors?.length) {
        toast(`Hubo ${res.errors.length} error(es) en la sincronización.`, 'error');
      }
      await refreshPendingCount();
      reloadCatalog();
    } catch (err: any) {
      toast(err.message || 'Error durante la sincronización', 'error');
    } finally {
      setSyncing(false);
    }
  };

  const [cart, setCart] = useState<CartLine[]>([]);
  const saleKey = useRef(newIdempotencyKey());
  useEffect(() => { if (!cart.length) saleKey.current = newIdempotencyKey(); }, [cart.length]);
  const [cat, setCat] = useState<number | null>(null);
  const [q, setQ] = useState('');
  const [contact, setContact] = useState<any>(null);
  const can = useCan();
  const [editingContact, setEditingContact] = useState<any>(null);
  const [contactFocusField, setContactFocusField] = useState<'identification' | undefined>();
  const [loadingContact, setLoadingContact] = useState(false);
  const openContact = async (focusField?: 'identification') => {
    if (!can('contacts', 'write') || !contact?.id || loadingContact) return;
    setContactFocusField(focusField);
    setLoadingContact(true);
    try { setEditingContact(await api.get(`/contacts/${contact.id}`)); }
    catch (err: any) { toast(err.message, 'error'); }
    finally { setLoadingContact(false); }
  };
  const [templateId, setTemplateId] = useState<number | null>(null);
  const [modal, setModal] = useState<null | 'pay' | 'client' | 'sales' | 'cash' | 'close' | 'report' | 'sync'>(null);
  const [ticketId, setTicketId] = useState<number | null>(null);
  const [cartExpanded, setCartExpanded] = useState(false);
  const [highlightId, setHighlightId] = useState<number | null>(null);
  const { user } = useAuth();
  const isAdmin = user?.role === 'admin';
  const settingsQ = useFetch<PosSettings>('/pos/settings');
  const settings = settingsQ.data;
  const heldQ = useFetch<HeldSale[]>(`/pos/held?register_id=${shift.register_id}`);
  const [globalDisc, setGlobalDisc] = useState<GlobalDiscount>(null);
  const [auths, setAuths] = useState<Partial<Record<SupervisorAction, string>>>({});
  const [askAuth, setAskAuth] = useState<null | { action: SupervisorAction; detail?: string; next: () => void }>(null);
  const [editLine, setEditLine] = useState<CartLine | null>(null);
  const [panel, setPanel] = useState<null | 'discount' | 'held' | 'controls' | 'promos'>(null);
  const [weightItem, setWeightItem] = useState<Item | null>(null);
  const promosQ = useFetch<Promo[]>('/pos/promotions');
  const promos = promosQ.data || [];
  const { data: posPriceLists } = useFetch<any[]>('/price-lists');
  const [manualPriceListId, setManualPriceListId] = useState<number | null>(null);
  const [listPrices, setListPrices] = useState<{ name: string; prices: Record<number, number> } | null>(null);
  const hlTimeoutRef = useRef<any>(null);
  const scanRef = useRef<HTMLInputElement>(null);
  const startChargeRef = useRef<() => void>(() => {});
  const holdRef = useRef<() => void>(() => {});

  const register = shift.register || {};
  useEffect(() => {
    if (!catalog) return;
    setTemplateId(register.template_id || catalog.templates?.find((t: any) => t.is_default)?.id || catalog.templates?.[0]?.id || null);
  }, [catalog]); // eslint-disable-line react-hooks/exhaustive-deps

  useEffect(() => {
    const handleKeys = (e: KeyboardEvent) => {
      if (e.key === 'F2') {
        e.preventDefault();
        scanRef.current?.focus();
      } else if (e.key === 'F4') {
        e.preventDefault();
        if (cart.length > 0) startChargeRef.current();
      } else if (e.key === 'F6') {
        e.preventDefault();
        holdRef.current();
      } else if (e.key === 'F7') {
        e.preventDefault();
        setPanel('held');
      }
    };
    window.addEventListener('keydown', handleKeys);
    return () => window.removeEventListener('keydown', handleKeys);
  }, [cart.length]);

  // Lista de precios del cliente: cambia el precio de los productos mientras ese cliente esté en la venta
  const applyList = (it: Item): Item => {
    const base = it.base_price ?? it.price;
    const p = listPrices?.prices[it.id];
    return p !== undefined || it.base_price !== undefined ? { ...it, base_price: base, price: p ?? base } : it;
  };
  const effectiveListId = manualPriceListId ?? contact?.price_list_id;
  useEffect(() => {
    // Al cambiar de cliente, se restablece la lista manual para adoptar la del cliente o la general
    setManualPriceListId(null);
  }, [contact?.id]);

  useEffect(() => {
    if (!effectiveListId) { setListPrices(null); return; }
    let live = true;
    api.get<any>(`/pos/price-lists/${effectiveListId}`).then((r) => { if (live) setListPrices({ name: r.name, prices: r.prices || {} }); }).catch(() => { if (live) setListPrices(null); });
    return () => { live = false; };
  }, [effectiveListId]);
  useEffect(() => { setCart((c) => c.map((l) => ({ ...l, item: applyList(l.item) }))); }, [listPrices]); // eslint-disable-line react-hooks/exhaustive-deps
  const baseItems: Item[] = catalog?.items || [];
  const items: Item[] = useMemo(() => baseItems.map(applyList), [baseItems, listPrices]); // eslint-disable-line react-hooks/exhaustive-deps
  const shown = useMemo(() => {
    const t = q.trim().toLowerCase();
    return items.filter((i) => (!cat || i.category_id === cat)
      && (!t || i.name.toLowerCase().includes(t) || (i.reference || '').toLowerCase().includes(t) || (i.barcode || '').includes(t)));
  }, [items, cat, q]);

  // Contar productos por categoría
  const categoryCounts = useMemo(() => {
    const counts: Record<number, number> = {};
    for (const item of items) {
      if (item.category_id) {
        counts[item.category_id] = (counts[item.category_id] || 0) + 1;
      }
    }
    return counts;
  }, [items]);

  const add = (item: Item, qty = 1) => {
    if (item.track_inventory && !item.allow_negative) {
      const inCart = cart.find((l) => l.item.id === item.id)?.quantity || 0;
      if (inCart + qty > item.quantity) {
        toast(`Stock máximo disponible alcanzado para "${item.name}" (${item.quantity} ${item.unit || 'ud'})`, 'error');
        return;
      }
    }
    setCart((c) => {
      const i = c.findIndex((l) => l.item.id === item.id);
      item = applyList(item);
      if (i < 0) return [...c, { item, quantity: qty, discount_pct: 0 }];
      return c.map((l, idx) => (idx === i ? { ...l, quantity: round2(l.quantity + qty) } : l));
    });
    setHighlightId(item.id);
    if (hlTimeoutRef.current) clearTimeout(hlTimeoutRef.current);
    hlTimeoutRef.current = setTimeout(() => setHighlightId(null), 600);
  };
  /** Productos por peso piden la cantidad (o el monto) antes de agregarse. */
  const pick = (item: Item) => (item.fractional ? setWeightItem(item) : add(item));
  const setQty = (id: number, quantity: number) => {
    setCart((c) => (quantity <= 0 ? c.filter((l) => l.item.id !== id) : c.map((l) => (l.item.id === id ? { ...l, quantity } : l))));
    setHighlightId(id);
    if (hlTimeoutRef.current) clearTimeout(hlTimeoutRef.current);
    hlTimeoutRef.current = setTimeout(() => setHighlightId(null), 600);
  };

  // Lector de código de barras: escribe el código y Enter
  const scan = async () => {
    const code = q.trim();
    if (!code) return;
    const local = items.find((i) => i.barcode === code || i.reference === code);
    try {
      const it = local || await api.get<Item>(`/pos/items/lookup?code=${encodeURIComponent(code)}`);
      pick(it);
      setQ('');
    } catch {
      if (shown.length === 1) { pick(shown[0]); setQ(''); } else toast(`No se encontró el código ${code}`, 'error');
    }
  };

  const effCart = useMemo(() => withGlobalDiscount(cart, globalDisc).map((l) => {
    const p = promoPct(promos, l.item, l.quantity, l.price ?? l.item.price, round2(cart.reduce((sum, line) => sum + round2(line.quantity * (line.price ?? line.item.price)), 0)));
    return p > 0 ? { ...l, manual_pct: l.discount_pct, promo_pct: p, discount_pct: combinePct(l.discount_pct, p) } : l;
  }), [cart, globalDisc, promos]);
  const total = round2(effCart.reduce((s, l) => s + lineTotal(l), 0));
  const count = cart.reduce((s, l) => s + l.quantity, 0);
  const subtotalSum = round2(cart.reduce((s, l) => s + round2(l.quantity * unitPrice(l)), 0));
  const netSum = round2(effCart.reduce((s, l) => s + lineNet(l), 0));
  const discountSum = Math.max(0, round2(subtotalSum - netSum));
  const taxesSum = Math.max(0, round2(total - netSum));
  const preDiscountNet = round2(cart.reduce((s, l) => s + lineNet(l), 0));
  const maxPct = settings?.max_discount_pct ?? 10;
  const canEditPrice = isAdmin || !!settings?.allow_price_edit;

  /** Antes de cobrar: si hay descuentos o precios fuera de lo permitido, pide la autorización de un supervisor. */
  const startCharge = () => {
    setCartExpanded(false);
    if (needsRnc) {
      toast('El Comprobante de Crédito Fiscal (B01) requiere un cliente con RNC o Cédula.', 'error');
      setModal('client');
      return;
    }
    const needs: { action: SupervisorAction; detail: string }[] = [];
    if (!isAdmin) {
      const worst = Math.max(0, ...effCart.map((l) => l.manual_pct ?? l.discount_pct));
      if (worst > maxPct + 0.001 && !auths.discount) needs.push({ action: 'discount', detail: `${num(worst, 1)} %` });
      if (cart.some((l) => l.price !== undefined) && !canEditPrice && !auths.price) needs.push({ action: 'price', detail: 'cambio de precio' });
    }
    const run = (i: number) => {
      if (i >= needs.length) { setAskAuth(null); setModal('pay'); return; }
      setAskAuth({ ...needs[i], next: () => run(i + 1) });
    };
    run(0);
  };
  const holdCurrent = async () => {
    if (!cart.length) return;
    try {
      await api.post('/pos/held', {
        register_id: shift.register_id, label: contact ? contact.name : `Venta ${hhmm(new Date().toISOString())}`,
        payload: { lines: cart.map((l) => ({ item_id: l.item.id, quantity: l.quantity, discount_pct: l.discount_pct, price: l.price, note: l.note })), contact_id: contact?.id ?? null, contact_name: contact?.name ?? null, global_discount: globalDisc, template_id: templateId },
      });
      setCart([]); saleKey.current = newIdempotencyKey(); setContact(null); setGlobalDisc(null); setAuths({}); heldQ.reload();
      toast('Venta puesta en espera');
    } catch (e: any) { toast(e.message, 'error'); }
  };
  const recoverHeld = async (h: HeldSale) => {
    if (cart.length) await holdCurrent();
    const lines: CartLine[] = [];
    for (const l of h.payload.lines || []) {
      const it = items.find((i) => i.id === l.item_id);
      if (it) lines.push({ item: it, quantity: l.quantity, discount_pct: l.discount_pct || 0, price: l.price ?? undefined, note: l.note });
    }
    if (!lines.length) { toast('Los productos de esa venta ya no están disponibles', 'error'); return; }
    try { await api.del(`/pos/held/${h.id}`); } catch { /* se ignora: ya no existe */ }
    setCart(lines); setGlobalDisc(h.payload.global_discount || null); setAuths({});
    setContact(h.payload.contact_id ? { id: h.payload.contact_id, name: h.payload.contact_name } : null);
    if (h.payload.template_id) setTemplateId(h.payload.template_id);
    setPanel(null); heldQ.reload(); scanRef.current?.focus();
  };

  startChargeRef.current = startCharge; holdRef.current = holdCurrent;
  const tplObj = catalog?.templates?.find((t: any) => t.id === templateId);
  const needsRnc = requiresFiscalBuyer(tplObj) && (!isValidFiscalBuyer(contact) || contact?.id === register.default_contact_id);
  const contactLabel = contact ? contact.name : register.default_contact_name || 'Consumidor final';
  const done = (invoiceId: number) => {
    setCart([]); saleKey.current = newIdempotencyKey(); setContact(null); setModal(null); setTicketId(invoiceId); setGlobalDisc(null); setAuths({});
    setTemplateId(register.template_id || templateId);
    reloadCatalog();
    scanRef.current?.focus();
  };

  return (
    <div className="pos-shell">
      <PosTop>
        <div className="pos-shift-status-pill hide-sm" title={`Turno abierto el ${dt(shift.opened_at)}`}>
          <span className="pos-live-dot" />
          <span className="pos-shift-reg-name">{register.name || 'Caja activa'}</span>
          <span className="pos-shift-time">· Desde {hhmm(shift.opened_at)}</span>
        </div>

        {/* Indicador de Estado de Conexión y Modo Offline */}
        <button
          type="button"
          className={`btn sm pos-top-action-btn ${effectiveOffline ? 'warning-btn' : ''}`}
          style={{
            borderColor: effectiveOffline ? 'var(--amber)' : 'var(--green)',
            color: effectiveOffline ? 'var(--amber)' : 'var(--green)',
            background: effectiveOffline ? 'var(--amber-border)' : 'var(--green-bg)',
            fontWeight: 600,
          }}
          title={effectiveOffline ? 'Sin conexión: no es posible registrar ventas' : 'Conexión en línea activa'}
          onClick={() => toast('Las ventas sin conexión están deshabilitadas.', 'error')}
        >
          {effectiveOffline ? <WifiOff size={15} /> : <Wifi size={15} />}
          <span>{effectiveOffline ? (manualOffline ? 'Offline (Simulado)' : 'Sin Internet') : 'En Línea'}</span>
        </button>

        {/* Botón de Sincronización de Ventas Pendientes */}
        {pendingCount > 0 && (
          <button
            type="button"
            className="btn sm pos-top-action-btn primary"
            style={{ fontWeight: 600, background: 'var(--blue)', gap: 6 }}
            onClick={() => setModal('sync')}
            title="Ver y sincronizar ventas offline guardadas localmente"
          >
            <RefreshCw size={14} className={syncing ? 'spin' : ''} />
            <span>Sincronizar ({pendingCount})</span>
          </button>
        )}

        <button className="btn sm pos-top-action-btn" onClick={() => setModal('sales')}>
          <History size={16} /> <span className="hide-sm">Ventas</span>
        </button>
        <button className="btn sm pos-top-action-btn" onClick={() => setModal('cash')}>
          <Banknote size={16} /> <span className="hide-sm">Caja</span>
        </button>
        <button className="btn sm pos-top-action-btn" onClick={() => setModal('report')} title="Reporte X: resumen del turno sin cerrarlo">
          <FileBarChart size={16} /> <span className="hide-sm">Reporte X</span>
        </button>
        {isAdmin && (
          <button className="btn sm pos-top-action-btn" onClick={() => setPanel('promos')} title="Promociones automáticas: 2x1, % por categoría">
            <Tag size={16} /> <span className="hide-sm">Promociones</span>
          </button>
        )}
        {isAdmin && (
          <button className="btn sm pos-top-action-btn" onClick={() => setPanel('controls')} title="Límites de descuento, PIN de supervisor">
            <ShieldCheck size={16} /> <span className="hide-sm">Controles</span>
          </button>
        )}
        <button className="btn sm pos-top-action-btn danger-hover" data-tour="pos-close" onClick={() => setModal('close')}>
          <LogOut size={16} /> <span className="hide-sm">Cerrar turno</span>
        </button>
      </PosTop>

      {/* Banner Informativo de Modo Offline */}
      {effectiveOffline && (
        <div className={`pos-offline-banner ${manualOffline ? 'is-simulated' : ''}`}>
          <div className="pos-offline-banner-left">
            <div className="pos-offline-icon-wrap">
              <WifiOff size={18} />
            </div>
            <div>
              <div className="pos-offline-title">
                {manualOffline ? 'Modo Offline Activo (Simulación Manual)' : 'Sin conexión a internet'}
              </div>
              <div className="pos-offline-desc">
                Necesitas conexión para registrar ventas. Conserva esta pantalla y vuelve a intentar cuando se restablezca la red.
              </div>
            </div>
          </div>
          <div className="row" style={{ gap: 8, alignItems: 'center' }}>
            <span className="pos-offline-badge-pill offline">
              {pendingCount} venta(s) en cola local
            </span>
            <button
              type="button"
              className="btn sm ghost"
              style={{ fontSize: 11.5 }}
              onClick={() => toast('Las ventas sin conexión están deshabilitadas.', 'error')}
            >
              {manualOffline ? 'Desactivar simulación' : 'Reconectar'}
            </button>
          </div>
        </div>
      )}

      <ErrorBox error={error} />
      <div className="pos-body">
        <section className="pos-products" data-tour="pos-catalog">
          <div className="search pos-scan">
            <ScanBarcode size={20} className="pos-scan-icon" />
            <input
              ref={scanRef}
              className="input pos-scan-input"
              autoFocus
              aria-label="Escanear código o buscar producto"
              placeholder="Escanea o busca un producto por nombre, SKU o código de barras (Enter agrega)"
              value={q}
              onChange={(e) => setQ(e.target.value)}
              onKeyDown={(e) => { if (e.key === 'Enter') { e.preventDefault(); scan(); } }}
            />
            {q ? (
              <button
                type="button"
                className="pos-scan-clear"
                onClick={() => { setQ(''); scanRef.current?.focus(); }}
                aria-label="Limpiar búsqueda"
              >
                <X size={16} />
              </button>
            ) : (
              <span className="pos-scan-kbd hide-sm" title="Presiona F2 en cualquier momento para escanear">F2</span>
            )}
          </div>

          <div className="pos-cats">
            <button className={`pos-cat ${!cat ? 'on' : ''}`} onClick={() => setCat(null)}>
              Todos ({items.length})
            </button>
            {(catalog?.categories || []).map((c: any) => (
              <button key={c.id} className={`pos-cat ${cat === c.id ? 'on' : ''}`} onClick={() => setCat(c.id)}>
                {c.name} {categoryCounts[c.id] ? `(${categoryCounts[c.id]})` : ''}
              </button>
            ))}
          </div>

          {!catalog ? <Loading /> : !shown.length ? (
            <div className="card card-pad" style={{ padding: 40, textAlign: 'center' }}>
              <Empty title="Sin productos que coincidan" text={q ? `No encontramos ningún artículo para "${q}". Intenta con otro término o limpia el filtro.` : 'No hay productos en esta categoría.'} />
            </div>
          ) : (
            <div className="pos-grid">
              {shown.map((i) => {
                const out = i.track_inventory && i.quantity <= 0;
                return (
                  <button
                    key={i.id}
                    className={`pos-tile ${out ? 'out' : ''} ${highlightId === i.id ? 'tile-bounce' : ''}`}
                    onClick={() => pick(i)}
                    disabled={!!out && !i.allow_negative}
                    title={i.name}
                  >
                    <div className="pos-tile-img-container">
                      {i.thumb ? (
                        <img src={i.thumb} alt="" className="pos-tile-img" />
                      ) : (
                        <div className="pos-tile-placeholder">
                          <Package size={26} />
                        </div>
                      )}
                    </div>

                    <div className="pos-tile-content">
                      <span className="name">{i.name}</span>
                      <span className="pos-tile-meta">{i.reference || i.barcode || '—'}</span>

                      <div className="pos-tile-bottom-row">
                        <div className="price-wrap">
                          <span className="price">{money(withTax(i.price, i.tax_rate))}</span>
                          <span className="pos-tax-tag">Imp. incl.</span>
                        </div>

                        {!!i.track_inventory && (
                          <span className={`pos-stock-tag ${out ? 'out' : 'in'}`}>
                            {out ? 'Agotado' : `${num(i.quantity)} ${i.unit || 'ud'}`}
                          </span>
                        )}
                      </div>
                    </div>
                  </button>
                );
              })}
            </div>
          )}
        </section>

        <div
          className={`pos-cart-backdrop ${cartExpanded ? 'open' : ''}`}
          onClick={() => setCartExpanded(false)}
        />
        <aside className={`pos-cart ${cartExpanded ? 'expanded' : ''}`}>
          <div
            className="pos-cart-toggle"
            role="button"
            tabIndex={0}
            onClick={() => setCartExpanded(!cartExpanded)}
            onKeyDown={(e) => { if (e.key === 'Enter' || e.key === ' ') { e.preventDefault(); setCartExpanded(!cartExpanded); } }}
            aria-expanded={cartExpanded}
          >
            <div className="row" style={{ gap: 8 }}>
              {cartExpanded ? <ChevronDown size={20} /> : <ChevronUp size={20} />}
              <span style={{ fontWeight: 600 }}>Carrito ({num(count)})</span>
            </div>
            <div className="row" style={{ gap: 10 }}>
              <span className="muted small">Total:</span>
              <b style={{ fontSize: 16 }}><AnimatedMoney value={total} /></b>
            </div>
          </div>

          <div className="pos-cart-content">
            <div className="pos-cart-header">
              {/* Fila 1: Cliente y Comprobante Fiscal */}
              <div className="pos-cart-client-row">
                <button
                  type="button"
                  className="btn ghost sm pos-client-btn"
                  onClick={() => setModal('client')}
                  title="Cambiar cliente"
                  aria-label="Seleccionar cliente"
                >
                  <div className="pos-client-avatar">
                    <UserRound size={15} />
                  </div>
                  <div className="pos-client-text">
                    <span className="pos-client-hint">Cliente</span>
                    <span className="pos-client-name ellipsis">{contactLabel}</span>
                  </div>
                  <ChevronDown size={14} className="pos-client-chevron" />
                </button>

                {catalog?.templates?.length > 1 && (
                  <div className="pos-tpl-wrapper" title="Comprobante Fiscal DGII">
                    <select
                      className="input sm pos-tpl-select"
                      value={templateId ?? ''}
                      onChange={(e) => setTemplateId(Number(e.target.value))}
                      aria-label="Comprobante Fiscal"
                    >
                      {catalog.templates.map((t: any) => (
                        <option key={t.id} value={t.id}>{t.name}</option>
                      ))}
                    </select>
                  </div>
                )}
              </div>

              {contact && <div className="client-summary">
                {isValidFiscalBuyer(contact)
                  ? <span>{contact.id_type === 'RNC' ? 'RNC' : 'Cédula'} {formatFiscalIdentification(contact.identification)}{contact.phone ? ` · Tel. ${contact.phone}` : ''}</span>
                  : can('contacts', 'write')
                    ? <button type="button" className="badge warning" disabled={loadingContact} onClick={() => openContact('identification')}>Sin RNC · Completar</button>
                    : <span className="badge warning">Sin RNC</span>}
                {can('contacts', 'write') && <button type="button" className="btn ghost sm" aria-label="Editar datos del cliente" disabled={loadingContact} onClick={() => openContact()}><Pencil size={14} aria-hidden="true" />Editar</button>}
              </div>}

              {/* Fila 2: Barra de Acciones Cuadrada (En espera, Recuperar, Descuento, Limpiar) */}
              <div className="pos-cart-actions-toolbar">
                <button
                  type="button"
                  className="btn ghost sm pos-cart-action-pill"
                  onClick={holdCurrent}
                  disabled={!cart.length}
                  title="Poner esta venta en espera (F6)"
                >
                  <Pause size={13} />
                  <span>En espera</span>
                  <span className="pos-shortcut-key hide-sm">F6</span>
                </button>

                <button
                  type="button"
                  className="btn ghost sm pos-cart-action-pill"
                  onClick={() => setPanel('held')}
                  title="Recuperar una venta en espera (F7)"
                >
                  <span>Recuperar</span>
                  {(heldQ.data?.length || 0) > 0 ? (
                    <span className="badge amber sm" style={{ marginLeft: 2, padding: '1px 6px' }}>{heldQ.data?.length}</span>
                  ) : (
                    <span className="pos-shortcut-key hide-sm">F7</span>
                  )}
                </button>

                <button
                  type="button"
                  className={`btn ghost sm pos-cart-action-pill ${globalDisc ? 'active-disc' : ''}`}
                  onClick={() => setPanel('discount')}
                  disabled={!cart.length}
                  title="Descuento a toda la venta"
                >
                  <Percent size={13} />
                  <span>{globalDisc ? (globalDisc.type === 'pct' ? `${num(globalDisc.value, 1)}%` : money(globalDisc.value)) : 'Descuento'}</span>
                </button>

                {!!cart.length && (
                  <button
                    type="button"
                    className="btn ghost sm pos-cart-action-pill danger-hover"
                    onClick={() => { setCart([]); saleKey.current = newIdempotencyKey(); }}
                    title="Vaciar carrito completo"
                    aria-label="Vaciar carrito"
                  >
                    <Trash2 size={13} />
                    <span className="hide-sm-cart">Limpiar</span>
                  </button>
                )}
              </div>

              {(listPrices || (posPriceLists && posPriceLists.length > 1)) && (
                <div className="pos-cart-alert info" style={{ display: 'flex', alignItems: 'center', justifyContent: 'space-between', padding: '6px 10px', gap: 6 }}>
                  <div style={{ display: 'flex', alignItems: 'center', gap: 6, overflow: 'hidden' }}>
                    <Tag size={13} style={{ flexShrink: 0 }} />
                    <span style={{ fontSize: 12, textOverflow: 'ellipsis', overflow: 'hidden', whiteSpace: 'nowrap' }}>
                      Lista: <b>{listPrices ? listPrices.name : 'General (Base)'}</b>
                    </span>
                  </div>
                  {posPriceLists && posPriceLists.length > 1 && (
                    <select
                      className="input sm"
                      style={{ padding: '1px 6px', fontSize: 11, height: 22, width: 'auto', background: 'var(--card)' }}
                      value={effectiveListId || ''}
                      onChange={(e) => setManualPriceListId(e.target.value ? Number(e.target.value) : null)}
                      title="Cambiar lista de precios para este ticket"
                    >
                      <option value="">General</option>
                      {posPriceLists.filter((l) => l.active).map((l) => (
                        <option key={l.id} value={l.id}>{l.name}</option>
                      ))}
                    </select>
                  )}
                </div>
              )}
              {needsRnc && (
                <div className="pos-cart-alert warning">
                  <span>Crédito fiscal requiere cliente con RNC.</span>
                  {can('contacts', 'write')
                    ? <button type="button" className="btn sm" disabled={!contact || loadingContact} onClick={() => openContact('identification')}>Completar datos del cliente</button>
                    : <span>Pide a un administrador que complete el RNC del cliente</span>}
                  <button type="button" className="btn sm primary" onClick={() => setModal('client')}>
                    Asignar
                  </button>
                </div>
              )}
            </div>

            <div className="pos-lines">
              {!cart.length ? (
                <div className="pos-empty-cart">
                  <div className="pos-empty-cart-icon">
                    <ShoppingBag size={42} strokeWidth={1.5} />
                  </div>
                  <b>Carrito de venta vacío</b>
                  <p className="muted small">Toca un producto del catálogo o presiona F2 para escanear su código de barras.</p>
                </div>
              ) : (
                cart.map((l) => (
                  <div key={l.item.id} className={`pos-line ${highlightId === l.item.id ? 'highlight-add' : ''}`}>
                    <div className="pos-line-main">
                      <div className="pos-line-top">
                        <span className="pos-line-name" title={l.item.name}>{l.item.name}</span>
                        <span className="pos-line-subtotal"><AnimatedMoney value={lineTotal(l)} /></span>
                      </div>

                      <div className="pos-line-bottom">
                        <div className="pos-line-details">
                          <span className="pos-line-rate">{money(withTax(unitPrice(l), l.item.tax_rate))} c/u</span>
                          {l.price !== undefined && <span className="pos-line-tag">Precio editado</span>}
                          {(() => {
                            if (l.price === undefined && l.item.price_tiers && l.item.price_tiers.length) {
                              const matchingTier = l.item.price_tiers.slice().sort((a, b) => b.min_quantity - a.min_quantity).find((t) => l.quantity >= t.min_quantity && (!t.max_quantity || l.quantity <= t.max_quantity));
                              if (matchingTier) {
                                return (
                                  <span className="pos-line-tag badge-pop-in" style={{ background: '#DCFCE7', color: '#15803D', fontWeight: 600 }}>
                                    Mayorista ({matchingTier.min_quantity}{matchingTier.max_quantity ? `–${matchingTier.max_quantity}` : '+'})
                                  </span>
                                );
                              }
                            }
                            return null;
                          })()}
                          {l.discount_pct > 0 && <span className="pos-line-tag discount">−{num(l.discount_pct)}%</span>}
                          {!!l.promo_pct && l.promo_pct > 0 && <span className="pos-line-tag promo">Promo</span>}
                          {l.note && <span className="pos-line-note" title={l.note}>“{l.note}”</span>}
                        </div>

                        <div className="pos-line-controls">
                          <div className="pos-qty-stepper">
                            <button
                              type="button"
                              className="btn icon sm pos-qty-step-btn"
                              aria-label="Disminuir cantidad"
                              onClick={() => {
                                if (l.quantity <= 1) {
                                  setQty(l.item.id, 0);
                                } else {
                                  setQty(l.item.id, round2(l.quantity - 1));
                                }
                              }}
                            >
                              <Minus size={13} />
                            </button>
                            <input
                              className="input sm pos-qty-stepper-input"
                              type="number"
                              min="0"
                              step="any"
                              value={l.quantity}
                              aria-label="Cantidad"
                              onChange={(e) => {
                                const val = e.target.value;
                                if (val === '') return;
                                const n = Number(val);
                                if (!isNaN(n)) setQty(l.item.id, n);
                              }}
                              onBlur={(e) => {
                                const n = Number(e.target.value);
                                if (isNaN(n) || n <= 0) setQty(l.item.id, 1);
                              }}
                            />
                            <button
                              type="button"
                              className="btn icon sm pos-qty-step-btn"
                              aria-label="Aumentar cantidad"
                              onClick={() => {
                                if (l.item.track_inventory && !l.item.allow_negative && l.quantity >= l.item.quantity) {
                                  toast(`Stock máximo disponible alcanzado (${l.item.quantity} ${l.item.unit || 'ud'})`, 'error');
                                  return;
                                }
                                setQty(l.item.id, round2(l.quantity + 1));
                              }}
                            >
                              <Plus size={13} />
                            </button>
                          </div>

                          <button
                            type="button"
                            className="btn ghost icon sm pos-line-action-btn"
                            aria-label="Editar línea"
                            title="Editar cantidad, precio, descuento y nota"
                            onClick={() => setEditLine(l)}
                          >
                            <Pencil size={14} />
                          </button>
                          <button
                            type="button"
                            className="btn ghost icon sm pos-line-action-btn danger-hover"
                            aria-label="Quitar producto"
                            title="Eliminar de la venta"
                            onClick={() => setQty(l.item.id, 0)}
                          >
                            <Trash2 size={14} />
                          </button>
                        </div>
                      </div>
                    </div>
                  </div>
                ))
              )}
            </div>
          </div>

          <div className="pos-total">
            <div className="pos-totals-breakdown hide-sm-cart">
              <div className="pos-breakdown-row">
                <span className="muted">Subtotal ({num(count)} artículos)</span>
                <span><AnimatedMoney value={subtotalSum} /></span>
              </div>
              {discountSum > 0 && (
                <div className="pos-breakdown-row">
                  <span className="muted">Descuentos</span>
                  <span style={{ color: 'var(--green)' }}>− <AnimatedMoney value={discountSum} /></span>
                </div>
              )}
              {taxesSum > 0 && (
                <div className="pos-breakdown-row">
                  <span className="muted">Impuestos estimados</span>
                  <span><AnimatedMoney value={taxesSum} /></span>
                </div>
              )}
            </div>

            <div className="pos-grand-total hide-sm-cart">
              <span>Total a Pagar</span>
              <b><AnimatedMoney value={total} /></b>
            </div>

            <button
              className="btn primary pos-charge"
              data-tour="pos-charge"
              disabled={!cart.length}
              onClick={startCharge}
            >
              <CreditCard size={18} />
              <span>Cobrar <AnimatedMoney value={total} /></span>
              <span className="pos-kbd-badge hide-sm">F4</span>
            </button>
          </div>
        </aside>
      </div>

      {modal === 'pay' && (
        <PayModal
          total={total}
          shiftId={shift.id}
          idempotencyKey={saleKey.current}
          isOffline={effectiveOffline}
          contactLabel={contactLabel}
          cartLines={effCart}
          onClose={() => setModal(null)}
          onPaid={done}
          onOfflinePaid={(offSale) => {
            setCart([]);
            saleKey.current = newIdempotencyKey();
            setContact(null);
            setModal(null);
            setOfflineTicketSale(offSale);
            setGlobalDisc(null);
            setAuths({});
            setTemplateId(register.template_id || templateId);
            refreshPendingCount();
            scanRef.current?.focus();
          }}
          body={{
            shift_id: shift.id,
            register_id: shift.register_id,
            contact_id: contact?.id || undefined,
            template_id: templateId || undefined,
            lines: effCart.map((l) => ({ item_id: l.item.id, quantity: l.quantity, price: unitPrice(l), discount_pct: l.manual_pct ?? l.discount_pct, tax_ids: l.item.tax_ids })),
            notes: cart.filter((l) => l.note).map((l) => `${l.item.name}: ${l.note}`).join(' · ') || undefined,
            auth_token: Object.values(auths).filter(Boolean),
          }}
        />
      )}
      {editingContact && can('contacts', 'write') && <ContactFormModal
        contact={editingContact} focusField={contactFocusField} asDrawer={false} onClose={() => setEditingContact(null)}
        onSaved={(c) => { setContact(c); setEditingContact(null); }} />}
      {modal === 'client' && (
        <ClientModal onClose={() => setModal(null)} onPick={(c) => {
          setContact(c); setModal(null);
          if (c?.default_template_id && catalog?.templates?.some((t: any) => t.id === c.default_template_id)) setTemplateId(c.default_template_id);
        }} />
      )}
      {askAuth && (
        <SupervisorModal action={askAuth.action} detail={askAuth.detail} shiftId={shift.id} onClose={() => setAskAuth(null)}
          onAuthorized={(t) => { setAuths((a) => ({ ...a, [askAuth.action]: t })); const next = askAuth.next; setAskAuth(null); setTimeout(next, 0); }} />
      )}
      {editLine && (
        <LineEditModal name={editLine.item.name} listPrice={editLine.item.price} taxRate={editLine.item.tax_rate} line={editLine} canEditPrice={canEditPrice} onClose={() => setEditLine(null)}
          onSave={(v) => { setCart((c) => (v.quantity <= 0 ? c.filter((l) => l.item.id !== editLine.item.id) : c.map((l) => (l.item.id === editLine.item.id ? { ...l, ...v } : l)))); setEditLine(null); }} />
      )}
      {panel === 'discount' && <DiscountModal current={globalDisc} base={preDiscountNet} maxPct={maxPct} isAdmin={isAdmin} onClose={() => setPanel(null)} onApply={(d) => { setGlobalDisc(d); setPanel(null); }} />}
      {panel === 'held' && <HeldModal registerId={shift.register_id} onClose={() => { setPanel(null); heldQ.reload(); }} onRecover={recoverHeld} />}
      {panel === 'promos' && <PromotionsModal items={baseItems} categories={catalog?.categories || []} onClose={() => setPanel(null)} onChanged={promosQ.reload} />}
      {weightItem && (
        <WeightModal name={weightItem.name} unit={weightItem.unit || 'Unidad'} price={withTax(unitPrice({ item: weightItem } as CartLine), weightItem.tax_rate)}
          onClose={() => { setWeightItem(null); scanRef.current?.focus(); }} onConfirm={(qty) => { add(weightItem, qty); setWeightItem(null); setQ(''); scanRef.current?.focus(); }} />
      )}
      {panel === 'controls' && <PosControlsModal onClose={() => { setPanel(null); settingsQ.reload(); }} />}
      {modal === 'sales' && <SalesModal shift={shift} onClose={() => setModal(null)} onTicket={setTicketId} onReturnDone={reloadCatalog} />}
      {modal === 'cash' && <CashModal shift={shift} onClose={() => setModal(null)} />}
      {modal === 'report' && <ShiftXZModal shiftId={shift.id} onClose={() => setModal(null)} />}
      {modal === 'close' && <CloseModal shiftId={shift.id} onClose={() => setModal(null)} onClosed={reload} />}
      {modal === 'sync' && (
        <OfflineSyncModal
          pendingSales={pendingSales}
          isOffline={effectiveOffline}
          syncing={syncing}
          onSync={syncOfflineSales}
          onDelete={async (offId) => {
            await deletePendingSaleOffline(offId);
            await refreshPendingCount();
            toast('Venta offline descartada');
          }}
          onClose={() => setModal(null)}
        />
      )}
      {ticketId && <TicketModal id={ticketId} onClose={() => { setTicketId(null); scanRef.current?.focus(); }} />}
      {offlineTicketSale && <TicketModal offlineSale={offlineTicketSale} onClose={() => { setOfflineTicketSale(null); scanRef.current?.focus(); }} />}
    </div>
  );
}

// ---------- Cobro ----------
function PayModal({
  total: grandTotal, body, shiftId, idempotencyKey, onClose, onPaid, isOffline, onOfflinePaid, cartLines, contactLabel,
}: {
  total: number;
  body: any;
  shiftId: number;
  idempotencyKey: string;
  onClose: () => void;
  onPaid: (id: number) => void;
  isOffline?: boolean;
  onOfflinePaid?: (offlineSale: OfflineSale) => void;
  cartLines?: CartLine[];
  contactLabel?: string;
}) {
  const toast = useToast();
  const { data: credit } = useFetch<any>(body.contact_id && !isOffline ? `/pos/customers/${body.contact_id}/credit` : null);
  const [useAdv, setUseAdv] = useState(false);
  const [onCredit, setOnCredit] = useState(false);
  const [note, setNote] = useState('');
  const [askPin, setAskPin] = useState(false);
  const advAvail = credit?.advance_total || 0;
  const adv = useAdv ? Math.min(advAvail, grandTotal) : 0;
  const total = Math.max(0, round2(grandTotal - adv));
  const [pays, setPays] = useState<Pay[]>([{ method: 'cash', amount: String(total) }]);
  const [busy, setBusy] = useState(false);
  const nonCash = round2(pays.filter((p) => p.method !== 'cash').reduce((s, p) => s + (Number(p.amount) || 0), 0));
  const cashGiven = round2(pays.filter((p) => p.method === 'cash').reduce((s, p) => s + (Number(p.amount) || 0), 0));
  const cashNeeded = Math.max(0, round2(total - nonCash));
  const paid = round2(nonCash + cashGiven);
  const missing = Math.max(0, round2(total - paid));
  const change = Math.max(0, round2(cashGiven - cashNeeded));
  const valid = (onCredit ? paid <= total + 0.005 && (total === 0 || !!body.contact_id) : missing === 0 && nonCash <= total + 0.005) && (grandTotal > 0);

  const upd = (i: number, p: Partial<Pay>) => setPays((ps) => ps.map((x, idx) => (idx === i ? { ...x, ...p } : x)));
  const exact = () => setPays([{ method: 'cash', amount: String(total) }]);

  const quick = useMemo(() => {
    const list: number[] = [];
    const steps = [100, 200, 500, 1000, 2000, 5000];
    for (const s of steps) {
      const rounded = Math.ceil(total / s) * s;
      if (rounded > total && !list.includes(rounded)) {
        list.push(rounded);
      }
    }
    if (total < 1000 && !list.includes(1000) && total > 0) list.push(1000);
    if (total < 2000 && !list.includes(2000) && total > 0) list.push(2000);
    return list.sort((a, b) => a - b).slice(0, 4);
  }, [total]);

  const submit = async (token?: string) => {
    if (!valid) return;
    setBusy(true);

    const payments = pays.filter((p) => Number(p.amount) > 0).map((p) => ({
      method: p.method, reference: p.reference || undefined,
      amount: p.method === 'cash' ? round2(Number(p.amount) - (cashGiven > 0 ? change * (Number(p.amount) / cashGiven) : 0)) : Number(p.amount),
    })).filter((p) => p.amount > 0);

    // MODO OFFLINE: Si no hay internet o está forzado, almacenar en IndexedDB
    if (isOffline) { toast('Conéctate a internet para registrar la venta.', 'error'); setBusy(false); return; }

    try {
      // En el pago online solo se registra lo aplicado; el sobrante en efectivo es el cambio
      const r = await api.post('/pos/sales', {
        ...body, payments, cash_tendered: cashGiven || undefined, advance_amount: adv || undefined, credit: onCredit || undefined,
        notes: [body.notes, note.trim()].filter(Boolean).join(' · ') || undefined, auth_token: [...(body.auth_token || []), ...(token ? [token] : [])],
      }, { idempotencyKey });
      toast(r.balance > 0 ? `Venta ${r.number || ''} a crédito · pendiente ${money(r.balance)}` : `Venta ${r.number || ''} registrada`);
      onPaid(r.invoice_id);
    } catch (e: any) {
      if (e.code === 'supervisor_required' && onCredit) setAskPin(true); else toast(e.message, 'error');
    } finally { setBusy(false); }
  };

  return (
    <>
    {askPin && <SupervisorModal action="credit" detail="supera el límite de crédito" shiftId={shiftId} onClose={() => setAskPin(false)} onAuthorized={(t) => { setAskPin(false); submit(t); }} />}
    <Modal title={<>Cobro de Venta · <AnimatedMoney value={grandTotal} /></>} onClose={onClose}
      footer={<>
        <button type="button" className="btn" onClick={onClose}>Cancelar</button>
        <button type="button" className="btn primary" disabled={!valid || busy} onClick={() => submit()}>
          <CheckCircle2 size={16} /> Confirmar venta (Enter)
        </button>
      </>}>
      <div className="stack" style={{ gap: 16 }}>
        {credit && (advAvail > 0 || credit.allow_credit) && (
          <div className="card card-pad stack" style={{ gap: 8, background: 'var(--surface-2)' }}>
            <div className="muted small">Cliente: <b>{credit.contact.name}</b>{credit.credit_limit > 0 ? ` · Límite de crédito ${money(credit.credit_limit)} · Debe ${money(credit.owed)}` : credit.owed > 0 ? ` · Debe ${money(credit.owed)}` : ''}</div>
            {advAvail > 0 && (
              <label className="check"><input type="checkbox" checked={useAdv} onChange={(e) => { setUseAdv(e.target.checked); setPays([{ method: 'cash', amount: String(Math.max(0, round2(grandTotal - (e.target.checked ? Math.min(advAvail, grandTotal) : 0)))) }]); }} /> Usar crédito a favor del cliente (<b>{money(advAvail)}</b> disponible){useAdv ? ` · se aplican ${money(adv)}` : ''}</label>
            )}
            {credit.allow_credit && (
              <label className="check"><input type="checkbox" checked={onCredit} onChange={(e) => setOnCredit(e.target.checked)} /> Vender a crédito (el saldo queda por cobrar{credit.available_limit != null ? ` · disponible ${money(credit.available_limit)}` : ''})</label>
            )}
          </div>
        )}

        {pays.map((p, i) => (
          <div key={i} className="card card-pad pos-pay-row">
            <div className="pos-pay-row-header">
              <span className="pos-pay-row-title">Forma de pago {pays.length > 1 ? `#${i + 1}` : ''}</span>
              {pays.length > 1 && (
                <button
                  type="button"
                  className="btn ghost icon sm danger-hover"
                  aria-label="Quitar pago"
                  title="Quitar esta línea de pago"
                  onClick={() => setPays(pays.filter((_, idx) => idx !== i))}
                >
                  <X size={15} />
                </button>
              )}
            </div>

            <div className="pos-pay-method-tabs">
              {(['cash', 'card', 'transfer'] as const).map((mKey) => (
                <button
                  key={mKey}
                  type="button"
                  className={`pos-pay-method-btn ${p.method === mKey ? 'active' : ''}`}
                  onClick={() => upd(i, { method: mKey })}
                >
                  {METHOD[mKey].icon}
                  <span>{METHOD[mKey].label}</span>
                </button>
              ))}
            </div>

            <div className="grid g2" style={{ marginTop: 12, alignItems: 'flex-start' }}>
              <Field label={p.method === 'cash' ? 'Efectivo recibido (RD$)' : 'Monto a pagar (RD$)'}>
                <input
                  className="input pos-pay-amount-input"
                  type="number"
                  min="0"
                  step="0.01"
                  inputMode="decimal"
                  autoFocus={i === 0}
                  onFocus={(e) => e.target.select()}
                  value={p.amount}
                  placeholder={String(i === 0 ? total : missing)}
                  onChange={(e) => upd(i, { amount: e.target.value })}
                  onKeyDown={(e) => {
                    if (e.key === 'Enter') {
                      e.preventDefault();
                      submit();
                    }
                  }}
                />
              </Field>

              {p.method !== 'cash' ? (
                <Field label="Referencia / No. Voucher (opcional)">
                  <input
                    className="input"
                    placeholder="Ej. últimos 4 dígitos"
                    value={p.reference || ''}
                    onChange={(e) => upd(i, { reference: e.target.value })}
                    onKeyDown={(e) => {
                      if (e.key === 'Enter') {
                        e.preventDefault();
                        submit();
                      }
                    }}
                  />
                </Field>
              ) : (
                <div className="pos-quick-bills-wrap">
                  <div className="pos-cash-keypad">
                    <div className="pos-keypad-section">
                      <div className="pos-keypad-title-row">
                        <span className="muted small font-semibold">Billetes exactos / predeterminados:</span>
                      </div>
                      <div className="pos-quick-bills-grid">
                        <button
                          type="button"
                          className={`btn sm btn-keypad ${p.amount === String(total) ? 'primary' : 'outline'}`}
                          onClick={() => upd(i, { amount: String(total) })}
                          title="Monto exacto de la venta"
                        >
                          Exacto ({money(total)})
                        </button>
                        {[100, 200, 500, 1000, 2000].map((b) => (
                          <button
                            key={b}
                            type="button"
                            className={`btn sm btn-keypad ${p.amount === String(b) ? 'primary' : 'outline'}`}
                            onClick={() => upd(i, { amount: String(b) })}
                          >
                            RD$ {b.toLocaleString('es-DO')}
                          </button>
                        ))}
                      </div>
                    </div>

                    <div className="pos-keypad-section" style={{ marginTop: 8 }}>
                      <div className="pos-keypad-title-row">
                        <span className="muted small font-semibold">Sumar billetes al conteo recibido:</span>
                      </div>
                      <div className="pos-quick-bills-grid">
                        {[50, 100, 200, 500, 1000].map((inc) => (
                          <button
                            key={inc}
                            type="button"
                            className="btn sm btn-keypad ghost"
                            onClick={() => {
                              const curr = Number(p.amount) || 0;
                              upd(i, { amount: String(Math.max(0, round2(curr + inc))) });
                            }}
                            title={`Sumar RD$ ${inc} al total`}
                          >
                            +RD$ {inc.toLocaleString('es-DO')}
                          </button>
                        ))}
                        <button
                          type="button"
                          className="btn sm btn-keypad ghost danger-hover"
                          onClick={() => upd(i, { amount: '0' })}
                          title="Limpiar efectivo recibido"
                        >
                          Limpiar
                        </button>
                      </div>
                    </div>
                  </div>
                </div>
              )}
            </div>
          </div>
        ))}

        <div className="row wrap" style={{ gap: 8, alignItems: 'center', justifyContent: 'space-between' }}>
          <button
            type="button"
            className="btn ghost sm"
            onClick={() => setPays([...pays, { method: pays.some((p) => p.method === 'card') ? 'transfer' : 'card', amount: missing ? String(missing) : '' }])}
          >
            <Plus size={14} /> Agregar otra forma de pago (mixto)
          </button>
        </div>

        <Field label="Nota o comentario de la venta (opcional)">
          <input className="input" value={note} onChange={(e) => setNote(e.target.value)} placeholder="Ej. entregar por la tarde, pedido especial" />
        </Field>

        <div className="pos-summary">
          {adv > 0 && <div><span className="muted">Crédito a favor aplicado</span><b>− {money(adv)}</b></div>}
          <div><span className="muted">Total a cobrar</span><b><AnimatedMoney value={total} /></b></div>
          <div><span className="muted">Total recibido</span><b><AnimatedMoney value={paid} /></b></div>
          {onCredit && missing > 0 && <div className="neg"><span className="muted">Quedará por cobrar al cliente</span><b><AnimatedMoney value={missing} /></b></div>}
          {!onCredit && missing > 0 && (
            <div className="pos-missing-banner">
              <span className="pos-missing-label">Faltante por recibir:</span>
              <b className="pos-missing-val"><AnimatedMoney value={missing} /></b>
            </div>
          )}
          {paid >= total && (
            <div className={`pos-change-banner ${change > 0 ? 'has-change' : 'exact-pay'}`}>
              <div className="pos-change-header">
                <CheckCircle2 size={18} className="pos-change-icon" />
                <span className="pos-change-label">
                  {change > 0 ? 'Cambio a devolver (Devuelta):' : 'Pago completado (Monto exacto)'}
                </span>
              </div>
              <b className="pos-change-val"><AnimatedMoney value={change} /></b>
            </div>
          )}
        </div>
        {nonCash > total + 0.005 && <div className="alert error">Los pagos con tarjeta o transferencia no pueden superar el total de la venta.</div>}
      </div>
    </Modal>
    </>
  );
}

// ---------- Cliente ----------
function ClientModal({ onClose, onPick }: { onClose: () => void; onPick: (c: any | null) => void }) {
  const toast = useToast();
  const [q, setQ] = useState('');
  const [rows, setRows] = useState<any[]>([]);
  const [create, setCreate] = useState<null | { name: string; identification: string; id_type: string }>(null);
  const fillLookupName = useCallback((name: string) => {
    setCreate((current) => !current || current.name.trim() ? current : { ...current, name });
  }, []);
  const { lookupBusy, lookupResult, setLookupResult, lastLookup, lookupIdentification } =
    useDgiiLookup(create?.identification, create?.id_type, fillLookupName, true);
  // El nombre que viene de la DGII no se edita; cambiar la identificación lo desbloquea.
  const posNameLocked = !!lookupResult?.dgiiName && (create?.name || '').trim() === lookupResult.dgiiName;

  useEffect(() => {
    const t = setTimeout(() => api.get(`/pos/contacts?q=${encodeURIComponent(q)}`).then(setRows).catch(() => setRows([])), 200);
    return () => clearTimeout(t);
  }, [q]);
  const save = async () => {
    // La dirección y el teléfono de la consulta de RNC se guardan con el cliente.
    const extra = lookupResult?.enrichment ? { address: [lookupResult.enrichment.address, lookupResult.enrichment.city].filter(Boolean).join(', '),
      city: lookupResult.enrichment.state || lookupResult.enrichment.city, phone: lookupResult.enrichment.phone || '' } : {};
    try { onPick(await api.post('/pos/contacts', { ...create, ...extra })); } catch (e: any) { toast(e.message, 'error'); }
  };
  return (
    <Modal title="Seleccionar Cliente" onClose={onClose}
      footer={create ? <>
        <button type="button" className="btn" onClick={() => setCreate(null)}>Volver</button>
        <button type="button" className="btn primary" disabled={!create.name} onClick={save}>Guardar cliente</button>
      </> : <button type="button" className="btn" onClick={onClose}>Cerrar</button>}>
      {create ? (
        <div className="stack">
          <div className="grid g2">
            <Field label="Tipo de documento">
              <select className="input" value={create.id_type} onChange={(e) => { setCreate({ ...create, id_type: e.target.value }); setLookupResult(null); }}>
                <option value="RNC">RNC</option><option value="Cédula">Cédula</option><option value="Pasaporte">Pasaporte</option>
              </select>
            </Field>
            <Field label="Número de identificación">
              <RncSuggestInput idType={create.id_type} onPick={({ rnc, name }) => {
                setCreate((current) => current ? { ...current, identification: rnc, name: current.name.trim() ? current.name : name } : current);
                setLookupResult(null);
              }} className="input" autoFocus value={create.identification} onChange={(e) => { setCreate({ ...create, identification: e.target.value }); setLookupResult(null); }} />
              {create.id_type !== 'Pasaporte' && <div className="small muted">Escribe el RNC o la cédula y completamos los datos de la DGII.</div>}
              <span className="small muted" aria-live="polite">{lookupBusy ? 'Buscando en la DGII…' : ''}</span>
              {create.id_type !== 'Pasaporte' && lastLookup.current && <button className="btn sm" type="button" disabled={lookupBusy || !isValidFiscalBuyer(create)} onClick={() => lookupIdentification(create.identification.replace(/\D/g, ''), create.id_type)}>Volver a consultar</button>}
              {lookupResult && <div className="small" aria-live="polite">
                <span className={`badge ${lookupResult.valid ? 'success' : 'danger'}`}>{lookupResult.text}</span>
                {lookupResult.enrichment && <div className="small muted">Datos completados con DevsDesign</div>}
              </div>}
            </Field>
          </div>
          <Field label="Nombre o razón social" hint={posNameLocked ? 'Nombre según la DGII. Cambia el RNC para editarlo.' : undefined}><input className={`input${posNameLocked ? ' locked' : ''}`} readOnly={posNameLocked} aria-readonly={posNameLocked} value={create.name} onChange={(e) => setCreate({ ...create, name: e.target.value })} /></Field>
        </div>
      ) : (
        <div className="stack">
          <div className="search">
            <Search size={16} />
            <input
              className="input"
              autoFocus
              placeholder="Buscar por nombre, RNC o cédula..."
              value={q}
              onChange={(e) => setQ(e.target.value)}
              onKeyDown={(e) => {
                if (e.key === 'Enter' && rows.length === 1) {
                  onPick(rows[0]);
                }
              }}
            />
          </div>
          <div className="pos-list">
            <button type="button" onClick={() => onPick(null)}>
              <div>
                <b>Consumidor final</b>
                <span className="muted small" style={{ display: 'block' }}>Sin comprobante fiscal personalizado</span>
              </div>
              <span className="badge gray">Predeterminado</span>
            </button>
            {rows.map((c) => (
              <button key={c.id} type="button" onClick={() => onPick(c)}>
                <div>
                  <b>{c.name}</b>
                  <span className="muted small" style={{ display: 'block' }}>{c.identification ? `${c.id_type || 'Doc'}: ${c.identification}` : 'Sin documento registrado'}</span>
                </div>
                <span className="badge blue">Seleccionar</span>
              </button>
            ))}
          </div>
          <button type="button" className="btn ghost" onClick={() => setCreate(splitSearchForContact(q))}>
            <Plus size={16} /> Crear nuevo cliente
          </button>
        </div>
      )}
    </Modal>
  );
}

// ---------- Ventas del turno y devoluciones ----------
function SalesModal({ shift, onClose, onTicket, onReturnDone }: { shift: any; onClose: () => void; onTicket: (id: number) => void; onReturnDone?: () => void }) {
  const { data, error, reload } = useFetch<any[]>(`/pos/shifts/${shift.id}/sales`);
  const [ret, setRet] = useState<number | null>(null);
  if (ret) return <ReturnModal invoiceId={ret} shiftId={shift.id} onClose={() => setRet(null)} onDone={() => { setRet(null); reload(); onReturnDone?.(); }} />;
  return (
    <Modal title="Historial de Ventas del Turno" size="lg" onClose={onClose}>
      <ErrorBox error={error} />
      {!data ? <Loading /> : !data.length ? <Empty title="Aún no hay ventas en este turno" text="Las ventas realizadas en esta sesión aparecerán aquí organizadas cronológicamente." /> : (
        <div className="table-wrap">
          <table className="table">
            <thead><tr><th>Hora</th><th>Comprobante</th><th>Cliente</th><th className="right">Total</th><th>Estado</th><th className="right">Devuelto</th><th /></tr></thead>
            <tbody>
              {data.map((s) => (
                <tr key={s.id}>
                  <td className="nowrap">{hhmm(s.created_at)}</td>
                  <td className="mono" style={{ fontWeight: 600 }}>{s.number}</td>
                  <td>{s.contact_name}</td>
                  <td className="right nowrap" style={{ fontWeight: 600 }}>{money(s.total)}</td>
                  <td><StatusBadge status={s.status} type="invoice" credited={s.returned_total} total={s.total} /></td>
                  <td className="right nowrap">{s.returned_total ? money(s.returned_total) : '—'}</td>
                  <td className="right nowrap">
                    <button className="btn ghost icon sm" aria-label="Ticket" title="Reimprimir ticket" onClick={() => onTicket(s.id)}><Printer size={15} /></button>
                    {s.status !== 'void' && round2(s.total - (s.returned_total || 0)) > 0 && (
                      <button className="btn ghost icon sm danger-hover" aria-label="Devolución" title="Procesar devolución" onClick={() => setRet(s.id)}><Undo2 size={15} /></button>
                    )}
                  </td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      )}
    </Modal>
  );
}

function ReturnModal({ invoiceId, shiftId, onClose, onDone }: { invoiceId: number; shiftId: number; onClose: () => void; onDone: () => void }) {
  const idempotencyKey = useRef(newIdempotencyKey());
  const toast = useToast();
  const { data: ticket, error } = useFetch<any>(`/pos/sales/${invoiceId}/ticket`);
  const [qty, setQty] = useState<Record<number, string>>({});
  const [method, setMethod] = useState('cash');
  const [reason, setReason] = useState('');
  const [busy, setBusy] = useState(false);
  const lines: any[] = ticket?.lines || [];
  const left = (l: any) => round2(l.quantity - (l.returned_quantity || 0));
  const total = round2(lines.reduce((s, l) => {
    const q = Number(qty[l.id]) || 0;
    return s + (l.quantity ? (l.total / l.quantity) * q : 0);
  }, 0));
  const [askPin, setAskPin] = useState(false);
  const submit = async (token?: string) => {
    const sel = lines.filter((l) => Number(qty[l.id]) > 0).map((l) => ({ line_id: l.id, quantity: Number(qty[l.id]) }));
    if (!sel.length) return toast('Indica la cantidad a devolver.', 'error');
    setBusy(true);
    try {
      const r = await api.post('/pos/returns', { invoice_id: invoiceId, shift_id: shiftId, lines: sel, refund_method: method, reason: reason || undefined, auth_token: token }, { idempotencyKey: idempotencyKey.current });
      toast(`Devolución ${r.number || ''} registrada con éxito`);
      onDone();
    } catch (e: any) {
      if (e.code === 'supervisor_required') setAskPin(true); else toast(e.message, 'error');
    } finally { setBusy(false); }
  };
  return (
    <>
    {askPin && <SupervisorModal action="return" shiftId={shiftId} onClose={() => setAskPin(false)} onAuthorized={(t) => { setAskPin(false); submit(t); }} />}
    <Modal title={`Devolución ${ticket?.doc?.number || ''}`} size="lg" onClose={onClose}
      footer={<>
        <button className="btn" onClick={onClose}>Cancelar</button>
        <button className="btn danger" disabled={busy || !total} onClick={() => submit()}>Devolver {money(total)}</button>
      </>}>
      <ErrorBox error={error} />
      {!ticket ? <Loading /> : (
        <div className="stack">
          <div className="table-wrap">
            <table className="table">
              <thead><tr><th>Producto</th><th className="right">Vendido</th><th className="right">Ya devuelto</th><th className="right">Total</th><th style={{ width: 120 }}>Devolver</th></tr></thead>
              <tbody>
                {lines.map((l) => (
                  <tr key={l.id}>
                    <td>{l.item_name || l.description}</td>
                    <td className="right">{num(l.quantity)}</td>
                    <td className="right">{l.returned_quantity ? num(l.returned_quantity) : '—'}</td>
                    <td className="right nowrap">{money(l.total)}</td>
                    <td><input className="input sm" type="number" min="0" max={left(l)} step="any" value={qty[l.id] || ''} disabled={left(l) <= 0}
                      onChange={(e) => setQty({ ...qty, [l.id]: e.target.value })} /></td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
          <div className="grid g2">
            <Field label="Método de reembolso">
              <select className="input" value={method} onChange={(e) => setMethod(e.target.value)}>
                {Object.entries(METHOD).map(([k, m]) => <option key={k} value={k}>{m.label}</option>)}
              </select>
            </Field>
            <Field label="Motivo de devolución"><input className="input" placeholder="Ej. Producto defectuoso o cambio" value={reason} onChange={(e) => setReason(e.target.value)} /></Field>
          </div>
        </div>
      )}
    </Modal>
    </>
  );
}

// ---------- Ingresos y retiros de efectivo ----------
function CashModal({ shift, onClose }: { shift: any; onClose: () => void }) {
  const toast = useToast();
  const { data, reload } = useFetch<any>(`/pos/shifts/${shift.id}`);
  const [type, setType] = useState<'in' | 'out'>('out');
  const [amount, setAmount] = useState('');
  const [reason, setReason] = useState('');
  const [busy, setBusy] = useState(false);
  const save = async () => {
    setBusy(true);
    try {
      await api.post(`/pos/shifts/${shift.id}/cash-moves`, { type, amount: Number(amount), reason });
      toast(type === 'in' ? 'Ingreso registrado con éxito' : 'Retiro registrado con éxito');
      setAmount(''); setReason(''); reload();
    } catch (e: any) { toast(e.message, 'error'); } finally { setBusy(false); }
  };
  return (
    <Modal title="Movimientos de Efectivo en Caja" onClose={onClose}>
      <div className="stack" style={{ gap: 16 }}>
        <div className="seg">
          <button className={type === 'out' ? 'active' : ''} onClick={() => setType('out')}><ArrowUpCircle size={15} /> Retiro de efectivo</button>
          <button className={type === 'in' ? 'active' : ''} onClick={() => setType('in')}><ArrowDownCircle size={15} /> Ingreso de efectivo</button>
        </div>
        <div className="grid g2">
          <Field label="Monto (RD$)"><input className="input" type="number" min="0" step="0.01" inputMode="decimal" autoFocus value={amount} onChange={(e) => setAmount(e.target.value)} /></Field>
          <Field label="Motivo o justificación"><input className="input" value={reason} placeholder={type === 'out' ? 'Ej. Pago de mensajero' : 'Ej. Suministro de cambio'} onChange={(e) => setReason(e.target.value)} /></Field>
        </div>
        <button className="btn primary" disabled={busy || !(Number(amount) > 0) || !reason.trim()} onClick={save}>
          Registrar {type === 'in' ? 'ingreso' : 'retiro'}
        </button>
        {data && (
          <>
            <div className="pos-summary" style={{ marginTop: 8 }}>
              <div><span className="muted">Efectivo esperado en caja</span><b><AnimatedMoney value={data.totals?.expected_cash} /></b></div>
            </div>
            {!!data.cash_moves?.length && (
              <div className="table-wrap">
                <table className="table">
                  <thead><tr><th>Hora</th><th>Tipo y Motivo</th><th className="right">Monto</th></tr></thead>
                  <tbody>
                    {data.cash_moves.map((m: any) => (
                      <tr key={m.id}>
                        <td className="nowrap">{hhmm(m.created_at)}</td>
                        <td>{m.type === 'in' ? 'Ingreso' : 'Retiro'} · {m.reason}</td>
                        <td className={`right nowrap ${m.type === 'out' ? 'neg' : 'pos'}`} style={{ fontWeight: 600 }}>{m.type === 'out' ? '−' : '+'}{money(m.amount)}</td>
                      </tr>
                    ))}
                  </tbody>
                </table>
              </div>
            )}
          </>
        )}
      </div>
    </Modal>
  );
}

// ---------- Cierre de turno (arqueo) ----------
const DENOMS = [2000, 1000, 500, 200, 100, 50, 25, 10, 5, 1];

function CloseModal({ shiftId, onClose, onClosed }: { shiftId: number; onClose: () => void; onClosed: () => void }) {
  const toast = useToast();
  const { confirm, dialog } = useConfirm();
  const { data, error } = useFetch<any>(`/pos/shifts/${shiftId}`);
  const [arqueoMode, setArqueoMode] = useState<'simple' | 'denoms'>(() => {
    return (localStorage.getItem('pos_arqueo_mode') as 'simple' | 'denoms') || 'simple';
  });
  const [counts, setCounts] = useState<Record<number, string>>({});
  const [direct, setDirect] = useState('');
  const [notes, setNotes] = useState('');
  const [result, setResult] = useState<any>(null);

  const switchMode = (mode: 'simple' | 'denoms') => {
    setArqueoMode(mode);
    localStorage.setItem('pos_arqueo_mode', mode);
  };

  const byDenoms = round2(DENOMS.reduce((s, d) => s + d * (Number(counts[d]) || 0), 0));
  const totalPieces = DENOMS.reduce((s, d) => s + (Number(counts[d]) || 0), 0);
  const counted = arqueoMode === 'denoms' ? byDenoms : (direct !== '' ? Number(direct) || 0 : 0);
  const t = data?.totals || {};
  const diff = round2(counted - (t.expected_cash || 0));

  const resetDenoms = () => setCounts({});

  const close = async () => {
    if (diff !== 0 && !(await confirm(`Hay una diferencia de ${money(diff)} entre lo contado y lo esperado en caja. ¿Deseas cerrar el turno de todas formas?`, false))) return;
    try {
      // Si se usó la calculadora de billetes, adjuntar el resumen detallado en las notas
      let finalNotes = notes || '';
      if (arqueoMode === 'denoms' && totalPieces > 0) {
        const breakdownStr = DENOMS.filter(d => (Number(counts[d]) || 0) > 0)
          .map(d => `RD$${d}×${counts[d]}`)
          .join(', ');
        const prefix = `[Arqueo RD$: ${breakdownStr} (Total ${totalPieces} pzs = ${money(byDenoms)})]`;
        finalNotes = finalNotes ? `${prefix} ${finalNotes}` : prefix;
      }
      setResult(await api.post(`/pos/shifts/${shiftId}/close`, { counted_cash: counted, notes: finalNotes || undefined }));
      toast('Turno cerrado correctamente');
    } catch (e: any) { toast(e.message, 'error'); }
  };

  if (result) return <ShiftReport shift={result} onClose={onClosed} />;
  return (
    <Modal title="Cierre de Turno y Arqueo de Caja" size="lg" onClose={onClose}
      footer={<>
        <button className="btn" onClick={onClose}>Cancelar</button>
        <button className="btn primary" disabled={!data} onClick={close}>Confirmar Cierre de Turno</button>
      </>}>
      <ErrorBox error={error} />
      {!data ? <Loading /> : (
        <div className="stack" style={{ gap: 16 }}>
          {/* Selector de Modo de Arqueo Habilitable */}
          <div style={{ display: 'flex', background: 'var(--surface-2, #F1F5F9)', padding: 4, borderRadius: 8, gap: 4 }}>
            <button
              type="button"
              className={`btn sm ${arqueoMode === 'simple' ? 'primary' : 'ghost'}`}
              style={{ flex: 1, justifyContent: 'center', fontWeight: 600 }}
              onClick={() => switchMode('simple')}
            >
              Arqueo Simple (Total en Caja)
            </button>
            <button
              type="button"
              className={`btn sm ${arqueoMode === 'denoms' ? 'primary' : 'ghost'}`}
              style={{ flex: 1, justifyContent: 'center', fontWeight: 600 }}
              onClick={() => switchMode('denoms')}
            >
              Calculadora de Billetes RD$ (Cierre Z)
            </button>
          </div>

          <div className="grid g2" style={{ gap: 20 }}>
            <div className="stack" style={{ gap: 12 }}>
              {arqueoMode === 'denoms' ? (
                <>
                  <div className="row justify-between" style={{ alignItems: 'center' }}>
                    <div className="section-title" style={{ margin: 0 }}>Desglose de Billetes y Monedas</div>
                    {totalPieces > 0 && (
                      <button type="button" className="btn ghost sm" style={{ fontSize: 11, padding: '2px 6px' }} onClick={resetDenoms}>
                        Limpiar conteo
                      </button>
                    )}
                  </div>
                  <div className="stack" style={{ gap: 6, maxHeight: 340, overflowY: 'auto', paddingRight: 4 }}>
                    {DENOMS.map((d) => {
                      const count = Number(counts[d]) || 0;
                      const subtotal = d * count;
                      return (
                        <div key={d} style={{ display: 'flex', alignItems: 'center', justifyContent: 'space-between', padding: '6px 10px', background: count > 0 ? 'var(--surface-2, #F8FAFC)' : 'transparent', borderRadius: 6, border: '1px solid var(--line, #E2E8F0)' }}>
                          <div style={{ display: 'flex', alignItems: 'center', gap: 6, width: 95 }}>
                            <span className="badge-tag mono font-semibold" style={{ background: d >= 500 ? '#EFF6FF' : '#F1F5F9', color: d >= 500 ? '#1D4ED8' : '#334155' }}>
                              RD$ {d.toLocaleString('es-DO')}
                            </span>
                          </div>
                          <div style={{ display: 'flex', alignItems: 'center', gap: 4 }}>
                            <input
                              className="input sm num"
                              type="number"
                              min="0"
                              step="1"
                              style={{ width: 65, textAlign: 'center' }}
                              value={counts[d] || ''}
                              placeholder="0"
                              onChange={(e) => setCounts({ ...counts, [d]: e.target.value })}
                            />
                            <button type="button" className="btn ghost sm" style={{ padding: '2px 6px', fontSize: 11 }} onClick={() => setCounts({ ...counts, [d]: String(count + 1) })}>+1</button>
                            <button type="button" className="btn ghost sm" style={{ padding: '2px 6px', fontSize: 11 }} onClick={() => setCounts({ ...counts, [d]: String(count + 5) })}>+5</button>
                          </div>
                          <div className="mono font-semibold nowrap right" style={{ width: 85, fontSize: 12, color: count > 0 ? 'var(--brand)' : 'var(--muted)' }}>
                            {money(subtotal)}
                          </div>
                        </div>
                      );
                    })}
                  </div>
                  <div className="card" style={{ padding: '8px 12px', background: '#F8FAFC', border: '1px solid var(--line)' }}>
                    <div className="row justify-between" style={{ fontSize: 13 }}>
                      <span className="muted">Total piezas físicas: <b>{totalPieces}</b></span>
                      <span>Subtotal conteo: <b className="mono font-semibold">{money(byDenoms)}</b></span>
                    </div>
                  </div>
                </>
              ) : (
                <div className="card" style={{ padding: 16, background: 'var(--surface-2, #F8FAFC)', border: '1px solid var(--line, #E2E8F0)' }}>
                  <div style={{ fontSize: 13, color: 'var(--slate-600)', marginBottom: 12, lineHeight: 1.4 }}>
                    Ingresa el monto total de efectivo contado en la gaveta. Este modo simplificado es ideal si realizas el arqueo sin desglosar denominaciones.
                  </div>
                  <Field label="Total de Efectivo Físico en Caja *">
                    <input
                      className="input lg num"
                      type="number"
                      min="0"
                      step="0.01"
                      autoFocus
                      value={direct}
                      placeholder="RD$ 0.00"
                      style={{ fontSize: 18, fontWeight: 700 }}
                      onChange={(e) => setDirect(e.target.value)}
                    />
                  </Field>
                  <div className="muted small" style={{ marginTop: 10 }}>
                    Si deseas contar billetes por denominación (RD$ 2,000, 1,000, etc.), activa la pestaña <strong>"Calculadora de Billetes RD$"</strong>.
                  </div>
                </div>
              )}

              <Field label="Observaciones o notas del cajero">
                <input className="input" placeholder="Comentarios sobre el cuadre de caja" value={notes} onChange={(e) => setNotes(e.target.value)} />
              </Field>
            </div>

            <div className="stack" style={{ gap: 12 }}>
              <div className="section-title">Resumen Financiero del Turno</div>
              <ShiftTotals shift={data} />
              <div className="pos-summary">
                <div><span className="muted">Esperado en caja</span><b><AnimatedMoney value={t.expected_cash} /></b></div>
                <div><span className="muted">Total contado ({arqueoMode === 'denoms' ? 'Desglose' : 'Directo'})</span><b><AnimatedMoney value={counted} /></b></div>
                <div className={diff < 0 ? 'neg' : diff > 0 ? 'pos' : 'pos cierre-perfecto-badge'} style={{ fontSize: 16 }}>
                  <span>{diff < 0 ? 'Diferencia (Faltante)' : diff > 0 ? 'Diferencia (Sobrante)' : 'Cuadre exacto (0.00)'}</span>
                  <b><AnimatedMoney value={diff} showSign /></b>
                </div>
              </div>
            </div>
          </div>
        </div>
      )}
      {dialog}
    </Modal>
  );
}

function ShiftTotals({ shift }: { shift: any }) {
  const t = shift.totals || {};
  const rows: [string, number, string?][] = [
    ['Base inicial', shift.opening_amount],
    [`Ventas registradas (${t.sales_count || 0})`, t.sales_total],
    ['· Efectivo recibido', t.by_method?.cash, 'sub'],
    ['· Tarjeta de crédito/débito', t.by_method?.card, 'sub'],
    ['· Transferencia bancaria', t.by_method?.transfer, 'sub'],
    ['Devoluciones emitidas', -(t.refunds_total || 0)],
    ['Ingresos de efectivo adicionales', t.cash_in],
    ['Retiros de efectivo de caja', -(t.cash_out || 0)],
  ];
  return (
    <table className="table">
      <tbody>
        {rows.map(([l, v, cls]) => (
          <tr key={l}><td className={cls ? 'muted' : ''} style={{ paddingLeft: cls ? 16 : 8 }}>{l}</td><td className="right nowrap" style={{ fontWeight: cls ? 400 : 600 }}>{money(v)}</td></tr>
        ))}
      </tbody>
    </table>
  );
}

function ShiftReport({ shift, onClose }: { shift: any; onClose: () => void }) {
  const diff = Number(shift.difference) || 0;
  const [full, setFull] = useState(false);
  if (full) return <ShiftXZModal shiftId={shift.id} onClose={onClose} />;
  return (
    <Modal title="Comprobante de Cierre de Turno" onClose={onClose}
      footer={<>
        <button className="btn" onClick={() => setFull(true)}><FileBarChart size={16} /> Reporte Z completo</button>
        <button className="btn" onClick={() => printHtml(shiftReportHtml(shift))}><Printer size={16} /> Imprimir comprobante</button>
        <button className="btn primary" onClick={onClose}>Listo</button>
      </>}>
      <div className="stack" style={{ gap: 14 }}>
        <div className="muted small" style={{ background: 'var(--pos-note-bg)', padding: '8px 12px', borderRadius: 6 }}>
          {shift.register?.name} · {shift.user_name} · {dt(shift.opened_at)} – {hhmm(shift.closed_at)}
        </div>
        <ShiftTotals shift={shift} />
        <div className="pos-summary">
          <div><span className="muted">Total esperado</span><b>{money(shift.expected_cash)}</b></div>
          <div><span className="muted">Total contado</span><b>{money(shift.counted_cash)}</b></div>
          <div className={diff < 0 ? 'neg' : diff > 0 ? 'pos' : ''}>
            <span>{diff < 0 ? 'Faltante en caja' : diff > 0 ? 'Sobrante en caja' : 'Cuadre perfecto'}</span>
            <b>{money(diff)}</b>
          </div>
        </div>
      </div>
    </Modal>
  );
}

// ---------- Reporte X (turno abierto) / Z (turno cerrado) ----------
const HOUR = (h: number) => `${String(h).padStart(2, '0')}:00`;

function xzHtml(r: any) {
  const s = r.sales, t = r.totals, sh = r.shift;
  const row = (l: string, v: unknown, b = false) => `<tr${b ? ' class="b"' : ''}><td>${esc(l)}</td><td class="r">${typeof v === 'number' ? money(v) : esc(v)}</td></tr>`;
  const auths = (r.authorizations || []).map((a: any) => row(`Autorizaciones: ${SUP_LABEL[a.action] || a.action}`, a.n)).join('');
  return `<h1>Reporte ${r.kind}</h1><div class="c">${esc(sh.register_name)} · ${esc(sh.user_name)}</div>
    <div class="c">${esc(dt(sh.opened_at))}${sh.closed_at ? ` – ${esc(hhmm(sh.closed_at))}` : ' (turno abierto)'}</div><hr>
    <table>${row('Tickets', s.count)}${row('Subtotal', s.subtotal)}${row('Descuentos', -s.discount)}${row('ITBIS / impuestos', s.tax)}${row('Ventas totales', s.total, true)}${row('Ticket promedio', s.average)}${s.voided ? row('Anuladas', s.voided) : ''}</table><hr>
    <table>${row('Efectivo', t.by_method.cash)}${row('Tarjeta', t.by_method.card)}${row('Transferencia', t.by_method.transfer)}
    ${s.advance_applied ? row('Crédito a favor usado', s.advance_applied) : ''}${s.credit_count ? row(`A crédito (${s.credit_count})`, s.credit_pending) : ''}</table><hr>
    <table>${row('Base inicial', sh.opening_amount)}${row('Devoluciones', -t.refunds_total)}${row('Ingresos', t.cash_in)}${row('Retiros', -t.cash_out)}
    ${row('Efectivo esperado', t.expected_cash, true)}${sh.counted_cash != null ? row('Efectivo contado', sh.counted_cash) + row('Diferencia', sh.difference || 0, true) : ''}</table>
    ${r.products.length ? `<hr><div class="b">Más vendidos</div><table>${r.products.slice(0, 8).map((p: any) => `<tr><td>${esc(p.name)}</td><td class="r">${num(p.qty)}</td></tr>`).join('')}</table>` : ''}
    ${auths ? `<hr><table>${auths}</table>` : ''}<br><div class="c">______________________<br>Firma</div>`;
}

const SUP_LABEL: Record<string, string> = { discount: 'descuento', price: 'precio', return: 'devolución', void: 'anulación', credit: 'crédito' };

function ShiftXZModal({ shiftId, onClose }: { shiftId: number; onClose: () => void }) {
  const { data: r, error } = useFetch<any>(`/pos/shifts/${shiftId}/report`);
  const maxHour = Math.max(1, ...(r?.hours || []).map((h: any) => h.total));
  const kv = (l: string, v: React.ReactNode, strong = false) => (
    <tr><td className={strong ? '' : 'muted'}>{l}</td><td className="right nowrap" style={{ fontWeight: strong ? 700 : 500 }}>{v}</td></tr>
  );
  return (
    <Modal title={r ? `Reporte ${r.kind} · ${r.kind === 'X' ? 'turno en curso' : 'cierre de turno'}` : 'Reporte de turno'} size="lg" onClose={onClose}
      footer={<>
        <button className="btn" disabled={!r} onClick={() => printHtml(xzHtml(r))}><Printer size={16} /> Imprimir 80 mm</button>
        <button className="btn primary" onClick={onClose}>Cerrar</button>
      </>}>
      <ErrorBox error={error} />
      {!r ? <Loading /> : (
        <div className="stack" style={{ gap: 16 }}>
          <div className="muted small">{r.shift.register_name} · {r.shift.user_name} · {dt(r.shift.opened_at)}{r.shift.closed_at ? ` – ${hhmm(r.shift.closed_at)}` : ''}</div>
          <div className="pos-summary">
            <div><span className="muted">Ventas</span><b>{money(r.sales.total)}</b></div>
            <div><span className="muted">Tickets</span><b>{r.sales.count}</b></div>
            <div><span className="muted">Ticket promedio</span><b>{money(r.sales.average)}</b></div>
          </div>
          <div className="grid g2" style={{ gap: 20 }}>
            <table className="table"><tbody>
              {kv('Subtotal', money(r.sales.subtotal))}{kv('Descuentos', money(-r.sales.discount))}{kv('ITBIS / impuestos', money(r.sales.tax))}
              {kv('Efectivo', money(r.totals.by_method.cash))}{kv('Tarjeta', money(r.totals.by_method.card))}{kv('Transferencia', money(r.totals.by_method.transfer))}
              {!!r.sales.advance_applied && kv('Crédito a favor usado', money(r.sales.advance_applied))}
              {!!r.sales.credit_count && kv(`Ventas a crédito (${r.sales.credit_count})`, `${money(r.sales.credit_pending)} pendiente`)}
              {!!r.sales.voided && kv('Ventas anuladas', r.sales.voided)}
            </tbody></table>
            <table className="table"><tbody>
              {kv('Base inicial', money(r.shift.opening_amount))}{kv('Devoluciones', money(-r.totals.refunds_total))}
              {kv('Ingresos de efectivo', money(r.totals.cash_in))}{kv('Retiros de efectivo', money(-r.totals.cash_out))}
              {kv('Efectivo esperado', money(r.totals.expected_cash), true)}
              {r.shift.counted_cash != null && kv('Efectivo contado', money(r.shift.counted_cash))}
              {r.shift.counted_cash != null && kv('Diferencia', money(r.shift.difference || 0), true)}
              {(r.authorizations || []).map((a: any) => kv(`Autorizaciones de ${SUP_LABEL[a.action] || a.action}`, a.n))}
            </tbody></table>
          </div>
          {!!r.hours.length && (
            <div>
              <div className="section-title">Ventas por hora</div>
              <div className="stack" style={{ gap: 4, marginTop: 8 }}>
                {r.hours.map((h: any) => (
                  <div key={h.hour} style={{ display: 'grid', gridTemplateColumns: '52px 1fr 130px', gap: 10, alignItems: 'center', fontSize: 13 }}>
                    <span className="muted mono">{HOUR(h.hour)}</span>
                    <div style={{ background: 'var(--line, #E2E8F0)', borderRadius: 4, height: 10 }}><div style={{ width: `${(h.total / maxHour) * 100}%`, height: '100%', borderRadius: 4, background: 'var(--accent, var(--pos-bar-fill))' }} /></div>
                    <span className="right nowrap">{money(h.total)} · {h.n}</span>
                  </div>
                ))}
              </div>
            </div>
          )}
          {!!r.products.length && (
            <div>
              <div className="section-title">Productos más vendidos</div>
              <table className="table"><thead><tr><th>Producto</th><th style={{ textAlign: "right" }}>Cantidad</th><th style={{ textAlign: "right" }}>Total</th></tr></thead>
                <tbody>{r.products.map((p: any, i: number) => <tr key={i}><td>{p.name}</td><td className="right">{num(p.qty)}</td><td className="right nowrap">{money(p.total)}</td></tr>)}</tbody></table>
            </div>
          )}
        </div>
      )}
    </Modal>
  );
}

// ---------- Ticket 80 mm ----------
const esc = (s: unknown) => String(s ?? '').replace(/[&<>"]/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;' }[c]!));

function printHtml(body: string, width = '80mm', fontSize = 12) {
  const is58 = width === '58mm';
  const widthMm = is58 ? '58mm' : '80mm';
  const bodyWidth = is58 ? '48mm' : '72mm';
  const f = document.createElement('iframe');
  f.style.cssText = 'position:fixed;right:0;bottom:0;width:0;height:0;border:0';
  document.body.appendChild(f);
  const d = f.contentDocument!;
  d.open();
  d.write(`<!doctype html><html><head><meta charset="utf-8"><title>Ticket POS</title><style>
    @page { size: ${widthMm} auto; margin: ${is58 ? '2mm' : '3mm'}; }
    body { width: ${bodyWidth}; margin: 0 auto; font: ${fontSize}px/1.35 ui-monospace, Menlo, Consolas, monospace; color: var(--ink); }
    h1 { font-size: ${fontSize + 2}px; margin: 0; text-align: center; } .c { text-align: center; } .r { text-align: right; }
    hr { border: 0; border-top: 1px dashed #000; margin: 6px 0; } table { width: 100%; border-collapse: collapse; }
    td { vertical-align: top; padding: 1px 0; } .b { font-weight: 700; } .big { font-size: ${fontSize + 3}px; }
    .policy { font-size: 0.85em; text-align: center; margin: 6px 0; white-space: pre-line; }
    .cut { border-top: 1px dashed var(--ink); margin-top: 10px; padding-top: 4px; text-align: center; font-size: 10px; }
  </style></head><body>${body}</body></html>`);
  d.close();
  setTimeout(() => { f.contentWindow?.focus(); f.contentWindow?.print(); setTimeout(() => f.remove(), 1000); }, 250);
}

function ticketHtml(t: any, ps?: any) {
  const c = t.company || {}, d = t.doc || {};
  const lines = (t.lines || []).map((l: any) =>
    `<tr><td colspan="2">${esc(l.description)}</td></tr><tr><td>${num(l.quantity)} x ${money(l.price)}</td><td class="r">${money(l.total)}</td></tr>`).join('');
  const pays = (t.payments || []).map((p: any) => `<tr><td>${esc(METHOD[p.method]?.label || p.method)}</td><td class="r">${money(p.amount)}</td></tr>`).join('');
  return `${ps?.ticket_show_logo !== false && c.logo ? `<div class="c"><img src="${c.logo}" style="max-height:44px;max-width:120px;filter:grayscale(100%);"></div>` : ''}
    <h1>${esc(c.name)}</h1>
    <div class="c">${c.rnc ? `RNC ${esc(c.rnc)}<br>` : ''}${c.address ? `${esc(c.address)}<br>` : ''}${c.phone ? `Tel. ${esc(c.phone)}` : ''}</div><hr>
    <div class="c b">${esc(t.ncf_type_label || 'Factura')}</div>
    <div>NCF: <b>${esc(d.number)}</b>${d.valid_until ? `<br>Válido hasta: ${fdate(d.valid_until)}` : ''}</div>
    <div>Fecha: ${fdate(d.date)} ${esc(hhmm(d.created_at))}</div>
    <div>Cliente: ${esc(d.contact_name)}${d.contact_identification ? ` (${esc(d.contact_identification)})` : ''}</div>
    ${ps?.ticket_show_seller !== false ? `<div>Caja: ${esc(t.register_name)} · Cajero: ${esc(t.cashier_name)}</div>` : ''}<hr>
    <table>${lines}</table><hr>
    <table><tr><td>Subtotal</td><td class="r">${money(d.subtotal)}</td></tr>
    ${d.discount ? `<tr><td>Descuento</td><td class="r">-${money(d.discount)}</td></tr>` : ''}
    ${ps?.ticket_show_taxes !== false ? `<tr><td>ITBIS / impuestos</td><td class="r">${money(d.tax)}</td></tr>` : ''}
    <tr class="b big"><td>TOTAL</td><td class="r">${money(d.total)}</td></tr></table><hr>
    <table>${pays}${t.change ? `<tr class="b"><td>Cambio</td><td class="r">${money(t.change)}</td></tr>` : ''}</table><hr>
    <div class="c b">${esc(ps?.ticket_footer_msg || '¡Gracias por su compra!')}</div>
    ${ps?.ticket_policy ? `<div class="policy">${esc(ps.ticket_policy)}</div>` : ''}
    ${ps?.ticket_auto_cut !== false ? '<div class="cut">--- CORTE DE PAPEL ---</div>' : ''}`;
}

function shiftReportHtml(s: any) {
  const t = s.totals || {};
  const row = (l: string, v: number) => `<tr><td>${l}</td><td class="r">${money(v)}</td></tr>`;
  return `<h1>Cierre de caja</h1><div class="c">${esc(s.register?.name)} · ${esc(s.user_name)}</div>
    <div class="c">${esc(dt(s.opened_at))} – ${esc(hhmm(s.closed_at))}</div><hr>
    <table>${row('Base inicial', s.opening_amount)}${row(`Ventas (${t.sales_count || 0})`, t.sales_total)}
    ${row('  Efectivo', t.by_method?.cash)}${row('  Tarjeta', t.by_method?.card)}${row('  Transferencia', t.by_method?.transfer)}
    ${row('Devoluciones', -(t.refunds_total || 0))}${row('Ingresos', t.cash_in)}${row('Retiros', -(t.cash_out || 0))}</table><hr>
    <table>${row('Esperado', s.expected_cash)}${row('Contado', s.counted_cash)}<tr class="b"><td>Diferencia</td><td class="r">${money(s.difference)}</td></tr></table>
    ${s.notes ? `<hr><div>${esc(s.notes)}</div>` : ''}<br><br><div class="c">______________________<br>Firma</div>`;
}

function TicketModal({ id, offlineSale, onClose }: { id?: number | null; offlineSale?: OfflineSale | null; onClose: () => void }) {
  const { data: serverData, error } = useFetch<any>(id ? `/pos/sales/${id}/ticket` : null);
  const { data: ps } = useFetch<any>('/print-settings');
  const { company } = useAuth();

  const data = serverData || (offlineSale ? {
    company: company || { name: 'Devs_ERP' },
    register_name: 'Caja Offline',
    cashier_name: 'Cajero Local',
    ncf_type_label: 'COMPROBANTE LOCAL (MODO OFFLINE)',
    doc: {
      number: offlineSale.receipt_data.temp_number,
      date: offlineSale.created_at.slice(0, 10),
      created_at: offlineSale.created_at,
      contact_name: offlineSale.contact_name,
      subtotal: offlineSale.receipt_data.subtotal,
      tax: offlineSale.receipt_data.taxes,
      total: offlineSale.receipt_data.total,
    },
    lines: offlineSale.receipt_data.items.map((it) => ({
      description: it.name,
      quantity: it.quantity,
      price: it.price,
      total: it.total,
    })),
    payments: offlineSale.receipt_data.payments,
    change: offlineSale.receipt_data.change,
  } : null);

  return (
    <Modal title={offlineSale ? "Venta registrada (Modo Offline)" : "Venta registrada"} onClose={onClose}
      footer={<>
        <button className="btn" disabled={!data} onClick={() => printHtml(ticketHtml(data, ps), ps?.ticket_width, ps?.ticket_font_size)}><Printer size={16} /> Imprimir ticket ({ps?.ticket_width || '80mm'})</button>
        {data?.doc && id && <SendDocActions type="invoice" pos hideLink doc={{ ...data.doc, doc_type: 'invoice' }} />}
        <button className="btn primary" autoFocus onClick={onClose}>Nueva venta</button>
      </>}>
      <ErrorBox error={error} />
      {!data ? <Loading /> : (
        <div className="stack">
          {offlineSale && (
            <div className="alert warning" style={{ fontSize: 12.5, margin: 0 }}>
              ⚡ <b>Guardada en almacenamiento local IndexedDB.</b> Esta venta se sincronizará automáticamente con el servidor cuando la conexión esté disponible.
            </div>
          )}
          <div className="pos-summary">
            <div><span className="muted">{data.ncf_type_label || 'Factura'}</span><b className="mono">{data.doc?.number}</b></div>
            <div><span className="muted">Total</span><b>{money(data.doc?.total)}</b></div>
            {!!data.change && <div className="pos-change"><span>Cambio</span><b>{money(data.change)}</b></div>}
          </div>
          <div className="pos-ticket-preview" dangerouslySetInnerHTML={{ __html: ticketHtml(data, ps) }} />
        </div>
      )}
    </Modal>
  );
}

// ---------- Modal de Sincronización de Ventas Offline ----------
function OfflineSyncModal({
  pendingSales,
  isOffline,
  syncing,
  onSync,
  onDelete,
  onClose,
}: {
  pendingSales: OfflineSale[];
  isOffline: boolean;
  syncing: boolean;
  onSync: () => void;
  onDelete: (id: string) => void;
  onClose: () => void;
}) {
  return (
    <Modal
      title={`Ventas Offline en Espera (${pendingSales.length})`}
      size="lg"
      onClose={onClose}
      footer={<>
        <button type="button" className="btn" onClick={onClose}>Cerrar</button>
        <button
          type="button"
          className="btn primary"
          disabled={!pendingSales.length || isOffline || syncing}
          onClick={onSync}
        >
          <RefreshCw size={15} className={syncing ? 'spin' : ''} />
          <span>{syncing ? 'Sincronizando...' : 'Sincronizar Todas Ahora'}</span>
        </button>
      </>}
    >
      <div className="stack" style={{ gap: 14 }}>
        <div className={`alert ${isOffline ? 'warning' : 'info'}`} style={{ margin: 0, fontSize: 13 }}>
          {isOffline ? (
            <>
              ⚠️ <b>Terminal actualmente sin conexión a internet.</b> Las ventas están almacenadas de forma persistente y segura en tu navegador (IndexedDB). Podrás sincronizarlas tan pronto se restablezca la conectividad.
            </>
          ) : (
            <>
              ✅ <b>Conexión disponible.</b> Puedes sincronizar las ventas guardadas localmente para asignarles sus NCFs definitivos, descontar el inventario en el servidor y asentar los cobros.
            </>
          )}
        </div>

        {!pendingSales.length ? (
          <Empty title="No hay ventas offline pendientes" text="Todas las operaciones locales han sido sincronizadas con el servidor." />
        ) : (
          <div className="pos-sync-card">
            {pendingSales.map((sale) => (
              <div key={sale.offline_id} className="pos-sync-item">
                <div style={{ minWidth: 0, flex: 1 }}>
                  <div className="row" style={{ gap: 8, alignItems: 'center' }}>
                    <b className="mono">{sale.receipt_data?.temp_number || sale.offline_id}</b>
                    <span className="badge amber" style={{ fontSize: 10.5 }}>Pendiente</span>
                  </div>
                  <div className="muted small" style={{ marginTop: 2 }}>
                    Cliente: <b>{sale.contact_name}</b> · {sale.item_count} artículo(s) · {hhmm(sale.created_at)} ({fdate(sale.created_at)})
                  </div>
                </div>

                <div className="row" style={{ gap: 12, alignItems: 'center' }}>
                  <b style={{ fontSize: 14 }}>{money(sale.total)}</b>
                  <button
                    type="button"
                    className="btn ghost icon sm danger-hover"
                    title="Descartar esta venta local"
                    onClick={() => onDelete(sale.offline_id)}
                  >
                    <Trash2 size={15} />
                  </button>
                </div>
              </div>
            ))}
          </div>
        )}
      </div>
    </Modal>
  );
}

// ---------- Configuración de cajas (administrador) ----------
export function RegistersModal({ onClose }: { onClose: () => void }) {
  const toast = useToast();
  const { data, reload } = useFetch<any[]>('/pos/registers');
  const { data: accounts } = useFetch<any[]>('/bank-accounts');
  const { data: warehouses } = useFetch<any[]>('/warehouses');
  const { data: templates } = useFetch<any[]>('/number-templates');
  const { data: contacts } = useFetch<any[]>('/contacts');
  const [edit, setEdit] = useState<any>(null);
  const invoiceTpl = (templates || []).filter((t) => t.doc_type === 'invoice' && t.active);
  const save = async () => {
    try {
      edit.id ? await api.put(`/pos/registers/${edit.id}`, edit) : await api.post('/pos/registers', edit);
      toast('Caja guardada'); setEdit(null); reload();
    } catch (e: any) { toast(e.message, 'error'); }
  };
  const set = (k: string) => (e: React.ChangeEvent<HTMLInputElement | HTMLSelectElement>) =>
    setEdit({ ...edit, [k]: e.target.value === '' ? null : /_id$/.test(k) ? Number(e.target.value) : e.target.value });
  const acctSelect = (k: string, empty: string) => (
    <select className="input" value={edit[k] ?? ''} onChange={set(k)}>
      <option value="">{empty}</option>
      {(accounts || []).map((a) => <option key={a.id} value={a.id}>{a.name}</option>)}
    </select>
  );
  return (
    <Modal title="Cajas del punto de venta" size="lg" onClose={onClose}
      footer={edit ? <>
        <button className="btn" onClick={() => setEdit(null)}>Volver</button>
        <button className="btn primary" disabled={!edit.name || !edit.cash_account_id} onClick={save}>Guardar</button>
      </> : <button className="btn primary" onClick={() => setEdit({ name: '', active: 1 })}><Plus size={16} /> Nueva caja</button>}>
      {edit ? (
        <div className="grid g2">
          <Field label="Nombre"><input className="input" autoFocus value={edit.name || ''} onChange={set('name')} /></Field>
          <Field label="Almacén"><select className="input" value={edit.warehouse_id ?? ''} onChange={set('warehouse_id')}>
            <option value="">Almacén principal</option>
            {(warehouses || []).map((w) => <option key={w.id} value={w.id}>{w.name}</option>)}
          </select></Field>
          <Field label="Cuenta de efectivo (caja)">{acctSelect('cash_account_id', 'Selecciona…')}</Field>
          <Field label="Cuenta para tarjeta">{acctSelect('card_account_id', 'Igual que efectivo')}</Field>
          <Field label="Cuenta para transferencias">{acctSelect('transfer_account_id', 'Igual que efectivo')}</Field>
          <Field label="Comprobante por defecto"><select className="input" value={edit.template_id ?? ''} onChange={set('template_id')}>
            <option value="">Predeterminado</option>
            {invoiceTpl.map((t) => <option key={t.id} value={t.id}>{t.name}</option>)}
          </select></Field>
          <Field label="Cliente por defecto" className="span2">
            <Combo items={contacts || []} value={edit.default_contact_id} label={(c: any) => c.name} meta={(c: any) => c.identification || ''}
              placeholder="Consumidor final" onChange={(c) => setEdit({ ...edit, default_contact_id: c?.id ?? null })} />
          </Field>
          <label className="check"><input type="checkbox" checked={!!edit.active} onChange={(e) => setEdit({ ...edit, active: e.target.checked ? 1 : 0 })} /> Activa</label>
        </div>
      ) : !data ? <Loading /> : !data.length ? <Empty title="Sin cajas" text="Crea la primera caja del punto de venta." /> : (
        <table className="table">
          <thead><tr><th>Caja</th><th>Almacén</th><th>Efectivo</th><th>Comprobante</th><th>Estado</th><th /></tr></thead>
          <tbody>
            {data.map((r) => (
              <tr key={r.id}>
                <td><b>{r.name}</b></td><td>{r.warehouse_name || '—'}</td><td>{r.cash_account_name}</td><td>{r.template_name || '—'}</td>
                <td>{r.open_shift ? <span className="badge green">Abierta · {r.open_shift.user_name}</span> : r.active ? <span className="badge gray">Cerrada</span> : <span className="badge gray">Inactiva</span>}</td>
                <td className="right"><button className="btn ghost sm" onClick={() => setEdit(r)}>Editar</button></td>
              </tr>
            ))}
          </tbody>
        </table>
      )}
    </Modal>
  );
}

// ---------- Historial de turnos (administrador) ----------
export function PosShifts() {
  const { data, error } = useFetch<any[]>('/pos/shifts');
  const [view, setView] = useState<any>(null);
  const [config, setConfig] = useState(false);
  const open = async (id: number) => setView(await api.get(`/pos/shifts/${id}`));
  return (
    <>
      <div className="page-head">
        <div><h1>Punto de venta</h1><div className="sub">Turnos de caja y arqueos</div></div>
        <div className="row wrap">
          <button className="btn" onClick={() => setConfig(true)}><Settings2 size={16} /> Cajas</button>
          <Link className="btn primary" to="/pos"><Receipt size={16} /> Abrir POS</Link>
        </div>
      </div>
      <ErrorBox error={error} />
      <div className="card">
        {!data ? <Loading /> : !data.length ? <Empty title="Aún no hay turnos" text="Abre el POS para iniciar el primer turno." /> : (
          <div className="table-wrap">
            <table className="table">
              <thead><tr><th>Caja</th><th>Cajero</th><th>Apertura</th><th>Cierre</th><th className="right">Ventas</th><th className="right">Diferencia</th><th>Estado</th></tr></thead>
              <tbody>
                {data.map((s) => (
                  <tr key={s.id} style={{ cursor: 'pointer' }} onClick={() => open(s.id)}>
                    <td>{s.register_name}</td><td>{s.user_name}</td>
                    <td className="nowrap">{dt(s.opened_at)}</td>
                    <td className="nowrap">{dt(s.closed_at)}</td>
                    <td className="right nowrap">{money(s.sales_total)} <span className="muted small">({s.sales_count})</span></td>
                    <td className={`right nowrap ${Number(s.difference) < 0 ? 'neg' : ''}`}>{s.status === 'closed' ? money(s.difference) : '—'}</td>
                    <td><span className={`badge ${s.status === 'open' ? 'green' : 'gray'}`}>{s.status === 'open' ? 'Abierto' : 'Cerrado'}</span></td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        )}
      </div>
      {view && (
        view.status === 'closed' ? <ShiftReport shift={view} onClose={() => setView(null)} /> : (
          <Modal title={`Turno abierto · ${view.register?.name || ''}`} onClose={() => setView(null)}>
            <ShiftTotals shift={view} />
            <div className="muted small">Efectivo esperado: <b>{money(view.totals?.expected_cash)}</b></div>
          </Modal>
        )
      )}
      {config && <RegistersModal onClose={() => setConfig(false)} />}
    </>
  );
}
