import { useId } from 'react';

/** Marca del producto: CUÁDRATE, un producto de DevsDesign. Las variantes estáticas están en /brand/cuadrate/. */
export const PRODUCT_NAME = 'CUÁDRATE';
export const PRODUCT_TAGLINE = 'Tu negocio al día.';
export const DEVELOPER_NAME = 'DevsDesign';

/** Isotipo: cuadrado redondeado turquesa con marca de verificación. `tone` define el color de la marca. */
export function CuadrateMark({
  size = 32,
  tone = 'light',
  className,
  title,
  animate,
}: {
  size?: number;
  tone?: 'light' | 'dark' | 'mono';
  className?: string;
  title?: string;
  animate?: boolean | 'draw' | 'loop';
}) {
  const id = useId();
  const outline = tone === 'mono' ? 'currentColor' : '#36d5be';
  const check = tone === 'dark' ? '#ffffff' : tone === 'mono' ? 'currentColor' : 'var(--cq-check, #132c35)';
  const animClass = animate === 'loop' ? 'cq-mark-loading' : animate ? 'cq-mark-animate' : '';
  const combinedClass = [animClass, className].filter(Boolean).join(' ');
  return (
    <svg className={combinedClass || undefined} width={size} height={size} viewBox="0 0 64 64" role={title ? 'img' : undefined} aria-hidden={title ? undefined : true} aria-labelledby={title ? id : undefined} focusable="false">
      {title && <title id={id}>{title}</title>}
      <rect className="cq-mark-box" x="3.2" y="3.2" width="57.6" height="57.6" rx="13" fill="none" stroke={outline} strokeWidth="6.4" />
      <path className="cq-mark-check" d="M20.5 33.5 L29 42 L45 23.5" fill="none" style={{ stroke: check }} strokeWidth="6" strokeLinecap="round" strokeLinejoin="round" />
    </svg>
  );
}

/** Componente de carga oficial de CUÁDRATE basado en la animación de formación del logotipo. */
export function CuadrateLoader({
  size = 48,
  tone = 'light',
  text,
  className = '',
}: {
  size?: number;
  tone?: 'light' | 'dark' | 'mono';
  text?: string;
  className?: string;
}) {
  return (
    <div className={`cq-loader-wrap ${className}`.trim()} role="status" aria-label={text || 'Cargando...'}>
      <CuadrateMark size={size} tone={tone} animate="loop" />
      {text && <span className="cq-loader-text">{text}</span>}
    </div>
  );
}

/** Logotipo con texto real (usa la tipografía de la interfaz). `tone="dark"` es para fondos oscuros. */
export function CuadrateLogo({ tone = 'light', size = 'md', tagline = false, stacked = false, animate = false, className = '' }: {
  tone?: 'light' | 'dark'; size?: 'sm' | 'md' | 'lg'; tagline?: boolean; stacked?: boolean; animate?: boolean; className?: string;
}) {
  const mark = { sm: 26, md: 34, lg: 52 }[size];
  return (
    <span className={`cq-logo cq-${tone} cq-${size} ${stacked ? 'cq-stacked' : ''} ${animate ? 'cq-animate' : ''} ${className}`} role="img" aria-label={`${PRODUCT_NAME}${tagline ? ` — ${PRODUCT_TAGLINE}` : ''}`}>
      <CuadrateMark size={mark} tone={tone === 'dark' ? 'dark' : 'light'} />
      <span className="cq-text" aria-hidden="true">
        <span className="cq-name">{PRODUCT_NAME}</span>
        {tagline && <span className="cq-tagline">{PRODUCT_TAGLINE}</span>}
      </span>
    </span>
  );
}

/** Crédito corporativo discreto. */
export function DevelopedBy({ className = '' }: { className?: string }) {
  return <span className={className}>Desarrollado por {DEVELOPER_NAME}</span>;
}
