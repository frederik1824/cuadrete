import { useEffect, useRef, useState } from 'react';
import { Link, NavLink, Outlet, useLocation, useNavigate } from 'react-router-dom';
import { BarChart3, BookOpen, Building2, ChevronDown, ChevronRight, CircleDollarSign, Database, FileText, LogOut, Menu, Moon, PanelLeft, Plus, Search, Settings, Sparkles, Star, Sun, User } from 'lucide-react';
import { useAuth } from '../lib/auth';
import { api } from '../lib/api';
import { DOC_LABELS, fdate } from '../lib/format';
import { useDebounced } from './ui';
import { adminOnlyPath, canUser, isDashboardAccessible, moduleForPath, useCan } from '../lib/permissions';
import NoAccess from '../pages/NoAccess';
import { CuadrateLogo, CuadrateMark } from './Brand';
import { LegalAcceptanceModal, LegalFooter } from '../pages/Legal';
import NotificationsBell from './NotificationsBell';
import { ADVANCED_NAV, NavItem, NavSection, SIMPLE_NAV } from '../lib/navigation';
import { hasModule } from '../lib/modules';
import { useUiMode } from '../lib/mode';
import { useSkin, SKINS, SKIN_STORAGE_KEY } from '../lib/skin-context';

export const QUICK: { title: string; items: [string, string][] }[] = [
  { title: 'Ingresos y Ventas', items: [['Factura de venta', '/ingresos/facturas/nueva'], ['Pago recibido', '/ingresos/pagos?nuevo=1'], ['Nota de crédito', '/ingresos/notas-credito/nueva'], ['Nota de débito', '/ingresos/notas-debito/nueva'], ['Anticipo de cliente', '/ingresos/anticipos?nuevo=1'], ['Cotización', '/ingresos/cotizaciones/nueva'], ['Conduce', '/ingresos/conduces/nueva']] },
  { title: 'Compras y Egresos', items: [['Factura de proveedor', '/gastos/facturas/nueva'], ['Pago / gasto', '/gastos/pagos?nuevo=1'], ['Gasto menor', '/gastos/gastos-menores/nueva'], ['Orden de compra', '/gastos/ordenes/nueva']] },
  { title: 'Catálogo y Diario', items: [['Cliente', '/contactos?nuevo=1'], ['Producto / servicio', '/inventario/items?nuevo=1'], ['Traslado de almacén', '/inventario/traslados/nuevo'], ['Entrada de diario', '/contabilidad/entradas?nuevo=1']] },
];
const SIMPLE_QUICK: typeof QUICK = [{ title: 'Crear nuevo', items: [['Factura de venta', '/ingresos/facturas/nueva'], ['Pago recibido', '/ingresos/pagos?nuevo=1'], ['Pago / gasto', '/gastos/pagos?nuevo=1'], ['Cliente', '/contactos?nuevo=1'], ['Producto / servicio', '/inventario/items?nuevo=1']] }];

function Group({ item, mini }: { item: NavItem; mini: boolean }) {
  const loc = useLocation();
  const active = item.children!.some((c) => loc.pathname.startsWith(c.to)) || loc.pathname.startsWith(item.to);
  const [open, setOpen] = useState(active);
  const nav = useNavigate();
  useEffect(() => { if (active) setOpen(true); }, [active]);

  return (
    <div className={`nav-group ${open ? 'open' : ''}`}>
      <button
        className={`nav-head ${active ? 'active' : ''}`}
        title={item.label}
        onClick={() => (mini ? nav(item.children![0].to) : setOpen(!open))}
        aria-expanded={open}
      >
        <span className="nav-ico">{item.icon}</span>
        <span className="txt">{item.label}</span>
        <ChevronDown size={15} className="chev" />
      </button>
      {open && (
        <div className="sub">
          {item.children!.map((c) => (
            <NavLink
              key={c.to}
              to={c.to}
              data-tour={
                c.to === '/ingresos/facturas' ? 'nav-invoices' :
                  c.to === '/inventario/items' ? 'nav-items' :
                    c.to === '/inventario/ajustes' ? 'inventory-adjustments' :
                      c.to === '/inventario/almacenes' ? 'nav-warehouses' : undefined
              }
            >
              {c.label}
            </NavLink>
          ))}
        </div>
      )}
    </div>
  );
}

function useOutside(ref: React.RefObject<HTMLElement>, close: () => void) {
  useEffect(() => {
    const f = (e: MouseEvent) => { if (ref.current && !ref.current.contains(e.target as Node)) close(); };
    document.addEventListener('mousedown', f);
    return () => document.removeEventListener('mousedown', f);
  }, [ref, close]);
}

const KIND_PATH: Record<string, string> = { contact: '/contactos', item: '/inventario/items' };
const KIND_LABEL: Record<string, string> = { contact: 'Cliente', item: 'Producto' };

function GlobalSearch() {
  const nav = useNavigate();
  const [q, setQ] = useState('');
  const [open, setOpen] = useState(false);
  const [rows, setRows] = useState<any[]>([]);
  const dq = useDebounced(q, 250);
  const ref = useRef<HTMLDivElement>(null);
  const inputRef = useRef<HTMLInputElement>(null);
  useOutside(ref, () => setOpen(false));

  useEffect(() => {
    const onKeyDown = (e: KeyboardEvent) => {
      if ((e.metaKey || e.ctrlKey) && e.key.toLowerCase() === 'k') {
        e.preventDefault();
        inputRef.current?.focus();
        setOpen(true);
      }
    };
    window.addEventListener('keydown', onKeyDown);
    return () => window.removeEventListener('keydown', onKeyDown);
  }, []);

  useEffect(() => {
    if (dq.trim().length < 2) { setRows([]); return; }
    api.get(`/search?q=${encodeURIComponent(dq)}`).then(setRows).catch(() => setRows([]));
  }, [dq]);

  const go = (r: any) => {
    setOpen(false); setQ('');
    if (r.kind === 'item') nav(`/inventario/items?q=${encodeURIComponent(r.title)}`);
    else nav(`${KIND_PATH[r.kind] || DOC_LABELS[r.kind]?.path}/${r.kind === 'item' ? '' : r.id}`);
  };

  return (
    <div className="gsearch search hide-sm" ref={ref}>
      <Search size={16} />
      <input
        ref={inputRef}
        className="input"
        placeholder="Buscar facturas, clientes, productos… (⌘K)"
        aria-label="Buscar facturas, clientes y productos"
        value={q}
        onFocus={() => setOpen(true)}
        onChange={(e) => { setQ(e.target.value); setOpen(true); }}
      />
      <span className="kbd-hint hide-sm">⌘K</span>
      {open && rows.length > 0 && (
        <div className="menu" style={{ left: 0, right: 0 }}>
          {rows.map((r) => (
            <button key={`${r.kind}-${r.id}`} onClick={() => go(r)}>
              <FileText size={15} color="var(--primary)" />
              <span className="grow">
                <div style={{ fontWeight: 550 }}>{r.title}</div>
                <div className="muted small">{r.sub}</div>
              </span>
              <span className="badge blue small">{KIND_LABEL[r.kind] || DOC_LABELS[r.kind]?.one}</span>
            </button>
          ))}
        </div>
      )}
    </div>
  );
}

export default function Layout() {
  const { user, company, logout, platformView, setPlatformView } = useAuth();
  const isPlatform = !!user?.platform_admin && !!user.mfa_verified && platformView === 'platform';
  const { isSimple } = useUiMode();
  const nav = useNavigate();
  const loc = useLocation();
  const [show, setShow] = useState(false);
  const [mini, setMini] = useState(() => {
    try { return localStorage.getItem('devs_erp_mini') === '1'; } catch { return false; }
  });
  const [quick, setQuick] = useState(false);
  const [noticeDismissed, setNoticeDismissed] = useState(() => { try { return sessionStorage.getItem('simple-advanced-banner-dismissed') === '1'; } catch { return false; } });
  const [userMenu, setUserMenu] = useState(false);
  const [theme, setTheme] = useState<'light' | 'dark' | 'system'>(() => {
    try { return (localStorage.getItem('devs_erp_theme') as 'light' | 'dark' | 'system') || 'system'; } catch { return 'system'; }
  });
  const { skin, skinChoice, setSkinChoice, appliedSkin, setAppliedSkin } = useSkin();
  // Tema efectivo (si el usuario eligió «Sistema», se sigue la preferencia del equipo) para el botón rápido de la barra superior
  const [prefersDark, setPrefersDark] = useState(() => { try { return window.matchMedia('(prefers-color-scheme: dark)').matches; } catch { return false; } });
  useEffect(() => {
    let mq: MediaQueryList | null = null;
    try { mq = window.matchMedia('(prefers-color-scheme: dark)'); } catch { return; }
    const on = (e: MediaQueryListEvent) => setPrefersDark(e.matches);
    mq.addEventListener('change', on);
    return () => mq?.removeEventListener('change', on);
  }, []);
  const isDark = theme === 'dark' || (theme === 'system' && prefersDark);
  const isDarkSidebar = isDark;
  useEffect(() => {
    const root = document.documentElement;
    if (theme === 'system') root.removeAttribute('data-theme'); else root.setAttribute('data-theme', theme);
    try { localStorage.setItem('devs_erp_theme', theme); } catch { /* noop */ }
  }, [theme]);

  const isInitialSkinMount = useRef(true);
  const appliedSkinRef = useRef<string>(appliedSkin);
  useEffect(() => {
    appliedSkinRef.current = appliedSkin;
  }, [appliedSkin]);
  const [themeLoader, setThemeLoader] = useState<{
    targetSkin: string;
    targetLabel: string;
    targetDesc: string;
    progress: number;
    stepText: string;
    closing: boolean;
  } | null>(null);

  useEffect(() => {
    const root = document.documentElement;
    const currentAttr = root.getAttribute('data-skin') || 'default';

    if (isInitialSkinMount.current) {
      isInitialSkinMount.current = false;
      appliedSkinRef.current = skin;
      if (currentAttr !== skin) {
        if (skin !== 'default') root.setAttribute('data-skin', skin);
        else root.removeAttribute('data-skin');
        setAppliedSkin(skin);
      }
      return;
    }

    if (skin === appliedSkinRef.current) {
      return;
    }

    const targetSkin = skin;
    const skinInfo = SKINS.find((s) => s.id === targetSkin) || { id: targetSkin, label: targetSkin, description: '' };

    setThemeLoader({
      targetSkin,
      targetLabel: skinInfo.label,
      targetDesc: skinInfo.description,
      progress: 0,
      stepText: 'Iniciando personalización de entorno...',
      closing: false,
    });

    const startTime = Date.now();
    const DURATION = 3200; // 3.2s para llenar la barra de progreso

    const interval = setInterval(() => {
      const elapsed = Date.now() - startTime;
      const pct = Math.min(100, Math.round((elapsed / DURATION) * 100));

      let step = 'Iniciando motor de estilos...';
      if (pct >= 22 && pct < 48) step = 'Cargando tokens de diseño y tipografía...';
      else if (pct >= 48 && pct < 78) step = 'Alineando componentes, bordes y superficies...';
      else if (pct >= 78 && pct < 100) step = 'Optimizando contraste y sombras...';
      else if (pct >= 100) step = '¡Tema preparado con éxito!';

      setThemeLoader((prev) => (prev ? { ...prev, progress: pct, stepText: step } : null));

      if (elapsed >= DURATION) {
        clearInterval(interval);

        appliedSkinRef.current = targetSkin;
        const updateSkin = () => {
          if (targetSkin !== 'default') root.setAttribute('data-skin', targetSkin);
          else root.removeAttribute('data-skin');
          setAppliedSkin(targetSkin);
        };

        root.classList.add('skin-switching');
        if ('startViewTransition' in document && !window.matchMedia('(prefers-reduced-motion: reduce)').matches) {
          (document as any).startViewTransition(() => {
            updateSkin();
          });
        } else {
          updateSkin();
        }
        setTimeout(() => root.classList.remove('skin-switching'), 600);

        setTimeout(() => {
          setThemeLoader((prev) => (prev ? { ...prev, closing: true } : null));
          setTimeout(() => {
            setThemeLoader(null);
          }, 380);
        }, 450);
      }
    }, 40);

    return () => clearInterval(interval);
  }, [skin, setAppliedSkin]);
  useEffect(() => {
    const markIconsDecorative = () => document.querySelectorAll('svg.lucide:not([aria-hidden])').forEach((icon) => {
      icon.setAttribute('aria-hidden', 'true');
      icon.setAttribute('focusable', 'false');
    });
    markIconsDecorative();
    const observer = new MutationObserver(markIconsDecorative);
    observer.observe(document.body, { childList: true, subtree: true });
    return () => observer.disconnect();
  }, []);
  const [subscriptionInfo, setSubscriptionInfo] = useState<any>(null);
  const can = useCan();
  const moduleForNav = (path: string, parent?: string): any => {
    if (path === '/pos') return 'pos';
    if (path.startsWith('/reportes')) return 'reports';
    if (parent === '/inventario') return 'inventory';
    if (parent === '/contabilidad') return path.endsWith('activos-fijos') ? 'fixed_assets' : 'accounting';
    if (parent === '/ingresos') return 'sales';
    if (parent === '/gastos') return 'purchases';
    return ({ '/punto-de-venta':'pos','/contactos':'contacts','/inventario':'inventory','/bancos':'banks','/contabilidad':'accounting','/reportes':'reports','/configuracion':'settings','/habilitacion-facturacion-electronica':'ecf','/proyectos':'projects','/apu':'apu','/hosteleria':'hospitality' } as any)[path];
  };
  const sections = isSimple ? SIMPLE_NAV : ADVANCED_NAV;
  const quickItems = isSimple ? SIMPLE_QUICK : QUICK;
  const visibleSections = isPlatform ? [] : sections.map((sec) => ({ ...sec, items: sec.items.map((item) => item.children ? { ...item, children: item.children.filter((c) => (!adminOnlyPath(c.to) || user?.role === 'admin') && can(moduleForNav(c.to, item.to))) } : item).filter((item) => !adminOnlyPath(item.to) || user?.role === 'admin').filter((item) => !item.contract || hasModule(company, ...(Array.isArray(item.contract) ? item.contract : [item.contract]))).filter((item) => item.to === '/' ? ['sales','purchases','reports'].some((m) => can(m as any)) : item.children ? item.children.length > 0 : can(moduleForNav(item.to, item.to.startsWith('/ingresos/') ? '/ingresos' : item.to.startsWith('/gastos/') ? '/gastos' : item.to.startsWith('/inventario/') ? '/inventario' : undefined))) })).filter((sec) => sec.items.length > 0);
  const quickVisible = quickItems.map((group) => ({ ...group, items: group.items.filter(([, to]) => can(to.startsWith('/ingresos') ? 'sales' : to.startsWith('/gastos') ? 'purchases' : to.startsWith('/contactos') ? 'contacts' : to.startsWith('/inventario') ? 'inventory' : 'accounting', 'write')) })).filter((group) => group.items.length);
  const qRef = useRef<HTMLDivElement>(null);
  const uRef = useRef<HTMLDivElement>(null);

  useOutside(qRef, () => setQuick(false));
  useOutside(uRef, () => setUserMenu(false));

  // Se vuelve a consultar al navegar para que el aviso refleje el estado actual sin recargar.
  useEffect(() => {
    api.get('/subscription').then(setSubscriptionInfo).catch(() => setSubscriptionInfo(null));
  }, [loc.pathname]);
  // El aviso de plan excedido cuenta días: se refresca solo cada 10 minutos.
  useEffect(() => {
    const timer = setInterval(() => { api.get('/subscription').then(setSubscriptionInfo).catch(() => {}); }, 10 * 60 * 1000);
    return () => clearInterval(timer);
  }, []);

  useEffect(() => { setShow(false); setQuick(false); }, [loc.pathname, loc.search]);

  useEffect(() => {
    const onKey = (e: KeyboardEvent) => {
      if (e.key === 'Escape') {
        if (show) setShow(false);
        if (quick) setQuick(false);
        if (userMenu) setUserMenu(false);
      }
    };
    window.addEventListener('keydown', onKey);
    return () => window.removeEventListener('keydown', onKey);
  }, [show, quick, userMenu]);

  const toggleMini = () => {
    const v = !mini;
    setMini(v);
    try { localStorage.setItem('devs_erp_mini', v ? '1' : '0'); } catch { /* noop */ }
  };

  return (
    <div className="app">
      {show && <div className="sidebar-backdrop" onClick={() => setShow(false)} aria-hidden="true" />}
      <aside className={`sidebar ${show ? 'show' : ''} ${mini ? 'mini' : ''}`}>
        <div className="brand">
          <Link to="/" className="brand-link" title="CUÁDRATE · Ir al tablero principal" aria-label="CUÁDRATE, ir al tablero principal">
            <CuadrateLogo size="sm" tone={isDarkSidebar ? 'dark' : 'light'} />
          </Link>
          <Link to="/" className="brand-mini-icon" title="CUÁDRATE · Ir al tablero principal" aria-label="CUÁDRATE, ir al tablero principal">
            <CuadrateMark size={30} tone={isDarkSidebar ? 'dark' : 'light'} />
          </Link>
          {!mini && (
            <button className="btn ghost icon sm hide-sm brand-collapse" onClick={toggleMini} aria-label="Contraer menú" title="Contraer menú lateral">
              <PanelLeft size={16} />
            </button>
          )}
        </div>

        {/* Tarjeta de Workspace Corporativo */}
        {!mini && !isPlatform && (
          <div className="sidebar-workspace">
            <div className="sidebar-workspace-avatar">
              {company?.logo ? <img src={company.logo} alt="" /> : (company?.name?.[0]?.toUpperCase() || 'D')}
            </div>
            <div className="sidebar-workspace-details">
              <span className="sidebar-workspace-name" title={company?.name}>{company?.name || 'Devsdesign'}</span>
              <span className="sidebar-workspace-sub">RNC {company?.rnc || '—'}</span>
            </div>
            <span className="sidebar-workspace-badge">ACTIVO</span>
          </div>
        )}

        <nav className="nav" data-tour="sidebar">
          {mini && (
            <button className="nav-head" onClick={toggleMini} aria-label="Expandir menú" title="Expandir menú lateral">
              <span className="nav-ico"><ChevronRight size={17} /></span>
            </button>
          )}
          {isPlatform && <div className="platform-side-links">
            {!mini && <div className="nav-domain">Plataforma</div>}
            <NavLink to="/plataforma" end title="Resumen"><span className="nav-ico"><BarChart3 size={17} /></span><span className="txt">Resumen</span></NavLink>
            <NavLink to="/plataforma/clientes" title="Empresas"><span className="nav-ico"><Building2 size={17} /></span><span className="txt">Empresas</span></NavLink>
            <NavLink to="/plataforma/pagos" title="Pagos"><span className="nav-ico"><CircleDollarSign size={17} /></span><span className="txt">Pagos</span></NavLink>
            <NavLink to="/plataforma/planes" title="Planes"><span className="nav-ico"><Settings size={17} /></span><span className="txt">Planes</span></NavLink>
            <NavLink to="/plataforma/cobros" title="Cobros"><span className="nav-ico"><CircleDollarSign size={17} /></span><span className="txt">Cobros</span></NavLink>
            <NavLink to="/plataforma/resenas" title="Reseñas"><span className="nav-ico"><Star size={17} /></span><span className="txt">Reseñas</span></NavLink>
            <NavLink to="/plataforma/respaldos" title="Respaldos"><span className="nav-ico"><Database size={17} /></span><span className="txt">Respaldos</span></NavLink>
            <NavLink to="/plataforma/soporte" title="Soporte"><span className="nav-ico"><User size={17} /></span><span className="txt">Soporte</span></NavLink>
            <NavLink to="/plataforma/bitacora" title="Bitácora"><span className="nav-ico"><FileText size={17} /></span><span className="txt">Bitácora</span></NavLink>
            <NavLink to="/plataforma/salud" title="Salud del sistema"><span className="nav-ico"><BarChart3 size={17} /></span><span className="txt">Salud del sistema</span></NavLink>
          </div>}
          {visibleSections.map((sec, sIdx) => (
            <div key={sec.domain} style={{ marginBottom: 6 }}>
              {!mini && <div className="nav-domain">{sec.domain}</div>}
              {sec.items.map((i) => (
                <div key={i.to}>
                  {i.children ? (
                    <Group item={i} mini={mini} />
                  ) : (
                    <NavLink
                      to={i.to}
                      end={i.to === '/'}
                      title={i.label}
                      data-tour={
                          i.to === '/ingresos' ? 'nav-sales' :
                            i.to === '/ingresos/facturas' ? 'nav-invoices' :
                          i.to === '/contactos' ? 'nav-contacts' :
                            i.to === '/inventario' ? 'nav-inventory' :
                              i.to === '/punto-de-venta' ? 'nav-pos' :
                                i.to === '/reportes' ? 'nav-reports' :
                                  i.to === '/configuracion' ? 'nav-settings' : undefined
                      }
                    >
                      <span className="nav-ico">{i.icon}</span>
                      <span className="txt">{i.label}</span>
                    </NavLink>
                  )}
                </div>
              ))}
              {!isPlatform && sec.domain === 'Sistema' && user?.platform_admin && user.mfa_verified && (
                <div className="platform-side-links">
                  <div className="nav-domain">Plataforma</div>
                  <NavLink to="/plataforma"><span className="nav-ico"><BarChart3 size={17} /></span><span className="txt">Resumen</span></NavLink>
                  <NavLink to="/plataforma/clientes" title="Empresas"><span className="nav-ico"><Building2 size={17} /></span><span className="txt">Empresas</span></NavLink>
                  <NavLink to="/plataforma/pagos"><span className="nav-ico"><CircleDollarSign size={17} /></span><span className="txt">Pagos</span></NavLink>
                  <NavLink to="/plataforma/planes"><span className="nav-ico"><Settings size={17} /></span><span className="txt">Planes</span></NavLink>
                  <NavLink to="/plataforma/inteligencia"><span className="nav-ico"><BarChart3 size={17} /></span><span className="txt">Inteligencia de clientes</span></NavLink>
                  <NavLink to="/plataforma/inteligencia?tab=Retención"><span className="nav-ico"><BarChart3 size={17} /></span><span className="txt">Retención</span></NavLink>
                  <NavLink to="/plataforma/inteligencia?tab=Recursos"><span className="nav-ico"><BarChart3 size={17} /></span><span className="txt">Recursos</span></NavLink>
                  <NavLink to="/plataforma/inteligencia?tab=Seguimiento"><span className="nav-ico"><BarChart3 size={17} /></span><span className="txt">Seguimiento</span></NavLink>
                  <NavLink to="/plataforma/resenas"><span className="nav-ico"><Star size={17} /></span><span className="txt">Reseñas</span></NavLink>
                  <NavLink to="/plataforma/respaldos"><span className="nav-ico"><Database size={17} /></span><span className="txt">Respaldos</span></NavLink>
                  <NavLink to="/plataforma/soporte"><span className="nav-ico"><User size={17} /></span><span className="txt">Soporte</span></NavLink>
                  <NavLink to="/plataforma/bitacora"><span className="nav-ico"><FileText size={17} /></span><span className="txt">Bitácora</span></NavLink>
                </div>
              )}
              {sIdx < visibleSections.length - 1 && mini && <div className="sep" />}
            </div>
          ))}
        </nav>
        <div className="sidebar-footer">
          <div className="sidebar-footer-status">
            <span className="sidebar-footer-dot" />
            <span>CUÁDRATE</span>
            {!mini && isPlatform && <button type="button" className="sidebar-mode-link" onClick={() => { setPlatformView('company'); nav('/'); }}>Ver empresa de plataforma</button>}
            {!mini && !isPlatform && user?.role === 'admin' && <Link className="sidebar-mode-link" to="/configuracion?tab=modo">{isSimple ? 'Cambiar a Avanzado' : 'Cambiar a Simple'}</Link>}
          </div>
          {mini && isPlatform && <button type="button" className="sidebar-mode-link" title="Ver empresa de plataforma" aria-label="Ver empresa de plataforma" onClick={() => { setPlatformView('company'); nav('/'); }}>⇄</button>}
          <div className="sidebar-credit">
            <b>CUÁDRATE ERP</b>
            <span>Desarrollado por DevsDesign</span>
          </div>
        </div>
      </aside>

      <LegalAcceptanceModal />
      <div className="main">
        <header className="topbar">
          <button className="btn ghost icon menu-btn" onClick={() => setShow(!show)} aria-label="Menú">
            <Menu size={20} />
          </button>
          {!isPlatform && (Object.values(user?.permissions || {}).some((v) => v !== 'none') || user?.role === 'admin') ? <div data-tour="search"><GlobalSearch /></div> : null}
          <div className="grow" />

          <button type="button" className="btn ghost icon theme-toggle" onClick={() => setTheme(isDark ? 'light' : 'dark')}
            aria-label={isDark ? 'Activar modo claro' : 'Activar modo oscuro'} aria-pressed={isDark} title={isDark ? 'Modo claro' : 'Modo oscuro'}>
            {isDark ? <Sun size={18} /> : <Moon size={18} />}
          </button>

          <NotificationsBell />

          {/* Acceso Rápido / Crear Nuevo */}
          {!isPlatform && quickVisible.length > 0 && <div className="quick-actions" ref={qRef} data-tour="new">
            <button
              className="btn primary sm"
              disabled={['readonly', 'suspended', 'canceled'].includes(subscriptionInfo?.status)}
              onClick={() => setQuick(!quick)}
              aria-label="Crear nuevo registro"
              title={['readonly', 'suspended', 'canceled'].includes(subscriptionInfo?.status) ? (subscriptionInfo?.message || 'La cuenta está en solo lectura.') : 'Crear nuevo registro'}
            >
              <Plus size={16} />
              <span className="hide-sm">Nuevo</span>
            </button>
            {quick && (
              <div className="menu menu-grid">
                {quickVisible.map((g) => (
                  <div key={g.title}>
                    <div className="menu-title">{g.title}</div>
                    {g.items.map(([l, to]) => (
                      <Link key={to} to={to}>
                        {l}
                      </Link>
                    ))}
                  </div>
                ))}
              </div>
            )}
          </div>}

          {/* Menú de Usuario y Empresa */}
          <div style={{ position: 'relative' }} ref={uRef}>
            <button className="chip" data-tour="user-menu" onClick={() => setUserMenu(!userMenu)}>
              {company?.logo ? <img src={company.logo} alt="" className="company-chip-logo" /> : <span className="avatar">{company?.name?.[0]?.toUpperCase()}</span>}
              <span className="ellipsis hide-sm" style={{ maxWidth: 170, fontWeight: 600 }}>
                {company?.name}
              </span>
              <ChevronDown size={15} color="var(--slate-400)" />
            </button>
            {userMenu && (
              <div className="menu user-menu">
                <div style={{ padding: '10px 12px', borderBottom: '1px solid var(--line)' }}>
                  <div style={{ fontWeight: 650, color: 'var(--ink)' }}>{user?.name}</div>
                  <div className="muted small">{user?.email}</div>
                  <div style={{ marginTop: 4 }}>
                    <span className="badge blue small">{user?.role === 'admin' ? 'Administrador' : 'Usuario'}</span>
                  </div>
                </div>
                <div className="menu-section">
                  <div className="menu-title">Cuenta</div>
                  <Link to="/perfil"><User size={15} color="var(--slate-500)" /> Mi perfil</Link>
                  {!isPlatform && <Link to="/plan" onClick={() => setUserMenu(false)}><CircleDollarSign size={15} color="var(--slate-500)" /> Mi plan</Link>}
                  <Link to="/seguridad/2fa"><User size={15} color="var(--slate-500)" /> Verificación en dos pasos</Link>
                  {!isPlatform && user?.role === 'admin' && <Link to="/resena"><Star size={15} color="var(--slate-500)" /> Mi reseña</Link>}
                </div>
                {!isPlatform && <div className="menu-section">
                  <div className="menu-title">Empresa</div>
                  <Link to="/configuracion?tab=empresa"><Settings size={15} color="var(--slate-500)" /> Datos de la empresa</Link>
                  <Link to="/configuracion?tab=usuarios"><User size={15} color="var(--slate-500)" /> Gestión de usuarios</Link>
                </div>}
                {(isPlatform || (user?.platform_admin && user.mfa_verified)) && <div className="menu-section">
                  <div className="menu-title">Plataforma</div>
                  {isPlatform && <button type="button" onClick={() => { setPlatformView('company'); setUserMenu(false); nav('/'); }}>Ver empresa de plataforma</button>}
                  {!isPlatform && user?.platform_admin && user.mfa_verified && <button type="button" onClick={() => { setPlatformView('platform'); setUserMenu(false); nav('/plataforma'); }}>Volver al panel de plataforma</button>}
                  {user?.platform_admin && user.mfa_verified && <><Link to="/plataforma/soporte"><User size={15} color="var(--slate-500)" /> Soporte de plataforma</Link><Link to="/plataforma/bitacora"><User size={15} color="var(--slate-500)" /> Bitácora</Link></>}
                </div>}
                <div className="menu-section">
                  <div className="menu-title">Apariencia</div>
                  <div className="theme-picker" role="group" aria-label="Tema de color">
                    <span>Tema</span>
                    <div className="theme-picker-options">
                      {(['light', 'dark', 'system'] as const).map((value) => <button type="button" key={value} aria-pressed={theme === value} onClick={() => setTheme(value)}>{value === 'light' ? 'Claro' : value === 'dark' ? 'Oscuro' : 'Sistema'}</button>)}
                    </div>
                  </div>
                  <div className="theme-picker" role="group" aria-label="Estilo visual">
                    <span>Estilo visual</span>
                    <div className="theme-picker-options skin-picker-options">
                      <button type="button" title="Usar el estilo de la empresa" aria-pressed={skinChoice === 'company'} onClick={() => { setSkinChoice('company'); setUserMenu(false); }}>Empresa</button>
                      {SKINS.map(({ id, label, description }) => <button type="button" key={id} title={description} aria-label={label} aria-pressed={skinChoice === id} onClick={() => { setSkinChoice(id); setUserMenu(false); }}>{label}</button>)}
                    </div>
                  </div>
                </div>
                <div className="menu-section">
                  <div className="menu-title">Ayuda</div>
                  <Link to="/guias" onClick={() => setUserMenu(false)}><BookOpen size={15} color="var(--slate-500)" /> Guías y ayuda</Link>
                  <Link to="/ayuda"><User size={15} color="var(--slate-500)" /> Ayuda y soporte</Link>
                </div>
                <div className="user-menu-footer">
                  <div className="menu-sep" />
                  <button className="danger" onClick={() => { logout(); nav('/login'); }}>
                    <LogOut size={15} /> Cerrar sesión
                  </button>
                </div>
              </div>
            )}
          </div>
        </header>

        <main className="content" data-plan-notice={subscriptionInfo && ['warning', 'exceeded', 'readonly'].includes(subscriptionInfo.status) ? 'true' : undefined} key={loc.pathname.split('/')[1] || 'root'}>
          {(import.meta as ImportMeta & { env?: { MODE?: string } }).env?.MODE === 'staging' && <div className="alert info staging-banner" role="status">ENTORNO DE PRUEBAS</div>}
          {!user?.email_verified_at && <div className="alert info" role="status">Tu correo aún no está verificado. <Link to="/verificar-correo">Ver instrucciones</Link> o solicita un nuevo enlace desde el inicio de sesión.</div>}
          {subscriptionInfo && ['warning', 'exceeded', 'readonly'].includes(subscriptionInfo.status) && (() => {
            const info = subscriptionInfo;
            const days = info.grace_until ? Math.max(0, Math.ceil((Date.parse(info.grace_until) - Date.now()) / 86400000)) : null;
            const exceeded = info.status === 'exceeded';
            const tone = info.status === 'readonly' || (exceeded && days !== null && days <= 2) ? 'danger' : exceeded ? 'warn' : 'info';
            const text = exceeded && days !== null
              ? <>Superaste el límite de tu plan {info.plan?.name}. <b>{days === 0 ? 'Hoy es tu último día' : days === 1 ? 'Te queda 1 día' : `Te quedan ${days} días`}</b> (hasta el {fdate(info.grace_until)}) para cambiar{info.required_plan?.name ? ` a ${info.required_plan.name}` : ' a un plan superior'}; después la cuenta pasará a solo lectura.</>
              : info.message || (info.status === 'warning' ? 'Tu consumo se acerca al límite del plan.' : 'La cuenta está en solo lectura.');
            return <div className={`alert ${tone} subscription-banner`} role="status">
              <span>{text}</span>
              {loc.pathname !== '/plan' && <>{' '}<Link to="/plan"><b>Ver mi plan</b></Link></>}
            </div>;
          })()}
          {isSimple && !noticeDismissed && !['/', '/ingresos/facturas', '/ingresos/pagos', '/gastos/pagos', '/pos', '/contactos', '/inventario/items', '/reportes', '/configuracion'].some((base) => loc.pathname === base || (base !== '/' && loc.pathname.startsWith(`${base}/`))) && !['/perfil', '/plan', '/ayuda', '/guias', '/primeros-pasos', '/elegir-modo'].some((base) => loc.pathname === base || loc.pathname.startsWith(`${base}/`)) && <div className="simple-mode-notice" role="status"><span>Estás en una pantalla del modo Avanzado.</span>{user?.role === 'admin' && <Link to="/configuracion?tab=modo">Cambiar a modo Avanzado</Link>}<Link to="/">Volver al inicio</Link><button type="button" aria-label="Descartar aviso" onClick={() => { try { sessionStorage.setItem('simple-advanced-banner-dismissed', '1'); } catch { /* noop */ } setNoticeDismissed(true); }}>×</button></div>}
          <div key={loc.pathname} className="route-page-container">
            {(() => { const module = moduleForPath(loc.pathname); return adminOnlyPath(loc.pathname) && user?.role !== 'admin' ? <NoAccess /> : module === 'dashboard' ? (isDashboardAccessible(user) ? <Outlet /> : <NoAccess />) : module && !canUser(user, module) ? <NoAccess /> : <Outlet />; })()}
          </div>
          <LegalFooter />
        </main>
      </div>

      {themeLoader && (
        <div
          className={`skin-loader-backdrop${themeLoader.closing ? ' is-closing' : ''}`}
          role="dialog"
          aria-modal="true"
          aria-label="Cambiando tema visual"
          data-target-skin={themeLoader.targetSkin}
        >
          <div className="skin-loader-card">
            <div className="skin-loader-glow" aria-hidden="true" />
            <div className="skin-loader-badge" aria-hidden="true">
              <CuadrateMark size={46} tone="light" animate="loop" className="skin-loader-icon" />
            </div>
            <div className="skin-loader-pretitle">Personalizando Entorno</div>
            <h3 className="skin-loader-title">{themeLoader.targetLabel}</h3>
            <p className="skin-loader-desc">{themeLoader.targetDesc}</p>

            <div className="skin-loader-bar-wrap" aria-hidden="true">
              <div
                className="skin-loader-bar-fill"
                style={{ width: `${themeLoader.progress}%` }}
              />
            </div>

            <div className="skin-loader-meta">
              <span className="skin-loader-step">{themeLoader.stepText}</span>
              <span className="skin-loader-pct">{themeLoader.progress}%</span>
            </div>
          </div>
        </div>
      )}
    </div>
  );
}
