import { useEffect, useRef, useState } from 'react';
import { Link, useLocation } from 'react-router-dom';
import {
  AlertTriangle, ArrowLeft, ArrowRight, ArrowUpRight, BarChart3, BookOpen, Boxes, Building2,
  Check, CheckCircle2, ChevronDown, Clock, Cpu, Droplets, Eye,
  FileCheck2, FileSpreadsheet, FileText, Laptop, Layers, Lock, Menu,
  MessageCircle, Package, Pause, Phone, Play, QrCode, Receipt, RefreshCw,
  ShieldCheck, Sparkles, Star, Store, TrendingUp, Users, Wallet, X, Zap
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
type PublicReview = { id: number; rating: number; body: string; display_name: string; display_role: string | null; company_label: string | null; approved_at: string };

const planSubtitles: Record<string, string> = {
  free: 'Ideal para profesionales e inicio de operaciones',
  basic: 'Para pequeñas empresas en crecimiento constante',
  pro: 'Funciones avanzadas para operaciones de alto ritmo',
  advanced: 'Capacidad extendida para múltiples sucursales y equipos',
};

const planFeaturesByCode: Record<string, { text: string; highlight?: boolean }[]> = {
  free: [
    { text: 'Facturación con NCF y cotizaciones PDF' },
    { text: 'Catálogo de clientes, suplidores y productos' },
    { text: 'Punto de Venta (POS) y reportes en la aplicación' },
  ],
  basic: [
    { text: 'Facturación NCF + asistente e-CF (beta)', highlight: true },
    { text: 'Inventario multialmacén y cuentas por cobrar/pagar' },
    { text: 'Formatos DGII 606, 607, 608 y contabilidad integrada' },
  ],
  pro: [
    { text: 'Todo el ecosistema conectado sin restricciones de módulo', highlight: true },
    { text: 'Listas de precios, comisiones y arqueo de caja POS' },
    { text: 'Partida doble automática, estados financieros e IT-1' },
  ],
  advanced: [
    { text: 'Máxima capacidad operativa y multi-usuario', highlight: true },
    { text: 'Control logístico multi-sucursal y auditoría completa' },
    { text: 'Soporte prioritario y acompañamiento de implementación' },
  ],
};

const disconnectedTools = [
  {
    icon: FileText,
    title: 'Facturación Aislada',
    desc: 'En un programa viejo que no avisa cuando se agota la secuencia NCF.',
    artifact: 'Alerta: B010000089 duplicado',
    tag: 'Silo 01',
  },
  {
    icon: FileSpreadsheet,
    title: 'Inventario en Excel',
    desc: 'Hojas manuales que nadie actualiza cuando hay devoluciones o ventas.',
    artifact: '#¡REF! · Stock_Final_v4.xlsx',
    tag: 'Silo 02',
  },
  {
    icon: Boxes,
    title: 'Stock Físico a Ciegas',
    desc: 'Facturas mercancía en oficina que ya se agotó hace horas en almacén.',
    artifact: 'Sistema: 8 uds · Real: 0 uds',
    tag: 'Silo 03',
  },
  {
    icon: MessageCircle,
    title: 'Pedidos en WhatsApp',
    desc: 'Cotizaciones, RNC y comprobantes perdidos entre cientos de chats.',
    artifact: '3 cobros pendientes sin registrar',
    tag: 'Silo 04',
  },
  {
    icon: BookOpen,
    title: 'Contabilidad a Fin de Mes',
    desc: 'Recopilando facturas físicas a última hora para armar el 606 y 607.',
    artifact: 'Día 14 · 52 facturas sin digitar',
    tag: 'Silo 05',
  },
];

const connectedTools = [
  'Facturación e-CF (beta)',
  'Secuencias NCF B01/B02',
  'Inventario Multialmacén',
  'Punto de Venta POS 80mm',
  'Compras & Gastos B11',
  'Cuentas por Cobrar',
  'Cuentas por Pagar',
  'Listas de Precios',
  'Reportes 606 · 607 · 608',
  'Partida Doble Automática',
];

type FlowScenario = {
  id: string;
  label: string;
  badge: string;
  invoiceNo: string;
  ncf: string;
  ncfType: string;
  trx: string;
  time: string;
  client: string;
  rnc: string;
  seller: string;
  product: string;
  qty: string;
  warehouse: string;
  payment: string;
  subtotal: string;
  itbis: string;
  total: string;
  reactions: {
    inventory: string;
    dgii: string;
    client: string;
    accounting: string;
    ecf: string;
    treasury: string;
  };
};

const flowScenarios: FlowScenario[] = [
  {
    id: 'b01',
    label: 'Venta Corporativa (e-CF E31)',
    badge: 'Crédito Fiscal Electrónico',
    invoiceNo: 'FAC-000245',
    ncf: 'E3100000245',
    ncfType: 'Crédito Fiscal e-CF',
    trx: 'TRX-89420',
    time: 'Hoy · 11:42 AM',
    client: 'Mariana López SRL',
    rnc: '1-31-84920-2',
    seller: 'José Martínez (Comisión 3%)',
    product: 'Silla Ergonómica Ejecutiva Pro',
    qty: '2 unidades',
    warehouse: 'Almacén Central SD',
    payment: 'Transferencia Popular',
    subtotal: 'RD$ 61,440.68',
    itbis: 'RD$ 11,059.32',
    total: 'RD$ 72,500.00',
    reactions: {
      inventory: 'Almacén Central SD: -2 uds (Quedan 18 uds)',
      dgii: 'Incluido en el 607 del periodo',
      client: 'Saldo al día · Límite de crédito disponible: RD$ 250,000',
      accounting: 'Débito Banco RD$ 72,500 = Crédito Venta + ITBIS 18%',
      ecf: 'Comprobante e-CF registrado en el sistema (beta)',
      treasury: 'Ingreso conciliado en Banco Popular + Comisión RD$ 1,843',
    },
  },
  {
    id: 'pos',
    label: 'Mostrador POS (Consumo E32)',
    badge: 'Punto de Venta Rápido',
    invoiceNo: 'POS-001984',
    ncf: 'E3200001984',
    ncfType: 'Consumo Electrónico',
    trx: 'TURNO-CAJA-01',
    time: 'Hoy · 02:15 PM',
    client: 'Consumidor Final · Mostrador',
    rnc: 'Sin RNC (Consumo)',
    seller: 'Caja #1 · Turno Tarde',
    product: 'Taladro Percutor 20V + Set Brocas',
    qty: '1 combo',
    warehouse: 'Tienda Principal',
    payment: 'Efectivo + Tarjeta Azul',
    subtotal: 'RD$ 12,542.37',
    itbis: 'RD$ 2,257.63',
    total: 'RD$ 14,800.00',
    reactions: {
      inventory: 'Descuento automático de los 2 componentes del combo',
      dgii: 'Resumen diario de consumo actualizado',
      client: 'Ticket 80mm listo para imprimir',
      accounting: 'Asiento automático a Caja General y Ventas POS',
      ecf: 'Resumen electrónico emitido sin esperas en mostrador',
      treasury: 'Arqueo de Caja #1 actualizado (+RD$ 14,800 en turno)',
    },
  },
  {
    id: 'mayorista',
    label: 'Distribución Mayorista (Crédito 30d)',
    badge: 'Despacho Multialmacén',
    invoiceNo: 'FAC-000246',
    ncf: 'B0100000812',
    ncfType: 'Crédito Fiscal Tradicional',
    trx: 'COND-00419',
    time: 'Hoy · 04:08 PM',
    client: 'Supermercados Del Este SAS',
    rnc: '1-01-55219-8',
    seller: 'Carlos Mencía (Ruta Este)',
    product: 'Cajas Aceite vegetal Gourmet 12x1L',
    qty: '40 cajas',
    warehouse: 'Bodega Logística Haina',
    payment: 'Crédito a 30 días',
    subtotal: 'RD$ 166,101.69',
    itbis: 'RD$ 29,898.31',
    total: 'RD$ 196,000.00',
    reactions: {
      inventory: 'Bodega Haina: -40 cajas · Conduce de despacho generado',
      dgii: 'Comprobante B0100000812 registrado en Formato 607',
      client: 'Cuenta por cobrar creada · Vencimiento en 30 días',
      accounting: 'Débito Cuentas por Cobrar = Crédito Ingresos Mayoristas',
      ecf: 'Secuencia NCF controlada (Restan 188 números B01)',
      treasury: 'Proyección de cobro agendada + Alerta WhatsApp preventiva',
    },
  },
];

const specializedSolutions: {
  key: string;
  targetModule: ModuleKey;
  icon: any;
  badge: string;
  title: string;
  desc: string;
  metrics: string[];
}[] = [
  {
    key: 'pos',
    targetModule: 'pos',
    icon: Store,
    badge: 'Mostrador & Tiendas',
    title: 'POS (Punto de Venta Táctil)',
    desc: 'Cobra en segundos con lector de códigos de barras, pagos mixtos (efectivo, tarjeta, transferencia), apertura/cierre de turnos, arqueo ciego y tickets térmicos de 80 mm.',
    metrics: ['Arqueo ciego de turno', 'Tickets 80mm con QR', 'Teclas rápidas'],
  },
  {
    key: 'crm',
    targetModule: 'facturacion',
    icon: Users,
    badge: 'Cartera & Liquidez',
    title: 'Clientes, Crédito & Cobranzas',
    desc: 'Controla quién te debe, cuánto y desde qué fecha. Configura límites de crédito por cliente, estados de cuenta detallados y envía recordatorios por WhatsApp en un clic.',
    metrics: ['Antigüedad de saldos', 'Límites de crédito', 'Envío por WhatsApp'],
  },
  {
    key: 'inventory',
    targetModule: 'inventario',
    icon: Boxes,
    badge: 'Control de Bodegas',
    title: 'Multialmacén & Logística',
    desc: 'Administra existencias en múltiples sucursales o bodegas, realiza transferencias internas, kardex de movimientos, costo promedio ponderado y alertas de stock crítico.',
    metrics: ['Kardex auditable', 'Traslados entre bodegas', 'Alertas de stock bajo'],
  },
  {
    key: 'ecf',
    targetModule: 'facturacion',
    icon: ShieldCheck,
    badge: 'Facturación fiscal',
    title: 'Facturación Fiscal NCF & e-CF',
    desc: 'Emite comprobantes electrónicos (E31, E32, E33, E34) con nuestro asistente de habilitación e-CF (beta) o secuencias tradicionales (B01, B02, B14, B15) con validación de RNC.',
    metrics: ['E31 · E32 · E33 · E34', 'B01 · B02 · B14 · B15', 'Asistente e-CF (beta)'],
  },
  {
    key: 'purchases',
    targetModule: 'reportes',
    icon: Receipt,
    badge: 'Costos & Suplidores',
    title: 'Compras, Gastos & Retenciones',
    desc: 'Registra facturas de proveedores, genera comprobantes de compras informales (B11/E41) y gastos menores (B13/E43) aplicando retenciones de ITBIS e ISR automáticamente.',
    metrics: ['Compras B11 y Gastos B13', 'Retenciones ITBIS / ISR', 'Cuentas por pagar'],
  },
  {
    key: 'accounting',
    targetModule: 'contabilidad',
    icon: BarChart3,
    badge: 'Finanzas & CPA',
    title: 'Contabilidad & Vendedores',
    desc: 'Cada operación alimenta el Libro Diario y Mayor por partida doble sin intervención manual, mientras calcula comisiones de vendedores y prepara tus reportes fiscales.',
    metrics: ['Partida doble en vivo', 'Balanza y Estado de Resultados', 'Comisiones por venta'],
  },
];

const sectors = [
  'Ferreterías & Materiales',
  'Comercios & Retail',
  'Distribuidoras & Mayoristas',
  'Minimarkets & Supermercados',
  'Restaurantes & Cafés',
  'Farmacias & Salud',
  'Servicios Profesionales',
  'Firmas Contables CPA',
];

type ModuleKey = 'facturacion' | 'inventario' | 'pos' | 'contabilidad' | 'reportes';
const modules: {
  key: ModuleKey;
  name: string;
  shortLabel: string;
  badge: string;
  title: string;
  text: string;
  points: string[];
  icon: any;
  accent: string;
}[] = [
  {
    key: 'facturacion',
    name: 'Facturación & e-CF',
    shortLabel: 'e-CF & NCF',
    badge: 'Facturación Fiscal',
    title: 'Emite facturas con NCF y e-CF en segundos',
    text: 'Crea facturas de crédito fiscal (B01/E31), consumo (B02/E32), cotizaciones, conduces y notas de crédito. Envía el PDF profesional por correo o WhatsApp con un solo clic.',
    points: [
      'Control inteligente de secuencias NCF y vencimientos',
      'Cálculo exacto de ITBIS (18%, 16%, Exento) y descuentos',
      'Conversión instantánea de Cotización a Conduce o Factura',
    ],
    icon: FileText,
    accent: 'emerald',
  },
  {
    key: 'inventario',
    name: 'Inventario Multialmacén',
    shortLabel: 'Multialmacén',
    badge: 'Multi-Bodega',
    title: 'Existencias reales en cada sucursal y almacén',
    text: 'Catálogo con variantes, combos, costos, márgenes y alertas de reabastecimiento. Cada venta o compra actualiza tu inventario en vivo sin hojas de Excel intermedias.',
    points: [
      'Múltiples almacenes, sucursales y listas de precios',
      'Alertas automáticas de stock crítico en la campana de notificaciones',
      'Importación masiva de catálogo desde Excel en minutos',
    ],
    icon: Package,
    accent: 'cyan',
  },
  {
    key: 'pos',
    name: 'Punto de Venta (POS)',
    shortLabel: 'Terminal POS',
    badge: 'Caja Rápida 80mm',
    title: 'Terminal de caja ultrarrápido para tu mostrador',
    text: 'Optimizado para pantallas táctiles y lectores de código de barras. Controla aperturas de turno, entradas/salidas de efectivo y cuadres de caja diarios sin descuadres.',
    points: [
      'Cobro ágil en efectivo, tarjeta, transferencia o pago mixto',
      'Control riguroso de turnos de cajeros y arqueo ciego',
      'Impresión directa de tickets térmicos de 80 mm con NCF y QR',
    ],
    icon: Store,
    accent: 'teal',
  },
  {
    key: 'contabilidad',
    name: 'Contabilidad Automática',
    shortLabel: 'Partida Doble',
    badge: 'Partida Doble',
    title: 'Contabilidad formal dominicana sin digitar asientos',
    text: 'Olvídate de contabilizar a mano. Cada factura, cobro, compra o gasto genera su asiento contable cuadrado en el catálogo de cuentas dominicano en tiempo real.',
    points: [
      'Generación automática de asientos por partida doble',
      'Libro Diario, Mayor General y Balanza de Comprobación en vivo',
      'Acceso limpio para tu contador o firma CPA sin enviar papeles',
    ],
    icon: BookOpen,
    accent: 'navy',
  },
  {
    key: 'reportes',
    name: 'Reportes DGII',
    shortLabel: '606 · 607 · IT-1',
    badge: '606 · 607 · 608 · IT-1',
    title: 'Tus formatos 606, 607 y 608 listos cuando los necesites',
    text: 'Los formatos 606 (compras), 607 (ventas), 608 (anulados) y el borrador del IT-1 se construyen solos mientras trabajas. Descárgalos listos para validación.',
    points: [
      'Generación inmediata de reportes 606, 607 y 608 sin errores de cuadre',
      'Exportación directa y resumen ejecutivo de ITBIS cobrado vs. adelantado',
      'Reportes gerenciales de rentabilidad por producto, cliente y vendedor',
    ],
    icon: FileSpreadsheet,
    accent: 'amber',
  },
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
    }, { threshold: 0.02, rootMargin: '120px 0px' });
    io.observe(el);
    return () => io.disconnect();
  }, []);
  return <div ref={ref} className={`reveal ${seen ? 'in' : ''} ${className}`}>{children}</div>;
}

type HeroViewMode = 'ejecutivo' | 'pos' | 'facturacion' | 'inventario';

interface ErpScreenCapture {
  id: HeroViewMode | ModuleKey | 'diario';
  label: string;
  urlPath: string;
  src: string;
  title: string;
  subtitle: string;
  highlightBadge: string;
  highlightMetric: string;
  highlightDetail: string;
}

const ERP_CAPTURES: Record<string, ErpScreenCapture> = {
  ejecutivo: {
    id: 'ejecutivo',
    label: 'Tablero Ejecutivo',
    urlPath: 'app.cuadrate.do/tablero-principal',
    src: '/screenshots/erp-dashboard.png',
    title: 'CUÁDRATE · Centro de Control Financiero y Operativo',
    subtitle: 'Facturación del mes, cuentas por cobrar, liquidez en bancos y evolución en tiempo real.',
    highlightBadge: 'VISIÓN 360° EN VIVO',
    highlightMetric: 'RD$ 726,113.47 Facturados',
    highlightDetail: 'Venta neta, ITBIS del período y pulso financiero al instante',
  },
  pos: {
    id: 'pos',
    label: 'Terminal POS Táctil',
    urlPath: 'app.cuadrate.do/pos · Caja 01 Activa',
    src: '/screenshots/erp-pos.png',
    title: 'CUÁDRATE · Punto de Venta Táctil 80mm con Lector de Código',
    subtitle: 'Catálogo visual con fotos, control de stock en vivo, selección de NCF y cobro rápido con F4.',
    highlightBadge: 'CAJA RÁPIDA 80MM',
    highlightMetric: '4 Artículos · RD$ 213,226.00',
    highlightDetail: 'Cálculo automático de ITBIS y rebaja inmediata de almacén',
  },
  facturacion: {
    id: 'facturacion',
    label: 'Facturación NCF & e-CF',
    urlPath: 'app.cuadrate.do/ingresos/facturas',
    src: '/screenshots/erp-facturacion.png',
    title: 'CUÁDRATE · Gestión de Facturas Fiscales (B01, B02, e-CF)',
    subtitle: 'Control de comprobantes emitidos, balances por cobrar, estados de vencimiento y cobros parciales.',
    highlightBadge: 'FACTURACIÓN FISCAL',
    highlightMetric: 'B01 · B02 · E31 · E32',
    highlightDetail: 'Seguimiento de cartera vencida y envío directo por WhatsApp',
  },
  inventario: {
    id: 'inventario',
    label: 'Inventario Multialmacén',
    urlPath: 'app.cuadrate.do/inventario/items',
    src: '/screenshots/erp-inventario.png',
    title: 'CUÁDRATE · Catálogo de Productos, Costos y Existencias',
    subtitle: 'Valoración total del inventario al costo, SKUs, tasas de ITBIS y disponibilidad por unidad.',
    highlightBadge: 'STOCK VALORIZADO',
    highlightMetric: 'RD$ 3,318,000.00 en Stock',
    highlightDetail: '20 productos activos con control de margen y 0 alertas críticas',
  },
  contabilidad: {
    id: 'contabilidad',
    label: 'Contabilidad Partida Doble',
    urlPath: 'app.cuadrate.do/contabilidad/catalogo',
    src: '/screenshots/erp-contabilidad.png',
    title: 'CUÁDRATE · Catálogo de Cuentas y Mayor General Automático',
    subtitle: 'Estructura contable dominicana (Activos, Pasivos, Patrimonio, Ingresos y Costos) cuadrada al centavo.',
    highlightBadge: 'PARTIDA DOBLE AUTOMÁTICA',
    highlightMetric: 'RD$ 3,944,313.47 Activos',
    highlightDetail: 'Cuentas de caja, bancos, CxC e inventario actualizadas sin digitar asientos',
  },
  reportes: {
    id: 'reportes',
    label: 'Reportes Fiscales DGII',
    urlPath: 'app.cuadrate.do/reportes/fiscales',
    src: '/screenshots/erp-reportes.png',
    title: 'CUÁDRATE · Centro de Reportes Fiscales DGII (606, 607, 608, IT-1)',
    subtitle: 'Formatos de envío y declaraciones juradas listas para descargar y validar sin errores de cuadre.',
    highlightBadge: 'FORMATOS OFICIALES RD',
    highlightMetric: '606 · 607 · 608 · IT-1 · IR-17',
    highlightDetail: 'Generados automáticamente a partir de tus ventas, compras y retenciones',
  },
};

function HeroShowcaseMock({ onOpenLightbox }: { onOpenLightbox: (key: string) => void }) {
  const [view, setView] = useState<HeroViewMode>('ejecutivo');
  const heroTabs: { key: HeroViewMode; label: string; icon: typeof BarChart3 }[] = [
    { key: 'ejecutivo', label: 'Tablero Ejecutivo', icon: BarChart3 },
    { key: 'pos', label: 'Terminal POS', icon: Store },
    { key: 'facturacion', label: 'Facturas & NCF', icon: QrCode },
    { key: 'inventario', label: 'Inventario Real', icon: Boxes },
  ];

  const current = ERP_CAPTURES[view];

  return (
    <div className="hero-command-wrap">
      <div className="hero-mode-switcher" role="tablist" aria-label="Pantallas reales del sistema CUÁDRATE">
        {heroTabs.map((t) => {
          const Icon = t.icon;
          const active = view === t.key;
          return (
            <button
              key={t.key}
              type="button"
              role="tab"
              aria-selected={active}
              className={`hero-mode-btn ${active ? 'active' : ''}`}
              onClick={() => setView(t.key)}
            >
              <Icon size={14} />
              <span>{t.label}</span>
            </button>
          );
        })}
      </div>

      <div className="mock mock-dash cs-real-browser-frame">
        <div className="mock-bar cs-browser-chrome">
          <div className="mock-window-dots" aria-hidden="true">
            <i className="dot-red" /><i className="dot-yellow" /><i className="dot-green" />
          </div>
          <div className="cs-browser-url-pill">
            <ShieldCheck size={13} className="url-lock-icon" />
            <span className="mono">{current.urlPath}</span>
          </div>
          <div className="cs-browser-right-actions">
            <span className="mock-bar-env">
              <span className="live-pulse-dot" /> SISTEMA REAL
            </span>
            <button
              type="button"
              className="cs-expand-shot-btn"
              onClick={() => onOpenLightbox(view)}
              aria-label={`Ampliar captura de ${current.label}`}
            >
              <span>Ampliar vista</span>
              <ArrowUpRight size={13} />
            </button>
          </div>
        </div>

        <div className="cs-hero-screenshot-stage">
          {heroTabs.map((t) => {
            const shot = ERP_CAPTURES[t.key];
            const isVisible = view === t.key;
            const isPrimaryLcp = t.key === 'ejecutivo';
            return (
              <div
                key={t.key}
                className={`cs-hero-shot-layer ${isVisible ? 'is-visible' : 'is-hidden'}`}
                aria-hidden={!isVisible}
              >
                <img
                  src={shot.src}
                  alt={shot.title}
                  width={1440}
                  height={900}
                  // @ts-expect-error React supports fetchPriority attribute
                  fetchpriority={isPrimaryLcp ? 'high' : 'low'}
                  className="cs-hero-real-img"
                  onClick={() => onOpenLightbox(t.key)}
                />
              </div>
            );
          })}

          {/* Barra inferior glass superpuesta con contexto ejecutivo de la pantalla actual */}
          <div className="cs-shot-glass-caption">
            <div className="cs-shot-caption-left">
              <span className="cs-shot-live-pill">{current.highlightBadge}</span>
              <div>
                <strong>{current.highlightMetric}</strong>
                <small>{current.highlightDetail}</small>
              </div>
            </div>
            <button
              type="button"
              className="cs-shot-zoom-cta"
              onClick={() => onOpenLightbox(view)}
            >
              <Sparkles size={14} />
              <span>Inspeccionar en pantalla completa</span>
            </button>
          </div>
        </div>

        <div className="mock-float f1" aria-hidden="true">
          <span className="mock-float-icon"><Check size={14} strokeWidth={3} /></span>
          <div>
            <b>e-CF & NCF al Día</b>
            <small>Formatos 606/607/608 generados</small>
          </div>
        </div>

        <div className="mock-float f2" aria-hidden="true">
          <span className="mock-float-icon"><Zap size={14} strokeWidth={2.5} /></span>
          <div>
            <b>Partida Doble + 607</b>
            <small>Sincronizados en 0.2 seg</small>
          </div>
        </div>
      </div>
    </div>
  );
}

function InteractiveConnectedFlow() {
  const [selectedId, setSelectedId] = useState<string>('b01');
  const [pulseStep, setPulseStep] = useState<number>(6);
  const [isSimulating, setIsSimulating] = useState(false);
  const wrapRef = useRef<HTMLDivElement>(null);

  const scenario = flowScenarios.find((s) => s.id === selectedId) || flowScenarios[0];

  const triggerSimulation = (id?: string) => {
    if (id) setSelectedId(id);
    setIsSimulating(true);
    setPulseStep(0);
  };

  useEffect(() => {
    const el = wrapRef.current;
    if (
      !el ||
      typeof IntersectionObserver === 'undefined' ||
      window.matchMedia('(prefers-reduced-motion: reduce)').matches
    ) {
      return;
    }
    const io = new IntersectionObserver(
      ([entry]) => {
        if (entry.isIntersecting) {
          setIsSimulating(true);
          setPulseStep(0);
          io.disconnect();
        }
      },
      { threshold: 0.25 }
    );
    io.observe(el);
    return () => io.disconnect();
  }, []);

  useEffect(() => {
    if (!isSimulating) return;
    if (pulseStep >= 6) {
      setIsSimulating(false);
      return;
    }
    const timer = setTimeout(() => {
      setPulseStep((s) => s + 1);
    }, 220);
    return () => clearTimeout(timer);
  }, [isSimulating, pulseStep]);

  const reactionItems = [
    {
      icon: Boxes,
      color: 'cyan',
      title: 'Inventario Multialmacén',
      detail: scenario.reactions.inventory,
      badge: 'Stock al día',
      delay: '0.05s',
    },
    {
      icon: FileSpreadsheet,
      color: 'green',
      title: 'Reporte Fiscal DGII 607',
      detail: scenario.reactions.dgii,
      badge: '607 Alimentado',
      delay: '0.12s',
    },
    {
      icon: Users,
      color: 'violet',
      title: 'Cartera & Historial del Cliente',
      detail: scenario.reactions.client,
      badge: 'Registrado',
      delay: '0.18s',
    },
    {
      icon: BookOpen,
      color: 'amber',
      title: 'Contabilidad por Partida Doble',
      detail: scenario.reactions.accounting,
      badge: 'Balanceado',
      delay: '0.24s',
    },
    {
      icon: ShieldCheck,
      color: 'teal',
      title: 'Control Fiscal NCF / e-CF',
      detail: scenario.reactions.ecf,
      badge: 'Verificado',
      delay: '0.30s',
    },
    {
      icon: Wallet,
      color: 'green',
      title: 'Bancos, Caja & Comisiones',
      detail: scenario.reactions.treasury,
      badge: 'Conciliado',
      delay: '0.36s',
    },
  ];

  return (
    <div ref={wrapRef} className="kyra-flow-interactive-wrap">
      <div className="flow-scenario-bar">
        <div className="flow-scenario-tabs" role="tablist" aria-label="Escenarios de venta en República Dominicana">
          {flowScenarios.map((sc) => (
            <button
              key={sc.id}
              type="button"
              role="tab"
              aria-selected={selectedId === sc.id}
              className={`flow-scenario-btn ${selectedId === sc.id ? 'active' : ''}`}
              onClick={() => triggerSimulation(sc.id)}
            >
              <span className="scenario-dot" />
              <span>{sc.label}</span>
            </button>
          ))}
        </div>

        <button
          type="button"
          className="flow-replay-btn"
          onClick={() => triggerSimulation(selectedId)}
        >
          <RefreshCw size={14} className={isSimulating ? 'spin-icon' : ''} />
          <span>Simular reacción en cadena</span>
        </button>
      </div>

      <div className="kyra-flow-cards">
        <div className="flow-card flow-card-sale">
          <div className="flow-card-head">
            <div>
              <span className="flow-tag">1 · CUANDO VENDES</span>
              <h3 className="flow-card-title">{scenario.badge}</h3>
            </div>
            <div className="flow-invoice-chip mono">{scenario.invoiceNo}</div>
          </div>

          <div className="flow-sale-body">
            <div className="flow-row highlight-row">
              <span>Comprobante Fiscal</span>
              <b className="mono flow-ncf-badge">{scenario.ncf}</b>
            </div>
            <div className="flow-row">
              <span>Tipo de Comprobante</span>
              <b>{scenario.ncfType}</b>
            </div>
            <div className="flow-row">
              <span>Cliente / Razón Social</span>
              <b>{scenario.client}</b>
            </div>
            <div className="flow-row">
              <span>RNC / Identificación</span>
              <b className="mono">{scenario.rnc}</b>
            </div>
            <div className="flow-row">
              <span>Vendedor / Caja</span>
              <b>{scenario.seller}</b>
            </div>
            <div className="flow-row">
              <span>Producto / Servicio</span>
              <b>{scenario.product}</b>
            </div>
            <div className="flow-row">
              <span>Cantidad y Origen</span>
              <b>{scenario.qty} · {scenario.warehouse}</b>
            </div>
            <div className="flow-row">
              <span>Condición de Pago</span>
              <b>{scenario.payment}</b>
            </div>

            <div className="flow-summary-box">
              <div className="flow-sub-line">
                <span>Subtotal Neto:</span>
                <b className="mono">{scenario.subtotal}</b>
              </div>
              <div className="flow-sub-line">
                <span>ITBIS (18%):</span>
                <b className="mono">{scenario.itbis}</b>
              </div>
              <div className="flow-total-line">
                <span>Total Facturado</span>
                <strong className="mono">{scenario.total}</strong>
              </div>
            </div>
          </div>
        </div>

        <div className="flow-connector-center" aria-hidden="true">
          <div className="flow-connector-line" />
          <div className={`flow-arrow-bubble ${isSimulating ? 'pulsing' : ''}`}>
            <Zap size={22} />
          </div>
          <span className="flow-sync-label">0.2s Automático</span>
          <div className="flow-connector-line" />
        </div>

        <div className="flow-card flow-card-reactions">
          <div className="flow-card-head">
            <div>
              <span className="flow-tag green">2 · LO QUE SUCEDE AL INSTANTE</span>
              <h3 className="flow-card-title">6 áreas actualizadas sin tocar un botón</h3>
            </div>
            <span className="flow-zero-human-badge">Cero digitación manual</span>
          </div>

          <div className="flow-reactions-body">
            {reactionItems.map((item, index) => {
              const Icon = item.icon;
              const isLit = pulseStep > index;
              return (
                <div
                  key={item.title}
                  className={`flow-reaction-row ${isLit ? 'lit' : 'dimmed'}`}
                >
                  <div className={`flow-reaction-icon ${item.color}`}>
                    <Icon size={16} />
                  </div>
                  <div className="flow-reaction-copy">
                    <div className="flow-reaction-title-line">
                      <b>{item.title}</b>
                      <small className="mono">{item.delay}</small>
                    </div>
                    <small className="flow-reaction-detail">{item.detail}</small>
                  </div>
                  <span className="flow-reaction-pill">
                    <Check size={11} strokeWidth={3} /> {item.badge}
                  </span>
                </div>
              );
            })}
          </div>
        </div>
      </div>
    </div>
  );
}

function ModuleMock({ kind, onOpenLightbox }: { kind: ModuleKey; onOpenLightbox: (key: string) => void }) {
  const capture = ERP_CAPTURES[kind] || ERP_CAPTURES.pos;

  return (
    <div className="mock cs-module-real-shot-card">
      <div className="mock-bar cs-browser-chrome compact">
        <div className="mock-window-dots" aria-hidden="true">
          <i className="dot-red" /><i className="dot-yellow" /><i className="dot-green" />
        </div>
        <div className="cs-browser-url-pill">
          <ShieldCheck size={12} className="url-lock-icon" />
          <span className="mono">{capture.urlPath}</span>
        </div>
        <button
          type="button"
          className="cs-expand-shot-btn"
          onClick={() => onOpenLightbox(kind)}
          aria-label={`Ver captura completa de ${capture.label}`}
        >
          <span>Ampliar</span>
          <ArrowUpRight size={12} />
        </button>
      </div>

      <div className="cs-module-shot-viewport" onClick={() => onOpenLightbox(kind)}>
        <img
          src={capture.src}
          alt={capture.title}
          width={1440}
          height={900}
          loading="lazy"
          className="cs-module-real-img"
        />

        <div className="cs-module-shot-overlay-card">
          <div className="cs-module-overlay-top">
            <span className="cs-module-overlay-badge">{capture.highlightBadge}</span>
            <span className="cs-module-overlay-sync"><Check size={12} strokeWidth={3} /> En vivo</span>
          </div>
          <strong>{capture.highlightMetric}</strong>
          <small>{capture.highlightDetail}</small>
        </div>
      </div>
    </div>
  );
}

export default function Landing() {
  const location = useLocation();
  const [plans, setPlans] = useState<PublicPlan[]>([]);
  const [plansError, setPlansError] = useState(false);
  const [active, setActive] = useState<ModuleKey>('pos');
  const [lightboxKey, setLightboxKey] = useState<string | null>(null);
  const [isAutoCycling, setIsAutoCycling] = useState(() => {
    if (typeof window === 'undefined') return true;
    return !window.matchMedia('(prefers-reduced-motion: reduce)').matches;
  });
  const [fanHoverPaused, setFanHoverPaused] = useState(false);
  const [perDay, setPerDay] = useState(18);
  const [minutes, setMinutes] = useState(8);
  const [mobileMenuOpen, setMobileMenuOpen] = useState(false);
  const [publicReviews, setPublicReviews] = useState<PublicReview[]>([]);
  const [reviewsLoaded, setReviewsLoaded] = useState(false);
  const panelsContainerRef = useRef<HTMLDivElement>(null);
  const reviewsCarouselRef = useRef<HTMLDivElement>(null);

  const moveReviews = (direction: -1 | 1) => {
    const carousel = reviewsCarouselRef.current;
    if (!carousel) return;
    const reduceMotion = window.matchMedia('(prefers-reduced-motion: reduce)').matches;
    carousel.scrollBy({ left: direction * carousel.clientWidth, behavior: reduceMotion ? 'auto' : 'smooth' });
  };

  const hours = Math.round((perDay * minutes * 26) / 60);
  const yearlyHours = hours * 12;
  const savingsRd = Math.round(hours * 380);
  const monthlyDocs = perDay * 26;

  // Recorrido automático del abanico de 5 módulos (pausable por el usuario o al pasar el cursor)
  useEffect(() => {
    if (!isAutoCycling || fanHoverPaused) return;
    const timer = setInterval(() => {
      setActive((curr) => {
        const idx = modules.findIndex((m) => m.key === curr);
        return modules[(idx + 1) % modules.length].key;
      });
    }, 4400);
    return () => clearInterval(timer);
  }, [isAutoCycling, fanHoverPaused]);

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

  useEffect(() => {
    api.get<PublicReview[]>('/public/reviews')
      .then(setPublicReviews)
      .catch(() => setPublicReviews([]))
      .finally(() => setReviewsLoaded(true));
  }, []);

  // Sincronización nativa para búsqueda en página (Ctrl+F) sobre paneles con hidden="until-found"
  useEffect(() => {
    const container = panelsContainerRef.current;
    if (!container) return;

    const handleBeforeMatch = (e: Event) => {
      const target = e.target as HTMLElement | null;
      const panel = target?.closest('[data-module-panel]') as HTMLElement | null;
      const key = panel?.getAttribute('data-module-panel') as ModuleKey | null;
      if (key) {
        setActive(key);
      }
    };

    container.addEventListener('beforematch', handleBeforeMatch);
    return () => container.removeEventListener('beforematch', handleBeforeMatch);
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

  const jumpToModule = (modKey: ModuleKey) => {
    setActive(modKey);
    document.getElementById('modulos')?.scrollIntoView({ behavior: 'smooth' });
  };

  const activeModuleObj = modules.find((m) => m.key === active) || modules[0];

  return (
    <main className="landing coreshift-theme">
      {/* =====================================================================
          1. FLOATING PILL NAVBAR (ESTILO CORESHIFT CAPSULE)
          ===================================================================== */}
      <div className="cs-pill-nav-shell">
        <header className="cs-pill-header">
          <Link to="/" className="cs-logo-link" aria-label="CUÁDRATE Inicio">
            <CuadrateLogo size="sm" />
          </Link>

          <nav className="cs-pill-links" aria-label="Navegación principal">
            <a href="#inicio">Inicio</a>
            <a href="#problema">Núcleo ERP</a>
            <a href="#flujo">Flujo en Vivo</a>
            <a href="#beneficios">Para Todos</a>
            <a href="#modulos">Módulos</a>
            <a href="#precios">Planes</a>
            {publicReviews.length > 0 && <a href="#casos">Casos</a>}
          </nav>

          <div className="cs-pill-actions">
            <Link className="cs-btn-login" to="/login">Iniciar sesión</Link>
            <Link className="cs-btn-register" to="/registro">
              <span>Crear cuenta</span>
              <ArrowRight size={14} />
            </Link>
            <button
              type="button"
              className="landing-menu-btn"
              aria-expanded={mobileMenuOpen}
              aria-label={mobileMenuOpen ? 'Cerrar menú de navegación' : 'Abrir menú de navegación'}
              onClick={() => setMobileMenuOpen((v) => !v)}
            >
              {mobileMenuOpen ? <X size={19} /> : <Menu size={19} />}
            </button>
          </div>
        </header>

        {mobileMenuOpen && (
          <nav className="landing-mobile-drawer cs-mobile-drawer" aria-label="Menú móvil">
            <a href="#inicio" onClick={() => setMobileMenuOpen(false)}>Inicio</a>
            <a href="#problema" onClick={() => setMobileMenuOpen(false)}>Núcleo Operativo</a>
            <a href="#flujo" onClick={() => setMobileMenuOpen(false)}>Simulador en Vivo</a>
            <a href="#beneficios" onClick={() => setMobileMenuOpen(false)}>Diseñado para Todos</a>
            <a href="#modulos" onClick={() => setMobileMenuOpen(false)}>Suite en Abanico</a>
            <a href="#precios" onClick={() => setMobileMenuOpen(false)}>Planes y Precios</a>
            <a href="#preguntas" onClick={() => setMobileMenuOpen(false)}>Preguntas Frecuentes</a>
            {publicReviews.length > 0 && <a href="#casos" onClick={() => setMobileMenuOpen(false)}>Impacto Real</a>}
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
      </div>

      {/* =====================================================================
          2. HERO CORESHIFT: 3D GLOSSY SQUIRCLE CHECKMARK HUB + CIRCUIT LINES
          ===================================================================== */}
      <section className="cs-hero-section" id="inicio" aria-labelledby="landing-title">
        <div className="cs-hero-bg-grid" aria-hidden="true" />

        <div className="cs-hero-container">
          {/* Diagrama Superior de Nodos + Squircle 3D Central (Basado en frame_01) */}
          <div className="cs-hero-circuit-stage" aria-hidden="true">
            <svg className="cs-circuit-svg" viewBox="0 0 1120 270" fill="none" preserveAspectRatio="xMidYMid meet">
              <defs>
                <linearGradient id="csLineLeft" x1="0%" y1="0%" x2="100%" y2="0%">
                  <stop offset="0%" stopColor="#cbd5e1" stopOpacity="0.25" />
                  <stop offset="65%" stopColor="#2DABA9" stopOpacity="0.65" />
                  <stop offset="100%" stopColor="#229391" stopOpacity="1" />
                </linearGradient>
                <linearGradient id="csLineRight" x1="100%" y1="0%" x2="0%" y2="0%">
                  <stop offset="0%" stopColor="#cbd5e1" stopOpacity="0.25" />
                  <stop offset="65%" stopColor="#2DABA9" stopOpacity="0.65" />
                  <stop offset="100%" stopColor="#229391" stopOpacity="1" />
                </linearGradient>
              </defs>

              {/* Trazos angulares a 45° hacia el núcleo central (560, 135) */}
              <path d="M 140 50 L 340 50 L 410 112 L 500 112" stroke="url(#csLineLeft)" strokeWidth="1.75" />
              <path d="M 90 135 L 500 135" stroke="url(#csLineLeft)" strokeWidth="1.75" />
              <path d="M 170 222 L 355 222 L 420 158 L 500 158" stroke="url(#csLineLeft)" strokeWidth="1.75" />

              <path d="M 980 50 L 780 50 L 710 112 L 620 112" stroke="url(#csLineRight)" strokeWidth="1.75" />
              <path d="M 1030 135 L 620 135" stroke="url(#csLineRight)" strokeWidth="1.75" />
              <path d="M 950 222 L 765 222 L 700 158 L 620 158" stroke="url(#csLineRight)" strokeWidth="1.75" />

              {/* Pulsos luminosos viajeros hacia el núcleo 3D central */}
              <path className="cs-circuit-pulse p1" d="M 140 50 L 340 50 L 410 112 L 500 112" />
              <path className="cs-circuit-pulse p2" d="M 90 135 L 500 135" />
              <path className="cs-circuit-pulse p3" d="M 170 222 L 355 222 L 420 158 L 500 158" />
              <path className="cs-circuit-pulse p4" d="M 980 50 L 780 50 L 710 112 L 620 112" />
              <path className="cs-circuit-pulse p5" d="M 1030 135 L 620 135" />
              <path className="cs-circuit-pulse p6" d="M 950 222 L 765 222 L 700 158 L 620 158" />

              {/* Puntos de articulación de circuito */}
              <circle className="cs-joint-dot" cx="340" cy="50" r="4" fill="#2DABA9" />
              <circle className="cs-joint-dot d2" cx="410" cy="112" r="3.5" fill="#229391" />
              <circle className="cs-joint-dot d3" cx="290" cy="135" r="4" fill="#36d5be" />
              <circle className="cs-joint-dot d1" cx="355" cy="222" r="4" fill="#2DABA9" />

              <circle className="cs-joint-dot d2" cx="780" cy="50" r="4" fill="#2DABA9" />
              <circle className="cs-joint-dot d3" cx="710" cy="112" r="3.5" fill="#229391" />
              <circle className="cs-joint-dot d1" cx="830" cy="135" r="4" fill="#36d5be" />
              <circle className="cs-joint-dot" cx="765" cy="222" r="4" fill="#2DABA9" />
            </svg>

            {/* Nodos Flotantes Izquierdos */}
            <div className="cs-circuit-node node-tl">
              <div className="cs-node-squircle emerald">
                <QrCode size={20} />
              </div>
              <div className="cs-node-meta">
                <b>e-CF (beta) & NCF</b>
                <small>E31 · E32 · B01 · B02</small>
              </div>
            </div>

            <div className="cs-circuit-node node-ml">
              <div className="cs-node-squircle teal">
                <Store size={20} />
              </div>
              <div className="cs-node-meta">
                <b>POS Táctil 80mm</b>
                <small>Arqueo ciego & turnos</small>
              </div>
            </div>

            <div className="cs-circuit-node node-bl">
              <div className="cs-node-squircle cyan">
                <Boxes size={20} />
              </div>
              <div className="cs-node-meta">
                <b>Multialmacén</b>
                <small>Stock en vivo por bodega</small>
              </div>
            </div>

            {/* NÚCLEO CENTRAL 3D GLOSSY SQUIRCLE CON CHECKMARK */}
            <div className="cs-center-hub-wrap">
              <div className="cs-center-hub-halo" />
              <div className="cs-center-3d-squircle">
                <div className="cs-squircle-gloss" />
                <Check size={48} strokeWidth={3.4} className="cs-center-check-icon" />
                <span className="cs-center-hub-tag">CUÁDRATE CORE</span>
              </div>
            </div>

            {/* Nodos Flotantes Derechos */}
            <div className="cs-circuit-node node-tr">
              <div className="cs-node-squircle navy">
                <FileSpreadsheet size={20} />
              </div>
              <div className="cs-node-meta">
                <b>606 · 607 · IT-1</b>
                <small>Formatos 606/607/608</small>
              </div>
            </div>

            <div className="cs-circuit-node node-mr">
              <div className="cs-node-squircle amber">
                <BookOpen size={20} />
              </div>
              <div className="cs-node-meta">
                <b>Partida Doble</b>
                <small>Diario & Mayor sin digitar</small>
              </div>
            </div>

            <div className="cs-circuit-node node-br">
              <div className="cs-node-squircle emerald">
                <Wallet size={20} />
              </div>
              <div className="cs-node-meta">
                <b>Cartera & Bancos</b>
                <small>Crédito y WhatsApp</small>
              </div>
            </div>
          </div>

          {/* Copy Central Masivo (Basado en frame_01) */}
          <div className="cs-hero-copy-center">
            <div className="landing-eyebrow-pill cs-eyebrow-pill">
              <span className="pill-dot" />
              <span>ERP Dominicano en la Nube · Asistente e-CF (beta) + Reportes 606/607 en vivo</span>
            </div>

            <h1 id="landing-title" className="cs-hero-title">
              Toda la operación de tu empresa,{' '}
              <span className="hero-gradient">conectada en un solo lugar.</span>
            </h1>

            <p className="cs-hero-lead">
              Tu negocio ya creció; tu forma de administrarlo también debería hacerlo. Unifica facturación fiscal (NCF y e-CF), inventario multialmacén, punto de venta (POS) y contabilidad automática sin depender de 5 herramientas separadas.
            </p>

            <div className="cs-hero-cta-row">
              <Link className="cs-btn-3d-primary" to="/registro">
                <span>Empezar con el plan gratis</span>
                <ArrowRight size={17} />
              </Link>
              <a className="cs-btn-3d-secondary" href="#flujo">
                <Zap size={16} />
                <span>Simular venta en vivo</span>
              </a>
            </div>

            <div className="landing-trust-bar cs-trust-bar">
              <span><CheckCircle2 size={15} className="trust-ic" /> Sin tarjeta de crédito</span>
              <span className="trust-sep">·</span>
              <span><CheckCircle2 size={15} className="trust-ic" /> Hasta 100 facturas o RD$500k gratis</span>
              <span className="trust-sep">·</span>
              <span><ShieldCheck size={15} className="trust-ic" /> Facturación con NCF y formatos 606/607</span>
            </div>
          </div>

          {/* Showcase Interactivo en Vivo debajo del Hero */}
          <div className="cs-hero-showcase-frame">
            <HeroShowcaseMock onOpenLightbox={setLightboxKey} />
          </div>
        </div>
      </section>

      {/* =====================================================================
          3. COLLAGE FLOTANTE "SOLUCIONES CORE" + DIAGNÓSTICO DE SILOS (frame_03)
          ===================================================================== */}
      <section className="landing-section cs-collage-section" id="problema" aria-labelledby="problem-title">
        <Reveal>
          <div className="cs-collage-stage">
            {/* Tarjetas Flotantes Izquierdas (Inspiradas en frame_03) */}
            <div className="cs-collage-wing left-wing" aria-hidden="true">
              <div className="cs-float-widget fw-1">
                <div className="fw-head">
                  <span className="fw-dot green" />
                  <small className="mono">e-CF E3100000245</small>
                  <u className="fw-pill-ok">Comprobante emitido</u>
                </div>
                <b>Mariana López SRL</b>
                <div className="fw-foot">
                  <span>Crédito Fiscal</span>
                  <strong className="mono">RD$ 72,500.00</strong>
                </div>
              </div>

              <div className="cs-float-widget fw-2">
                <div className="fw-icon-row">
                  <div className="fw-squircle teal"><Store size={18} /></div>
                  <div>
                    <b>Cierre de Turno POS #1</b>
                    <small>Efectivo + Tarjeta Azul</small>
                  </div>
                </div>
                <div className="fw-bar-mini"><i style={{ width: '94%' }} /></div>
                <small className="fw-sub-ok">✓ Arqueo ciego sin diferencia</small>
              </div>

              <div className="cs-float-widget fw-3 blurred-edge">
                <div className="fw-icon-row">
                  <div className="fw-squircle cyan"><Boxes size={18} /></div>
                  <div>
                    <b>Bodega Logística Haina</b>
                    <small>428 SKUs sincronizados</small>
                  </div>
                </div>
              </div>
            </div>

            {/* Centro del Collage: Squircle 3D + Título Masivo + CTA */}
            <div className="cs-collage-center">
              <div className="cs-section-squircle-badge">
                <Layers size={24} />
              </div>
              <p className="landing-eyebrow">Diagnóstico operativo</p>
              <h2 id="problem-title">
                ¡No necesitas agregar otra herramienta! Necesitas conectar las que hoy tienes separadas.
              </h2>
              <p className="cs-collage-lead">
                Si necesitas abrir cinco programas, buscar en WhatsApp o revisar un Excel desactualizado para saber cuánto vendiste y cuánto stock queda, <strong>tu operación está perdiendo tiempo y dinero en silencioso.</strong>
              </p>
              <div className="cs-collage-cta">
                <a className="cs-btn-3d-dark" href="#flujo">
                  <span>Ver cómo se conecta todo</span>
                  <ArrowRight size={16} />
                </a>
              </div>
            </div>

            {/* Tarjetas Flotantes Derechas (Inspiradas en frame_03) */}
            <div className="cs-collage-wing right-wing" aria-hidden="true">
              <div className="cs-float-widget fw-4">
                <div className="fw-head">
                  <span className="fw-code-tag">607 · IT-1</span>
                  <u className="fw-pill-ok">Cuadrado</u>
                </div>
                <b>Reporte Fiscal del Mes</b>
                <div className="fw-foot">
                  <span>ITBIS Validado</span>
                  <strong className="mono">0 Errores</strong>
                </div>
              </div>

              <div className="cs-float-widget fw-5">
                <div className="fw-icon-row">
                  <div className="fw-squircle emerald"><BookOpen size={18} /></div>
                  <div>
                    <b>Asiento #AS-000842</b>
                    <small>Partida doble en 0.2s</small>
                  </div>
                </div>
                <div className="fw-ledger-mini mono">
                  <span>Débito Banco: 72,500</span>
                  <span>Crédito Venta: 72,500</span>
                </div>
              </div>

              <div className="cs-float-widget fw-6 blurred-edge">
                <div className="fw-icon-row">
                  <div className="fw-squircle navy"><ShieldCheck size={18} /></div>
                  <div>
                    <b>Padrón RNC Activo</b>
                    <small>Validación instantánea</small>
                  </div>
                </div>
              </div>
            </div>
          </div>

          {/* Tarjetas de los 5 Silos Desconectados que CUÁDRATE reemplaza */}
          <div className="kyra-disconnect-grid cs-silos-strip">
            {disconnectedTools.map((tool, idx) => {
              const Icon = tool.icon;
              return (
                <div key={tool.title} className="kyra-disconnect-card">
                  <div className="disconnect-card-top">
                    <span className="disconnect-num mono">0{idx + 1}</span>
                    <span className="disconnect-tag">{tool.tag} · Antes</span>
                  </div>
                  <div className="disconnect-icon-wrap">
                    <Icon size={20} />
                  </div>
                  <h3>{tool.title}</h3>
                  <p>{tool.desc}</p>
                  <div className="disconnect-artifact mono">
                    <AlertTriangle size={13} />
                    <span>{tool.artifact}</span>
                  </div>
                </div>
              );
            })}
          </div>
        </Reveal>
      </section>

      {/* =====================================================================
          4. SIMULADOR INTERACTIVO EN VIVO: CUANDO VENDES -> LO QUE SUCEDE
          ===================================================================== */}
      <section className="landing-section kyra-flow-section" id="flujo" aria-labelledby="flow-title">
        <Reveal>
          <div className="landing-section-heading">
            <div className="cs-section-squircle-badge">
              <Zap size={24} />
            </div>
            <p className="landing-eyebrow">Pruébalo tú mismo en vivo</p>
            <h2 id="flow-title">Todo está conectado porque tu negocio también lo está.</h2>
            <p>
              Selecciona un escenario real en República Dominicana y observa cómo una sola venta actualiza 6 áreas operativas sin intervención humana.
            </p>
          </div>

          <InteractiveConnectedFlow />
        </Reveal>
      </section>

      {/* =====================================================================
          5. BENTO GRID DE 5 TARJETAS "DISEÑADO PARA TODOS" (frame_05 & frame_07)
          ===================================================================== */}
      <section className="landing-section cs-bento5-section" id="beneficios" aria-labelledby="bento5-title">
        <Reveal>
          <div className="landing-section-heading">
            <div className="cs-section-squircle-badge">
              <Users size={24} />
            </div>
            <p className="landing-eyebrow">Impacto ejecutivo y operativo</p>
            <h2 id="bento5-title">Diseñado para todos en tu empresa</h2>
            <p>
              Desde el propietario que exige claridad financiera hasta el equipo de mostrador y el contador CPA que prepara los impuestos.
            </p>
          </div>

          <div className="cs-bento5-grid">
            {/* FILA SUPERIOR: 3 TARJETAS IGUALES (4 cols c/u en grid de 12) */}

            {/* Card 1 (frame_05 izq): Gráfico de barras verticales + Tooltip flotante */}
            <article className="cs-bento-card span-4">
              <div className="cs-bento-graphic graphic-bars" aria-hidden="true">
                <div className="cs-floating-metric-pill">
                  <span>▲ +18.4% Rentabilidad</span>
                </div>
                <div className="cs-dashed-guide" />
                <div className="cs-mini-bars-stage">
                  {[42, 58, 48, 76, 92, 64, 84].map((val, idx) => (
                    <div key={idx} className={`cs-mini-bar-col ${idx === 4 ? 'peak' : ''}`}>
                      <div className="cs-mini-bar-track">
                        <div className="cs-mini-bar-fill" style={{ height: `${val}%` }} />
                      </div>
                    </div>
                  ))}
                </div>
              </div>
              <div className="cs-bento-copy">
                <span className="cs-bento-tag">PARA DUEÑOS Y GERENTES</span>
                <h3>Visión financiera 360° en tiempo real</h3>
                <p>
                  Consulta tus ventas del día, utilidad real por producto, flujo de caja y cuentas por cobrar desde tu celular o laptop sin esperar al cierre de mes.
                </p>
              </div>
            </article>

            {/* Card 2 (frame_05 centro): Círculos concéntricos radar + Píldoras glass apiladas */}
            <article className="cs-bento-card span-4">
              <div className="cs-bento-graphic graphic-radar" aria-hidden="true">
                <div className="cs-radar-ring r1" />
                <div className="cs-radar-ring r2" />
                <div className="cs-radar-ring r3" />
                <div className="cs-radar-pills-stack">
                  <div className="cs-radar-pill p-back">
                    <CheckCircle2 size={14} />
                    <span>Existencias por bodega al día</span>
                  </div>
                  <div className="cs-radar-pill p-mid">
                    <CheckCircle2 size={14} />
                    <span>Límites de crédito validados</span>
                  </div>
                  <div className="cs-radar-pill p-front">
                    <span className="cs-pill-check-badge"><Check size={12} strokeWidth={3} /></span>
                    <b>Cero doble digitación en caja</b>
                  </div>
                </div>
              </div>
              <div className="cs-bento-copy">
                <span className="cs-bento-tag">PARA VENTAS Y OPERACIONES</span>
                <h3>Agilidad total en mostrador y almacén</h3>
                <p>
                  Convierte cotizaciones en conduces y facturas en un clic, cobra rápido en el POS de 80mm y evita vender mercancía agotada.
                </p>
              </div>
            </article>

            {/* Card 3 (frame_05 der): Líneas verticales punteadas + Squircle 3D Escudo sobre documentos */}
            <article className="cs-bento-card span-4">
              <div className="cs-bento-graphic graphic-shield" aria-hidden="true">
                <div className="cs-vertical-dashes" />
                <div className="cs-doc-back-card doc-left">
                  <small className="mono">606 · 607</small>
                  <div className="doc-lines"><i /><i /><i /></div>
                </div>
                <div className="cs-doc-back-card doc-right">
                  <small className="mono">e-CF E31</small>
                  <div className="doc-lines"><i /><i /><i /></div>
                </div>
                <div className="cs-shield-3d-squircle">
                  <ShieldCheck size={30} strokeWidth={2.2} />
                </div>
              </div>
              <div className="cs-bento-copy">
                <span className="cs-bento-tag">PARA CONTADORES Y CUMPLIMIENTO</span>
                <h3>Contabilidad y formatos fiscales al día</h3>
                <p>
                  Cada operación alimenta el Libro Diario y Mayor por partida doble y genera los formatos 606, 607, 608 e IT-1 listos para declarar.
                </p>
              </div>
            </article>

            {/* FILA INFERIOR: 2 TARJETAS ASIMÉTRICAS (7 cols izq + 5 cols der — frame_07) */}

            {/* Card 4 (frame_07 izq, ancha): Copy + 2 paneles UI superpuestos a la derecha */}
            <article className="cs-bento-card span-7 cs-bento-wide">
              <div className="cs-bento-wide-left">
                <div className="cs-mini-3d-squircle">
                  <Clock size={22} />
                </div>
                <div className="cs-bento-copy">
                  <span className="cs-bento-tag">MENOS HERRAMIENTAS SEPARADAS</span>
                  <h3>Reemplaza 4 mensualidades separadas por un único núcleo</h3>
                  <p>
                    Deja de pagar por separado facturador electrónico, sistema de caja POS, control de inventario y software contable. Todo convive sincronizado desde el plan Gratis.
                  </p>
                </div>
              </div>

              <div className="cs-bento-wide-right">
                {/* Captura Real del POS e Inventario en Perspectiva */}
                <div
                  className="cs-wide-real-shot-frame"
                  onClick={() => setLightboxKey('pos')}
                  role="button"
                  tabIndex={0}
                  onKeyDown={(e) => { if (e.key === 'Enter' || e.key === ' ') { e.preventDefault(); setLightboxKey('pos'); } }}
                  aria-label="Ver captura real del Punto de Venta en pantalla completa"
                >
                  <div className="cs-wide-shot-bar" aria-hidden="true">
                    <span className="dot-r" /><span className="dot-y" /><span className="dot-g" />
                    <small className="mono">app.cuadrate.do/pos</small>
                  </div>
                  <img
                    src="/screenshots/erp-pos.png"
                    alt="Terminal POS Táctil de CUÁDRATE con catálogo visual y carrito en vivo"
                    width={1440}
                    height={900}
                    loading="lazy"
                    className="cs-wide-shot-img"
                  />
                </div>

                {/* Panel UI Superpuesto: Actividad Sincronizada */}
                <div className="cs-wide-ui-card ui-list-card cs-wide-floating-overlay" aria-hidden="true">
                  <div className="ui-card-head">
                    <b>Sincronización Real</b>
                    <span>0.2s sync</span>
                  </div>
                  <div className="ui-list-rows">
                    <div className="ui-list-row">
                      <span className="ui-ava">ML</span>
                      <div>
                        <b>Factura + NCF / e-CF</b>
                        <small>607 actualizado al instante</small>
                      </div>
                      <u className="ok">Al día</u>
                    </div>
                    <div className="ui-list-row">
                      <span className="ui-ava teal">POS</span>
                      <div>
                        <b>Caja 01 · RD$ 213,226</b>
                        <small>4 ítems · Rebaja almacén</small>
                      </div>
                      <u className="ok">Cuadrado</u>
                    </div>
                  </div>
                </div>
              </div>
            </article>

            {/* Card 5 (frame_07 der, 5 cols): Rueda Orbital de Ecosistema que Crece Contigo */}
            <article className="cs-bento-card span-5 cs-bento-orbit-card">
              <div className="cs-bento-graphic graphic-orbit" aria-hidden="true">
                <div className="cs-orbit-track" />
                <div className="cs-orbit-center-hub">
                  <Cpu size={24} />
                </div>
                <div className="cs-orbit-wheel-rotator">
                  <span className="cs-orbit-node n1"><span className="cs-orbit-icon-inner"><Store size={15} /></span></span>
                  <span className="cs-orbit-node n2"><span className="cs-orbit-icon-inner"><QrCode size={15} /></span></span>
                  <span className="cs-orbit-node n3"><span className="cs-orbit-icon-inner"><Boxes size={15} /></span></span>
                  <span className="cs-orbit-node n4"><span className="cs-orbit-icon-inner"><BookOpen size={15} /></span></span>
                  <span className="cs-orbit-node n5"><span className="cs-orbit-icon-inner"><FileCheck2 size={15} /></span></span>
                  <span className="cs-orbit-node n6"><span className="cs-orbit-icon-inner"><Users size={15} /></span></span>
                </div>
              </div>
              <div className="cs-bento-copy">
                <span className="cs-bento-tag">ESCALABILIDAD MODULAR</span>
                <h3>Crece en sucursales, bodegas y usuarios con control total</h3>
                <p>
                  Activa listas de precios mayoristas, comisiones de vendedores, múltiples cajas y permisos por rol a tu propio ritmo.
                </p>
              </div>
            </article>
          </div>
        </Reveal>
      </section>

      {/* =====================================================================
          6. ABANICO EN ARCO DE 5 SQUIRCLES INCLINADOS (frame_09 & frame_11)
             + SUITE INTERACTIVA DE MÓDULOS CON BÚSQUEDA NATIVA CTRL+F
          ===================================================================== */}
      <section className="landing-section cs-fan-modules-section" id="modulos" aria-labelledby="modules-title">
        <Reveal>
          <div
            className="cs-fan-showcase-box"
            onMouseEnter={() => setFanHoverPaused(true)}
            onMouseLeave={() => setFanHoverPaused(false)}
          >
            <div className="landing-section-heading cs-fan-heading">
              <div className="cs-section-squircle-badge">
                <Sparkles size={24} />
              </div>
              <p className="landing-eyebrow">Suite integrada de punta a punta</p>
              <h2 id="modules-title">Conecta todas las áreas de tu negocio en segundos</h2>
              <p>
                Haz clic en cualquier tarjeta del abanico para inspeccionar cómo funciona cada módulo por dentro.
              </p>
            </div>

            {/* Abanico en Arco de 5 Tarjetas Squircle Inclinadas (frame_09 & frame_11) */}
            <div className="cs-fan-arc-stage" role="tablist" aria-label="Módulos principales en abanico">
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
                    className={`cs-fan-squircle-card fan-pos-${idx} accent-${m.accent} ${isSelected ? 'active' : ''}`}
                    onClick={() => setActive(m.key)}
                    onFocus={() => setFanHoverPaused(true)}
                    onBlur={() => setFanHoverPaused(false)}
                    onKeyDown={(e) => handleTabKeyDown(e, idx)}
                  >
                    <div className="cs-fan-card-gloss" />
                    <div className="cs-fan-icon-wrap">
                      <Icon size={34} strokeWidth={2} />
                    </div>
                    <span className="cs-fan-card-label">{m.shortLabel}</span>
                    {isSelected && <span className="cs-fan-active-dot" />}
                  </button>
                );
              })}
            </div>

            {/* Leyenda Dinámica Centrada debajo del Abanico + Botón de Pausa/Play */}
            <div className="cs-fan-active-caption" aria-live="polite">
              <div className="cs-fan-caption-pills">
                <span className="module-badge-tag">{activeModuleObj.badge}</span>
                <button
                  type="button"
                  className="cs-motion-toggle-btn"
                  aria-pressed={!isAutoCycling}
                  onClick={() => setIsAutoCycling((v) => !v)}
                >
                  {isAutoCycling ? <Pause size={12} /> : <Play size={12} />}
                  <span>{isAutoCycling ? 'Pausar rotación' : 'Reanudar rotación'}</span>
                </button>
              </div>
              <h3>{activeModuleObj.name}</h3>
              <p>{activeModuleObj.text}</p>
            </div>

            {/* Paneles Interactivos con soporte nativo Ctrl+F (hidden="until-found") */}
            <div ref={panelsContainerRef} className="landing-module-panels-wrap cs-fan-panel-wrap">
              {modules.map((m) => {
                const isSelected = active === m.key;
                return (
                  <div
                    key={m.key}
                    role="tabpanel"
                    id={`panel-${m.key}`}
                    aria-labelledby={`tab-${m.key}`}
                    data-module-panel={m.key}
                    // @ts-expect-error React supports string 'until-found' in modern browsers
                    hidden={isSelected ? undefined : 'until-found'}
                  >
                    <div className="landing-module-card cs-module-detail-card">
                      <div className="landing-module-copy">
                        <span className="module-badge-tag">{m.badge}</span>
                        <h3>{m.title}</h3>
                        <p>{m.text}</p>
                        <ul className="module-points">
                          {m.points.map((p) => (
                            <li key={p}>
                              <CheckCircle2 size={17} className="point-icon" />
                              <span>{p}</span>
                            </li>
                          ))}
                        </ul>
                        <Link className="cs-btn-3d-primary" to="/registro">
                          <span>Probar {m.name} gratis</span>
                          <ArrowRight size={15} />
                        </Link>
                      </div>

                      <div className="landing-module-preview">
                        <ModuleMock kind={m.key} onOpenLightbox={setLightboxKey} />
                      </div>
                    </div>
                  </div>
                );
              })}
            </div>
          </div>
        </Reveal>
      </section>

      {/* =====================================================================
          7. CUÁDRATE CRECE CONTIGO: 6 SOLUCIONES ESPECIALIZADAS + SECTORES RD
          ===================================================================== */}
      <section className="landing-section kyra-crece-section" id="soluciones" aria-labelledby="crece-title">
        <Reveal>
          <div className="landing-section-heading">
            <p className="landing-eyebrow">Potencia modular</p>
            <h2 id="crece-title">Y cuando necesites más, CUÁDRATE Crece Contigo</h2>
            <p>
              Cada herramienta especializada ya forma parte de la arquitectura. Actívalas a tu ritmo sin migraciones traumáticas ni costos ocultos.
            </p>
          </div>

          <div className="kyra-crece-grid">
            {specializedSolutions.map((sol) => {
              const Icon = sol.icon;
              return (
                <article key={sol.key} className="kyra-crece-card">
                  <div className="crece-card-top">
                    <div className="crece-icon-wrap">
                      <Icon size={22} />
                    </div>
                    <span className="crece-badge">{sol.badge}</span>
                  </div>

                  <div className="crece-card-body">
                    <h3>{sol.title}</h3>
                    <p>{sol.desc}</p>

                    <div className="crece-metrics-list">
                      {sol.metrics.map((m) => (
                        <span key={m} className="crece-metric-chip">
                          <Check size={12} strokeWidth={3} /> {m}
                        </span>
                      ))}
                    </div>
                  </div>

                  <button
                    type="button"
                    className="crece-link-btn"
                    onClick={() => jumpToModule(sol.targetModule)}
                  >
                    <span>Explorar módulo en vivo</span>
                    <ArrowRight size={14} />
                  </button>
                </article>
              );
            })}
          </div>

          <div className="landing-sectors-bar">
            <span className="sectors-label">DISEÑADO PARA EL RITMO DE LOS NEGOCIOS EN REPÚBLICA DOMINICANA:</span>
            <div className="sectors-tags">
              {sectors.map((sec) => (
                <span key={sec} className="sector-tag">{sec}</span>
              ))}
            </div>
          </div>
        </Reveal>
      </section>

      {publicReviews.length > 0 && <section className="landing-section" id="casos" aria-labelledby="reviews-title">
        <div className="landing-section-heading"><p className="landing-eyebrow">Voces de la comunidad</p><h2 id="reviews-title">Negocios que crecen con CUÁDRATE</h2></div>
        <div className="cs-carousel-track" ref={reviewsCarouselRef} aria-label="Reseñas aprobadas">
          {publicReviews.map((review) => <article className="cs-review-card" key={review.id}>
            <div className="cs-review-stars" aria-label={`${review.rating} de 5 estrellas`}><span>{'★'.repeat(review.rating)}</span></div>
            <blockquote className="cs-review-quote">“{review.body}”</blockquote>
            <span className="cs-review-divider" aria-hidden="true" />
            <h4>{review.display_name}</h4>
            <small>{[review.display_role, review.company_label].filter(Boolean).join(' · ')}</small>
          </article>)}
        </div>
        {publicReviews.length > 1 && (
          <div className="cs-carousel-controls">
            <button className="cs-carousel-btn" type="button" aria-label="Reseña anterior"
              onClick={() => moveReviews(-1)}><ArrowLeft size={18} /></button>
            <button className="cs-carousel-btn" type="button" aria-label="Reseña siguiente"
              onClick={() => moveReviews(1)}><ArrowRight size={18} /></button>
          </div>
        )}
      </section>}

      {reviewsLoaded && publicReviews.length === 0 && (
        <section className="landing-section cs-review-invite" id="primera-resena" aria-labelledby="review-invite-title">
          <div className="cs-review-invite-card">
            <p className="landing-eyebrow">Voces de la comunidad</p>
            <h2 id="review-invite-title">Sé el primero en contar tu experiencia</h2>
            <p>
              Regístrate, prueba CUÁDRATE con tu negocio y, cuando lleves unos días usándolo,
              cuéntanos cómo te va. Las reseñas de nuestros clientes aparecerán aquí.
            </p>
            <Link className="cs-review-invite-btn" to="/registro"><span>Crear cuenta gratis</span><ArrowRight size={18} /></Link>
          </div>
        </section>
      )}

      {/* =====================================================================
          9. CALCULADORA INTERACTIVA DE EFICIENCIA Y ROI
          ===================================================================== */}
      <section className="landing-section landing-calc-section" id="calculadora" aria-labelledby="calc-title">
        <Reveal>
          <div className="landing-section-heading">
            <p className="landing-eyebrow">Calculadora de retorno operativo</p>
            <h2 id="calc-title">¿Cuánto tiempo y dinero recupera tu negocio al automatizar con CUÁDRATE?</h2>
            <p>Ajusta el volumen diario de tu empresa y descubre el impacto anual de eliminar los procesos manuales.</p>
          </div>

          <div className="landing-calc">
            <div className="calc-inputs">
              <div className="calc-heading">
                <Sparkles size={20} className="calc-sparkle" />
                <h3>Simula el volumen de tu operación</h3>
              </div>
              <p className="muted small">Desliza los controles según el ritmo actual de tu facturación y caja:</p>

              <label className="calc-slider-box">
                <div className="slider-label">
                  <span>Facturas o tickets emitidos por día:</span>
                  <b className="mono font-bold">{perDay} documentos / día</b>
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
                  <span>Minutos invertidos hoy por factura manual + registro Excel:</span>
                  <b className="mono font-bold">{minutes} minutos c/u</b>
                </div>
                <input
                  type="range"
                  min={1}
                  max={25}
                  value={minutes}
                  onChange={(e) => setMinutes(Number(e.target.value))}
                />
              </label>

              <div className="calc-mini-kpis">
                <div className="calc-mini-kpi">
                  <small>Documentos al mes</small>
                  <b className="mono">{money.format(monthlyDocs)} docs</b>
                </div>
                <div className="calc-mini-kpi">
                  <small>Horas anuales liberadas</small>
                  <b className="mono">{money.format(yearlyHours)} hrs/año</b>
                </div>
              </div>
            </div>

            <div className="landing-calc-result" aria-live="polite">
              <span className="calc-res-tag">Impacto mensual estimado</span>
              <strong className="mono">{hours}h</strong>
              <span className="calc-res-label">horas productivas recuperadas cada mes</span>
              <div className="calc-res-money">
                <span>Valor estimado del tiempo operativo:</span>
                <b className="mono">~RD$ {money.format(savingsRd)} / mes</b>
              </div>
              <small>
                Estimación ilustrativa basada en 26 días laborables y un costo operativo promedio de RD$380/hora al automatizar facturación, rebaja de stock y generación del 607.
              </small>
            </div>
          </div>
        </Reveal>
      </section>

      {/* =====================================================================
          10. PLANES Y PRECIOS TRANSPARENTES (SIN DESBORDAMIENTO)
          ===================================================================== */}
      <section className="landing-section landing-pricing" id="precios" aria-labelledby="pricing-title">
        <div className="landing-section-heading">
          <div className="cs-section-squircle-badge">
            <Wallet size={24} />
          </div>
          <p className="landing-eyebrow">Inversión transparente</p>
          <h2 id="pricing-title">Planes claros que escalan al ritmo de tus ventas</h2>
          <p>
            Comienza hoy con el plan Gratis (hasta 100 facturas o RD$500,000 acumulados) con todos los módulos conectados.
          </p>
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
                  {isPro && <span className="landing-plan-tag">MÁS ELEGIDO</span>}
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
                      <dt>Facturas (acum.)</dt>
                      <dd>{plan.code === 'advanced' && plan.max_invoices == null ? 'Sin límite por cantidad' : cap(plan.max_invoices, money.format, 'Según tope RD$')}</dd>
                    </div>
                    <div>
                      <dt>Monto facturado</dt>
                      <dd>{cap(plan.max_amount, (amount) => `RD$ ${money.format(amount)}`, 'Sin tope')}</dd>
                    </div>
                    <div>
                      <dt>Usuarios incluidos</dt>
                      <dd>{plan.code === 'advanced' && plan.max_users == null ? 'Ilimitados' : cap(plan.max_users, money.format, 'Según plan')}</dd>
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
                    {!plan.price_usd ? 'Empezar gratis ahora' : 'Elegir este plan'}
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
                <h3>¿Operación corporativa, franquicias o alto volumen de facturación?</h3>
                <p>Configuramos un plan a la medida de tus sucursales, usuarios y volumen de comprobantes e-CF.</p>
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

      {/* =====================================================================
          11. PREGUNTAS FRECUENTES (ACORDEÓN NATIVO EXCLUSIVO)
          ===================================================================== */}
      <section className="landing-section landing-faq" id="preguntas" aria-labelledby="faq-title">
        <div className="landing-section-heading">
          <p className="landing-eyebrow">Respuestas claras</p>
          <h2 id="faq-title">Preguntas frecuentes</h2>
          <p>Todo lo que necesitas saber sobre facturación fiscal, migración y seguridad en CUÁDRATE.</p>
        </div>

        <div className="landing-faq-list">
          {faqs.map((f, idx) => (
            <details key={f.q} className="faq-item" name="faq-accordion" open={idx === 0}>
              <summary>
                <span>{f.q}</span>
                <ChevronDown size={18} className="faq-arrow" />
              </summary>
              <div className="faq-answer-body">
                <p>{f.a}</p>
              </div>
            </details>
          ))}
        </div>
      </section>

      {/* =====================================================================
          12. PORTAL FINAL DE CONVERSIÓN + FOOTER CARD CON WATERMARK GIGANTE (frame_17)
          ===================================================================== */}
      <section className="landing-final" aria-labelledby="final-title">
        <div className="landing-final-card">
          <div className="final-glow-orb" aria-hidden="true" />
          <div className="final-sparkle"><Sparkles size={26} /></div>
          <span className="final-eyebrow">EL MOMENTO DE ORDENAR TU EMPRESA ES HOY</span>
          <h2 id="final-title">¿Listo para pasar al siguiente nivel en tu negocio?</h2>
          <p>
            Toda la operación de tu empresa, conectada en un solo lugar. Facturación e-CF, inventario multialmacén, POS y contabilidad automática con identidad dominicana.
          </p>
          <div className="landing-actions">
            <Link className="btn primary btn-hero" to="/registro">
              <span>Crear cuenta gratis ahora</span>
              <ArrowRight size={17} />
            </Link>
            <a className="btn landing-secondary final-sec-btn" href={SALES_MAIL}>
              <MessageCircle size={16} />
              <span>Hablar con un asesor</span>
            </a>
          </div>
          <small className="final-reassurance">
            ✓ Sin tarjeta de crédito para iniciar · ✓ Configuración en 5 minutos · ✓ Asistente e-CF (beta)
          </small>
        </div>
      </section>

      {/* Footer Card Estilo CoreShift con Marca de Agua Tipográfica Gigante (frame_17) */}
      <div className="cs-footer-outer">
        <div className="cs-footer-card">
          <div className="landing-corp-grid cs-footer-grid">
            <div className="corp-brand-col cs-footer-mission">
              <Link to="/" className="landing-logo-link" aria-label="CUÁDRATE Inicio">
                <CuadrateLogo size="sm" tagline />
              </Link>
              <h3 className="cs-footer-statement">
                Empoderamos a las empresas dominicanas con facturación, inventario y contabilidad conectados en tiempo real.
              </h3>
              <p className="corp-by">
                Un producto de <img src="/brand/logo-devsdesign.png" alt="DevsDesign" width="120" height="18" loading="lazy" />
              </p>
              <span className="corp-dgii-badge">
                <ShieldCheck size={14} /> Facturación con NCF · Asistente e-CF (beta)
              </span>
            </div>

            <div className="corp-links-col">
              <h4>Módulos</h4>
              <ul>
                <li><a href="#modulos" onClick={() => setActive('facturacion')}>Facturación y NCF / e-CF</a></li>
                <li><a href="#modulos" onClick={() => setActive('inventario')}>Inventario Multialmacén</a></li>
                <li><a href="#modulos" onClick={() => setActive('pos')}>Punto de Venta (POS)</a></li>
                <li><a href="#modulos" onClick={() => setActive('contabilidad')}>Contabilidad Automática</a></li>
                <li><a href="#modulos" onClick={() => setActive('reportes')}>Formatos DGII 606/607</a></li>
              </ul>
            </div>

            <div className="corp-links-col">
              <h4>Arquitectura</h4>
              <ul>
                <li><a href="#problema">Núcleo Operativo</a></li>
                <li><a href="#flujo">Simulador en Vivo</a></li>
                <li><a href="#beneficios">Diseñado para Todos</a></li>
                <li><a href="#precios">Planes y Precios</a></li>
                {publicReviews.length > 0 && <li><a href="#casos">Casos</a></li>}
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

          {/* Marca de Agua Tipográfica Gigante Difuminada al Borde Inferior (Basada en frame_17) */}
          <div className="cs-footer-watermark" aria-hidden="true">
            <span>CUÁDRATE</span>
          </div>
        </div>
      </div>

      {/* Footer Legal */}
      <LegalFooter />

      {/* =====================================================================
          MODAL / LIGHTBOX DE INSPECCIÓN DE PANTALLAS REALES DEL ERP (1440×900)
          ===================================================================== */}
      {lightboxKey && ERP_CAPTURES[lightboxKey] && (
        <div
          className="cs-lightbox-backdrop"
          role="dialog"
          aria-modal="true"
          aria-label={ERP_CAPTURES[lightboxKey].title}
          onClick={() => setLightboxKey(null)}
        >
          <div className="cs-lightbox-dialog" onClick={(e) => e.stopPropagation()}>
            <div className="cs-lightbox-header">
              <div className="cs-lightbox-title-wrap">
                <span className="cs-shot-live-pill">{ERP_CAPTURES[lightboxKey].highlightBadge}</span>
                <div>
                  <strong>{ERP_CAPTURES[lightboxKey].title}</strong>
                  <small>{ERP_CAPTURES[lightboxKey].subtitle}</small>
                </div>
              </div>
              <div className="cs-lightbox-actions">
                <Link className="cs-btn-3d-primary cs-lightbox-cta" to="/registro">
                  <span>Probar este módulo gratis</span>
                  <ArrowRight size={14} />
                </Link>
                <button
                  type="button"
                  className="cs-lightbox-close"
                  onClick={() => setLightboxKey(null)}
                  aria-label="Cerrar vista ampliada"
                >
                  <X size={18} />
                </button>
              </div>
            </div>

            <div className="cs-lightbox-body">
              <img
                src={ERP_CAPTURES[lightboxKey].src}
                alt={ERP_CAPTURES[lightboxKey].title}
                width={1440}
                height={900}
                className="cs-lightbox-img"
              />
            </div>

            <div className="cs-lightbox-switcher" role="tablist" aria-label="Cambiar captura del sistema">
              {Object.values(ERP_CAPTURES).map((capItem) => (
                <button
                  key={capItem.id}
                  type="button"
                  role="tab"
                  aria-selected={lightboxKey === capItem.id}
                  className={`cs-lightbox-pill ${lightboxKey === capItem.id ? 'active' : ''}`}
                  onClick={() => setLightboxKey(capItem.id)}
                >
                  {capItem.label}
                </button>
              ))}
            </div>
          </div>
        </div>
      )}
    </main>
  );
}
