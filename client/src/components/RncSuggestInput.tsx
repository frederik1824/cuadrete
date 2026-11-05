import { forwardRef, useEffect, useId, useLayoutEffect, useRef, useState, type InputHTMLAttributes } from 'react';
import { createPortal } from 'react-dom';
import { api } from '../lib/api';
import { formatFiscalIdentification } from '../lib/fiscal-buyer';

type Suggestion = { rnc: string; name: string; status: string; registered: boolean };
type Props = Omit<InputHTMLAttributes<HTMLInputElement>, 'value' | 'onPick'> & {
  value: string;
  idType: string;
  onPick: (item: { rnc: string; name: string }) => void;
};

export const RncSuggestInput = forwardRef<HTMLInputElement, Props>(function RncSuggestInput(
  { value, idType, onPick, onChange, onFocus, onBlur, onKeyDown, ...props }, forwardedRef,
) {
  const input = useRef<HTMLInputElement | null>(null);
  const list = useRef<HTMLDivElement>(null);
  const request = useRef(0);
  const id = useId();
  const [items, setItems] = useState<Suggestion[]>([]);
  const [enabled, setEnabled] = useState(false);
  const [hl, setHl] = useState(0);
  const [resultPrefix, setResultPrefix] = useState('');
  const [place, setPlace] = useState<{ top: number; left: number; width: number; maxHeight: number } | null>(null);
  const prefix = value.replace(/\D/g, '');
  const eligible = idType === 'RNC' && /^\d{3,8}$/.test(prefix);
  const open = enabled && eligible && resultPrefix === prefix && items.length > 0;
  const close = () => { ++request.current; setEnabled(false); setItems([]); };
  useEffect(() => {
    const current = ++request.current;
    setItems([]); setHl(0);
    if (!enabled || !eligible) return;
    const timer = window.setTimeout(() => {
      api.get<{ items: Suggestion[] }>(`/dgii/rnc-suggest?q=${prefix}`).then((result) => {
        if (current !== request.current) return;
        setItems(result.items.slice(0, 8)); setResultPrefix(prefix);
      }).catch(() => { if (current === request.current) setItems([]); });
    }, 250);
    return () => { window.clearTimeout(timer); ++request.current; };
  }, [prefix, idType, eligible, enabled]);
  useEffect(() => {
    const outside = (event: MouseEvent) => {
      if (!input.current?.contains(event.target as Node) && !list.current?.contains(event.target as Node)) close();
    };
    document.addEventListener('mousedown', outside);
    return () => document.removeEventListener('mousedown', outside);
  }, []);
  useLayoutEffect(() => {
    if (!open) { setPlace(null); return; }
    const position = () => {
      const rect = input.current?.getBoundingClientRect();
      if (!rect) return;
      const height = Math.min(list.current?.scrollHeight || 290, 320);
      const below = window.innerHeight - rect.bottom - 8;
      const up = below < Math.min(height, 200) && rect.top > below;
      const maxHeight = Math.max(0, Math.min(320, up ? rect.top - 12 : below));
      const width = Math.min(Math.max(270, rect.width), window.innerWidth - 16);
      setPlace({ top: up ? Math.max(8, rect.top - Math.min(height, maxHeight) - 4) : rect.bottom + 4,
        left: Math.max(8, Math.min(rect.left, window.innerWidth - width - 8)), width, maxHeight });
    };
    position();
    window.addEventListener('resize', position);
    window.addEventListener('scroll', position, true);
    return () => { window.removeEventListener('resize', position); window.removeEventListener('scroll', position, true); };
  }, [open, items]);
  useEffect(() => {
    if (open) list.current?.children[hl]?.scrollIntoView({ block: 'nearest' });
  }, [hl, open]);
  const pick = (item: Suggestion) => { close(); onPick({ rnc: item.rnc, name: item.name }); };
  return <>
    <input {...props} value={value} ref={(node) => {
      input.current = node;
      if (typeof forwardedRef === 'function') forwardedRef(node);
      else if (forwardedRef) forwardedRef.current = node;
    }} role="combobox" aria-autocomplete="list" aria-expanded={open} aria-controls={id}
      aria-activedescendant={open ? `${id}-${hl}` : undefined}
      onFocus={(e) => { setEnabled(true); onFocus?.(e); }}
      onBlur={(e) => { close(); onBlur?.(e); }}
      onChange={(e) => { ++request.current; setItems([]); setEnabled(true); onChange?.(e); }}
      onKeyDown={(e) => {
        if (open && (e.key === 'ArrowDown' || e.key === 'ArrowUp')) {
          e.preventDefault();
          setHl((current) => Math.max(0, Math.min(items.length - 1, current + (e.key === 'ArrowDown' ? 1 : -1))));
        } else if (open && e.key === 'Enter') {
          e.preventDefault(); e.stopPropagation(); pick(items[hl]);
        } else if (e.key === 'Escape' && enabled) {
          e.preventDefault(); e.stopPropagation(); close();
        }
        onKeyDown?.(e);
      }} />
    {open && createPortal(
      <div ref={list} id={id} role="listbox" aria-label="Coincidencias del padrón DGII" className="combo-list"
        style={{ position: 'fixed', right: 'auto', zIndex: 3000, top: place?.top ?? -9999,
          left: place?.left ?? -9999, width: place?.width ?? 270, minWidth: 0, maxHeight: place?.maxHeight ?? 290 }}>
        {items.map((item, index) => <button key={item.rnc} id={`${id}-${index}`} type="button" role="option"
          tabIndex={-1} aria-selected={index === hl} className={index === hl ? 'hl' : ''}
          onMouseDown={(e) => e.preventDefault()} onClick={() => pick(item)}>
          <div>{formatFiscalIdentification(item.rnc)} · {item.name}</div>
          <div className="meta"><span className={item.status !== 'ACTIVO' ? 'badge warning' : undefined}>{item.status}</span>
            {item.registered && <> · Ya registrado</>}</div>
        </button>)}
      </div>, document.body)}
  </>;
});
