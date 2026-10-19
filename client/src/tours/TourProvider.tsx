import { createContext, ReactNode, useCallback, useContext, useEffect, useMemo, useRef, useState } from 'react';
import { Link, useLocation, useNavigate } from 'react-router-dom';
import { api } from '../lib/api';
import { useAuth } from '../lib/auth';
import { TOUR_CATALOG } from './catalog';
import { TourDefinition, TourPermission, TourStep } from './types';

type Progress = { id: string; status: string; step: number };
type TourContextValue = { start: (id: string, repeat?: boolean) => void; progress: Progress[]; activeId: string | null };
const TourContext = createContext<TourContextValue | null>(null);
export const useTours = () => useContext(TourContext);
const PUBLIC_PATHS = [
  '/login', '/registro', '/olvidaste-contrasena', '/restablecer', '/aceptar-invitacion',
  '/verificar-correo', '/precios', '/terminos', '/privacidad', '/cookies',
  '/tratamiento-datos', '/uso-aceptable', '/pagos-reembolsos', '/sla',
];

function closeOpenedSidebar(opened: React.MutableRefObject<boolean>) {
  if (opened.current) document.querySelector<HTMLButtonElement>('.menu-btn')?.click();
  opened.current = false;
}

function canAccess(user: ReturnType<typeof useAuth>['user'], permission?: TourPermission) {
  return !permission || Boolean(user?.permissions?.[permission] && user.permissions[permission] !== 'none');
}

export function TourProvider({ children }: { children: ReactNode }) {
  const { user, company } = useAuth();
  const location = useLocation();
  const navigate = useNavigate();
  const [progress, setProgress] = useState<Progress[]>([]);
  const [progressLoaded, setProgressLoaded] = useState(false);
  const [active, setActive] = useState<TourDefinition | null>(null);
  const [stepIndex, setStepIndex] = useState(0);
  const [offer, setOffer] = useState<TourDefinition | null>(null);
  const [confirmExit, setConfirmExit] = useState(false);
  const [target, setTarget] = useState<HTMLElement | null>(null);
  const [layoutVersion, setLayoutVersion] = useState(0);
  const [legalVisible, setLegalVisible] = useState(false);
  const dialogRef = useRef<HTMLDivElement>(null);
  const returnFocus = useRef<HTMLElement | null>(null);
  const openedMobileMenu = useRef(false);
  const targetRoute = useRef<string | null>(null);

  useEffect(() => {
    if (location.pathname !== '/elegir-modo' && !company?.ui_mode_pending) return;
    setActive(null);
    setOffer(null);
    setTarget(null);
    targetRoute.current = null;
  }, [company?.ui_mode_pending, location.pathname]);

  useEffect(() => {
    const update = () => setLegalVisible(Boolean(document.querySelector('.legal-modal-backdrop')));
    update();
    const observer = new MutationObserver(update);
    observer.observe(document.body, { childList: true, subtree: true });
    return () => observer.disconnect();
  }, []);

  const save = useCallback(async (id: string, status: string, step: number) => {
    try {
      const row = await api.put<Progress>(`/tours/${id}`, { status, step });
      setProgress((current) => [...current.filter((item) => item.id !== id), row]);
    } catch { /* El recorrido sigue disponible aunque falle la sincronización. */ }
  }, []);

  useEffect(() => {
    if (!user) { setProgress([]); setProgressLoaded(false); return; }
    api.get<Progress[]>('/tours').then(setProgress).catch(() => setProgress([])).finally(() => setProgressLoaded(true));
  }, [user?.id]);

  const start = useCallback((id: string, repeat = false) => {
    if (location.pathname === '/elegir-modo' || company?.ui_mode_pending) return;
    const definition = TOUR_CATALOG.find((item) => item.id === id);
    if (!definition || !canAccess(user, definition.requires)) return;
    returnFocus.current = document.activeElement instanceof HTMLElement ? document.activeElement : null;
    if (document.querySelector('.legal-modal-backdrop, .modal[role="dialog"], [role="dialog"][aria-modal="true"]')) return;
    const available = definition.steps.filter((item) => {
      const canWrite = !item.requiresWrite
        || user?.permissions?.[item.requiresWrite] === 'write'
        || user?.role === 'admin';
      const hasRole = !item.requiresRole || user?.role === item.requiresRole;
      return canAccess(user, item.requires) && canWrite && hasRole;
    });
    if (!available.length) return;
    const current = progress.find((item) => item.id === id);
    const initial = repeat ? 0 : Math.min(current?.step || 0, Math.max(0, available.length - 1));
    setActive({ ...definition, steps: available });
    setTarget(null);
    targetRoute.current = null;
    setConfirmExit(false);
    setStepIndex(initial);
    setOffer(null);
    save(id, 'in_progress', initial);
  }, [company?.ui_mode_pending, location.pathname, progress, save, user]);

  const currentStep: TourStep | undefined = active?.steps[stepIndex];
  useEffect(() => {
    if (!active || !currentStep) return;
    const currentRoute = location.pathname + location.search;
    if (target && targetRoute.current && targetRoute.current !== currentRoute) {
      const savedInvoice = currentStep.id === 'save'
        && /^\/ingresos\/facturas\/\d+$/.test(location.pathname);
      if (savedInvoice) {
        const nextStep = stepIndex + 1;
        setStepIndex(nextStep);
        setTarget(null);
        targetRoute.current = null;
        save(active.id, 'in_progress', nextStep);
        return;
      }
      closeOpenedSidebar(openedMobileMenu);
      save(active.id, 'in_progress', stepIndex);
      setTarget(null);
      setActive(null);
      return;
    }
    let attempts = 0;
    let timer = 0;
    let cancelled = false;
    const findTarget = () => {
      if (cancelled) return;
      // El primer paso hereda la pantalla de la guía: así «Ver/Repetir» desde el centro de guías lleva al usuario allí.
      const stepRoute = currentStep.route || (stepIndex === 0 ? active.route : undefined);
      if (stepRoute && location.pathname + location.search !== stepRoute) {
        navigate(stepRoute);
        timer = window.setTimeout(findTarget, 100);
        return;
      }
      if (currentStep.beforeShow === 'open-sidebar' && window.matchMedia('(max-width: 900px)').matches) {
        document.querySelector<HTMLButtonElement>('.menu-btn')?.click();
        openedMobileMenu.current = true;
      }
      if (currentStep.beforeShow === 'open-sidebar') document.querySelector<HTMLButtonElement>('.sidebar.mini [aria-label="Expandir menú"]')?.click();
      if (currentStep.beforeShow === 'open-contact-form') document.querySelector<HTMLButtonElement>('[data-tour="contact-new"]')?.click();
      const element = document.querySelector<HTMLElement>(currentStep.target);
      if (!element && currentStep.target.includes('[data-tour="nav-')) {
        if (stepIndex < active.steps.length - 1) setStepIndex((index) => index + 1);
        else { save(active.id, 'skipped', stepIndex); setActive(null); }
        return;
      }
      if (element && element.getClientRects().length) {
        element.scrollIntoView({ behavior: window.matchMedia('(prefers-reduced-motion: reduce)').matches ? 'auto' : 'smooth', block: 'center' });
        const bounds = element.getBoundingClientRect();
        if (bounds.width < 2 || bounds.height < 2) {
          attempts += 1;
          if (attempts < 30) timer = window.setTimeout(findTarget, 100);
          else if (stepIndex < active.steps.length - 1) setStepIndex((index) => index + 1);
          else { save(active.id, 'skipped', stepIndex); setActive(null); }
          return;
        }
        targetRoute.current = currentRoute;
        setTarget(element);
        return;
      }
      attempts += 1;
      if (attempts < 30) timer = window.setTimeout(findTarget, 100);
      else if (stepIndex < active.steps.length - 1) {
        const next = stepIndex + 1;
        setStepIndex(next);
        save(active.id, 'in_progress', next);
      } else { save(active.id, 'skipped', stepIndex); setActive(null); }
    };
    findTarget();
    return () => { cancelled = true; window.clearTimeout(timer); };
  }, [active, currentStep, location.pathname, location.search, navigate, save, stepIndex, target]);

  useEffect(() => {
    if (!active || !target) return;
    const position = () => setLayoutVersion((current) => current + 1);
    window.addEventListener('resize', position);
    window.addEventListener('scroll', position, true);
    return () => { window.removeEventListener('resize', position); window.removeEventListener('scroll', position, true); };
  }, [active, target]);

  useEffect(() => {
    if (!active) return;
    dialogRef.current?.focus();
    const onKey = (event: KeyboardEvent) => {
      if (event.key === 'Escape') { event.preventDefault(); setConfirmExit(true); return; }
      if (event.key === 'ArrowRight') { event.preventDefault(); move(1); }
      if (event.key === 'ArrowLeft') { event.preventDefault(); move(-1); }
      if (event.key === 'Tab' && dialogRef.current) {
        const controls = [...dialogRef.current.querySelectorAll<HTMLElement>('button:not([disabled])')];
        if (!controls.length) return;
        const first = controls[0], last = controls[controls.length - 1];
        if (event.shiftKey && (document.activeElement === first || document.activeElement === dialogRef.current)) { event.preventDefault(); last.focus(); }
        else if (!event.shiftKey && (document.activeElement === last || document.activeElement === dialogRef.current)) {
          event.preventDefault();
          first.focus();
        }
      }
    };
    window.addEventListener('keydown', onKey);
    return () => window.removeEventListener('keydown', onKey);
  }, [active, confirmExit, stepIndex, save]);

  useEffect(() => {
    if (!active && returnFocus.current) { returnFocus.current.focus(); returnFocus.current = null; }
  }, [active]);

  useEffect(() => {
    const publicPath = location.pathname === '/elegir-modo' || Boolean(company?.ui_mode_pending) || PUBLIC_PATHS.some((route) => (
      location.pathname === route || location.pathname.startsWith(`${route}/`)
    ));
    const platformPath = location.pathname.startsWith('/plataforma');
    if (!user || !progressLoaded || active || offer || publicPath || platformPath) return;
    if (legalVisible) return;
    // El aviso de documentos legales puede montarse un instante después de cargar la pantalla:
    // se espera y se vuelve a comprobar para no abrir una guía encima.
    const timer = window.setTimeout(() => {
      if (document.querySelector('.legal-modal-backdrop')) return;
      const welcome = progress.find((item) => item.id === 'bienvenida');
      if (!welcome || welcome.status === 'new') { start('bienvenida'); return; }
      const contextual = TOUR_CATALOG.find((item) => {
        if (item.id === 'bienvenida' || !item.route || !canAccess(user, item.requires)) return false;
        return item.route === '/pos'
          ? location.pathname === '/pos'
          : location.pathname.startsWith(item.route);
      });
      if (contextual && !progress.some((item) => item.id === contextual.id)) setOffer(contextual);
    }, 1200);
    return () => window.clearTimeout(timer);
  }, [active, company?.ui_mode_pending, legalVisible, location.pathname, offer, progress, progressLoaded, start, user]);

  function move(direction: number) {
    if (!active) return;
    const next = stepIndex + direction;
    if (next < 0) return;
    if (next >= active.steps.length) { closeOpenedSidebar(openedMobileMenu); save(active.id, 'completed', stepIndex); setActive(null); return; }
    setConfirmExit(false);
    closeOpenedSidebar(openedMobileMenu);
    setStepIndex(next);
    setTarget(null);
    targetRoute.current = null;
    save(active.id, 'in_progress', next);
  }

  const value = useMemo(() => ({ start, progress, activeId: active?.id ?? null }), [start, progress, active?.id]);
  const rect = target?.getBoundingClientRect();
  // El globo se coloca junto al elemento sin taparlo: elementos altos (menú lateral) → a los lados;
  // el resto → debajo o encima; si nada cabe, se ancla abajo.
  const DIALOG_W = Math.min(390, window.innerWidth - 32);
  const DIALOG_H = 240;
  const GAP = 16;
  const clamp = (value: number, min: number, max: number) => Math.max(min, Math.min(max, value));
  let dialogTop = 16;
  let dialogLeft = 16;
  if (rect) {
    const room = {
      below: rect.bottom + GAP + DIALOG_H <= window.innerHeight,
      above: rect.top - GAP - DIALOG_H >= 0,
      right: rect.right + GAP + DIALOG_W <= window.innerWidth,
      left: rect.left - GAP - DIALOG_W >= 0,
    };
    const order = rect.height > window.innerHeight * 0.5
      ? ['right', 'left', 'below', 'above'] as const
      : ['below', 'above', 'right', 'left'] as const;
    const side = order.find((name) => room[name]);
    if (!side) { dialogTop = window.innerHeight - DIALOG_H - 16; dialogLeft = clamp(rect.left, 16, window.innerWidth - DIALOG_W - 16); }
    else if (side === 'below') { dialogTop = rect.bottom + GAP; dialogLeft = clamp(rect.left, 16, window.innerWidth - DIALOG_W - 16); }
    else if (side === 'above') { dialogTop = rect.top - GAP - DIALOG_H; dialogLeft = clamp(rect.left, 16, window.innerWidth - DIALOG_W - 16); }
    else if (side === 'right') { dialogLeft = rect.right + GAP; dialogTop = clamp(rect.top + 16, 16, window.innerHeight - DIALOG_H - 16); }
    else { dialogLeft = rect.left - GAP - DIALOG_W; dialogTop = clamp(rect.top + 16, 16, window.innerHeight - DIALOG_H - 16); }
    dialogTop = clamp(dialogTop, 16, Math.max(16, window.innerHeight - DIALOG_H - 16));
  }
  const SPOT_PAD = 6;
  const maskStyle = rect ? {
    '--tour-spot-left': `${rect.left - SPOT_PAD}px`,
    '--tour-spot-top': `${rect.top - SPOT_PAD}px`,
    '--tour-spot-width': `${rect.width + SPOT_PAD * 2}px`,
    '--tour-spot-height': `${rect.height + SPOT_PAD * 2}px`,
    '--tour-dialog-top': `${dialogTop}px`,
    '--tour-dialog-left': `${dialogLeft}px`,
  } as React.CSSProperties : undefined;

  return <TourContext.Provider value={value}>
    {children}
    {offer && <aside className="tour-offer" aria-label="Guía disponible">
      <div><strong>¿Quieres ver la guía «{offer.title}»?</strong><p>{offer.summary}</p></div>
      <button className="btn primary sm" onClick={() => start(offer.id)}>Ver guía</button>
      <button className="btn sm" onClick={async () => { await save(offer.id, 'new', 0); setOffer(null); }}>Ahora no</button>
      <button className="tour-text-button" onClick={async () => { await save(offer.id, 'dismissed', 0); setOffer(null); }}>No volver a mostrar</button>
    </aside>}
    {active && currentStep && <div className="tour-layer" data-layout={layoutVersion} style={maskStyle}>
      <div className={`tour-mask ${rect ? '' : 'tour-mask-full'}`} aria-hidden="true">{rect && <div className="tour-spot" />}</div>
        <section
          className="tour-dialog"
          role="dialog"
          aria-modal="true"
          aria-labelledby="tour-title"
          aria-describedby="tour-description"
          aria-live="polite"
          tabIndex={-1}
          ref={dialogRef}
        >
        <div className="tour-count">Paso {stepIndex + 1} de {active.steps.length}</div>
        <h2 id="tour-title">{currentStep.title}</h2><p id="tour-description">{currentStep.body}</p>
        {confirmExit ? <div className="tour-exit-confirmation">
          <p>¿Quieres dejar el recorrido para reanudarlo luego?</p>
          <button className="btn sm" onClick={() => setConfirmExit(false)}>Seguir recorrido</button>
          <button className="btn primary sm" onClick={() => {
            closeOpenedSidebar(openedMobileMenu);
            save(active.id, 'in_progress', stepIndex);
            setActive(null);
          }}>Cerrar y reanudar luego</button>
        </div> : <div className="tour-controls">
          <button className="btn sm" disabled={stepIndex === 0} onClick={() => move(-1)}>Anterior</button>
          <button className="btn primary sm" onClick={() => move(1)}>{stepIndex === active.steps.length - 1 ? 'Terminar' : 'Siguiente'}</button>
          <button className="tour-text-button" onClick={() => {
            closeOpenedSidebar(openedMobileMenu);
            save(active.id, 'skipped', stepIndex);
            setActive(null);
          }}>Saltar guía</button>
        </div>}
      </section>
    </div>}
  </TourContext.Provider>;
}

export function TourCenter() {
  const context = useTours();
  const { user } = useAuth();
  if (!context) return null;
  const statusLabel: Record<string, string> = { new: 'Nueva', in_progress: 'En curso', completed: 'Completada', skipped: 'Omitida', dismissed: 'Omitida' };
  return <section className="tour-center">
    <h1>Guías y ayuda</h1><p className="muted">Recorridos breves para conocer las secciones disponibles.</p>
    <div className="tour-center-list">{TOUR_CATALOG.map((tour) => {
      const saved = context.progress.find((row) => row.id === tour.id);
      const readable = canAccess(user, tour.requires);
      if (!readable) return null;
      const finished = ['completed', 'skipped', 'dismissed'].includes(saved?.status || '');
      const action = saved?.status === 'in_progress' ? 'Reanudar' : finished ? 'Repetir' : 'Ver';
      return <article className="card card-pad tour-card" key={tour.id}>
        <div>
          <h2>{tour.title}</h2>
          <p>{tour.summary}</p>
          <span className="muted small">
            {tour.steps.length} pasos · 1–3 min · {statusLabel[saved?.status || 'new']}
          </span>
        </div>
        <button className="btn primary sm" onClick={() => context.start(tour.id, action === 'Repetir')}>
          {action}
        </button>
      </article>;
    })}</div>
    <Link className="btn" to="/ayuda">Soporte</Link>
  </section>;
}
