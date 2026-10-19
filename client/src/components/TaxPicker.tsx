import { useEffect, useLayoutEffect, useRef, useState } from 'react';
import { createPortal } from 'react-dom';
import { ChevronDown } from 'lucide-react';

type Tax = { id: number; name: string; type: string; percentage: number; active: number };

const EXCLUSIVE = ['ITBIS', 'Exento', 'No facturable'];

/** Selector de uno o varios impuestos por línea (un solo ITBIS/Exento/No facturable + adicionales). */
export default function TaxPicker({ taxes, value, onChange, small }: { taxes: Tax[]; value: number[]; onChange: (ids: number[]) => void; small?: boolean }) {
  const [open, setOpen] = useState(false);
  const [place, setPlace] = useState<{ top: number; left: number; minWidth: number; maxHeight: number } | null>(null);
  const ref = useRef<HTMLDivElement>(null);
  const listRef = useRef<HTMLDivElement>(null);
  useEffect(() => {
    const f = (e: MouseEvent) => {
      const target = e.target as Node;
      if (!ref.current?.contains(target) && !listRef.current?.contains(target)) setOpen(false);
    };
    const esc = (e: KeyboardEvent) => { if (e.key === 'Escape') setOpen(false); };
    document.addEventListener('mousedown', f);
    document.addEventListener('keydown', esc);
    return () => { document.removeEventListener('mousedown', f); document.removeEventListener('keydown', esc); };
  }, []);
  // La lista se dibuja en el <body>, fija junto al botón: así no la recorta el contenedor con scroll de la tabla de líneas.
  // Se abre hacia arriba si abajo no cabe.
  useLayoutEffect(() => {
    if (!open) { setPlace(null); return; }
    const position = () => {
      const button = ref.current?.getBoundingClientRect();
      if (!button) return;
      const listHeight = Math.min(listRef.current?.scrollHeight || 260, 320);
      const spaceBelow = window.innerHeight - button.bottom - 8;
      const openUp = spaceBelow < listHeight && button.top > spaceBelow;
      const maxHeight = Math.max(140, Math.min(320, openUp ? button.top - 12 : spaceBelow));
      const width = Math.max(220, button.width, listRef.current?.offsetWidth || 0);
      setPlace({
        top: openUp ? Math.max(8, button.top - Math.min(listHeight, maxHeight) - 4) : button.bottom + 4,
        left: Math.max(8, Math.min(button.left, window.innerWidth - width - 8)),
        minWidth: width,
        maxHeight,
      });
    };
    position();
    window.addEventListener('resize', position);
    window.addEventListener('scroll', position, true);
    return () => { window.removeEventListener('resize', position); window.removeEventListener('scroll', position, true); };
  }, [open]);
  const active = taxes.filter((t) => t.active || value.includes(t.id));
  const label = value.map((id) => taxes.find((t) => t.id === id)?.name).filter(Boolean).join(' + ') || 'Ninguno';
  const toggle = (t: Tax) => {
    if (value.includes(t.id)) return onChange(value.filter((x) => x !== t.id));
    // Solo un impuesto del grupo ITBIS / Exento / No facturable por línea
    const rest = EXCLUSIVE.includes(t.type) ? value.filter((id) => !EXCLUSIVE.includes(taxes.find((x) => x.id === id)?.type || '')) : value;
    onChange([...rest, t.id]);
  };
  return (
    <div className="combo" ref={ref}>
      <button type="button" className={`input ${small ? 'sm' : ''}`} style={{ textAlign: 'left', display: 'flex', alignItems: 'center', gap: 6, cursor: 'pointer' }}
        onClick={() => setOpen(!open)} title={label}>
        <span className="ellipsis grow">{label}</span><ChevronDown size={14} />
      </button>
      {open && createPortal(
        <div ref={listRef} className="combo-list tax-picker-list" role="listbox" aria-label="Impuestos"
          style={{ position: 'fixed', right: 'auto', width: 'max-content', maxWidth: 'calc(100vw - 16px)', zIndex: 3000, top: place?.top ?? -9999, left: place?.left ?? -9999, minWidth: place?.minWidth ?? 220, maxHeight: place?.maxHeight ?? 320, overflowY: 'auto' }}>
          {active.map((t) => (
            <label key={t.id} className="check" style={{ padding: '8px 12px', fontWeight: 400, display: 'flex' }}>
              <input type="checkbox" checked={value.includes(t.id)} onChange={() => toggle(t)} />
              <span className="grow">{t.name}</span><span className="muted small">{t.type}</span>
            </label>
          ))}
          {value.length > 0 && <button type="button" onMouseDown={(e) => { e.preventDefault(); onChange([]); }} style={{ color: 'var(--muted)', borderTop: '1px solid var(--line)' }}>Quitar impuestos</button>}
        </div>,
        document.body,
      )}
    </div>
  );
}
