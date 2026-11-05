import { createPortal } from 'react-dom';
import { createContext, ReactNode, useCallback, useContext, useEffect, useLayoutEffect, useRef, useState } from 'react';
import { AlertCircle, Calendar, Inbox, Loader2, Plus, Search, X, Sparkles, Lightbulb, ArrowRight } from 'lucide-react';
import { CuadrateMark } from './Brand';
import { api } from '../lib/api';
import { invoiceReturnState, statusInfo } from '../lib/format';

// ---------- Toasts ----------
type Toast = { id: number; text: string; kind: 'ok' | 'error' };
const ToastCtx = createContext<(text: string, kind?: 'ok' | 'error') => void>(() => {});
export const useToast = () => useContext(ToastCtx);

export function ToastProvider({ children }: { children: ReactNode }) {
  const [items, setItems] = useState<Toast[]>([]);
  const push = useCallback((text: string, kind: 'ok' | 'error' = 'ok') => {
    const id = Date.now() + Math.random();
    setItems((t) => [...t, { id, text, kind }]);
    setTimeout(() => setItems((t) => t.filter((x) => x.id !== id)), 3800);
  }, []);
  useEffect(() => {
    const report = (event: Event) => push((event as CustomEvent<string>).detail, 'error');
    window.addEventListener('offline-cleanup-error', report);
    return () => window.removeEventListener('offline-cleanup-error', report);
  }, [push]);
  const remove = useCallback((id: number) => {
    setItems((t) => t.filter((x) => x.id !== id));
  }, []);

  return (
    <ToastCtx.Provider value={push}>
      {children}
      <div className="toasts" role="status" aria-live="polite">
        {items.map((t) => (
          <div key={t.id} className={`toast ${t.kind === 'error' ? 'error' : ''}`}>
            {t.kind === 'error' ? (
              <AlertCircle size={18} style={{ flexShrink: 0 }} />
            ) : (
              <CuadrateMark size={18} animate="draw" tone="dark" />
            )}
            <span style={{ flex: 1 }}>{t.text}</span>
            <button
              type="button"
              className="toast-close-btn"
              onClick={() => remove(t.id)}
              aria-label="Cerrar notificación"
            >
              <X size={14} />
            </button>
            <div className="toast-progress" />
          </div>
        ))}
      </div>
    </ToastCtx.Provider>
  );
}

// ---------- Datos ----------
export function useFetch<T = any>(path: string | null, deps: unknown[] = []) {
  const [data, setData] = useState<T | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [loading, setLoading] = useState(!!path);
  const [tick, setTick] = useState(0);
  useEffect(() => {
    if (!path) return;
    let live = true;
    setLoading(true);
    api.get<T>(path)
      .then((d) => { if (live) { setData(d); setError(null); } })
      .catch((e) => { if (live) setError(e.message); })
      .finally(() => { if (live) setLoading(false); });
    return () => { live = false; };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [path, tick, ...deps]);
  return { data, error, loading, reload: () => setTick((t) => t + 1), setData };
}

// ---------- Presentación ----------
export function PageHeader({ title, sub, actions }: { title: ReactNode; sub?: ReactNode; actions?: ReactNode }) {
  return (
    <div className="page-head">
      <div>
        <h1>{title}</h1>
        {sub && <div className="sub">{sub}</div>}
      </div>
      {actions && <div className="row wrap">{actions}</div>}
    </div>
  );
}

export function Empty({
  title,
  text,
  action,
  icon,
}: {
  title: string;
  text?: string;
  action?: ReactNode;
  icon?: ReactNode;
}) {
  return (
    <div className="empty">
      <div className="empty-icon-wrap">
        {icon || <CuadrateMark size={28} tone="mono" />}
      </div>
      <h3 className="empty-title">{title}</h3>
      {text && <p className="empty-text">{text}</p>}
      {action && <div className="empty-actions">{action}</div>}
    </div>
  );
}

export function EducationalEmptyState({
  title,
  subtitle,
  icon,
  steps,
  action,
  secondaryAction,
  proTip,
  badgeText = 'Guía de Inicio Rápido',
}: {
  title: string;
  subtitle?: string;
  icon?: ReactNode;
  steps?: { step: number; title: string; desc: string }[];
  action?: ReactNode;
  secondaryAction?: ReactNode;
  proTip?: string;
  badgeText?: string;
}) {
  return (
    <div style={{
      maxWidth: 720,
      margin: '32px auto',
      background: 'var(--surface)',
      borderRadius: 20,
      padding: '36px 32px',
      border: '1px solid var(--line)',
      boxShadow: '0 4px 20px var(--surface-2)',
      textAlign: 'center'
    }}>
      <div style={{ display: 'inline-flex', alignItems: 'center', gap: 6, padding: '4px 12px', borderRadius: 20, background: 'var(--green-bg)', color: 'var(--green)', fontSize: 12, fontWeight: 700, marginBottom: 16 }}>
        <Sparkles size={14} /> {badgeText}
      </div>

      <div style={{ width: 64, height: 64, borderRadius: 18, background: 'var(--surface-2)', border: '1px solid var(--line)', display: 'flex', alignItems: 'center', justifyContent: 'center', margin: '0 auto 16px', color: 'var(--primary)' }}>
        {icon || <CuadrateMark size={32} />}
      </div>

      <h2 style={{ fontSize: 22, fontWeight: 800, color: 'var(--ink)', margin: '0 0 8px', letterSpacing: '-0.02em' }}>
        {title}
      </h2>

      {subtitle && (
        <p style={{ fontSize: 14, color: 'var(--muted)', margin: '0 auto 26px', maxWidth: 480, lineHeight: 1.5 }}>
          {subtitle}
        </p>
      )}

      {steps && steps.length > 0 && (
        <div style={{ display: 'grid', gridTemplateColumns: 'repeat(auto-fit, minmax(180px, 1fr))', gap: 14, marginBottom: 28, textAlign: 'left' }}>
          {steps.map((st) => (
            <div key={st.step} style={{ background: 'var(--surface-2)', padding: '16px 14px', borderRadius: 14, border: '1px solid var(--line)' }}>
              <div style={{ width: 26, height: 26, borderRadius: '50%', background: 'var(--primary)', color: 'var(--on-brand)', fontWeight: 800, fontSize: 12, display: 'flex', alignItems: 'center', justifyContent: 'center', marginBottom: 10 }}>
                {st.step}
              </div>
              <strong style={{ fontSize: 13, color: 'var(--ink)', display: 'block', marginBottom: 4 }}>{st.title}</strong>
              <p style={{ fontSize: 12, color: 'var(--muted)', margin: 0, lineHeight: 1.4 }}>{st.desc}</p>
            </div>
          ))}
        </div>
      )}

      <div style={{ display: 'flex', justifyContent: 'center', alignItems: 'center', gap: 12, flexWrap: 'wrap' }}>
        {action}
        {secondaryAction}
      </div>

      {proTip && (
        <div style={{ marginTop: 24, paddingTop: 18, borderTop: '1px solid var(--line)', display: 'flex', alignItems: 'center', justifyContent: 'center', gap: 8, fontSize: 13, color: 'var(--muted)' }}>
          <Lightbulb size={16} color="var(--amber)" />
          <span><strong>Consejo Pro:</strong> {proTip}</span>
        </div>
      )}
    </div>
  );
}

/** `credited` = suma de notas de crédito (devoluciones) de la factura: si cubre todo el total se muestra «Devuelta»; si es parcial, se añade «Devolución parcial». */
export function StatusBadge({ status, due, type, credited, total }: { status: string; due?: string | null; type?: string; credited?: number; total?: number }) {
  const returned = invoiceReturnState({ status, type, total, credited });
  if (returned === 'full') return <span className="badge gray" title="Todo lo vendido en esta factura fue devuelto">Devuelta</span>;
  const s = statusInfo(status, due, type);
  return (
    <>
      <span className={`badge ${s.tone}`}>{s.label}</span>
      {returned === 'partial' && <span className="badge amber" style={{ marginLeft: 4 }} title="Parte de lo vendido fue devuelto">Devolución parcial</span>}
    </>
  );
}

export function Loading({
  text = 'Cargando datos…',
  size = 42,
  minHeight = 180,
  inline = false,
  className = '',
}: {
  text?: string | null;
  size?: number;
  minHeight?: number | string;
  inline?: boolean;
  className?: string;
}) {
  return (
    <div
      className={`cq-data-loading ${inline ? 'is-inline' : ''} ${className}`.trim()}
      role="status"
      aria-live="polite"
      style={inline ? undefined : { minHeight }}
    >
      <CuadrateMark size={size} tone="light" animate="loop" className="cq-loading-mark" />
      {text && <span className="cq-loading-label">{text}</span>}
    </div>
  );
}

export const LogoLoader = Loading;

// ---------- Skeletons SaaS Premium ----------
export function Skeleton({
  width,
  height = 14,
  radius,
  circle = false,
  className = '',
  style = {},
}: {
  width?: string | number;
  height?: string | number;
  radius?: string | number;
  circle?: boolean;
  className?: string;
  style?: React.CSSProperties;
}) {
  return (
    <div
      className={`skeleton ${circle ? 'skeleton-circle' : ''} ${className}`}
      style={{
        width,
        height,
        borderRadius: circle ? '50%' : radius !== undefined ? radius : undefined,
        ...style,
      }}
      aria-hidden="true"
    />
  );
}

export function SkeletonText({ lines = 3, gap = 8 }: { lines?: number; gap?: number }) {
  return (
    <div style={{ display: 'flex', flexDirection: 'column', gap }} aria-hidden="true">
      {Array.from({ length: lines }).map((_, i) => (
        <Skeleton
          key={i}
          width={i === lines - 1 ? '60%' : i === 0 ? '90%' : '100%'}
          height={14}
        />
      ))}
    </div>
  );
}

export function SkeletonKpi() {
  return (
    <div className="card kpi skeleton-kpi" aria-hidden="true">
      <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center' }}>
        <Skeleton width="45%" height={12} />
        <Skeleton circle width={32} height={32} />
      </div>
      <Skeleton width="65%" height={26} style={{ margin: '4px 0' }} />
      <Skeleton width="80%" height={12} />
    </div>
  );
}

export function SkeletonCard({ height = 180 }: { height?: number }) {
  return (
    <div className="card skeleton-card" style={{ minHeight: height }} aria-hidden="true">
      <Skeleton width="35%" height={18} />
      <Skeleton width="60%" height={12} />
      <div style={{ marginTop: 12 }}>
        <SkeletonText lines={3} />
      </div>
    </div>
  );
}

export function TableSkeleton({
  rows = 5,
  cols = 5,
  header = true,
}: {
  rows?: number;
  cols?: number;
  header?: boolean;
}) {
  return (
    <div className="table-wrap table-skeleton-wrap" aria-hidden="true" style={{ padding: '4px 0' }}>
      <table className="table" style={{ width: '100%' }}>
        {header && (
          <thead>
            <tr>
              {Array.from({ length: cols }).map((_, c) => (
                <th key={c} style={{ padding: '14px 16px' }}>
                  <Skeleton width={c === 0 ? '40%' : c === cols - 1 ? '30%' : '60%'} height={12} />
                </th>
              ))}
            </tr>
          </thead>
        )}
        <tbody>
          {Array.from({ length: rows }).map((_, r) => (
            <tr key={r} className="datatable-skeleton-row">
              {Array.from({ length: cols }).map((_, c) => (
                <td key={c} style={{ padding: '15px 16px' }}>
                  <Skeleton
                    width={
                      c === 0
                        ? `${55 + ((r * 13) % 35)}%`
                        : c === cols - 1
                        ? '45%'
                        : `${40 + ((r * 17 + c * 23) % 45)}%`
                    }
                    height={14}
                    radius={4}
                  />
                </td>
              ))}
            </tr>
          ))}
        </tbody>
      </table>
    </div>
  );
}

export function ErrorBox({ error }: { error: any }) {
  if (!error) return null;
  const msg = typeof error === 'string' ? error : error?.message || (typeof error === 'object' ? JSON.stringify(error) : String(error));
  return (
    <div className="alert error row" style={{ gap: 10, alignItems: 'flex-start' }}>
      <AlertCircle size={18} style={{ flexShrink: 0, marginTop: 1 }} />
      <div style={{ flex: 1 }}>{msg}</div>
    </div>
  );
}

const modalStack: string[] = [];

export function Modal({ title, onClose, children, footer, size }: {
  title: ReactNode; onClose: () => void; children: ReactNode; footer?: ReactNode; size?: 'lg' | 'xl';
}) {
  const modalId = useRef(`m-${Math.random().toString(36).slice(2)}`).current;
  const modalRef = useRef<HTMLDivElement>(null);
  const prevFocusRef = useRef<HTMLElement | null>(null);
  // onClose suele ser una función nueva en cada render del padre: se guarda en una ref para que el efecto
  // (que enfoca el primer campo) corra una sola vez al abrir y no le quite el foco al usuario mientras escribe.
  const onCloseRef = useRef(onClose);
  onCloseRef.current = onClose;

  useEffect(() => {
    prevFocusRef.current = document.activeElement as HTMLElement | null;
    modalStack.push(modalId);

    const timer = setTimeout(() => {
      if (!modalRef.current) return;
      const focusables = modalRef.current.querySelectorAll<HTMLElement>(
        'button:not([disabled]), [href], input:not([disabled]), select:not([disabled]), textarea:not([disabled]), [tabindex]:not([tabindex="-1"])'
      );
      if (focusables.length > 0) {
        const firstInteractive = Array.from(focusables).find((el) =>
          ['INPUT', 'TEXTAREA', 'SELECT'].includes(el.tagName) || el.hasAttribute('autofocus')
        );
        (firstInteractive || focusables[0]).focus();
      } else {
        modalRef.current.focus();
      }
    }, 30);

    const onKeyDown = (e: KeyboardEvent) => {
      // Solo el modal que está en la cima de la pila debe responder a Escape
      if (modalStack[modalStack.length - 1] !== modalId) return;

      if (e.key === 'Escape') {
        e.stopPropagation();
        e.preventDefault();
        onCloseRef.current();
        return;
      }

      // Atrapado de foco con Tab
      if (e.key === 'Tab' && modalRef.current) {
        const focusables = Array.from(
          modalRef.current.querySelectorAll<HTMLElement>(
            'button:not([disabled]), [href], input:not([disabled]), select:not([disabled]), textarea:not([disabled]), [tabindex]:not([tabindex="-1"])'
          )
        ).filter((el) => el.offsetParent !== null);

        if (focusables.length === 0) return;
        const first = focusables[0];
        const last = focusables[focusables.length - 1];

        if (e.shiftKey) {
          if (document.activeElement === first || !modalRef.current.contains(document.activeElement)) {
            e.preventDefault();
            last.focus();
          }
        } else {
          if (document.activeElement === last || !modalRef.current.contains(document.activeElement)) {
            e.preventDefault();
            first.focus();
          }
        }
      }
    };

    window.addEventListener('keydown', onKeyDown);

    return () => {
      clearTimeout(timer);
      window.removeEventListener('keydown', onKeyDown);
      const idx = modalStack.indexOf(modalId);
      if (idx !== -1) modalStack.splice(idx, 1);
      if (prevFocusRef.current && typeof prevFocusRef.current.focus === 'function') {
        try { prevFocusRef.current.focus(); } catch { /* noop */ }
      }
    };
  }, [modalId]);

  const stackIndex = modalStack.indexOf(modalId);
  const zIndex = 1300 + (stackIndex >= 0 ? stackIndex : 0) * 10;

  // Se dibuja en <body>: así un formulario dentro del modal (p. ej. crear cliente desde una factura) no queda anidado en el formulario de la página.
  // Los eventos de React siguen subiendo por el árbol, por eso el envío (submit) se detiene aquí y no dispara el guardado de la página de atrás.
  return createPortal(
    <div
      className="overlay"
      style={{ zIndex }}
      onSubmit={(e) => e.stopPropagation()}
      onMouseDown={(e) => {
        if (modalStack[modalStack.length - 1] === modalId && e.target === e.currentTarget) {
          onCloseRef.current();
        }
      }}
    >
      <div
        ref={modalRef}
        tabIndex={-1}
        className={`modal ${size || ''}`}
        role="dialog"
        aria-modal="true"
        aria-label={typeof title === 'string' ? title : undefined}
      >
        <div className="modal-head">
          <h2>{title}</h2>
          <button className="btn ghost icon sm" onClick={onClose} aria-label="Cerrar"><X size={18} /></button>
        </div>
        <div className="modal-body">{children}</div>
        {footer && <div className="modal-foot">{footer}</div>}
      </div>
    </div>,
    document.body,
  );
}

// ---------- Drawer Lateral Deslizable (Slide-over Panel) ----------
export function Drawer({
  title,
  onClose,
  children,
  footer,
  width = 480,
  isOpen = true,
}: {
  title: ReactNode;
  onClose: () => void;
  children: ReactNode;
  footer?: ReactNode;
  width?: number | string;
  isOpen?: boolean;
}) {
  const drawerId = useRef(`d-${Math.random().toString(36).slice(2)}`).current;
  const drawerRef = useRef<HTMLDivElement>(null);
  const onCloseRef = useRef(onClose);
  onCloseRef.current = onClose;

  useEffect(() => {
    if (!isOpen) return;
    modalStack.push(drawerId);

    const onKeyDown = (e: KeyboardEvent) => {
      if (modalStack[modalStack.length - 1] !== drawerId) return;
      if (e.key === 'Escape') {
        e.stopPropagation();
        e.preventDefault();
        onCloseRef.current();
      }
    };
    window.addEventListener('keydown', onKeyDown);

    return () => {
      window.removeEventListener('keydown', onKeyDown);
      const idx = modalStack.indexOf(drawerId);
      if (idx !== -1) modalStack.splice(idx, 1);
    };
  }, [isOpen, drawerId]);

  if (!isOpen) return null;

  return createPortal(
    <div
      className="drawer-backdrop"
      role="presentation"
      onClick={(e) => {
        if (e.target === e.currentTarget) onCloseRef.current();
      }}
    >
      <aside
        ref={drawerRef}
        className="drawer-panel"
        style={{ width: typeof width === 'number' ? `${width}px` : width }}
        role="dialog"
        aria-modal="true"
        aria-label={typeof title === 'string' ? title : 'Panel lateral'}
      >
        <header className="drawer-head">
          <div className="drawer-title">{title}</div>
          <button
            type="button"
            className="btn ghost icon sm"
            onClick={onClose}
            aria-label="Cerrar panel"
          >
            <X size={18} />
          </button>
        </header>
        <div className="drawer-body">{children}</div>
        {footer && <footer className="drawer-foot">{footer}</footer>}
      </aside>
    </div>,
    document.body
  );
}

export function Field({ label, hint, children, className }: { label: string; hint?: string; children: ReactNode; className?: string }) {
  return (
    <label className={`field ${className || ''}`}>
      <span>{label}</span>
      {children}
      {hint && <span className="hint">{hint}</span>}
    </label>
  );
}

export function SearchInput({ value, onChange, placeholder = 'Buscar…', 'aria-label': ariaLabel }: { value: string; onChange: (v: string) => void; placeholder?: string; 'aria-label'?: string }) {
  return (
    <div className="search" style={{ minWidth: 240 }}>
      <Search size={16} />
      <input className="input" value={value} onChange={(e) => onChange(e.target.value)} placeholder={placeholder} aria-label={ariaLabel || placeholder} />
    </div>
  );
}

/** Control unificado de rango de fechas (Desde / Hasta) con etiquetas asociadas, restricciones min/max y botón de limpieza opcional. */
export function DateRangePicker({
  from,
  to,
  onFromChange,
  onToChange,
  onClear,
  single = false,
  singleLabel = 'Corte',
  fromAriaLabel = 'Desde',
  toAriaLabel,
  fromId,
  toId,
  className = '',
}: {
  from?: string;
  to: string;
  onFromChange?: (v: string) => void;
  onToChange: (v: string) => void;
  onClear?: () => void;
  single?: boolean;
  singleLabel?: string;
  fromAriaLabel?: string;
  toAriaLabel?: string;
  fromId?: string;
  toId?: string;
  className?: string;
}) {
  const hasValue = Boolean((!single && from) || to);
  return (
    <div
      className={`doc-date-range-group no-print ${hasValue ? 'has-value' : ''} ${className}`.trim()}
      role="group"
      aria-label={single ? 'Selector de fecha de corte' : 'Rango de fechas Desde y Hasta'}
    >
      <span className="doc-date-range-icon" aria-hidden="true">
        <Calendar size={14} />
      </span>
      {!single && (
        <>
          <label className="doc-date-segment" htmlFor={fromId}>
            <span className="doc-date-range-label">Desde</span>
            <input
              id={fromId}
              className="doc-date-filter"
              type="date"
              value={from || ''}
              max={to || undefined}
              onChange={(e) => onFromChange?.(e.target.value)}
              aria-label={fromAriaLabel}
            />
          </label>
          <span className="doc-date-range-sep" aria-hidden="true">→</span>
        </>
      )}
      <label className="doc-date-segment" htmlFor={toId}>
        <span className="doc-date-range-label">{single ? singleLabel : 'Hasta'}</span>
        <input
          id={toId}
          className="doc-date-filter"
          type="date"
          value={to || ''}
          min={!single && from ? from : undefined}
          onChange={(e) => onToChange(e.target.value)}
          aria-label={toAriaLabel || (single ? 'Fecha de corte' : 'Hasta')}
        />
      </label>
      {onClear && hasValue && (
        <button
          type="button"
          className="doc-date-clear"
          onClick={onClear}
          title="Limpiar rango de fechas"
          aria-label="Limpiar fechas"
        >
          <X size={13} />
        </button>
      )}
    </div>
  );
}

/** Valor con debounce para búsquedas. */
export function useDebounced<T>(value: T, ms = 300) {
  const [v, setV] = useState(value);
  useEffect(() => {
    const t = setTimeout(() => setV(value), ms);
    return () => clearTimeout(t);
  }, [value, ms]);
  return v;
}

export function useConfirm() {
  const [state, setState] = useState<{ text: string; resolve: (v: boolean) => void; danger?: boolean } | null>(null);
  const confirm = (text: string, danger = true) => new Promise<boolean>((resolve) => setState({ text, resolve, danger }));
  const close = (v: boolean) => { state?.resolve(v); setState(null); };
  const dialog = state ? (
    <Modal title="Confirmar" onClose={() => close(false)}
      footer={<>
        <button className="btn" onClick={() => close(false)}>Cancelar</button>
        <button autoFocus className={`btn ${state.danger ? 'danger' : 'primary'}`} onClick={() => close(true)}>Confirmar</button>
      </>}>
      <p style={{ margin: 0 }}>{state.text}</p>
    </Modal>
  ) : null;
  return { confirm, dialog };
}

/** Selector con búsqueda (clientes, ítems…). */
export function Combo<T extends { id: number }>({
  items, value, onChange, label, meta, placeholder, ariaLabel, ariaDescribedBy, invalid, onCreate, onCreateDetail, createLabel, className, search,
}: {
  items: T[]; value: number | null | undefined; onChange: (item: T | null) => void; label: (i: T) => string;
  meta?: (i: T) => string; placeholder?: string; ariaLabel?: string; ariaDescribedBy?: string; invalid?: boolean;
  onCreate?: (text: string) => void;
  onCreateDetail?: (text: string) => void;
  createLabel?: string;
  className?: string;
  search?: (query: string) => Promise<T[]>;
}) {
  const selected = items.find((i) => i.id === value) || null;
  const [text, setText] = useState('');
  const [remoteItems, setRemoteItems] = useState<T[]>([]);
  const [open, setOpen] = useState(false);
  const [hl, setHl] = useState(0);
  const ref = useRef<HTMLDivElement>(null);
  const listRef = useRef<HTMLDivElement>(null);
  const [place, setPlace] = useState<{ top: number; left: number; width: number; maxHeight: number } | null>(null);
  useEffect(() => {
    const out = (e: MouseEvent) => {
      const target = e.target as Node;
      if (!ref.current?.contains(target) && !listRef.current?.contains(target)) setOpen(false);
    };
    document.addEventListener('mousedown', out);
    return () => document.removeEventListener('mousedown', out);
  }, []);
  // La lista se dibuja en el <body>, fija junto al campo: así no la recorta ni la tapa la tabla de líneas, un modal o una sección con scroll.
  // Se abre hacia arriba si abajo no cabe.
  useLayoutEffect(() => {
    if (!open) { setPlace(null); return; }
    const position = () => {
      const input = ref.current?.getBoundingClientRect();
      if (!input) return;
      const listHeight = Math.min(listRef.current?.scrollHeight || 290, 320);
      const spaceBelow = window.innerHeight - input.bottom - 8;
      const openUp = spaceBelow < Math.min(listHeight, 200) && input.top > spaceBelow;
      const maxHeight = Math.max(140, Math.min(320, openUp ? input.top - 12 : spaceBelow));
      const width = Math.min(Math.max(270, input.width), window.innerWidth - 16);
      setPlace({
        top: openUp ? Math.max(8, input.top - Math.min(listHeight, maxHeight) - 4) : input.bottom + 4,
        left: Math.max(8, Math.min(input.left, window.innerWidth - width - 8)),
        width, maxHeight,
      });
    };
    position();
    window.addEventListener('resize', position);
    window.addEventListener('scroll', position, true);
    return () => { window.removeEventListener('resize', position); window.removeEventListener('scroll', position, true); };
  }, [open, text, items.length]);
  const q = text.toLowerCase();
  useEffect(() => {
    if (!search || !open) return;
    let active = true;
    const timer = window.setTimeout(() => search(text.trim()).then((rows) => { if (active) setRemoteItems(rows.slice(0, 20)); }).catch(() => { if (active) setRemoteItems([]); }), 200);
    return () => { active = false; window.clearTimeout(timer); };
  }, [search, text, open]);
  const source = search ? [...remoteItems, ...items.filter((item) => item.id === value)] : items;
  const filtered = search ? source.filter((item, index) => source.findIndex((other) => other.id === item.id) === index) : source.filter((i) => !q || label(i).toLowerCase().includes(q) || (meta?.(i) || '').toLowerCase().includes(q)).slice(0, 50);
  const pick = (i: T | null) => { onChange(i); setText(''); setOpen(false); };
  return (
    <div className={`combo ${className || ''}`} ref={ref}>
      <input
        className="input"
        placeholder={placeholder || 'Buscar…'}
        aria-label={ariaLabel || placeholder || 'Buscar'}
        aria-describedby={ariaDescribedBy}
        aria-invalid={invalid}
        value={open ? text : selected ? label(selected) : ''}
        onFocus={() => { setOpen(true); setText(''); setHl(0); }}
        onChange={(e) => { setText(e.target.value); setOpen(true); setHl(0); }}
        onKeyDown={(e) => {
          if (e.key === 'ArrowDown') { e.preventDefault(); setHl((h) => Math.min(h + 1, filtered.length - 1)); }
          if (e.key === 'ArrowUp') { e.preventDefault(); setHl((h) => Math.max(h - 1, 0)); }
          if (e.key === 'Enter' && open) {
            if (filtered[hl]) {
              e.preventDefault();
              pick(filtered[hl]);
            } else if (onCreate && text.trim()) {
              e.preventDefault();
              setOpen(false);
              onCreate(text.trim());
            }
          }
        }}
      />
      {open && createPortal(
        <div ref={listRef} className="combo-list"
          style={{ position: 'fixed', right: 'auto', zIndex: 3000, top: place?.top ?? -9999, left: place?.left ?? -9999, width: place?.width ?? 270, maxHeight: place?.maxHeight ?? 290 }}>
          {filtered.map((i, idx) => (
            <button type="button" key={i.id} className={idx === hl ? 'hl' : ''} onMouseDown={(e) => { e.preventDefault(); pick(i); }}>
              <div>{label(i)}</div>
              {meta && meta(i) && <div className="meta">{meta(i)}</div>}
            </button>
          ))}
          {!filtered.length && <div className="muted small" style={{ padding: '10px 14px' }}>Sin resultados {text.trim() ? `para "${text.trim()}"` : ''}</div>}
          {onCreate && (
            <div className="combo-actions">
              <button
                type="button"
                className="combo-create-btn"
                onMouseDown={(e) => {
                  e.preventDefault();
                  setOpen(false);
                  onCreate(text.trim());
                }}
              >
                <Plus size={14} />
                <span>{createLabel ? createLabel : text.trim() ? <>Crear "<b>{text.trim()}</b>"</> : 'Crear nuevo…'}</span>
              </button>
              {onCreateDetail && (
                <button
                  type="button"
                  className="combo-create-detail-btn"
                  onMouseDown={(e) => {
                    e.preventDefault();
                    setOpen(false);
                    onCreateDetail(text.trim());
                  }}
                >
                  <Plus size={12} />
                  <span>{text.trim() ? <>Crear y editar "<b>{text.trim()}</b>"…</> : 'Crear y editar detalles…'}</span>
                </button>
              )}
            </div>
          )}
        </div>,
        document.body,
      )}
    </div>
  );
}
