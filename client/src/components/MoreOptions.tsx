import { useEffect, useRef, useState } from 'react';
import { ChevronDown } from 'lucide-react';

export default function MoreOptions({ children, defaultOpen = false }: { children: React.ReactNode; defaultOpen?: boolean }) {
  const [open, setOpen] = useState(defaultOpen);
  const manuallyChanged = useRef(false);
  useEffect(() => {
    if (defaultOpen && !manuallyChanged.current) setOpen(true);
  }, [defaultOpen]);
  return <section className={`moreopt ${open ? 'is-open' : ''}`}>
    <button type="button" className="moreopt-toggle" aria-expanded={open} onClick={() => { manuallyChanged.current = true; setOpen((value) => !value); }}>
      <span>Más opciones</span><ChevronDown size={17} aria-hidden="true" />
    </button>
    <div className="moreopt-content" hidden={!open}>{children}</div>
  </section>;
}
