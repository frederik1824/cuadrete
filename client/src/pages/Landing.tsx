import { useEffect, useState } from 'react';
import { Link, useLocation } from 'react-router-dom';
import { ArrowRight, BookOpen, Check, ChevronDown, FileSpreadsheet, FileText, Menu, Package, Star, Store, X } from 'lucide-react';
import { api } from '../lib/api';
import { LegalFooter } from './Legal';
import { CuadrateLogo } from '../components/Brand';
import './landing.css';

type PublicPlan = {
  code: string;
  name: string;
  max_invoices: number | null;
  max_amount: number | null;
  price_usd: number | null;
  max_users: number | null;
  sort_order: number;
};
type PublicReview = { id: number; rating: number; body: string; display_name: string; display_role: string | null; company_label: string | null; approved_at: string };

const planSubtitles: Record<string, string> = {
  free: 'Ideal para profesionales e inicio de operaciones',
  basic: 'Para pequeñas empresas en crecimiento constante',
  pro: 'Funciones avanzadas para operaciones de alto ritmo',
  advanced: 'Capacidad extendida para múltiples sucursales y equipos',
};

const planFeaturesByCode: Record<string, string[]> = {
  free: [
    'Facturación con NCF y cotizaciones PDF',
    'Catálogo de clientes, suplidores y productos',
    'Punto de Venta (POS) y reportes en la aplicación',
  ],
  basic: [
    'Facturación NCF + asistente e-CF (beta)',
    'Inventario multialmacén y cuentas por cobrar/pagar',
    'Formatos DGII 606, 607, 608 y contabilidad integrada',
  ],
  pro: [
    'Todo el ecosistema conectado sin restricciones de módulo',
    'Listas de precios, comisiones y arqueo de caja POS',
    'Partida doble automática, estados financieros e IT-1',
  ],
  advanced: [
    'Máxima capacidad operativa y multi-usuario',
    'Control logístico multi-sucursal y auditoría completa',
    'Soporte prioritario y acompañamiento de implementación',
  ],
};

type ModuleKey = 'facturacion' | 'inventario' | 'pos' | 'contabilidad' | 'reportes';
const modules: {
  key: ModuleKey;
  name: string;
  title: string;
  text: string;
  points: string[];
  icon: typeof FileText;
  image: string;
  alt: string;
}[] = [
  {
    key: 'facturacion',
    name: 'Facturación y NCF',
    title: 'Emite facturas con NCF y e-CF en segundos',
    text: 'Crea facturas de crédito fiscal (B01/E31), consumo (B02/E32), cotizaciones, conduces y notas de crédito. Envía el PDF profesional por correo o WhatsApp con un solo clic.',
    points: [
      'Control de secuencias NCF y vencimientos',
      'Cálculo de ITBIS (18%, 16%, Exento) y descuentos',
      'Conversión de cotización a conduce o factura',
    ],
    icon: FileText,
    image: '/landing/factura.webp',
    alt: 'Factura de venta con comprobante B02, totales, cobrado y saldo pendiente',
  },
  {
    key: 'inventario',
    name: 'Inventario multialmacén',
    title: 'Existencias reales en cada sucursal y almacén',
    text: 'Catálogo con variantes, combos, costos, márgenes y alertas de reabastecimiento. Cada venta o compra actualiza tu inventario sin hojas de Excel intermedias.',
    points: [
      'Múltiples almacenes, sucursales y listas de precios',
      'Alertas de stock crítico en la campana de notificaciones',
      'Importación masiva de catálogo desde Excel',
    ],
    icon: Package,
    image: '/landing/inventario.webp',
    alt: 'Catálogo de productos con valor de inventario, costos y disponibilidad por artículo',
  },
  {
    key: 'pos',
    name: 'Punto de venta',
    title: 'Terminal de caja rápido para tu mostrador',
    text: 'Pensado para pantallas táctiles y lectores de código de barras. Controla aperturas de turno, entradas y salidas de efectivo y el cuadre de caja diario.',
    points: [
      'Cobro en efectivo, tarjeta, transferencia o pago mixto',
      'Control de turnos de cajeros y arqueo ciego',
      'Tickets térmicos de 80 mm con NCF y QR',
    ],
    icon: Store,
    image: '/landing/pos.webp',
    alt: 'Punto de venta con catálogo de productos y carrito con total a cobrar',
  },
  {
    key: 'contabilidad',
    name: 'Contabilidad',
    title: 'Contabilidad por partida doble sin digitar asientos',
    text: 'Cada factura, cobro, compra o gasto genera su asiento contable cuadrado en el catálogo de cuentas, en el momento.',
    points: [
      'Asientos automáticos por partida doble',
      'Libro diario, mayor general y balanza de comprobación',
      'Acceso para tu contador o firma sin enviar papeles',
    ],
    icon: BookOpen,
    image: '/landing/contabilidad.webp',
    alt: 'Libro diario con asientos de venta, cobro e inventario y totales de débito y crédito',
  },
  {
    key: 'reportes',
    name: 'Reportes DGII',
    title: 'Tus formatos 606, 607 y 608 cuando los necesites',
    text: 'Los formatos 606 (compras), 607 (ventas), 608 (anulados) y el borrador del IT-1 se construyen mientras trabajas. Descárgalos para tu validación.',
    points: [
      'Reportes 606, 607 y 608 desde las mismas facturas y compras',
      'Resumen de ITBIS cobrado frente a ITBIS adelantado',
      'Reportes de rentabilidad por producto, cliente y vendedor',
    ],
    icon: FileSpreadsheet,
    image: '/landing/reportes.webp',
    alt: 'Informe para el contador con ventas netas, verificación del período y descargas 606, 607 y 608',
  },
];

const flow = [
  { title: 'Facturas o cobras en el POS', text: 'Se emite el comprobante con su NCF y se calcula el ITBIS.' },
  { title: 'El inventario se ajusta', text: 'El artículo baja del almacén correspondiente.' },
  { title: 'El cobro entra a caja o banco', text: 'Registras el pago y el saldo del cliente se actualiza.' },
  { title: 'La contabilidad se asienta', text: 'Se genera el asiento por partida doble.' },
  { title: 'Los reportes se arman', text: 'La línea queda en el formato 607 del período.' },
];

const faqs = [
  {
    q: '¿Necesito tarjeta de crédito para crear mi cuenta gratis?',
    a: 'No. El plan Gratis se activa al instante solo con tu correo y los datos básicos de tu negocio. No solicitamos tarjeta ni aplicamos cargos automáticos.',
  },
  {
    q: '¿Cómo funciona la facturación electrónica (e-CF) ante la DGII?',
    a: 'CUÁDRATE incluye tanto el manejo completo de comprobantes tradicionales (B01, B02, B11, B13, B14, B15) como nuestro asistente de habilitación de facturación electrónica e-CF (beta) para acompañarte en el proceso de certificación y emisión de E31, E32, E33 y E34.',
  },
  {
    q: '¿Realmente se conectan el POS, el inventario y la contabilidad sin hacer nada extra?',
    a: 'Sí. Toda tu empresa opera sobre una única base de datos en vivo. Cuando facturas en oficina o cobras en el POS, el sistema rebaja el artículo del almacén correspondiente, registra el ingreso en caja/banco, crea el asiento de partida doble y agrega la línea al reporte 607.',
  },
  {
    q: '¿Qué cuenta dentro del límite de mi plan?',
    a: 'El plan Gratis incluye hasta 100 facturas y RD$500,000 de monto facturado acumulados con acceso a los módulos del sistema. El plan se ajusta según el límite acumulado que alcances primero (cantidad de facturas o monto facturado).',
  },
  {
    q: '¿Puedo importar mis productos y clientes desde Excel o desde otro sistema?',
    a: 'Por supuesto. Desde el Centro de Importación puedes subir tus listados de clientes, suplidores y catálogo de productos en formato compatible en cuestión de minutos.',
  },
  {
    q: '¿Mi contador puede entrar a revisar los reportes 606, 607 y la contabilidad?',
    a: 'Sí. Puedes darle acceso según los usuarios de tu plan para que consulte el Libro Diario, Mayor General, Balanza de Comprobación y descargue los formatos 606, 607 y 608 sin que tengas que enviarle carpetas de facturas físicas.',
  },
];

const forOwner = [
  'Factura con NCF y cobra en mostrador o a crédito',
  'Ve qué hay en cada almacén antes de prometer una entrega',
  'Sabe quién le debe y desde cuándo',
];
const forAccountant = [
  'Entra al libro diario, el mayor y la balanza sin pedir carpetas',
  'Descarga los formatos 606, 607 y 608 del período',
  'Revisa el ITBIS cobrado y el adelantado en un solo informe',
];
const sectors = ['Ferreterías', 'Comercios', 'Distribuidoras', 'Minimarkets', 'Restaurantes', 'Farmacias', 'Servicios profesionales', 'Firmas contables'];

const money = new Intl.NumberFormat('es-DO', { maximumFractionDigits: 0 });
const usd = new Intl.NumberFormat('en-US', { style: 'currency', currency: 'USD', maximumFractionDigits: 2 });
const cap = (value: number | null, format: (amount: number) => string, empty: string) => (value == null ? empty : format(value));
const SALES_MAIL = 'mailto:legal@devsdesign.org?subject=Plan%20personalizado%20CUÁDRATE';

export default function Landing() {
  const location = useLocation();
  const [plans, setPlans] = useState<PublicPlan[]>([]);
  const [plansError, setPlansError] = useState(false);
  const [active, setActive] = useState<ModuleKey>('facturacion');
  const [menuOpen, setMenuOpen] = useState(false);
  const [reviews, setReviews] = useState<PublicReview[]>([]);

  useEffect(() => {
    if (location.pathname === '/precios') document.getElementById('precios')?.scrollIntoView({ behavior: 'smooth' });
  }, [location.pathname]);

  useEffect(() => {
    api.get<PublicPlan[]>('/public/plans')
      .then((data) => setPlans(Array.isArray(data) ? data : []))
      .catch(() => setPlansError(true));
    api.get<PublicReview[]>('/public/reviews').then(setReviews).catch(() => setReviews([]));
  }, []);

  const current = modules.find((m) => m.key === active) || modules[0];
  const moveTab = (e: React.KeyboardEvent, idx: number) => {
    const step = e.key === 'ArrowRight' || e.key === 'ArrowDown' ? 1 : e.key === 'ArrowLeft' || e.key === 'ArrowUp' ? -1 : 0;
    if (!step) return;
    e.preventDefault();
    const next = modules[(idx + step + modules.length) % modules.length];
    setActive(next.key);
    document.getElementById(`tab-${next.key}`)?.focus();
  };
  const closeMenu = () => setMenuOpen(false);

  return (
    <main className="landing">
      <header className="lp-nav">
        <div className="lp-wrap lp-nav-inner">
          <Link to="/" className="lp-logo" aria-label="CUÁDRATE, inicio" onClick={closeMenu}>
            <CuadrateLogo size="sm" />
          </Link>
          <nav className={`lp-links ${menuOpen ? 'open' : ''}`} aria-label="Secciones">
            <a href="#producto" onClick={closeMenu}>Producto</a>
            <a href="#conectado" onClick={closeMenu}>Cómo se conecta</a>
            <a href="#para-quien" onClick={closeMenu}>Para quién</a>
            <a href="#precios" onClick={closeMenu}>Planes</a>
            <a href="#preguntas" onClick={closeMenu}>Preguntas</a>
            <Link className="lp-btn lp-btn-quiet lp-only-mobile" to="/login" onClick={closeMenu}>Iniciar sesión</Link>
          </nav>
          <div className="lp-nav-actions">
            <Link className="lp-btn lp-btn-quiet lp-hide-mobile" to="/login">Iniciar sesión</Link>
            <Link className="lp-btn lp-btn-solid" to="/registro">Crear cuenta gratis</Link>
            <button type="button" className="lp-menu-btn" aria-expanded={menuOpen} aria-label={menuOpen ? 'Cerrar menú' : 'Abrir menú'} onClick={() => setMenuOpen((v) => !v)}>
              {menuOpen ? <X size={20} /> : <Menu size={20} />}
            </button>
          </div>
        </div>
      </header>

      <section className="lp-hero" id="inicio" aria-labelledby="hero-title">
        <div className="lp-wrap">
          <h1 id="hero-title">Factura, cobra y cuadra tu negocio en un solo sistema.</h1>
          <p className="lp-lead">
            Facturación con NCF, inventario multialmacén, punto de venta y contabilidad conectados. Hecho para pymes dominicanas y los contadores que las acompañan.
          </p>
          <div className="lp-actions">
            <Link className="lp-btn lp-btn-solid lp-btn-lg" to="/registro">
              Crear cuenta gratis <ArrowRight size={17} />
            </Link>
            <a className="lp-btn lp-btn-outline lp-btn-lg" href="#producto">Ver el sistema</a>
          </div>
          <p className="lp-fine">Sin tarjeta de crédito · Configuración en minutos · Asistente e-CF (beta)</p>
        </div>
        <div className="lp-wrap lp-hero-stage">
          <figure className="lp-window">
            <div className="lp-window-bar" aria-hidden="true"><span /><span /><span /></div>
            <img src="/landing/dashboard.webp" width="1440" height="900" alt="Tablero de CUÁDRATE con facturación del mes, cartera por cobrar y disponibilidad en bancos" fetchPriority="high" />
          </figure>
          <p className="lp-caption">Captura real del sistema con datos de demostración.</p>
        </div>
      </section>

      <section className="lp-strip" aria-label="Formatos fiscales que maneja">
        <div className="lp-wrap">
          <p>Para el trabajo fiscal dominicano:</p>
          <ul>
            <li>NCF B01 · B02 · B11 · B14 · B15</li>
            <li>ITBIS 18% · 16% · Exento</li>
            <li>Formatos 606 · 607 · 608</li>
            <li>Borrador de IT-1</li>
          </ul>
        </div>
      </section>

      <section className="lp-section" id="producto" aria-labelledby="product-title">
        <div className="lp-wrap">
          <h2 id="product-title" className="lp-h2">Un sistema, cinco áreas que trabajan juntas</h2>
          <div className="lp-product">
            <div className="lp-tabs" role="tablist" aria-label="Módulos del sistema" aria-orientation="vertical">
              {modules.map((m, idx) => (
                <button
                  key={m.key}
                  id={`tab-${m.key}`}
                  type="button"
                  role="tab"
                  aria-selected={active === m.key}
                  aria-controls={`panel-${m.key}`}
                  tabIndex={active === m.key ? 0 : -1}
                  className={active === m.key ? 'on' : ''}
                  onClick={() => setActive(m.key)}
                  onKeyDown={(e) => moveTab(e, idx)}
                >
                  <m.icon size={18} aria-hidden="true" />
                  <span>{m.name}</span>
                </button>
              ))}
            </div>
            <div className="lp-panel" role="tabpanel" id={`panel-${current.key}`} aria-labelledby={`tab-${current.key}`} key={current.key}>
              <div className="lp-panel-copy">
                <h3>{current.title}</h3>
                <p>{current.text}</p>
                <ul>
                  {current.points.map((point) => (
                    <li key={point}><Check size={16} aria-hidden="true" /><span>{point}</span></li>
                  ))}
                </ul>
              </div>
              <figure className="lp-window lp-window-sm">
                <div className="lp-window-bar" aria-hidden="true"><span /><span /><span /></div>
                <img src={current.image} width="1440" height={current.key === 'inventario' ? 746 : 900} alt={current.alt} loading="lazy" />
              </figure>
            </div>
          </div>
        </div>
      </section>

      <section className="lp-section lp-tint" id="conectado" aria-labelledby="flow-title">
        <div className="lp-wrap">
          <h2 id="flow-title" className="lp-h2">Una venta, y el resto se mueve solo</h2>
          <p className="lp-sub">Toda tu empresa opera sobre una única base de datos. Esto es lo que pasa cuando facturas o cobras.</p>
          <ol className="lp-flow">
            {flow.map((step, idx) => (
              <li key={step.title}>
                <span className="lp-flow-n" aria-hidden="true">{idx + 1}</span>
                <h3>{step.title}</h3>
                <p>{step.text}</p>
              </li>
            ))}
          </ol>
        </div>
      </section>

      <section className="lp-section" id="para-quien" aria-labelledby="who-title">
        <div className="lp-wrap">
          <h2 id="who-title" className="lp-h2">Para quien dirige el negocio y para quien lleva los números</h2>
          <div className="lp-who">
            <div>
              <h3>Si diriges la empresa</h3>
              <ul>{forOwner.map((t) => <li key={t}><Check size={16} aria-hidden="true" /><span>{t}</span></li>)}</ul>
            </div>
            <div>
              <h3>Si eres contador</h3>
              <ul>{forAccountant.map((t) => <li key={t}><Check size={16} aria-hidden="true" /><span>{t}</span></li>)}</ul>
            </div>
          </div>
          <p className="lp-sectors">{sectors.join(' · ')}</p>
        </div>
      </section>

      {reviews.length > 0 && (
        <section className="lp-section lp-tint" id="casos" aria-labelledby="reviews-title">
          <div className="lp-wrap">
            <h2 id="reviews-title" className="lp-h2">Lo que dicen quienes ya usan CUÁDRATE</h2>
            <div className="lp-reviews">
              {reviews.slice(0, 3).map((r) => (
                <figure key={r.id}>
                  <div className="lp-stars" role="img" aria-label={`${r.rating} de 5 estrellas`}>
                    {Array.from({ length: 5 }, (_, i) => <Star key={i} size={15} className={i < r.rating ? 'on' : ''} aria-hidden="true" />)}
                  </div>
                  <blockquote>{r.body}</blockquote>
                  <figcaption>
                    <strong>{r.display_name}</strong>
                    <span>{[r.display_role, r.company_label].filter(Boolean).join(' · ')}</span>
                  </figcaption>
                </figure>
              ))}
            </div>
          </div>
        </section>
      )}

      <section className="lp-section" id="precios" aria-labelledby="pricing-title">
        <div className="lp-wrap">
          <h2 id="pricing-title" className="lp-h2">Planes claros que escalan con tus ventas</h2>
          <p className="lp-sub">Empieza con el plan Gratis (hasta 100 facturas o RD$500,000 acumulados) con todos los módulos conectados.</p>

          {plansError && <p className="lp-status" role="status">No pudimos cargar los planes en este momento. Intenta de nuevo más tarde.</p>}
          {!plans.length && !plansError && <p className="lp-status" role="status">Cargando planes disponibles…</p>}

          {plans.length > 0 && (
            <div className="lp-plans">
              {plans.filter((plan) => plan.code !== 'custom').map((plan) => {
                const featured = plan.code === 'pro';
                const features = planFeaturesByCode[plan.code] || planFeaturesByCode.basic;
                return (
                  <article className={`lp-plan ${featured ? 'featured' : ''}`} key={plan.code}>
                    {featured && <span className="lp-plan-tag">Más elegido</span>}
                    <h3>{plan.name}</h3>
                    <p className="lp-plan-sub">{planSubtitles[plan.code] || ''}</p>
                    <p className="lp-price">
                      {!plan.price_usd ? <strong>Gratis</strong> : <><strong>{usd.format(plan.price_usd)}</strong><small> / mes</small></>}
                    </p>
                    <dl className="lp-limits">
                      <div><dt>Facturas (acum.)</dt><dd>{plan.code === 'advanced' && plan.max_invoices == null ? 'Sin límite por cantidad' : cap(plan.max_invoices, money.format, 'Según tope RD$')}</dd></div>
                      <div><dt>Monto facturado</dt><dd>{cap(plan.max_amount, (amount) => `RD$ ${money.format(amount)}`, 'Sin tope')}</dd></div>
                      <div><dt>Usuarios incluidos</dt><dd>{plan.code === 'advanced' && plan.max_users == null ? 'Ilimitados' : cap(plan.max_users, money.format, 'Según plan')}</dd></div>
                    </dl>
                    <ul className="lp-plan-feats">
                      {features.map((feat) => <li key={feat}><Check size={15} aria-hidden="true" /><span>{feat}</span></li>)}
                    </ul>
                    <Link className={`lp-btn ${featured ? 'lp-btn-solid' : 'lp-btn-outline'}`} to="/registro">
                      {!plan.price_usd ? 'Empezar gratis' : 'Elegir este plan'}
                    </Link>
                  </article>
                );
              })}
            </div>
          )}

          {plans.some((plan) => plan.code === 'custom') && (
            <aside className="lp-custom">
              <div>
                <h3>¿Operación corporativa, franquicias o alto volumen?</h3>
                <p>Configuramos un plan a la medida de tus sucursales, usuarios y volumen de comprobantes.</p>
              </div>
              <a className="lp-btn lp-btn-solid" href={SALES_MAIL}>Contactar a ventas</a>
            </aside>
          )}

          <p className="lp-rule">El plan se ajusta según el límite que alcances primero: cantidad de facturas o monto total facturado, acumulados y sin reinicio mensual.</p>
        </div>
      </section>

      <section className="lp-section lp-tint" id="preguntas" aria-labelledby="faq-title">
        <div className="lp-wrap lp-narrow">
          <h2 id="faq-title" className="lp-h2">Preguntas frecuentes</h2>
          <div className="lp-faq">
            {faqs.map((f, idx) => (
              <details key={f.q} name="faq-accordion" open={idx === 0}>
                <summary><span>{f.q}</span><ChevronDown size={18} aria-hidden="true" /></summary>
                <p>{f.a}</p>
              </details>
            ))}
          </div>
        </div>
      </section>

      <section className="lp-final" aria-labelledby="final-title">
        <div className="lp-wrap">
          <h2 id="final-title">Ordena tu empresa hoy, sin tarjeta y en minutos.</h2>
          <p>Facturación, inventario, POS y contabilidad en un solo lugar.</p>
          <div className="lp-actions">
            <Link className="lp-btn lp-btn-light lp-btn-lg" to="/registro">Crear cuenta gratis <ArrowRight size={17} /></Link>
            <a className="lp-btn lp-btn-ghost lp-btn-lg" href={SALES_MAIL}>Hablar con un asesor</a>
          </div>
        </div>
      </section>

      <footer className="lp-footer">
        <div className="lp-wrap lp-footer-grid">
          <div>
            <Link to="/" className="lp-logo" aria-label="CUÁDRATE, inicio"><CuadrateLogo size="sm" tagline /></Link>
            <p className="lp-footer-note">Facturación, inventario y contabilidad conectados para empresas dominicanas.</p>
            <p className="lp-by">Un producto de <img src="/brand/logo-devsdesign.png" alt="DevsDesign" width="120" height="18" loading="lazy" /></p>
          </div>
          <nav aria-label="Producto">
            <h4>Producto</h4>
            <ul>
              {modules.map((m) => <li key={m.key}><a href="#producto" onClick={() => setActive(m.key)}>{m.name}</a></li>)}
            </ul>
          </nav>
          <nav aria-label="Acceso y legal">
            <h4>Acceso y legal</h4>
            <ul>
              <li><Link to="/login">Iniciar sesión</Link></li>
              <li><Link to="/registro">Crear cuenta gratis</Link></li>
              <li><Link to="/terminos">Términos de servicio</Link></li>
              <li><Link to="/privacidad">Política de privacidad</Link></li>
              <li><Link to="/seguridad">Seguridad de datos</Link></li>
            </ul>
          </nav>
        </div>
      </footer>
      <LegalFooter />
    </main>
  );
}
