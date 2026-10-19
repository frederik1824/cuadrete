import { useEffect, useRef, useState } from 'react';
import { Link, useLocation } from 'react-router-dom';
import {
  ArrowRight, BookOpen, Boxes, Building2, Check, CheckCircle2,
  ChevronDown, Clock, Droplets, FileCheck2, FileSpreadsheet,
  FileText, Laptop, Layers, Menu, Package, Phone, Play, Receipt,
  ShieldCheck, Sparkles, Store, TrendingUp,
  Wallet, X
} from 'lucide-react';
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

const planSubtitles: Record<string, string> = {
  free: 'Ideal para profesionales e inicio de operaciones',
  basic: 'Para pequeñas empresas en crecimiento constante',
  pro: 'Funciones disponibles según el plan',
  advanced: 'Opciones para distintos tamaños de operación',
};

const planFeaturesByCode: Record<string, { text: string; highlight?: boolean }[]> = {
  free: [{ text: 'Facturación y documentos de venta' }, { text: 'Catálogo de clientes y productos' }, { text: 'Reportes disponibles en la aplicación' }],
  basic: [{ text: 'Facturación y documentos de venta' }, { text: 'Catálogo de clientes y productos' }, { text: 'Reportes disponibles en la aplicación' }],
  pro: [{ text: 'Facturación y documentos de venta' }, { text: 'Catálogo de clientes y productos' }, { text: 'Reportes disponibles en la aplicación' }],
  advanced: [{ text: 'Facturación y documentos de venta' }, { text: 'Catálogo de clientes y productos' }, { text: 'Reportes disponibles en la aplicación' }],
};

const personas = [
  {
    key: 'pyme',
    badge: 'Para comercios y pymes',
    title: 'Soy Pyme',
    subtitle: 'Consulta ventas, inventario y cobros desde un mismo sistema.',
    icon: Store,
    points: [
      'Facturación con NCF y asistente de habilitación e-CF (beta)',
      'Punto de venta (POS) para registrar ventas',
      'Envío de documentos por correo o WhatsApp',
      'Registro de operaciones de caja',
    ],
    ctaText: 'Empezar como Pyme',
    highlight: false,
  },
  {
    key: 'growth',
    badge: 'Para empresas en crecimiento',
    title: 'Empresas en Expansión',
    subtitle: 'Herramientas de inventario, compras y cuentas por cobrar y pagar.',
    icon: Boxes,
    points: [
      'Gestión de almacenes y existencias',
      'Consulta de movimientos de inventario',
      'Administración de listas de precios',
      'Cuentas por cobrar y cuentas por pagar con vencimientos',
    ],
    ctaText: 'Impulsar mi Empresa',
    highlight: true,
  },
  {
    key: 'accountant',
    badge: 'Para contadores y firmas CPA',
    title: 'Para Contadores',
    subtitle: 'Consulta información contable y genera reportes para revisión.',
    icon: BookOpen,
    points: [
      'Genera los reportes 606, 607 y 608',
      'Catálogo formal dominicano con partida doble automática',
      'Consulta de información de ITBIS',
      'Herramientas para consultar períodos contables',
    ],
    ctaText: 'Solución para Contadores',
    highlight: false,
  },
];

const sectors = [
  'Retail & Tiendas',
  'Ferreterías & Materiales',
  'Restaurantes & Cafés',
  'Servicios Profesionales',
  'Distribución & Mayoristas',
  'Firmas Contables CPA',
];

const pains = [
  {
    icon: FileText,
    num: '01',
    title: 'Facturas hechas a mano',
    text: 'Copiar datos en Word o Excel te quita horas y abre la puerta a errores de secuencia NCF y cálculos de ITBIS.',
  },
  {
    icon: Boxes,
    num: '02',
    title: 'Inventario que no cuadra',
    text: 'Vendes productos que ya no tienes en almacén, o compras de más porque no tienes el stock real a la mano.',
  },
  {
    icon: FileSpreadsheet,
    num: '03',
    title: 'Cierre de mes en pánico',
    text: 'Armar los formatos 606 y 607 a última hora con datos regados en archivos sueltos y facturas físicas traspapeladas.',
  },
  {
    icon: Clock,
    num: '04',
    title: 'Cobros sin seguimiento',
    text: 'Nadie sabe con certeza quién debe, cuánto debe ni desde qué fecha, perdiendo liquidez mes tras mes.',
  },
];

type ModuleKey = 'facturacion' | 'inventario' | 'pos' | 'contabilidad' | 'reportes';
const modules: {
  key: ModuleKey;
  name: string;
  badge: string;
  title: string;
  text: string;
  points: string[];
  icon: any;
}[] = [
  {
    key: 'facturacion',
    name: 'Facturación & NCF',
    badge: 'Facturación',
    title: 'Emite facturas con NCF',
    text: 'Crea facturas de crédito fiscal (B01), consumo (B02), cotizaciones y conduces. Envía el PDF por correo o WhatsApp con un solo clic.',
    points: ['Gestión de secuencias NCF', 'Cálculo de impuestos según la configuración', 'Documentos PDF'],
    icon: FileText,
  },
  {
    key: 'inventario',
    name: 'Inventario',
    badge: 'Multi-almacén',
    title: 'Consulta y gestiona existencias',
    text: 'Catálogo con variantes, combos, imágenes y alertas de stock mínimo. El sistema descuenta existencias automáticamente al facturar.',
    points: ['Múltiples almacenes y listas de precios', 'Alertas automáticas de existencias mínimas', 'Importación de datos desde Excel'],
    icon: Package,
  },
  {
    key: 'pos',
    name: 'Punto de Venta (POS)',
    badge: 'Caja Rápida',
    title: 'Caja ágil para tu mostrador o tienda',
    text: 'Diseñado para pantallas táctiles y lectores de código de barra. Controla aperturas, turnos, retiros y cuadres de caja diarios.',
    points: ['Cobro en efectivo, tarjeta o pagos combinados', 'Control riguroso de turnos y arqueo ciego', 'Impresión rápida de tickets térmicos y NCF'],
    icon: Store,
  },
  {
    key: 'contabilidad',
    name: 'Contabilidad',
    badge: 'Contabilidad',
    title: 'Consulta tus registros contables',
    text: 'Las funciones contables permiten consultar asientos y cuentas asociados a las operaciones registradas.',
    points: ['Generación automática de asientos por partida doble', 'Consulta de cuentas y movimientos', 'Consulta de registros contables'],
    icon: BookOpen,
  },
  {
    key: 'reportes',
    name: 'Reportes DGII',
    badge: 'Reportes',
    title: 'Consulta reportes de tus operaciones',
    text: 'Los formatos 606 (compras), 607 (ventas), 608 (anulados) y el resumen del IT-1 salen directamente de tus operaciones diarias.',
    points: ['Genera los reportes 606, 607 y 608', 'Exportación de reportes en CSV', 'Reportes financieros y de gestión'],
    icon: FileSpreadsheet,
  },
];

const steps = [
  {
    step: '01',
    title: 'Crea tu cuenta gratis',
    desc: 'Registra una cuenta para comenzar. No necesitas tarjeta de crédito para iniciar.',
  },
  {
    step: '02',
    title: 'Importa tus datos o usa la guía',
    desc: 'Sube clientes y productos desde Excel, o déjate guiar por nuestro asistente paso a paso.',
  },
  {
    step: '03',
    title: 'Factura, cobra y crece',
    desc: 'Registra facturas y consulta los límites de cada plan en la sección de precios.',
  },
];

const compare = [
  {
    before: 'Facturación en Word o Excel escribiendo NCF manualmente',
    after: 'Emisión de documentos con NCF y descarga en PDF',
  },
  {
    before: 'Inventario desactualizado que requiere conteos físicos constantes',
    after: 'Rebaja automática de existencias en cada venta o compra',
  },
  {
    before: 'Contador buscando facturas físicas y recibos a fin de mes',
    after: 'Generación de reportes 606, 607 y 608 para revisión',
  },
  {
    before: 'Incertidumbre sobre qué clientes deben y cuándo vencen las facturas',
    after: 'Módulo de cuentas por cobrar con antigüedad y saldos en vivo',
  },
];

const values = [
  {
    title: 'Hecho en RD, para RD',
    text: 'Incluye herramientas de facturación, registro de impuestos y reportes usados en República Dominicana.',
  },
  {
    title: 'Escala con tu negocio',
    text: 'Empieza gratis y actualiza tu plan según el límite que alcances primero: facturas emitidas o monto facturado.',
  },
  {
    title: 'Seguridad y soberanía de datos',
    text: 'Consulta y exporta información disponible en la aplicación.',
  },
];

const faqs = [
  {
    q: '¿Necesito tarjeta de crédito para empezar?',
    a: 'No. El plan Gratis se activa de inmediato solo con tu correo y datos básicos de tu empresa, sin requerir tarjeta.',
  },
  {
    q: '¿Qué herramientas ofrece para facturación electrónica (e-CF)?',
    a: 'Incluye un asistente de habilitación de facturación electrónica (beta). La habilitación y emisión dependen de los pasos y aprobaciones correspondientes.',
  },
  {
    q: '¿Qué cuenta como una factura dentro del plan?',
    a: 'Cada factura de venta o ticket de punto de venta emitido desde que creas tu cuenta. El conteo es acumulado: no se reinicia cada mes.',
  },
  {
    q: '¿Qué sucede si alcanzo el límite de mi plan?',
    a: 'La aplicación muestra avisos de uso y puede restringir operaciones al superar los límites. Revisa la sección de planes para comparar topes acumulados.',
  },
  {
    q: '¿Puedo migrar mi catálogo de productos y clientes actuales?',
    a: 'Puedes importar información desde archivos compatibles; revisa las opciones disponibles en el centro de importación.',
  },
  {
    q: '¿Puedo asignar roles y permisos a mis empleados?',
    a: 'La administración de usuarios y permisos depende del plan y de las opciones disponibles en tu cuenta.',
  },
  {
    q: '¿Cómo funciona el soporte técnico?',
    a: 'Puedes contactar al equipo mediante los canales de contacto publicados en el sitio.',
  },
];

const money = new Intl.NumberFormat('es-DO', { maximumFractionDigits: 0 });
const usd = new Intl.NumberFormat('en-US', { style: 'currency', currency: 'USD', maximumFractionDigits: 2 });

function cap(value: number | null, format: (amount: number) => string, empty: string) {
  return value == null ? empty : format(value);
}

const SALES_MAIL = 'mailto:legal@devsdesign.org?subject=Plan%20personalizado%20CUÁDRATE';

function Reveal({ children, className = '' }: { children: React.ReactNode; className?: string }) {
  const ref = useRef<HTMLDivElement>(null);
  const [seen, setSeen] = useState(false);
  useEffect(() => {
    const el = ref.current;
    if (!el || typeof IntersectionObserver === 'undefined' || window.matchMedia('(prefers-reduced-motion: reduce)').matches) {
      setSeen(true);
      return;
    }
    const io = new IntersectionObserver(([entry]) => {
      if (entry.isIntersecting) {
        setSeen(true);
        io.disconnect();
      }
    }, { threshold: 0.02, rootMargin: '100px 0px' });
    io.observe(el);
    return () => io.disconnect();
  }, []);
  return <div ref={ref} className={`reveal ${seen ? 'in' : ''} ${className}`}>{children}</div>;
}

function DashboardMock() {
  const bars = [36, 48, 42, 65, 54, 78, 88];
  const months = ['Ej.', 'Ej.', 'Ej.', 'Ej.', 'Ej.', 'Ej.', 'Ej.'];

  return (
    <div className="mock mock-dash" aria-hidden="true">
      <div className="mock-bar">
        <div className="mock-window-dots">
          <i className="dot-red" /><i className="dot-yellow" /><i className="dot-green" />
        </div>
        <span className="mock-bar-title">CUÁDRATE · Tablero Financiero</span>
        <span className="mock-bar-env">DEMOSTRACIÓN</span>
      </div>

      <div className="mock-body">
        <div className="mock-kpis">
          <div className="mock-kpi-card">
            <div className="mock-kpi-head">
              <small>Ventas del mes</small>
              <TrendingUp size={14} className="kpi-icon kpi-green" />
            </div>
            <b>RD$ 0</b>
            <em className="up">Datos de demostración</em>
          </div>

          <div className="mock-kpi-card">
            <div className="mock-kpi-head">
              <small>Por cobrar</small>
              <Wallet size={14} className="kpi-icon kpi-blue" />
            </div>
            <b>RD$ 0</b>
            <em>Datos de demostración</em>
          </div>

          <div className="mock-kpi-card">
            <div className="mock-kpi-head">
              <small>Stock crítico</small>
              <Boxes size={14} className="kpi-icon kpi-amber" />
            </div>
            <b>0 artículos</b>
            <em className="warn">Reabastecer pronto</em>
          </div>
        </div>

        <div className="mock-chart-container">
          <div className="mock-chart-header">
            <span>Facturación semanal (RD$)</span>
            <b>Datos de demostración</b>
          </div>
          <div className="mock-chart">
            {bars.map((h, i) => (
              <div key={i} className="mock-bar-col">
                <span style={{ height: `${h}%` }} />
                <small>{months[i]}</small>
              </div>
            ))}
          </div>
        </div>

        <div className="mock-rows">
          <div className="mock-row-item">
            <div className="mock-row-avatar">DP</div>
            <div className="mock-row-info">
              <b>Cliente de demostración</b>
              <small className="mono">B01-DEMO · Crédito fiscal</small>
            </div>
            <div className="mock-row-right">
              <b className="mock-row-amount">RD$ 0.00</b>
              <u className="ok">Cobrada</u>
            </div>
          </div>

          <div className="mock-row-item">
            <div className="mock-row-avatar">FC</div>
            <div className="mock-row-info">
              <b>Cliente de demostración</b>
              <small className="mono">B01-DEMO · Crédito fiscal</small>
            </div>
            <div className="mock-row-right">
              <b className="mock-row-amount">RD$ 0.00</b>
              <u className="pending">Pendiente</u>
            </div>
          </div>
        </div>
      </div>

      <div className="mock-float f1">
        <span className="mock-float-icon"><Check size={14} strokeWidth={3} /></span>
        <div>
          <b>Ejemplo de NCF</b>
          <small>Dato de demostración</small>
        </div>
      </div>

      <div className="mock-float f2">
        <span className="mock-float-icon"><FileSpreadsheet size={14} strokeWidth={2.5} /></span>
        <div>
          <b>Reporte 607</b>
          <small>Ejemplo de reporte</small>
        </div>
      </div>
    </div>
  );
}

function ModuleMock({ kind }: { kind: ModuleKey }) {
  if (kind === 'facturacion') {
    return (
      <div className="mock mock-doc" aria-hidden="true">
        <div className="mock-doc-head">
          <div>
            <b>Factura de venta</b>
            <small className="mono" style={{ display: 'block', color: 'var(--muted)', marginTop: 2 }}>Emisión: 16/10/2026</small>
          </div>
          <div className="mock-doc-ncf-box">
            <span className="mock-doc-ncf-tag">Crédito Fiscal</span>
            <u className="ok mono font-bold">B01-DEMO</u>
          </div>
        </div>

        <div className="mock-doc-client">
          <small>Facturado a:</small>
          <b>Cliente de demostración</b>
          <small className="mono">RNC y dirección de demostración</small>
        </div>

        <table className="mock-table">
          <thead>
            <tr>
              <th>Descripción</th>
              <th style={{ textAlign: 'right' }}>Cant.</th>
              <th style={{ textAlign: 'right' }}>Total</th>
            </tr>
          </thead>
          <tbody>
            <tr>
              <td>
                <div style={{ fontWeight: 600 }}>Jugo de naranja natural 1L</div>
                <small style={{ color: 'var(--muted)' }}>Ref. 40291 · ITBIS 18%</small>
              </td>
              <td style={{ textAlign: 'right' }}>12</td>
              <td className="mock-num-cell">RD$ 1,800.00</td>
            </tr>
            <tr>
              <td>
                <div style={{ fontWeight: 600 }}>Artículo de demostración</div>
                <small style={{ color: 'var(--muted)' }}>Ref. 10042 · ITBIS 18%</small>
              </td>
              <td style={{ textAlign: 'right' }}>20</td>
              <td className="mock-num-cell">RD$ 4,000.00</td>
            </tr>
          </tbody>
        </table>

        <div className="mock-totals">
          <div className="mock-total-row"><span>Subtotal:</span> <b>RD$ 5,800.00</b></div>
          <div className="mock-total-row"><span>ITBIS (18%):</span> <b>RD$ 1,044.00</b></div>
          <div className="mock-grand-total">
            <span>TOTAL A PAGAR</span>
            <strong>RD$ 6,844.00</strong>
          </div>
        </div>
      </div>
    );
  }

  if (kind === 'inventario') {
    return (
      <div className="mock mock-list" aria-hidden="true">
        <div className="mock-list-head">
          <span>Catálogo de Almacén Principal</span>
          <span className="badge-pill">4 almacenes activos</span>
        </div>
        {[
          { name: 'Producto de demostración', ref: 'DEMO-01', qty: 24, max: 30, state: 'ok', icon: Laptop },
          { name: 'Artículo de demostración', ref: 'DEMO-02', qty: 45, max: 50, state: 'ok', icon: Droplets },
          { name: 'Refresco cola 2L pack', ref: 'BEB-08', qty: 4, max: 40, state: 'low', icon: Package },
          { name: 'Caja papel fotocopia carta', ref: 'PAP-12', qty: 0, max: 20, state: 'out', icon: FileText },
        ].map((item) => {
          const ItemIcon = item.icon;
          return (
            <div key={item.name} className="mock-item">
              <span className="mock-thumb">
                <ItemIcon size={17} />
              </span>
              <div style={{ flex: 1, minWidth: 0 }}>
                <div className="mock-item-title-row">
                  <b>{item.name}</b>
                  <small className="mono" style={{ color: 'var(--muted)' }}>{item.ref}</small>
                </div>
                <div className="mock-meter">
                  <i className={item.state} style={{ width: `${Math.min(100, Math.round((item.qty / item.max) * 100))}%` }} />
                </div>
              </div>
              <u className={item.state}>
                {item.state === 'out' ? 'Agotado' : item.state === 'low' ? `${item.qty} · Stock bajo` : `${item.qty} uds`}
              </u>
            </div>
          );
        })}
      </div>
    );
  }

  if (kind === 'pos') {
    return (
      <div className="mock mock-pos" aria-hidden="true">
        <div className="mock-tiles-wrap">
          <div className="mock-pos-search">Buscar producto o lector de barras...</div>
          <div className="mock-tiles">
            {[
              { n: 'Artículo de demostración', p: 38900 },
              { n: 'Teclado USB', p: 850 },
              { n: 'Mouse óptico', p: 450 },
              { n: 'Monitor 24"', p: 9200 },
              { n: 'Memoria USB', p: 650 },
              { n: 'Cable HDMI', p: 350 },
            ].map((prod) => (
              <span key={prod.n}>
                {prod.n}
                <b>RD$ {money.format(prod.p)}</b>
              </span>
            ))}
          </div>
        </div>

        <div className="mock-ticket">
          <div className="mock-ticket-header">
            <b>Caja #1 · Turno Abierto</b>
            <small>Cajero: Antonio P.</small>
          </div>
          <div className="mock-ticket-body">
            <span>1 × Artículo de demostración <i>RD$ 38,900</i></span>
            <span>2 × Mouse óptico <i>RD$ 900</i></span>
            <span>1 × Cable HDMI <i>RD$ 350</i></span>
          </div>
          <div className="mock-ticket-total">
            <span>Total venta:</span>
            <strong>RD$ 40,150</strong>
          </div>
          <em>Cobrar en Efectivo / Tarjeta</em>
        </div>
      </div>
    );
  }

  if (kind === 'contabilidad') {
    return (
      <div className="mock mock-ledger" aria-hidden="true">
        <div className="mock-doc-head">
          <div>
            <b>Asiento Automático #AS-000842</b>
            <small style={{ display: 'block', color: 'var(--muted)', marginTop: 2 }}>Origen: Factura B01-DEMO</small>
          </div>
          <u className="ok">Balance Cuadrado</u>
        </div>

        <table className="mock-table">
          <thead>
            <tr>
              <th>Cuenta Contable</th>
              <th style={{ textAlign: 'right' }}>Débito</th>
              <th style={{ textAlign: 'right' }}>Crédito</th>
            </tr>
          </thead>
          <tbody>
            <tr>
              <td>
                <b>Cuenta bancaria de demostración</b>
                <small style={{ display: 'block', color: 'var(--muted)' }}>Ingreso por cobro</small>
              </td>
              <td className="mock-num-cell mono">RD$ 6,844.00</td>
              <td style={{ textAlign: 'right', color: 'var(--muted)' }}>—</td>
            </tr>
            <tr>
              <td>
                <b>Cuenta de ventas de demostración</b>
                <small style={{ display: 'block', color: 'var(--muted)' }}>Ingreso ordinario</small>
              </td>
              <td style={{ textAlign: 'right', color: 'var(--muted)' }}>—</td>
              <td className="mock-num-cell mono">RD$ 5,800.00</td>
            </tr>
            <tr>
              <td>
                <b>Cuenta de impuestos de demostración</b>
                <small style={{ display: 'block', color: 'var(--muted)' }}>Pasivo fiscal 18%</small>
              </td>
              <td style={{ textAlign: 'right', color: 'var(--muted)' }}>—</td>
              <td className="mock-num-cell mono">RD$ 1,044.00</td>
            </tr>
          </tbody>
          <tfoot>
            <tr style={{ borderTop: '2px solid var(--line)' }}>
              <td style={{ fontWeight: 700 }}>Sumas Iguales</td>
              <td className="mock-num-cell mono" style={{ fontWeight: 800, color: 'var(--brand)' }}>RD$ 6,844.00</td>
              <td className="mock-num-cell mono" style={{ fontWeight: 800, color: 'var(--brand)' }}>RD$ 6,844.00</td>
            </tr>
          </tfoot>
        </table>
      </div>
    );
  }

  // Reportes DGII
  return (
    <div className="mock mock-list" aria-hidden="true">
      <div className="mock-list-head">
        <span>Reportes 606, 607 y 608</span>
        <span className="badge-pill">Periodo actual</span>
      </div>
      {[
        { code: '606', title: 'Compras de Bienes y Servicios', sub: 'Gastos, deducciones y retenciones', recs: 'Ejemplo' },
        { code: '607', title: 'Ventas de Bienes y Servicios', sub: 'Comprobantes fiscales emitidos', recs: 'Ejemplo' },
        { code: '608', title: 'Comprobantes Fiscales Anulados', sub: 'Control de números de anulación', recs: 'Ejemplo' },
        { code: 'IT-1', title: 'Resumen Mensual de ITBIS', sub: 'Borrador para formulario interactivo', recs: 'Calculado' },
      ].map((rep) => (
        <div key={rep.code} className="mock-item">
          <span className="mock-code">{rep.code}</span>
          <div style={{ flex: 1, minWidth: 0 }}>
            <b>{rep.title}</b>
            <small style={{ display: 'block', color: 'var(--muted)' }}>{rep.sub} · {rep.recs}</small>
          </div>
          <u className="ok" style={{ cursor: 'pointer' }}>Exportar CSV</u>
        </div>
      ))}
    </div>
  );
}

export default function Landing() {
  const location = useLocation();
  const [plans, setPlans] = useState<PublicPlan[]>([]);
  const [plansError, setPlansError] = useState(false);
  const [active, setActive] = useState<ModuleKey>('facturacion');
  const [perDay, setPerDay] = useState(15);
  const [minutes, setMinutes] = useState(8);
  const [mobileMenuOpen, setMobileMenuOpen] = useState(false);

  const hours = Math.round((perDay * minutes * 26) / 60);
  const savingsRd = Math.round(hours * 380); // Supuesto ilustrativo: RD$380 por hora
  const current = modules.find((m) => m.key === active) || modules[0];

  useEffect(() => {
    if (location.pathname === '/precios') {
      document.getElementById('precios')?.scrollIntoView({ behavior: 'smooth' });
    }
  }, [location.pathname]);

  useEffect(() => {
    api.get<PublicPlan[]>('/public/plans')
      .then((data) => setPlans(Array.isArray(data) ? data : []))
      .catch(() => setPlansError(true));
  }, []);

  const handleTabKeyDown = (e: React.KeyboardEvent, idx: number) => {
    if (e.key === 'ArrowRight') {
      e.preventDefault();
      const next = modules[(idx + 1) % modules.length];
      setActive(next.key);
      document.getElementById(`tab-${next.key}`)?.focus();
    } else if (e.key === 'ArrowLeft') {
      e.preventDefault();
      const prev = modules[(idx - 1 + modules.length) % modules.length];
      setActive(prev.key);
      document.getElementById(`tab-${prev.key}`)?.focus();
    }
  };

  return (
    <main className="landing">
      <aside className="landing-top-banner" aria-label="Aviso y contacto">
        <div className="landing-top-banner-inner">
          <div className="banner-badge-group">
            <span className="banner-pill">CUÁDRATE</span>
            <span>Asistente de habilitación e-CF (beta)</span>
            <a href="#precios" className="banner-link">Ver planes y requisitos →</a>
          </div>
          <div className="banner-contact">
            <Phone size={13} />
            <span>Soporte: <a href="mailto:legal@devsdesign.org">legal@devsdesign.org</a></span>
          </div>
        </div>
      </aside>

      {/* Header flotante con glassmorphism */}
      <header className="landing-header">
        <div className="landing-header-inner">
          <Link to="/" className="landing-logo-link" aria-label="CUÁDRATE Inicio">
            <CuadrateLogo size="md" />
          </Link>

          <nav className="landing-links" aria-label="Navegación principal">
            <a href="#soluciones">Soluciones</a>
            <a href="#modulos">Módulos</a>

            <a href="#calculadora">Ahorro</a>
            <a href="#precios">Planes</a>
            <a href="#preguntas">Preguntas</a>
          </nav>

          <div className="landing-auth-nav">
            <Link className="landing-login" to="/login">Iniciar sesión</Link>
            <Link className="btn primary landing-cta-nav" to="/registro">
              <span>Crear cuenta gratis</span>
              <ArrowRight size={15} />
            </Link>
            <button
              type="button"
              className="landing-menu-btn"
              aria-expanded={mobileMenuOpen}
              aria-label={mobileMenuOpen ? 'Cerrar menú de navegación' : 'Abrir menú de navegación'}
              onClick={() => setMobileMenuOpen((v) => !v)}
            >
              {mobileMenuOpen ? <X size={20} /> : <Menu size={20} />}
            </button>
          </div>
        </div>

        {mobileMenuOpen && (
          <nav className="landing-mobile-drawer" aria-label="Menú móvil">
            <a href="#soluciones" onClick={() => setMobileMenuOpen(false)}>Soluciones por perfil</a>
            <a href="#modulos" onClick={() => setMobileMenuOpen(false)}>Módulos del sistema</a>

            <a href="#calculadora" onClick={() => setMobileMenuOpen(false)}>Calculadora de ahorro</a>
            <a href="#precios" onClick={() => setMobileMenuOpen(false)}>Planes y precios</a>
            <a href="#preguntas" onClick={() => setMobileMenuOpen(false)}>Preguntas frecuentes</a>
            <div className="landing-mobile-drawer-actions">
              <Link className="btn landing-secondary" to="/login" onClick={() => setMobileMenuOpen(false)}>
                Iniciar sesión
              </Link>
              <Link className="btn primary" to="/registro" onClick={() => setMobileMenuOpen(false)}>
                <span>Crear cuenta gratis</span>
                <ArrowRight size={15} />
              </Link>
            </div>
          </nav>
        )}
      </header>

      {/* Hero Section con Aura Mesh y Estética SaaS */}
      <div className="landing-hero-wrap">
        <section className="landing-hero" aria-labelledby="landing-title">
          <div className="landing-hero-copy">
            <div className="landing-eyebrow-pill">
              <span className="pill-dot" />
              <span>CUÁDRATE · Software ERP & Facturación Electrónica en República Dominicana</span>
            </div>

            <h1 id="landing-title">
              Encuentra la solución contable y fiscal <span className="hero-gradient">diseñada para tu negocio.</span>
            </h1>

            <p className="landing-lead">
              Facturación con NCF, asistente de habilitación de facturación electrónica (beta), punto de venta (POS), inventario y herramientas contables en un sistema.
            </p>

            <div className="landing-actions">
              <Link className="btn primary btn-hero" to="/registro">
                <span>Empezar con el plan gratis</span>
                <ArrowRight size={17} />
              </Link>
              <a className="btn landing-secondary" href="#modulos">
                <Play size={15} fill="currentColor" />
                <span>Ver ejemplos de pantalla</span>
              </a>
            </div>

            <div className="landing-trust-bar">

              <span className="trust-sep">·</span>
              <span><ShieldCheck size={15} className="trust-ic" /> Asistente e-CF (beta)</span>
              <span className="trust-sep">·</span>

            </div>
          </div>

          <div className="landing-hero-mockup">
            <DashboardMock />
          </div>
        </section>
      </div>

      {/* Franja de Métricas / Valor Clave */}
      <div className="landing-stats-bar" role="list">
        <div className="stat-card" role="listitem">
          <div className="stat-icon-wrap"><FileCheck2 size={20} /></div>
          <div>
            <b>606 · 607 · 608</b>
            <span>Genera reportes 606, 607 y 608</span>
          </div>
        </div>
        <div className="stat-card" role="listitem">
          <div className="stat-icon-wrap"><Receipt size={20} /></div>
          <div>
            <b>NCF + e-CF</b>
            <span>Comprobantes fiscales y facturación electrónica</span>
          </div>
        </div>
        <div className="stat-card" role="listitem">
          <div className="stat-icon-wrap"><Layers size={20} /></div>
          <div>
            <b>Todo en Uno</b>
            <span>Ventas, inventario, POS, compras y contabilidad</span>
          </div>
        </div>
        <div className="stat-card" role="listitem">
          <div className="stat-icon-wrap"><ShieldCheck size={20} /></div>
          <div>
            <b>Enfoque dominicano</b>
            <span>Diseñado con la legislación impositiva de RD</span>
          </div>
        </div>
      </div>

      <section className="landing-section landing-personas-section" id="soluciones" aria-labelledby="personas-title">
        <Reveal>
          <div className="landing-section-heading">
            <p className="landing-eyebrow">Soluciones a tu medida</p>
            <h2 id="personas-title">El software que se adapta exactamente a lo que tu negocio necesita</h2>
            <p>Ya seas una tienda de mostrador, una distribuidora en expansión o una firma contable, CUÁDRATE tiene un flujo diseñado para ti.</p>
          </div>

          <div className="landing-personas-grid">
            {personas.map((per) => {
              const Icon = per.icon;
              return (
                <div key={per.key} className={`persona-card ${per.highlight ? 'featured' : ''}`}>
                  {per.highlight && <span className="persona-popular-badge">MÁS POPULAR</span>}
                  <div className="persona-head">
                    <span className="persona-badge-tag">{per.badge}</span>
                    <div className="persona-title-row">
                      <div className="persona-icon-box"><Icon size={22} /></div>
                      <h3>{per.title}</h3>
                    </div>
                    <p className="persona-desc">{per.subtitle}</p>
                  </div>

                  <ul className="persona-points">
                    {per.points.map((pt) => (
                      <li key={pt}>
                        <CheckCircle2 size={16} className="persona-check" />
                        <span>{pt}</span>
                      </li>
                    ))}
                  </ul>

                  <Link className={`btn ${per.highlight ? 'primary' : 'landing-secondary'} persona-cta`} to="/registro">
                    <span>{per.ctaText}</span>
                    <ArrowRight size={15} />
                  </Link>
                </div>
              );
            })}
          </div>

          {/* Ticker de Sectores Dominicanos */}
          <div className="landing-sectors-bar">
            <span className="sectors-label">CONFIAN EN CUÁDRATE EN TODA REPÚBLICA DOMINICANA:</span>
            <div className="sectors-tags">
              {sectors.map((sec) => (
                <span key={sec} className="sector-tag">{sec}</span>
              ))}
            </div>
          </div>
        </Reveal>
      </section>

      {/* Sección del Problema y Dolores Habituales */}
      <section className="landing-section" aria-labelledby="problem-title">
        <Reveal>
          <div className="landing-section-heading">
            <p className="landing-eyebrow">El obstáculo habitual</p>
            <h2 id="problem-title">Tu empresa no pierde dinero por falta de clientes. Lo pierde por procesos manuales.</h2>
            <p>Hacer facturas en hojas de cálculo y llevar inventarios en cuadernos cuesta tiempo, clientes y tranquilidad fiscal.</p>
          </div>

          <ul className="landing-pains">
            {pains.map((p) => {
              const Icon = p.icon;
              return (
                <li key={p.title} className="pain-card">
                  <div className="pain-top">
                    <span className="pain-icon-wrap"><Icon size={20} /></span>
                    <span className="pain-num mono">{p.num}</span>
                  </div>
                  <h3>{p.title}</h3>
                  <p>{p.text}</p>
                </li>
              );
            })}
          </ul>
        </Reveal>

        {/* Calculadora Interactiva de Tiempo y Ahorro */}
        <Reveal>
          <div className="landing-calc" id="calculadora">
            <div className="calc-inputs">
              <div className="calc-heading">
                <Sparkles size={20} className="calc-sparkle" />
                <h3>Estima el tiempo asociado a tu operación</h3>
              </div>
              <p className="muted small">Mueve los controles según la operación promedio de tu negocio:</p>

              <label className="calc-slider-box">
                <div className="slider-label">
                  <span>Facturas emitidas por día:</span>
                  <b className="mono font-bold">{perDay} facturas</b>
                </div>
                <input
                  type="range"
                  min={1}
                  max={80}
                  value={perDay}
                  onChange={(e) => setPerDay(Number(e.target.value))}
                />
              </label>

              <label className="calc-slider-box">
                <div className="slider-label">
                  <span>Minutos invertidos por cada factura manual:</span>
                  <b className="mono font-bold">{minutes} minutos</b>
                </div>
                <input
                  type="range"
                  min={1}
                  max={25}
                  value={minutes}
                  onChange={(e) => setMinutes(Number(e.target.value))}
                />
              </label>
            </div>

            <div className="landing-calc-result" aria-live="polite">
              <span className="calc-res-tag">Estimación ilustrativa</span>
              <strong className="mono">{hours}h</strong>
              <span className="calc-res-label">horas mensuales según los valores elegidos</span>
              <div className="calc-res-money">
                <span>Valor ilustrativo del tiempo:</span>
                <b className="mono">~RD$ {money.format(savingsRd)} / mes</b>
              </div>
              <small>Estimación basada en 26 días laborables y RD$380 por hora; supone que cada factura toma el tiempo seleccionado y que ese tiempo se recupera por completo. No representa un ahorro garantizado.</small>
            </div>
          </div>
        </Reveal>
      </section>

      {/* Módulos Interactivos (El Sistema Completo) */}
      <section className="landing-section landing-modules" id="modulos" aria-labelledby="modules-title">
        <Reveal>
          <div className="landing-section-heading">
            <p className="landing-eyebrow">La suite completa</p>
            <h2 id="modules-title">Todo conectado. Sin digitar dos veces la misma información.</h2>
            <p>Las operaciones registradas pueden reflejarse en inventario, contabilidad y reportes disponibles.</p>
          </div>

          <div className="landing-tabs" role="tablist" aria-label="Módulos de CUÁDRATE">
            {modules.map((m, idx) => {
              const Icon = m.icon;
              const isSelected = active === m.key;
              return (
                <button
                  key={m.key}
                  id={`tab-${m.key}`}
                  role="tab"
                  type="button"
                  aria-selected={isSelected}
                  aria-controls={`panel-${m.key}`}
                  tabIndex={isSelected ? 0 : -1}
                  className={`module-tab ${isSelected ? 'on' : ''}`}
                  onClick={() => setActive(m.key)}
                  onKeyDown={(e) => handleTabKeyDown(e, idx)}
                >
                  <Icon size={16} />
                  <span>{m.name}</span>
                </button>
              );
            })}
          </div>

          <div
            className="landing-module-card"
            role="tabpanel"
            id={`panel-${current.key}`}
            aria-labelledby={`tab-${current.key}`}
          >
            <div className="landing-module-copy">
              <span className="module-badge-tag">{current.badge}</span>
              <h3>{current.title}</h3>
              <p>{current.text}</p>
              <ul className="module-points">
                {current.points.map((p) => (
                  <li key={p}>
                    <CheckCircle2 size={17} className="point-icon" />
                    <span>{p}</span>
                  </li>
                ))}
              </ul>
              <Link className="btn primary" to="/registro">
                <span>Probar este módulo gratis</span>
                <ArrowRight size={15} />
              </Link>
            </div>

            <div className="landing-module-preview">
              <ModuleMock kind={current.key} />
            </div>
          </div>
        </Reveal>
      </section>

      {/* Cómo Funciona (3 Pasos) */}
      <section className="landing-section" id="proceso" aria-labelledby="steps-title">
        <Reveal>
          <div className="landing-section-heading">
            <p className="landing-eyebrow">Paso a paso</p>
            <h2 id="steps-title">Pasos para comenzar</h2>
            <p>Diseñado para que cualquier emprendedor o equipo administrativo empiece sin curvas de aprendizaje pesadas.</p>
          </div>

          <ol className="landing-steps-grid">
            {steps.map((st) => (
              <li key={st.step}>
                <div className="step-badge mono">{st.step}</div>
                <h3>{st.title}</h3>
                <p>{st.desc}</p>
              </li>
            ))}
          </ol>
        </Reveal>
      </section>

      {/* Comparativa: Antes vs Con CUÁDRATE */}
      <section className="landing-section landing-compare-section" aria-labelledby="compare-title">
        <Reveal>
          <div className="landing-section-heading">
            <p className="landing-eyebrow">Antes y después</p>
            <h2 id="compare-title">Mismo negocio. Otra velocidad de operación.</h2>
          </div>

          <div className="landing-compare">
            <div className="landing-compare-col before">
              <div className="compare-header">
                <span className="compare-tag red">Gestión Manual / Excel</span>
                <h3>Sin CUÁDRATE</h3>
              </div>
              <ul>
                {compare.map((c) => (
                  <li key={c.before}>
                    <X size={17} className="compare-icon x-icon" />
                    <span>{c.before}</span>
                  </li>
                ))}
              </ul>
            </div>

            <div className="landing-compare-col after">
              <div className="compare-header">
                <span className="compare-tag green">Automatizado y Seguro</span>
                <h3>Con CUÁDRATE</h3>
              </div>
              <ul>
                {compare.map((c) => (
                  <li key={c.after}>
                    <CheckCircle2 size={17} className="compare-icon check-icon" />
                    <span>{c.after}</span>
                  </li>
                ))}
              </ul>
            </div>
          </div>
        </Reveal>
      </section>

      {/* Valores y Enfoque Dominicano */}
      <section className="landing-section" aria-labelledby="values-title">
        <Reveal>
          <div className="landing-section-heading">
            <p className="landing-eyebrow">Nuestra promesa</p>
            <h2 id="values-title">Construido para la realidad empresarial dominicana</h2>
          </div>
          <ul className="landing-values">
            {values.map((v) => (
              <li key={v.title}>
                <div className="value-bar" />
                <h3>{v.title}</h3>
                <p>{v.text}</p>
              </li>
            ))}
          </ul>
        </Reveal>
      </section>

      {/* Planes y Precios */}
      <section className="landing-section landing-pricing" id="precios" aria-labelledby="pricing-title">
        <div className="landing-section-heading">
          <p className="landing-eyebrow">Planes claros</p>
          <h2 id="pricing-title">Planes transparentes que crecen junto a ti</h2>
          <p>El plan Gratis permite hasta 100 facturas y RD$500,000 de monto facturado acumulados. Los demás límites se muestran según el plan disponible.</p>
        </div>

        {plansError && (
          <p className="landing-status" role="status">No pudimos cargar los planes en este momento. Intenta de nuevo más tarde.</p>
        )}
        {!plans.length && !plansError && (
          <p className="landing-status" role="status">Cargando planes disponibles…</p>
        )}

        {plans.length > 0 && (
          <div className="landing-plan-grid">
            {plans.filter((plan) => plan.code !== 'custom').map((plan) => {
              const isPro = plan.code === 'pro';
              const features = planFeaturesByCode[plan.code] || planFeaturesByCode.basic;
              return (
                <article className={`landing-plan-card ${isPro ? 'featured' : ''}`} key={plan.code}>

                  <div className="plan-card-header">
                    <h3>{plan.name}</h3>
                    <p className="plan-card-sub">{planSubtitles[plan.code] || ''}</p>
                    <p className="landing-price">
                      {!plan.price_usd ? (
                        <span>Gratis</span>
                      ) : (
                        <>
                          <span className="price-num">{usd.format(plan.price_usd)}</span>
                          <small> / mes</small>
                        </>
                      )}
                    </p>
                  </div>

                  <dl className="plan-limits">
                    <div>
                      <dt>Facturas (acumuladas)</dt>
                      <dd>{cap(plan.max_invoices, money.format, 'Según tope RD$')}</dd>
                    </div>
                    <div>
                      <dt>Monto facturado (acumulado)</dt>
                      <dd>{cap(plan.max_amount, (amount) => `RD$ ${money.format(amount)}`, 'Sin tope')}</dd>
                    </div>
                    <div>
                      <dt>Usuarios incluidos</dt>
                      <dd>{cap(plan.max_users, money.format, 'Según plan')}</dd>
                    </div>
                  </dl>

                  <div className="plan-features-list">
                    {features.map((feat) => (
                      <div key={feat.text} className={`plan-feat-item ${feat.highlight ? 'highlight' : ''}`}>
                        <Check size={14} />
                        <span>{feat.text}</span>
                      </div>
                    ))}
                  </div>

                  <Link
                    className={`btn landing-plan-cta ${isPro ? 'primary' : 'landing-secondary'}`}
                    to="/registro"
                  >
                    {!plan.price_usd ? 'Empezar gratis' : 'Crear cuenta'}
                  </Link>
                </article>
              );
            })}
          </div>
        )}

        {plans.some((plan) => plan.code === 'custom') && (
          <aside className="landing-custom-plan">
            <div className="custom-plan-info">
              <Building2 size={24} className="custom-icon" />
              <div>
                <h3>¿Necesitas un plan a la medida o gran volumen?</h3>
                <p>Consulta con el equipo las condiciones y límites del plan personalizado.</p>
              </div>
            </div>
            <a className="btn primary" href={SALES_MAIL}>
              <span>Contactar a Ventas</span>
              <ArrowRight size={15} />
            </a>
          </aside>
        )}

        <p className="landing-limit-rule">
          El plan se ajusta según el límite que alcances primero: cantidad de facturas o monto total facturado, acumulados y sin reinicio mensual.
        </p>
      </section>

      {/* Preguntas Frecuentes (FAQ) */}
      <section className="landing-section landing-faq" id="preguntas" aria-labelledby="faq-title">
        <div className="landing-section-heading">
          <p className="landing-eyebrow">Dudas comunes</p>
          <h2 id="faq-title">Preguntas frecuentes</h2>
          <p>Todo lo que necesitas saber antes de dar el paso.</p>
        </div>

        <div className="landing-faq-list">
          {faqs.map((f, idx) => (
            <details key={f.q} className="faq-item" name="faq-accordion" open={idx === 0}>
              <summary>
                <span>{f.q}</span>
                <ChevronDown size={18} className="faq-arrow" />
              </summary>
              <p>{f.a}</p>
            </details>
          ))}
        </div>
      </section>

      {/* Banner Final de Conversión */}
      <section className="landing-final" aria-labelledby="final-title">
        <div className="landing-final-card">
          <div className="final-sparkle"><Sparkles size={28} /></div>
          <h2 id="final-title">Deja de perder tiempo en procesos manuales. Empieza hoy.</h2>
          <p>Crea una cuenta y consulta las funciones disponibles para tu negocio.</p>
          <div className="landing-actions">
            <Link className="btn primary btn-hero" to="/registro">
              <span>Crear cuenta gratis</span>
              <ArrowRight size={17} />
            </Link>
            <a className="btn landing-secondary" href={SALES_MAIL}>
              <span>Hablar con un asesor</span>
            </a>
          </div>
          <small className="final-reassurance">Sin tarjeta de crédito para iniciar · Asistente de habilitación e-CF (beta)</small>
        </div>
      </section>

      {/* Footer Corporativo Estructurado */}
      <div className="landing-corp-footer">
        <div className="landing-corp-grid">
          <div className="corp-brand-col">
            <Link to="/" className="landing-logo-link" aria-label="CUÁDRATE Inicio">
              <CuadrateLogo size="sm" tagline />
            </Link>
            <p className="corp-by">Un producto de <img src="/brand/logo-devsdesign.png" alt="DevsDesign" width="120" height="18" loading="lazy" /></p>
            <p>
              Plataforma ERP en la nube diseñada para la facturación fiscal, control de inventario, punto de venta y contabilidad de las MIPYMES en República Dominicana.
            </p>
            <span className="corp-dgii-badge">
              <ShieldCheck size={14} /> Facturación con NCF · Asistente e-CF (beta)
            </span>
          </div>

          <div className="corp-links-col">
            <h4>Módulos</h4>
            <ul>
              <li><a href="#modulos" onClick={() => setActive('facturacion')}>Facturación y NCF</a></li>
              <li><a href="#modulos" onClick={() => setActive('inventario')}>Inventario Multialmacén</a></li>
              <li><a href="#modulos" onClick={() => setActive('pos')}>Punto de Venta (POS)</a></li>
              <li><a href="#modulos" onClick={() => setActive('contabilidad')}>Contabilidad Automática</a></li>
              <li><a href="#modulos" onClick={() => setActive('reportes')}>Formatos DGII 606/607</a></li>
            </ul>
          </div>

          <div className="corp-links-col">
            <h4>Producto</h4>
            <ul>
              <li><a href="#calculadora">Calculadora de ahorro</a></li>
              <li><a href="#proceso">Cómo funciona</a></li>
              <li><a href="#precios">Planes y precios</a></li>
              <li><a href="#preguntas">Preguntas frecuentes</a></li>
              <li><a href={SALES_MAIL}>Planes corporativos</a></li>
            </ul>
          </div>

          <div className="corp-links-col">
            <h4>Acceso y Legal</h4>
            <ul>
              <li><Link to="/login">Iniciar sesión</Link></li>
              <li><Link to="/registro">Crear cuenta gratis</Link></li>
              <li><Link to="/terminos">Términos de servicio</Link></li>
              <li><Link to="/privacidad">Política de privacidad</Link></li>
              <li><Link to="/seguridad">Seguridad de datos</Link></li>
            </ul>
          </div>
        </div>
      </div>

      {/* Footer Legal */}
      <LegalFooter />
    </main>
  );
}
