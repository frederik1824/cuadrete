import { ChangeEvent, ReactNode, useEffect, useState } from 'react';
import { useNavigate } from 'react-router-dom';
import {
  AlertTriangle, BadgeCheck, Check, ChevronDown, ChevronRight, ChevronUp, Copy, Download,
  ExternalLink, FileCode2, FileText, KeyRound, Loader2, ShieldCheck,
  TrendingUp, Upload, X, Zap, ArrowLeft, ArrowRight, RefreshCw, HelpCircle, Building2,
  Compass, BookOpen, Clock, Lightbulb, CheckCircle2, Info, ArrowUpRight
} from 'lucide-react';
import { api, getToken } from '../lib/api';
import { today } from '../lib/format';
import { ErrorBox, Loading, useConfirm, useFetch, useToast } from '../components/ui';

const PORTAL_URL = 'https://ecf.dgii.gov.do/certecf/portalcertificacion/Login?ReturnUrl=%2Fcertecf%2Fportalcertificacion';

/** Pasos principales de la guía de habilitación horizontal */
interface StepDef {
  stepNumber: number;
  label: string;
  short: string;
  iconName: 'file' | 'zap' | 'code' | 'url' | 'shield' | 'check';
  substeps: { id: string; label: string }[];
}

const STEPS: StepDef[] = [
  {
    stepNumber: 1,
    label: 'Generación de la postulación',
    short: 'Postulación',
    iconName: 'file',
    substeps: [
      { id: 'postulation-creation', label: 'Creación de postulación' },
      { id: 'postulation-sign-and-send', label: 'Firma y envío XML' },
      { id: 'postulation-validation', label: 'Validación DGII' },
    ]
  },
  {
    stepNumber: 2,
    label: 'Pruebas de simulación e-CF',
    short: 'Pruebas e-CF',
    iconName: 'zap',
    substeps: [
      { id: 'test-data-creation', label: 'Datos de prueba' },
      { id: 'ecf-simulation-tests-send', label: 'Envío de simulación' },
      { id: 'consumption-invoice-send', label: 'Factura consumo <250k' },
    ]
  },
  {
    stepNumber: 3,
    label: 'Representaciones impresas',
    short: 'Representaciones',
    iconName: 'code',
    substeps: [
      { id: 'printed-representations-send', label: 'Envío de PDFs impresos' },
      { id: 'printed-representations-validation', label: 'Validación de impresas' },
    ]
  },
  {
    stepNumber: 4,
    label: 'URL Servicios de Producción',
    short: 'URLs Producción',
    iconName: 'url',
    substeps: [
      { id: 'production-services-urls', label: 'Configuración de URLs' }
    ]
  },
  {
    stepNumber: 5,
    label: 'Declaración jurada',
    short: 'Declaración Jurada',
    iconName: 'shield',
    substeps: [
      { id: 'sworn-declaration-creation', label: 'Creación declaración' },
      { id: 'sworn-declaration-sign-and-send', label: 'Firma y envío digital' },
    ]
  },
  {
    stepNumber: 6,
    label: 'Asignación de roles y NCF',
    short: 'Roles & NCF',
    iconName: 'check',
    substeps: [
      { id: 'roles-assignment', label: 'Asignación de roles' },
      { id: 'ncf-creation', label: 'Creación de NCFs serie E' },
    ]
  },
];

// Texto de confirmación por sub-paso
const CONFIRM_LABEL: Record<string, string> = {
  'postulation-sign-and-send': 'Confirmo haber enviado el documento de postulación firmado a la DGII.',
  'postulation-validation': 'Confirmo que la DGII aceptó mi postulación en el portal de certificación.',
  'ecf-simulation-tests-send': 'Confirmo que la DGII recibió mis pruebas de simulación correctamente.',
  'consumption-invoice-send': 'Confirmo que subí con éxito la factura de consumo al portal de la DGII.',
  'printed-representations-validation': 'Confirmo que la DGII ya aprobó las representaciones impresas enviadas.',
  'sworn-declaration-sign-and-send': 'Confirmo haber enviado el documento de declaración jurada firmado a la DGII.',
  'roles-assignment': 'Confirmo que ya he asignado todos los roles al Representante Legal en la DGII.',
};

const TAX_OPTIONS: [string, string][] = [
  ['none', 'Exento (0%)'],
  ['itbis18', 'ITBIS 18% (Tasa Estándar)'],
  ['itbis16', 'ITBIS 16% (Reducido)'],
  ['itbis0', 'ITBIS 0% (Gravado a cero)'],
];

/** Estructura de guía e indicaciones paso a paso para el cliente */
interface StepGuideInfo {
  stageBadge: string;
  stepNumber: string;
  title: string;
  summary: string;
  estimatedTime: string;
  portalSection: string;
  steps: string[];
  cuadrateAction: string;
  tip?: string;
  links: {
    label: string;
    url: string;
    isPrimary?: boolean;
    hint?: string;
  }[];
}

const SUBSTEP_GUIDES: Record<string, StepGuideInfo> = {
  'postulation-creation': {
    stageBadge: 'Etapa 1 · Postulación',
    stepNumber: '1.1',
    title: 'Registro y Creación de la Postulación',
    summary: 'Registra los parámetros técnicos del software en el portal de la DGII para generar tu solicitud formal de postulación en formato XML.',
    estimatedTime: '3-5 min',
    portalSection: 'Portal Certificación DGII → Menú Emisor Electrónico → Crear postulación',
    steps: [
      'Haz clic en el botón superior **"Abrir Portal Certificación DGII"** e inicia sesión con tu RNC y clave de Oficina Virtual.',
      'En el menú lateral de la DGII, entra a: **Emisor Electrónico** → **Crear postulación**.',
      'En el campo "Tipo de software", selecciona la opción **PROPIO**.',
      'Copia uno por uno los parámetros de CUÁDRATE (Nombre, Versión y las 3 URLs de Recepción, Aprobación y Autenticación) haciendo clic en los botones de copiado 📋 y pégalos en las casillas correspondientes de la DGII.',
      'Revisa que tu RNC y Razón Social coincidan exactamente con tu registro de contribuyente.',
      'Presiona **"Generar Solicitud / Archivo XML"** en la DGII y descarga el archivo XML en tu computadora para usarlo en el siguiente paso.'
    ],
    cuadrateAction: 'CUÁDRATE ya configuró tus URLs seguras y parámetros técnicos listos para copiar y pegar con un solo clic.',
    tip: 'Copia cada dirección usando el botón 📋 de cada campo para garantizar una copia exacta sin espacios adicionales.',
    links: [
      { label: 'Abrir Portal Certificación DGII', url: PORTAL_URL, isPrimary: true, hint: 'Menú: Emisor Electrónico → Crear postulación' },
      { label: 'Portal Informativo Facturación Electrónica DGII', url: 'https://dgii.gov.do/cicloContribuyente/facturacion/facturacionElectronica', hint: 'Instructivos y marco normativo Ley 32-23' }
    ]
  },
  'postulation-sign-and-send': {
    stageBadge: 'Etapa 1 · Postulación',
    stepNumber: '1.2',
    title: 'Firma Digital y Envío de la Postulación',
    summary: 'Sube el archivo XML descargado de la DGII para que CUÁDRATE le estampe la firma digital requerida y lo envíes a la plataforma tributaria.',
    estimatedTime: '2 min',
    portalSection: 'Portal Certificación DGII → Menú Emisor Electrónico → Enviar archivo',
    steps: [
      'Si no has cargado tu Certificado Digital (.p12 o .pfx), súbelo abajo indicando tu contraseña.',
      'Arrastra o selecciona el archivo XML de postulación descargado de la DGII en el recuadro.',
      'Haz clic en **"Firmar Digitalmente & Descargar"**. CUÁDRATE generará el archivo con firma digital XAdES-BES (sufijo `_firmado.xml`).',
      'En el Portal de la DGII, entra a la opción **"Enviar archivo"** (o Cargar Postulación Firmada) y sube el archivo firmado.',
      'Marca la casilla de confirmación abajo y pulsa **Continuar al Siguiente Paso**.'
    ],
    cuadrateAction: 'CUÁDRATE sella digitalmente el documento con algoritmo SHA-256 conforme a la Norma General 06-2018.',
    tip: 'El certificado debe ser para procesos tributarios y haber sido emitido a nombre del contribuyente o su representante legal.',
    links: [
      { label: 'Ir a Enviar Archivo en Portal DGII', url: PORTAL_URL, isPrimary: true, hint: 'Carga el archivo *_firmado.xml descargado' }
    ]
  },
  'postulation-validation': {
    stageBadge: 'Etapa 1 · Postulación',
    stepNumber: '1.3',
    title: 'Validación de la Postulación por la DGII',
    summary: 'La DGII verifica la validez técnica de tu firma digital y los datos del contribuyente antes de habilitar las pruebas de simulación.',
    estimatedTime: '5-15 min',
    portalSection: 'Portal Certificación DGII → Menú Emisor Electrónico → Consultar estado de postulación',
    steps: [
      'En el Portal de Certificación DGII, dirígete a: **Emisor Electrónico** → **Consultar estado de postulación**.',
      'Verifica que el estado indique **"Aceptado"**.',
      'Si aún aparece en revisión o pendiente, espera unos minutos y refresca la consulta en la DGII.',
      'Una vez confirmado el estado "Aceptado", marca la casilla de confirmación abajo para desbloquear las pruebas de simulación.'
    ],
    cuadrateAction: 'Al confirmar la aceptación, CUÁDRATE desbloquea la generación de comprobantes para las pruebas de simulación.',
    tip: 'El tiempo promedio de validación automática es de 5 a 15 minutos en días y horas hábiles.',
    links: [
      { label: 'Consultar Estado en Portal DGII', url: PORTAL_URL, isPrimary: true, hint: 'Revisa que figure con estado Aceptado' }
    ]
  },
  'test-data-creation': {
    stageBadge: 'Etapa 2 · Pruebas e-CF',
    stepNumber: '2.1',
    title: 'Configuración del Ítem para Comprobantes de Prueba',
    summary: 'Ingresa o revisa los datos de un producto o servicio muestra para que CUÁDRATE construya el lote de comprobantes de simulación.',
    estimatedTime: '2 min',
    portalSection: 'Generación interna en CUÁDRATE para preparar los XMLs de prueba',
    steps: [
      'Si tienes productos en tu catálogo, CUÁDRATE precarga uno automáticamente.',
      'Confirma o ajusta el **Nombre**, **Precio de Venta** sin ITBIS, la **Tarifa de ITBIS** (ej. 18%) y el **Tipo** (producto o servicio).',
      'Haz clic en **Continuar al Siguiente Paso** para que el sistema genere y firme los comprobantes requeridos para las pruebas de simulación.'
    ],
    cuadrateAction: 'Genera de inmediato el set completo de documentos electrónicos (E31, E32, E33, E34) con numeración de prueba.',
    tip: 'Utiliza valores sencillos y comunes en tus transacciones comerciales (ej. entre RD$ 1,000 y RD$ 25,000).',
    links: [
      { label: 'Portal Certificación DGII', url: PORTAL_URL, hint: 'Para ingresar una vez generados los archivos' }
    ]
  },
  'ecf-simulation-tests-send': {
    stageBadge: 'Etapa 2 · Pruebas e-CF',
    stepNumber: '2.2',
    title: 'Envío de Archivos XML de Simulación',
    summary: 'Descarga los archivos XML de cada comprobante firmado y cárgalos en la sección de pruebas de simulación del portal DGII.',
    estimatedTime: '5-8 min',
    portalSection: 'Portal Certificación DGII → Pruebas de Simulación → Envío de comprobantes de prueba',
    steps: [
      'Haz clic en **"Descargar XML"** para cada comprobante de la tabla inferior (E31, E33, E34, etc.).',
      'En el Portal de Certificación DGII, accede a la sección: **Pruebas de Simulación** → **Envío de comprobantes de prueba**.',
      'Carga cada archivo XML en la casilla que le corresponde según su tipo de comprobante.',
      'Verifica que la plataforma de la DGII confirme la recepción sin advertencias de validación.',
      'Marca la casilla de confirmación abajo y continúa al siguiente paso.'
    ],
    cuadrateAction: 'Todos los archivos XML se entregan ya firmados digitalmente con su cálculo impositivo y código de seguridad tributario.',
    tip: 'Carga un archivo a la vez para verificar que la DGII responda con confirmación antes del siguiente.',
    links: [
      { label: 'Cargar XMLs en Portal DGII', url: PORTAL_URL, isPrimary: true, hint: 'Accede a Pruebas de Simulación' }
    ]
  },
  'consumption-invoice-send': {
    stageBadge: 'Etapa 2 · Pruebas e-CF',
    stepNumber: '2.3',
    title: 'Prueba de Factura de Consumo Electrónica (< RD$ 250,000)',
    summary: 'Envía a la DGII la prueba específica de Factura de Consumo Electrónica para consumidores finales.',
    estimatedTime: '2-3 min',
    portalSection: 'Portal Certificación DGII → Pruebas de Simulación → Factura de Consumo',
    steps: [
      'Haz clic en el botón **"Descargar Factura de Consumo (E32-FC.xml)"**.',
      'En el Portal DGII, dirígete a la opción de envío para **Factura de Consumo (< RD$ 250,000)**.',
      'Carga el XML descargado y comprueba que la DGII emita acuse de recibo conforme.',
      'Marca la casilla de confirmación abajo y avanza a la etapa de representaciones impresas.',
      'Si la DGII te pide reintentar, puedes utilizar el botón "Reiniciar Envío de Pruebas" para generar un nuevo comprobante.'
    ],
    cuadrateAction: 'Genera el XML del tipo E32 con las reglas simplificadas para consumidor final.',
    tip: 'Las facturas de consumo inferiores a RD$ 250,000 no exigen identificación tributaria obligatoria del comprador.',
    links: [
      { label: 'Subir Factura de Consumo en DGII', url: PORTAL_URL, isPrimary: true, hint: 'Carga el comprobante E32' }
    ]
  },
  'printed-representations-send': {
    stageBadge: 'Etapa 3 · Representaciones',
    stepNumber: '3.1',
    title: 'Envío de Representaciones Impresas (PDFs)',
    summary: 'Descarga las representaciones gráficas en formato PDF de tus comprobantes de prueba y súbelas al caso de certificación de la DGII.',
    estimatedTime: '3-5 min',
    portalSection: 'Portal Certificación DGII → Representaciones Impresas / Seguimiento de Caso',
    steps: [
      'Haz clic en **"Descargar PDF"** para cada comprobante electrónico mostrado en la tabla.',
      'En el Portal de Certificación DGII, accede a la sección de **Representaciones Impresas** correspondiente al número de caso asignado a tu empresa.',
      'Adjunta cada archivo PDF descargado.',
      'Envía los archivos para que sean evaluados por los analistas de la DGII.',
      'Marca la casilla de confirmación abajo para continuar al seguimiento de la aprobación.'
    ],
    cuadrateAction: 'Genera los PDFs reglamentarios con código QR de consulta rápida, sellos de seguridad y formato estándar.',
    tip: 'Abre cualquiera de los PDFs descargados y escanea el código QR con tu teléfono para verificar que dirija a la consulta de comprobantes.',
    links: [
      { label: 'Subir PDFs en Portal DGII', url: PORTAL_URL, isPrimary: true, hint: 'Adjunta los PDFs en el caso de tu empresa' }
    ]
  },
  'printed-representations-validation': {
    stageBadge: 'Etapa 3 · Representaciones',
    stepNumber: '3.2',
    title: 'Revisión y Aprobación de Formatos en la DGII',
    summary: 'Los analistas de la DGII revisan visualmente que las representaciones impresas cumplan con los requerimientos técnicos y fiscales.',
    estimatedTime: 'Revisión por DGII (horas o 1-2 días)',
    portalSection: 'Portal Certificación DGII → Consulta de Caso / Representaciones Impresas',
    steps: [
      'Consulta en el Portal de Certificación DGII el estatus de las representaciones impresas cargadas.',
      'Comprueba que el caso figure con estado **"Aprobado"**.',
      'En caso de que el analista indique alguna observación puntual, puedes contactar a nuestro equipo de soporte para orientarte.',
      'Una vez figure el estado "Aprobado" en el portal de la DGII, marca la casilla de confirmación abajo y avanza a la configuración de producción.'
    ],
    cuadrateAction: 'Los formatos de CUÁDRATE están diseñados bajo la ficha técnica de representación impresa de la DGII.',
    tip: 'La revisión por parte del analista de la DGII suele procesarse en el transcurso del día o en 1 a 2 días hábiles.',
    links: [
      { label: 'Consultar Estatus en Portal DGII', url: PORTAL_URL, isPrimary: true, hint: 'Verifica el estatus Aprobado' }
    ]
  },
  'production-services-urls': {
    stageBadge: 'Etapa 4 · URLs Producción',
    stepNumber: '4.1',
    title: 'Configuración de URLs de Servicios en Producción',
    summary: 'Registra en el portal de la DGII las direcciones web de CUÁDRATE para la comunicación en tiempo real en entorno productivo.',
    estimatedTime: '2 min',
    portalSection: 'Portal Certificación DGII → Paso 12: Configuración de Servicios Web',
    steps: [
      'En el Portal de Certificación DGII, dirígete al **Paso 12: Configuración de Servicios Web en Producción**.',
      'Copia la **URL de autenticación** pulsando el botón 📋 y pégala en la casilla correspondiente de la DGII.',
      'Copia la **URL de recepción** y pégala en la casilla de recepción de la DGII.',
      'Copia la **URL de aprobación comercial** y pégala en su casilla correspondiente.',
      'Guarda los cambios en el formulario de la DGII y presiona **Continuar al Siguiente Paso** en CUÁDRATE.'
    ],
    cuadrateAction: 'Garantiza la recepción de comprobantes electrónicos de tus proveedores y las aprobaciones comerciales de tus clientes.',
    tip: 'Asegúrate de copiar cada dirección de extremo a extremo sin dejar espacios en blanco.',
    links: [
      { label: 'Configurar URLs en Portal DGII', url: PORTAL_URL, isPrimary: true, hint: 'Paso 12 del portal de certificación' }
    ]
  },
  'sworn-declaration-creation': {
    stageBadge: 'Etapa 5 · Declaración Jurada',
    stepNumber: '5.1',
    title: 'Firma y Envío de la Declaración Jurada',
    summary: 'Descarga el XML de la declaración jurada desde la DGII, fírmalo en CUÁDRATE y súbelo al portal para culminar la habilitación legal.',
    estimatedTime: '3 min',
    portalSection: 'Portal Certificación DGII → Paso 13: Declaración Jurada',
    steps: [
      'En el Portal de Certificación DGII, ve al **Paso 13: Declaración Jurada** y haz clic en **"Generar archivo"** para descargar el XML.',
      'Arrastra o selecciona el archivo XML descargado en el recuadro punteado abajo.',
      'Haz clic en **"Firmar Digitalmente & Descargar"**. CUÁDRATE aplicará la firma electrónica del Representante Legal.',
      'En el Portal de la DGII, haz clic en **"Enviar archivo"** y sube el XML firmado de la declaración jurada.',
      'Marca la casilla de confirmación abajo y haz clic en Continuar.'
    ],
    cuadrateAction: 'Formaliza el compromiso técnico y tributario como emisor electrónico bajo la Ley 32-23.',
    tip: 'Debes firmar el documento con el certificado digital del Representante Legal registrado.',
    links: [
      { label: 'Ir a Declaración Jurada en DGII', url: PORTAL_URL, isPrimary: true, hint: 'Paso 13 del portal de certificación' }
    ]
  },
  'sworn-declaration-sign-and-send': {
    stageBadge: 'Etapa 5 · Declaración Jurada',
    stepNumber: '5.1',
    title: 'Firma y Envío de la Declaración Jurada',
    summary: 'Descarga el XML de la declaración jurada desde la DGII, fírmalo en CUÁDRATE y súbelo al portal para culminar la habilitación legal.',
    estimatedTime: '3 min',
    portalSection: 'Portal Certificación DGII → Paso 13: Declaración Jurada',
    steps: [
      'En el Portal de Certificación DGII, ve al **Paso 13: Declaración Jurada** y haz clic en **"Generar archivo"** para descargar el XML.',
      'Arrastra o selecciona el archivo XML descargado en el recuadro punteado abajo.',
      'Haz clic en **"Firmar Digitalmente & Descargar"**. CUÁDRATE aplicará la firma electrónica del Representante Legal.',
      'En el Portal de la DGII, haz clic en **"Enviar archivo"** y sube el XML firmado de la declaración jurada.',
      'Marca la casilla de confirmación abajo y haz clic en Continuar.'
    ],
    cuadrateAction: 'Formaliza el compromiso técnico y tributario como emisor electrónico bajo la Ley 32-23.',
    tip: 'Debes firmar el documento con el certificado digital del Representante Legal registrado.',
    links: [
      { label: 'Ir a Declaración Jurada en DGII', url: PORTAL_URL, isPrimary: true, hint: 'Paso 13 del portal de certificación' }
    ]
  },
  'roles-assignment': {
    stageBadge: 'Etapa 6 · Roles & NCF',
    stepNumber: '6.1',
    title: 'Asignación y Delegación de Roles en la OFV',
    summary: 'Ingresa a la Oficina Virtual ordinaria de la DGII para aceptar el rol de emisor electrónico y delegar permisos a tu personal.',
    estimatedTime: '5 min',
    portalSection: 'Oficina Virtual DGII (OFV) → dgii.gov.do/ofv → Administración de Roles e-CF',
    steps: [
      'Entra a la **Oficina Virtual Ordinaria de la DGII (OFV)**: https://dgii.gov.do/ofv con las credenciales del Representante Legal.',
      'En el buzón de avisos o mensajes, verifica la notificación de habilitación como emisor electrónico.',
      'Acepta el rol de **Administrador de Facturación Electrónica** desde la OFV del Representante Legal.',
      'En el menú **Administración de Roles e-CF**, delega las funciones operativas de emisión y gestión a los usuarios colaboradores o contadores.',
      'Cada colaborador debe iniciar sesión con su propia cuenta de OFV para aceptar los roles delegados.',
      'Al completar las asignaciones en la DGII, marca la casilla de confirmación abajo para pasar a la solicitud de NCFs.'
    ],
    cuadrateAction: 'Garantiza la debida gobernanza y segregación de funciones exigida por la normativa tributaria.',
    tip: 'Ten a mano la tarjeta de códigos o token de seguridad de la OFV para autorizar las delegaciones.',
    links: [
      { label: 'Abrir Oficina Virtual DGII (OFV)', url: 'https://dgii.gov.do/ofv', isPrimary: true, hint: 'Ingresa con la cuenta del Representante Legal' },
      { label: 'Guía DGII de Asignación de Roles', url: 'https://dgii.gov.do/cicloContribuyente/facturacion/facturacionElectronica', hint: 'Instructivo paso a paso para delegaciones OFV' }
    ]
  },
  'ncf-creation': {
    stageBadge: 'Etapa 6 · Roles & NCF',
    stepNumber: '6.2',
    title: 'Solicitud en DGII y Registro de Secuencias NCF Serie E',
    summary: 'Solicita tus comprobantes fiscales electrónicos de la Serie E en la Oficina Virtual de la DGII y regístralos en CUÁDRATE.',
    estimatedTime: '4 min',
    portalSection: 'Oficina Virtual DGII (OFV) → Solicitudes → Comprobantes Fiscales',
    steps: [
      'Haz clic en el enlace **"Solicitar Comprobantes en OFV DGII"** e inicia sesión en la Oficina Virtual ordinaria.',
      'En el menú lateral, dirígete a: **Solicitudes** → **Comprobantes Fiscales**.',
      'Selecciona los tipos de comprobantes electrónicos de la **Serie E** (E31 Factura Crédito Fiscal, E32 Consumo, E33 Nota Débito, E34 Nota Crédito, etc.).',
      'Indica la cantidad requerida para tu actividad y envía la solicitud. La DGII autorizará el rango y la fecha de vigencia.',
      'En el formulario abajo en CUÁDRATE, selecciona el Tipo de Comprobante, la Secuencia Inicial autorizada y su Fecha de Vencimiento, y haz clic en **"+ Guardar Secuencia NCF"**.',
      'Una vez configurada al menos una serie (ej: Facturas de Crédito Fiscal o Consumo), pulsa **"Finalizar Certificación e-CF"** para comenzar a emitir en producción.'
    ],
    cuadrateAction: 'CUÁDRATE administra tus secuencias de manera correlativa, genera el código QR reglamentario y avisa antes de que venzan.',
    tip: 'Te recomendamos solicitar simultáneamente secuencias para E31 (Crédito Fiscal) y E32 (Consumo), que son las más utilizadas.',
    links: [
      { label: 'Solicitar Comprobantes en OFV DGII', url: 'https://dgii.gov.do/ofv', isPrimary: true, hint: 'Menú: Solicitudes → Comprobantes Fiscales' }
    ]
  }
};

/** Componente de Guía Intuitiva de Etapa con Enlaces e Indicaciones */
function StepGuideBox({ substepId }: { substepId: string }) {
  const guide = SUBSTEP_GUIDES[substepId];
  const [collapsed, setCollapsed] = useState(false);

  if (!guide) return null;

  return (
    <aside className="wz-guide-box" aria-label={`Guía interactiva para ${guide.title}`}>
      {/* Barra superior de la guía */}
      <div className="wz-guide-topbar">
        <div className="wz-guide-title-wrap">
          <span className="wz-guide-badge">{guide.stageBadge} · PASO {guide.stepNumber}</span>
          <h3 style={{ margin: 0, fontSize: 16.5, fontWeight: 800, color: '#002d5d', letterSpacing: '-0.01em' }}>
            {guide.title}
          </h3>
          <span className="wz-guide-time" title="Tiempo promedio estimado">
            <Clock size={13} /> {guide.estimatedTime}
          </span>
        </div>

        <div className="wz-guide-actions">
          {guide.links.filter((l) => l.isPrimary).map((l) => (
            <a
              key={l.label}
              href={l.url}
              target="_blank"
              rel="noreferrer"
              className="wz-guide-link-btn primary"
              title={l.hint || l.label}
            >
              <span>{l.label}</span>
              <ExternalLink size={13} />
            </a>
          ))}
          <button
            type="button"
            className="btn ghost sm icon"
            onClick={() => setCollapsed(!collapsed)}
            aria-label={collapsed ? 'Mostrar detalles de la guía' : 'Ocultar detalles de la guía'}
            title={collapsed ? 'Expandir guía' : 'Minimizar guía'}
            style={{ borderRadius: 8, height: 32, width: 32 }}
          >
            {collapsed ? <ChevronDown size={16} /> : <ChevronUp size={16} />}
          </button>
        </div>
      </div>

      {!collapsed && (
        <div style={{ marginTop: 14 }}>
          {/* Resumen explicativo */}
          <p style={{ margin: '0 0 10px', fontSize: 13.5, color: '#334155', lineHeight: 1.55 }}>
            {guide.summary}
          </p>

          {/* Dónde encontrarlo en DGII */}
          {guide.portalSection && (
            <div className="wz-guide-location">
              <Compass size={14} color="#002d5d" />
              <span><b>Ubicación en DGII:</b> {guide.portalSection}</span>
            </div>
          )}

          {/* Pasos a seguir numerados */}
          <div style={{ marginTop: 8 }}>
            <span style={{ fontSize: 12, fontWeight: 800, color: '#002d5d', textTransform: 'uppercase', letterSpacing: '0.04em', display: 'block', marginBottom: 8 }}>
              Instrucciones paso a paso:
            </span>
            <ol className="wz-guide-steps-list">
              {guide.steps.map((st, idx) => (
                <li key={idx} className="wz-guide-step-item">
                  <span className="wz-guide-step-num">{idx + 1}</span>
                  <div dangerouslySetInnerHTML={{ __html: st.replace(/\*\*(.*?)\*\*/g, '<b>$1</b>') }} />
                </li>
              ))}
            </ol>
          </div>

          {/* Tarjetas de Apoyo: CUÁDRATE + Consejo Práctico */}
          <div className="wz-guide-callouts">
            <div className="wz-guide-card-cuadrate">
              <div style={{ display: 'flex', alignItems: 'center', gap: 6, fontWeight: 800, color: '#002d5d', marginBottom: 4 }}>
                <CheckCircle2 size={15} color="#002d5d" /> ¿Qué hace CUÁDRATE por ti?
              </div>
              <div>{guide.cuadrateAction}</div>
            </div>

            {guide.tip && (
              <div className="wz-guide-card-tip">
                <div style={{ display: 'flex', alignItems: 'center', gap: 6, fontWeight: 800, color: '#92400e', marginBottom: 4 }}>
                  <Lightbulb size={15} color="#d97706" /> Consejo práctico
                </div>
                <div>{guide.tip}</div>
              </div>
            )}
          </div>

          {/* Barra de enlaces secundarios / complementarios */}
          {guide.links.length > 0 && (
            <div className="wz-guide-links-bar">
              <span style={{ fontSize: 11.5, fontWeight: 700, color: '#64748b', textTransform: 'uppercase' }}>
                Enlaces directos de apoyo:
              </span>
              {guide.links.map((link) => (
                <a
                  key={link.label}
                  href={link.url}
                  target="_blank"
                  rel="noreferrer"
                  className={`wz-guide-link-btn ${link.isPrimary ? 'primary' : 'secondary'}`}
                  title={link.hint}
                >
                  <span>{link.label}</span>
                  <ExternalLink size={12} />
                </a>
              ))}
            </div>
          )}
        </div>
      )}
    </aside>
  );
}

type Wizard = {
  state: {
    current: string;
    completed: string[];
    signed: Record<string, boolean>;
    test_item: any;
    ncf_configured: number[];
    finished_at: string | null;
  };
  substeps: string[];
  software: { type: string; name: string; version: string };
  urls: { reception: string; commercial_approval: string; authentication: string };
  provider: { rnc: string; name: string; trade_name: string };
  has_certificate: boolean;
  suggested_item: any;
  simulation_docs: { key: string; label: string }[];
  ecf_templates: { id: number; name: string; prefix: string; next_number: number; valid_until: string | null }[];
};

async function downloadFrom(path: string, filename: string) {
  const res = await fetch(`/api${path}`, { headers: { Authorization: `Bearer ${getToken()}` } });
  if (!res.ok) throw new Error((await res.json().catch(() => ({}))).error || 'No se pudo descargar el archivo.');
  saveBlob(await res.blob(), filename);
}

function saveBlob(blob: Blob, filename: string) {
  const a = document.createElement('a');
  a.href = URL.createObjectURL(blob);
  a.download = filename;
  a.click();
  setTimeout(() => URL.revokeObjectURL(a.href), 1000);
}

const readAsDataUrl = (file: File) =>
  new Promise<string>((res, rej) => {
    const r = new FileReader();
    r.onload = () => res(String(r.result));
    r.onerror = rej;
    r.readAsDataURL(file);
  });

// ---------- Componentes de Soporte UI ----------
function StepHeader({ title, children }: { title: string; children?: ReactNode }) {
  return (
    <header className="wz-head" style={{ marginBottom: 16 }}>
      <h2 style={{ fontSize: 20, fontWeight: 800, color: '#002d5d', margin: '0 0 6px', letterSpacing: '-0.02em' }}>
        {title}
      </h2>
      {children && (
        <div style={{ color: '#475569', fontSize: 14, lineHeight: 1.55 }}>
          {children}
        </div>
      )}
    </header>
  );
}

function CopyField({ label, value, className }: { label: string; value: string; className?: string }) {
  const toast = useToast();
  const [copied, setCopied] = useState(false);

  const copy = async () => {
    try {
      await navigator.clipboard.writeText(value);
      setCopied(true);
      toast('Copiado al portapapeles', 'ok');
      setTimeout(() => setCopied(false), 2000);
    } catch {
      toast('No se pudo copiar', 'error');
    }
  };

  return (
    <div className={`wz-copy ${className || ''}`} style={{ marginBottom: 8 }}>
      <span className="wz-label" style={{ fontSize: 13, fontWeight: 700, color: '#334155', display: 'flex', justifyContent: 'space-between' }}>
        <span>{label} <i style={{ color: '#ef4444' }}>*</i></span>
        {copied && <span style={{ color: '#10b981', fontSize: 11, fontWeight: 700 }}>¡Copiado!</span>}
      </span>
      <div className="wz-copy-box" style={{
        background: '#f8fafc',
        border: '1px solid #cbd5e1',
        borderRadius: 10,
        overflow: 'hidden',
        display: 'flex',
        alignItems: 'center'
      }}>
        <input
          readOnly
          value={value}
          aria-label={label}
          onFocus={(e) => e.target.select()}
          style={{
            flex: 1,
            border: 0,
            background: 'transparent',
            padding: '10px 14px',
            fontSize: 13.5,
            fontFamily: 'ui-monospace, Menlo, Consolas, monospace',
            color: '#0f172a',
            outline: 'none'
          }}
        />
        <button
          type="button"
          className="btn ghost sm icon"
          onClick={copy}
          aria-label={`Copiar ${label}`}
          title="Copiar al portapapeles"
          style={{
            borderLeft: '1px solid #cbd5e1',
            borderRadius: 0,
            height: 42,
            width: 44,
            display: 'grid',
            placeItems: 'center',
            color: copied ? '#10b981' : '#002d5d'
          }}
        >
          {copied ? <Check size={16} /> : <Copy size={16} />}
        </button>
      </div>
    </div>
  );
}

function ConfirmBox({ id, checked, onChange }: { id: string; checked: boolean; onChange: (v: boolean) => void }) {
  if (!CONFIRM_LABEL[id]) return null;
  return (
    <div
      onClick={() => onChange(!checked)}
      style={{
        background: checked ? '#f0fdf4' : '#f8fafc',
        border: `1.5px solid ${checked ? '#86efac' : '#cbd5e1'}`,
        borderRadius: 12,
        padding: '14px 18px',
        cursor: 'pointer',
        display: 'flex',
        alignItems: 'center',
        gap: 12,
        transition: 'all 0.15s ease'
      }}
    >
      <input
        type="checkbox"
        checked={checked}
        onChange={(e) => onChange(e.target.checked)}
        style={{ width: 18, height: 18, cursor: 'pointer', accentColor: '#002d5d' }}
      />
      <span style={{ fontSize: 13.5, fontWeight: 700, color: checked ? '#166534' : '#1e293b', lineHeight: 1.4 }}>
        {CONFIRM_LABEL[id]}
      </span>
    </div>
  );
}

function PortalLink({ children = 'portal de certificación de la DGII' }: { children?: ReactNode }) {
  return (
    <a
      href={PORTAL_URL}
      target="_blank"
      rel="noreferrer"
      style={{
        color: '#002d5d',
        fontWeight: 700,
        textDecoration: 'underline',
        display: 'inline-flex',
        alignItems: 'center',
        gap: 4
      }}
    >
      {children} <ExternalLink size={12} />
    </a>
  );
}

function Howto({ title, children }: { title: string; children: ReactNode }) {
  const [open, setOpen] = useState(false);
  return (
    <div style={{
      border: '1px solid #e2e8f0',
      borderRadius: 12,
      background: '#f8fafc',
      overflow: 'hidden',
      marginBottom: 16
    }}>
      <button
        type="button"
        onClick={() => setOpen(!open)}
        aria-expanded={open}
        style={{
          width: '100%',
          display: 'flex',
          justifyContent: 'space-between',
          alignItems: 'center',
          padding: '12px 16px',
          background: 'none',
          border: 0,
          font: 'inherit',
          fontSize: 13.5,
          fontWeight: 700,
          color: '#002d5d',
          cursor: 'pointer'
        }}
      >
        <span style={{ display: 'inline-flex', alignItems: 'center', gap: 6 }}>
          <HelpCircle size={15} color="#002d5d" /> {title}
        </span>
        {open ? <ChevronUp size={16} /> : <ChevronDown size={16} />}
      </button>
      {open && (
        <div style={{ padding: '0 18px 16px', fontSize: 13, color: '#475569', lineHeight: 1.6, borderTop: '1px solid #e2e8f0', paddingTop: 12 }}>
          {children}
        </div>
      )}
    </div>
  );
}

function CertificateForm({ onSaved }: { onSaved: () => void }) {
  const toast = useToast();
  const [file, setFile] = useState<File | null>(null);
  const [password, setPassword] = useState('');
  const [busy, setBusy] = useState(false);

  const save = async () => {
    if (!file) return toast('El certificado es requerido', 'error');
    if (!password) return toast('La contraseña es requerida', 'error');
    setBusy(true);
    try {
      await api.put('/ecf/settings', { cert_p12: await readAsDataUrl(file), cert_password: password });
      toast('Certificado digital cargado correctamente', 'ok');
      onSaved();
    } catch (e: any) {
      toast(e.message, 'error');
    } finally {
      setBusy(false);
    }
  };

  return (
    <div style={{
      background: '#fffbeb',
      border: '1.5px solid #fde68a',
      borderRadius: 14,
      padding: '20px',
      display: 'flex',
      flexDirection: 'column',
      gap: 14,
      maxWidth: 680
    }}>
      <div style={{ display: 'flex', alignItems: 'center', gap: 8, color: '#b45309' }}>
        <KeyRound size={20} />
        <b style={{ fontSize: 15 }}>Carga tu Certificado Digital para Procesos Tributarios</b>
      </div>
      <p style={{ margin: 0, fontSize: 13, color: '#78350f', lineHeight: 1.5 }}>
        Requerido por la DGII para estampar la firma digital en los archivos XML de postulación y pruebas. Formato admitido: <b>.p12</b> o <b>.pfx</b>.
      </p>

      <div style={{ display: 'grid', gridTemplateColumns: '1fr 1fr', gap: 12 }}>
        <label
          className="btn"
          style={{
            background: '#ffffff',
            border: '1px solid #cbd5e1',
            borderRadius: 10,
            height: 42,
            display: 'inline-flex',
            alignItems: 'center',
            justifyContent: 'center',
            gap: 8,
            cursor: 'pointer',
            fontSize: 13,
            fontWeight: 650,
            overflow: 'hidden',
            textOverflow: 'ellipsis',
            whiteSpace: 'nowrap'
          }}
        >
          <Upload size={16} />
          <span>{file?.name || 'Seleccionar archivo .p12'}</span>
          <input
            type="file"
            accept=".p12,.pfx,application/x-pkcs12"
            hidden
            onChange={(e) => setFile(e.target.files?.[0] || null)}
          />
        </label>

        <input
          className="input"
          type="password"
          placeholder="Contraseña del certificado"
          aria-label="Clave del certificado"
          value={password}
          onChange={(e) => setPassword(e.target.value)}
          autoComplete="new-password"
          style={{ height: 42, fontSize: 13.5 }}
        />
      </div>

      <div>
        <button
          className="btn primary"
          disabled={busy || !file || !password}
          onClick={save}
          style={{
            background: '#002d5d',
            color: '#ffffff',
            fontWeight: 700,
            borderRadius: 8,
            display: 'inline-flex',
            alignItems: 'center',
            gap: 6
          }}
        >
          {busy ? <Loader2 size={15} className="spin" /> : <ShieldCheck size={16} />}
          Cargar y Validar Certificado
        </button>
      </div>
    </div>
  );
}

function SignXml({ kind, w, reload }: { kind: 'postulation' | 'affidavit'; w: Wizard; reload: () => void }) {
  const toast = useToast();
  const [file, setFile] = useState<File | null>(null);
  const [busy, setBusy] = useState(false);

  const onFile = (e: ChangeEvent<HTMLInputElement>) => {
    const f = e.target.files?.[0];
    if (f && !/\.xml$/i.test(f.name)) return toast('El formato del archivo debe ser .xml', 'error');
    setFile(f || null);
  };

  const sign = async () => {
    if (!file) return;
    setBusy(true);
    try {
      const r = await api.post<{ xml: string }>('/ecf/wizard/sign', { kind, xml: await file.text() });
      saveBlob(new Blob([r.xml], { type: 'application/xml' }), file.name.replace(/\.xml$/i, '') + '_firmado.xml');
      toast('Archivo firmado y descargado exitosamente.', 'ok');
      reload();
    } catch (e: any) {
      toast(e.message, 'error');
    } finally {
      setBusy(false);
    }
  };

  if (!w.has_certificate) return <CertificateForm onSaved={reload} />;

  return (
    <div style={{ display: 'flex', flexDirection: 'column', gap: 14, maxWidth: 640 }}>
      <label
        style={{
          border: '2px dashed #cbd5e1',
          borderRadius: 14,
          padding: '28px 20px',
          background: file ? '#eff6ff' : '#f8fafc',
          borderColor: file ? '#38bdf8' : '#cbd5e1',
          cursor: 'pointer',
          textAlign: 'center',
          display: 'flex',
          flexDirection: 'column',
          alignItems: 'center',
          gap: 6,
          transition: 'all 0.15s ease'
        }}
      >
        <FileCode2 size={32} color={file ? '#002d5d' : '#64748b'} />
        <b style={{ fontSize: 14, color: file ? '#002d5d' : '#1e293b' }}>
          {file ? file.name : 'Selecciona o arrastra el archivo XML generado por la DGII'}
        </b>
        <span style={{ fontSize: 12, color: '#64748b' }}>
          {file ? 'Haz clic para cambiar el archivo' : 'Formato admitido: archivo .xml estándar sin firmar'}
        </span>
        <input type="file" accept=".xml,application/xml,text/xml" hidden onChange={onFile} />
      </label>

      <div style={{ display: 'flex', alignItems: 'center', gap: 12 }}>
        <button
          className="btn primary"
          disabled={!file || busy}
          onClick={sign}
          style={{
            background: '#002d5d',
            color: '#ffffff',
            fontWeight: 700,
            borderRadius: 8,
            padding: '10px 20px',
            display: 'inline-flex',
            alignItems: 'center',
            gap: 8
          }}
        >
          {busy ? <Loader2 size={16} className="spin" /> : <ShieldCheck size={16} />}
          Firmar Digitalmente & Descargar
        </button>

        {w.state.signed[kind] && (
          <span style={{ color: '#15803d', fontWeight: 700, fontSize: 13, display: 'inline-flex', alignItems: 'center', gap: 4 }}>
            <Check size={16} /> Documento firmado previamente
          </span>
        )}
      </div>
    </div>
  );
}

function DocDownloads({ w, format }: { w: Wizard; format: 'xml' | 'pdf' }) {
  const toast = useToast();
  const [busy, setBusy] = useState('');

  const get = async (key: string) => {
    setBusy(key);
    try {
      await downloadFrom(`/ecf/wizard/simulation/${key}/${format}`, `${w.provider.rnc}-${key}.${format}`);
    } catch (e: any) {
      toast(e.message, 'error');
    } finally {
      setBusy('');
    }
  };

  return (
    <div style={{
      border: '1px solid #e2e8f0',
      borderRadius: 12,
      overflow: 'hidden',
      maxWidth: 720,
      background: '#ffffff'
    }}>
      <div style={{
        background: '#f8fafc',
        padding: '10px 16px',
        fontSize: 12,
        fontWeight: 700,
        color: '#64748b',
        textTransform: 'uppercase',
        letterSpacing: '0.04em',
        borderBottom: '1px solid #e2e8f0',
        display: 'flex',
        justifyContent: 'space-between'
      }}>
        <span>Comprobante Electrónico (Tipo e-CF)</span>
        <span>Acción de Descarga</span>
      </div>

      {w.simulation_docs.map((d) => (
        <div
          key={d.key}
          style={{
            display: 'flex',
            alignItems: 'center',
            justifyContent: 'space-between',
            padding: '12px 16px',
            borderBottom: '1px solid #f1f5f9'
          }}
        >
          <div style={{ display: 'flex', alignItems: 'center', gap: 10 }}>
            {format === 'pdf' ? <FileText size={20} color="#b45309" /> : <FileCode2 size={20} color="#002d5d" />}
            <div>
              <b style={{ fontSize: 13.5, color: '#1e293b' }}>
                {format === 'pdf' ? d.label : d.label.replace('Representación para', 'XML de')}
              </b>
              <span style={{ fontSize: 11, color: '#64748b', display: 'block' }}>
                Código: {d.key} · {w.provider.rnc}-{d.key}.{format}
              </span>
            </div>
          </div>

          <button
            className="btn sm"
            disabled={busy === d.key}
            onClick={() => get(d.key)}
            style={{
              fontWeight: 700,
              fontSize: 12,
              borderRadius: 8,
              display: 'inline-flex',
              alignItems: 'center',
              gap: 6
            }}
          >
            {busy === d.key ? <Loader2 size={14} className="spin" /> : <Download size={14} />}
            Descargar {format.toUpperCase()}
          </button>
        </div>
      ))}
    </div>
  );
}

// ---------- Sub-pasos y Formularios ----------
function EmisorData({ w }: { w: Wizard }) {
  return (
    <>
      <div style={{ marginBottom: 16 }}>
        <h4 style={{ margin: '0 0 6px', fontSize: 15.5, fontWeight: 800, color: '#002d5d' }}>
          Parámetros Técnicos para Copiar en la DGII
        </h4>
        <p style={{ margin: 0, fontSize: 13, color: '#64748b' }}>
          Copia estos parámetros haciendo clic en el icono <Copy size={13} style={{ verticalAlign: -2 }} /> y pégalos en la sección del menú DGII: <b>Emisor Electrónico → Crear postulación</b>.
        </p>
      </div>

      <section style={{ display: 'flex', flexDirection: 'column', gap: 18, marginBottom: 12 }}>
        <div style={{ background: '#f8fafc', padding: 18, borderRadius: 14, border: '1px solid #e2e8f0' }}>
          <h4 style={{ margin: '0 0 12px', fontSize: 14.5, color: '#002d5d', fontWeight: 800 }}>
            1. Datos del Software de Facturación
          </h4>
          <div style={{ display: 'grid', gridTemplateColumns: '1fr 1fr 120px', gap: 12, marginBottom: 8 }}>
            <CopyField label="Tipo de software" value={w.software.type} />
            <CopyField label="Nombre del software" value={w.software.name} />
            <CopyField label="Versión" value={w.software.version} />
          </div>
          <CopyField label="URL de recepción de e-CF" value={w.urls.reception} />
          <CopyField label="URL de aprobación comercial" value={w.urls.commercial_approval} />
          <CopyField label="URL de autenticación" value={w.urls.authentication} />
        </div>

        <div style={{ background: '#f8fafc', padding: 18, borderRadius: 14, border: '1px solid #e2e8f0' }}>
          <h4 style={{ margin: '0 0 12px', fontSize: 14.5, color: '#002d5d', fontWeight: 800 }}>
            2. Datos del Proveedor Electrónico
          </h4>
          <div style={{ display: 'grid', gridTemplateColumns: '1fr 1fr', gap: 12, marginBottom: 8 }}>
            <CopyField label="RNC / Cédula" value={w.provider.rnc} />
            <CopyField label="Razón social" value={w.provider.name} />
          </div>
          <CopyField label="Nombre comercial" value={w.provider.trade_name} />
        </div>
      </section>
    </>
  );
}

function TestDataForm({ w, value, onChange }: { w: Wizard; value: any; onChange: (v: any) => void }) {
  const set = (k: string) => (e: ChangeEvent<HTMLInputElement | HTMLSelectElement>) => onChange({ ...value, [k]: e.target.value });

  return (
    <>
      <div style={{ marginBottom: 16 }}>
        <h4 style={{ margin: '0 0 6px', fontSize: 15.5, fontWeight: 800, color: '#002d5d' }}>
          Datos del Ítem de Prueba para Simulación
        </h4>
        <p style={{ margin: 0, fontSize: 13, color: '#64748b' }}>
          Completa los datos de un producto o servicio de tu catálogo para generar los comprobantes electrónicos que evaluará la DGII.
        </p>
      </div>

      {!w.state.test_item && (
        w.suggested_item ? (
          <div style={{ background: '#eff6ff', border: '1px solid #bfdbfe', borderRadius: 10, padding: '12px 16px', color: '#1e3a8a', fontSize: 13, marginBottom: 16 }}>
            Datos del producto o servicio cargados automáticamente desde tu catálogo activo.
          </div>
        ) : (
          <div style={{ background: '#fffbeb', border: '1px solid #fde68a', borderRadius: 10, padding: '12px 16px', color: '#92400e', fontSize: 13, marginBottom: 16 }}>
            No se encontró ningún ítem en el inventario; por favor ingresa los datos de prueba manualmente.
          </div>
        )
      )}

      <div style={{ display: 'grid', gridTemplateColumns: '1fr 1fr', gap: 16, maxWidth: 680 }}>
        <div>
          <label style={{ fontSize: 13, fontWeight: 700, display: 'block', marginBottom: 4 }}>
            Nombre del Producto o Servicio: <i style={{ color: '#ef4444' }}>*</i>
          </label>
          <input className="input" value={value.name ?? ''} onChange={set('name')} placeholder="Ej: Servicio de Consultoría Especializada" style={{ width: '100%', height: 42 }} />
        </div>

        <div>
          <label style={{ fontSize: 13, fontWeight: 700, display: 'block', marginBottom: 4 }}>
            Precio de Venta (RD$): <i style={{ color: '#ef4444' }}>*</i>
          </label>
          <input className="input" type="number" min="0" step="0.01" value={value.price ?? ''} onChange={set('price')} placeholder="0.00" style={{ width: '100%', height: 42 }} />
        </div>

        <div>
          <label style={{ fontSize: 13, fontWeight: 700, display: 'block', marginBottom: 4 }}>
            Tarifa de ITBIS Aplicable: <i style={{ color: '#ef4444' }}>*</i>
          </label>
          <select className="input" value={value.tax ?? ''} onChange={set('tax')} style={{ width: '100%', height: 42 }}>
            <option value="">Selecciona tarifa…</option>
            {TAX_OPTIONS.map(([k, l]) => <option key={k} value={k}>{l}</option>)}
          </select>
        </div>

        <div>
          <label style={{ fontSize: 13, fontWeight: 700, display: 'block', marginBottom: 4 }}>
            Tipo de Ítem: <i style={{ color: '#ef4444' }}>*</i>
          </label>
          <select className="input" value={value.type ?? ''} onChange={set('type')} style={{ width: '100%', height: 42 }}>
            <option value="">Selecciona tipo…</option>
            <option value="product">Producto Físico</option>
            <option value="service">Servicio Profesional</option>
          </select>
        </div>
      </div>
    </>
  );
}

function NcfStep({ w, reload }: { w: Wizard; reload: () => void }) {
  const toast = useToast();
  const [f, setF] = useState({ template_id: '', initial_number: '1', due_date: `${new Date().getFullYear() + 1}-12-31` });
  const [busy, setBusy] = useState(false);

  const save = async () => {
    setBusy(true);
    try {
      await api.post('/ecf/wizard/ncf', { template_id: Number(f.template_id), initial_number: Number(f.initial_number), due_date: f.due_date });
      toast('Tu secuencia de NCF electrónico ha sido creada correctamente', 'ok');
      setF({ ...f, template_id: '' });
      reload();
    } catch (e: any) {
      toast(e.message, 'error');
    } finally {
      setBusy(false);
    }
  };

  const configured = w.ecf_templates.filter((t) => w.state.ncf_configured.includes(t.id));

  return (
    <>
      <StepHeader title="Configuración de Secuencias NCF Electrónicas (Serie E)">
        Solicita tus comprobantes fiscales electrónicos en la Oficina Virtual de la DGII y configúralos en CUÁDRATE para comenzar a emitir facturas e-CF.
      </StepHeader>

      <Howto title="¿Cómo solicitar comprobantes electrónicos en la DGII?">
        <ol>
          <li>Ingresa a la <b>Oficina Virtual de la DGII</b> con tu usuario, contraseña y clave de tarjeta de códigos.</li>
          <li>En el menú lateral <b>Solicitudes</b>, selecciona la opción <b>Comprobantes Fiscales</b>.</li>
          <li>Selecciona los tipos de e-CF correspondientes (E31 Factura Crédito Fiscal, E32 Consumo, E33 Nota Débito, E34 Nota Crédito).</li>
          <li>Indica la cantidad deseada y haz clic en <b>Enviar solicitud</b>.</li>
        </ol>
      </Howto>

      <section style={{ background: '#f8fafc', padding: 20, borderRadius: 14, border: '1px solid #e2e8f0', maxWidth: 720 }}>
        <h4 style={{ margin: '0 0 6px', fontSize: 15, fontWeight: 800, color: '#002d5d' }}>
          Configurar Numeración en CUÁDRATE
        </h4>
        <p style={{ margin: '0 0 14px', fontSize: 13, color: '#64748b' }}>
          Registra cada serie electrónica asignada a tu empresa.
        </p>

        <div style={{ display: 'grid', gridTemplateColumns: '1fr 140px 160px', gap: 12, marginBottom: 14 }}>
          <div>
            <label style={{ fontSize: 12, fontWeight: 700, display: 'block', marginBottom: 4 }}>Tipo de Comprobante:</label>
            <select className="input" value={f.template_id} onChange={(e) => setF({ ...f, template_id: e.target.value })} style={{ width: '100%', height: 40 }}>
              <option value="">Selecciona tipo e-CF…</option>
              {w.ecf_templates.map((t) => <option key={t.id} value={t.id}>{t.name}</option>)}
            </select>
          </div>
          <div>
            <label style={{ fontSize: 12, fontWeight: 700, display: 'block', marginBottom: 4 }}>Secuencia Inicial:</label>
            <input className="input" type="number" min="1" step="1" value={f.initial_number} onChange={(e) => setF({ ...f, initial_number: e.target.value })} style={{ width: '100%', height: 40, fontWeight: 700 }} />
          </div>
          <div>
            <label style={{ fontSize: 12, fontWeight: 700, display: 'block', marginBottom: 4 }}>Fecha de Vencimiento:</label>
            <input className="input" type="date" min={today()} value={f.due_date} onChange={(e) => setF({ ...f, due_date: e.target.value })} style={{ width: '100%', height: 40 }} />
          </div>
        </div>

        <button
          className="btn primary"
          disabled={busy || !f.template_id}
          onClick={save}
          style={{ background: '#002d5d', color: '#ffffff', fontWeight: 700, borderRadius: 8, display: 'inline-flex', alignItems: 'center', gap: 6 }}
        >
          {busy && <Loader2 size={15} className="spin" />} + Guardar Secuencia NCF
        </button>

        {configured.length > 0 && (
          <div style={{ marginTop: 18, borderTop: '1px solid #e2e8f0', paddingTop: 14 }}>
            <span style={{ fontSize: 12, fontWeight: 700, color: '#166534', textTransform: 'uppercase', marginBottom: 8, display: 'block' }}>
              Comprobantes Electrónicos Activos ({configured.length}):
            </span>
            <div style={{ display: 'flex', flexDirection: 'column', gap: 8 }}>
              {configured.map((t) => (
                <div key={t.id} style={{ background: '#ffffff', border: '1px solid #cbd5e1', borderRadius: 8, padding: '10px 14px', display: 'flex', alignItems: 'center', justifyContent: 'space-between' }}>
                  <div style={{ display: 'flex', alignItems: 'center', gap: 8 }}>
                    <BadgeCheck size={18} color="#15803d" />
                    <b style={{ fontSize: 13.5, color: '#002d5d' }}>{t.name}</b>
                  </div>
                  <span style={{ fontSize: 12, color: '#475569', fontFamily: 'monospace' }}>
                    Desde {t.prefix}{String(t.next_number).padStart(10, '0')} · Vence {t.valid_until}
                  </span>
                </div>
              ))}
            </div>
          </div>
        )}
      </section>
    </>
  );
}

function SubstepContent({
  id,
  w,
  reload,
  testData,
  setTestData,
  onResetSimulation
}: {
  id: string;
  w: Wizard;
  reload: () => void;
  testData: any;
  setTestData: (v: any) => void;
  onResetSimulation: () => void;
}) {
  const toast = useToast();

  const renderContent = () => {
    switch (id) {
      case 'postulation-creation':
        return <EmisorData w={w} />;
      case 'postulation-sign-and-send':
        return (
          <>
            <div style={{ marginBottom: 14 }}>
              <h4 style={{ margin: '0 0 6px', fontSize: 15.5, fontWeight: 800, color: '#002d5d' }}>
                Carga y Firma Digital del Archivo XML
              </h4>
              <p style={{ margin: 0, fontSize: 13, color: '#64748b' }}>
                Sube el archivo XML de postulación descargado de la DGII y genera el documento firmado digitalmente.
              </p>
            </div>
            <SignXml kind="postulation" w={w} reload={reload} />
            {w.state.signed.postulation && (
              <div style={{ background: '#eff6ff', border: '1px solid #bfdbfe', borderRadius: 10, padding: 14, marginTop: 14, color: '#1e3a8a', fontSize: 13, lineHeight: 1.5 }}>
                Ahora sube el archivo firmado a la opción <b>'Enviar archivo'</b> en el portal de la DGII. Luego marca la casilla de confirmación abajo para avanzar.
              </div>
            )}
          </>
        );
      case 'postulation-validation':
        return (
          <div style={{ display: 'flex', gap: 16, alignItems: 'flex-start', padding: 20, borderRadius: 14, background: '#eff6ff', border: '1.5px solid #bfdbfe', maxWidth: 640 }}>
            <Loader2 size={24} className="spin" color="#002d5d" style={{ flexShrink: 0, marginTop: 2 }} />
            <div>
              <b style={{ fontSize: 15, color: '#002d5d' }}>En proceso de revisión por la DGII</b>
              <p style={{ margin: '4px 0 0', fontSize: 13.5, color: '#334155', lineHeight: 1.5 }}>
                La DGII valida tu postulación; este proceso suele tardar entre 5 y 10 minutos. Verifica en el <PortalLink /> que el estado figure como <b>Aceptado</b> antes de continuar.
              </p>
            </div>
          </div>
        );
      case 'test-data-creation':
        return <TestDataForm w={w} value={testData} onChange={setTestData} />;
      case 'ecf-simulation-tests-send':
        return (
          <>
            <div style={{ marginBottom: 14 }}>
              <h4 style={{ margin: '0 0 6px', fontSize: 15.5, fontWeight: 800, color: '#002d5d' }}>
                Comprobantes de Simulación Generados para Envío
              </h4>
              <p style={{ margin: 0, fontSize: 13, color: '#64748b' }}>
                Descarga cada comprobante XML firmado y cárgalo en la sección de pruebas de simulación del portal DGII.
              </p>
            </div>
            {w.has_certificate ? <DocDownloads w={w} format="xml" /> : <CertificateForm onSaved={reload} />}
          </>
        );
      case 'consumption-invoice-send':
        return (
          <>
            <div style={{ marginBottom: 14 }}>
              <h4 style={{ margin: '0 0 6px', fontSize: 15.5, fontWeight: 800, color: '#002d5d' }}>
                Comprobante de Factura de Consumo Electrónica (&lt; RD$ 250,000)
              </h4>
              <p style={{ margin: 0, fontSize: 13, color: '#64748b' }}>
                Descarga tu factura de consumo y súbela en el campo correspondiente del portal de la DGII.
              </p>
            </div>
            <div style={{ marginBottom: 16 }}>
              <button
                className="btn primary"
                onClick={() =>
                  downloadFrom('/ecf/wizard/simulation/E32-FC/xml', `${w.provider.rnc}-E32-FC.xml`).catch((e) => toast(e.message, 'error'))
                }
                style={{ background: '#002d5d', color: '#ffffff', fontWeight: 700, borderRadius: 8, display: 'inline-flex', alignItems: 'center', gap: 8 }}
              >
                <Download size={16} /> Descargar Factura de Consumo (E32-FC.xml)
              </button>
            </div>
            <div style={{ maxWidth: 640, padding: 16, borderRadius: 12, background: '#fffbeb', border: '1px solid #fde68a' }}>
              <div style={{ display: 'flex', alignItems: 'center', gap: 8, color: '#b45309', marginBottom: 6 }}>
                <AlertTriangle size={18} />
                <b style={{ fontSize: 13.5 }}>Recomendación Importante</b>
              </div>
              <p style={{ margin: '0 0 10px', fontSize: 13, color: '#78350f' }}>
                Si la DGII rechaza tu factura de consumo o detecta diferencias, puedes reiniciar las pruebas sin alterar tu postulación inicial:
              </p>
              <button className="btn sm" onClick={onResetSimulation} style={{ fontWeight: 700, fontSize: 12 }}>
                Reiniciar Envío de Pruebas
              </button>
            </div>
          </>
        );
      case 'printed-representations-send':
        return (
          <>
            <div style={{ marginBottom: 14 }}>
              <h4 style={{ margin: '0 0 6px', fontSize: 15.5, fontWeight: 800, color: '#002d5d' }}>
                Representaciones Gráficas de Comprobantes (Formatos PDF)
              </h4>
              <p style={{ margin: 0, fontSize: 13, color: '#64748b' }}>
                Descarga los archivos PDF con código QR y súbelos al portal de la DGII según el caso asignado.
              </p>
            </div>
            {w.has_certificate ? <DocDownloads w={w} format="pdf" /> : <CertificateForm onSaved={reload} />}
          </>
        );
      case 'printed-representations-validation':
        return (
          <div style={{ display: 'flex', gap: 16, alignItems: 'flex-start', padding: 20, borderRadius: 14, background: '#eff6ff', border: '1.5px solid #bfdbfe', maxWidth: 640 }}>
            <Loader2 size={24} className="spin" color="#002d5d" style={{ flexShrink: 0, marginTop: 2 }} />
            <div>
              <b style={{ fontSize: 15, color: '#002d5d' }}>En espera de aprobación por analistas de la DGII</b>
              <p style={{ margin: '4px 0 0', fontSize: 13.5, color: '#334155', lineHeight: 1.5 }}>
                La validación de las representaciones impresas suele completarse en pocas horas. Consulta el estatus en el <PortalLink /> antes de avanzar.
              </p>
            </div>
          </div>
        );
      case 'production-services-urls':
        return (
          <>
            <div style={{ marginBottom: 14 }}>
              <h4 style={{ margin: '0 0 6px', fontSize: 15.5, fontWeight: 800, color: '#002d5d' }}>
                Direcciones Web para Servicios de Producción
              </h4>
              <p style={{ margin: 0, fontSize: 13, color: '#64748b' }}>
                En el Paso 12 de la DGII, copia e introduce estas URLs de conexión directa con tu CUÁDRATE.
              </p>
            </div>
            <section style={{ display: 'flex', flexDirection: 'column', gap: 12, maxWidth: 680 }}>
              <CopyField label="URL de autenticación" value={w.urls.authentication} />
              <CopyField label="URL de recepción" value={w.urls.reception} />
              <CopyField label="URL de aprobación comercial" value={w.urls.commercial_approval} />
            </section>
          </>
        );
      case 'sworn-declaration-creation':
      case 'sworn-declaration-sign-and-send':
        return (
          <>
            <div style={{ marginBottom: 14 }}>
              <h4 style={{ margin: '0 0 6px', fontSize: 15.5, fontWeight: 800, color: '#002d5d' }}>
                Área de Firma Digital de la Declaración Jurada
              </h4>
              <p style={{ margin: 0, fontSize: 13, color: '#64748b' }}>
                Descarga el archivo XML en el paso 13 de la DGII y cárgalo aquí para estampar la firma electrónica.
              </p>
            </div>
            <SignXml kind="affidavit" w={w} reload={reload} />
            {w.state.signed.affidavit && (
              <div style={{ background: '#eff6ff', border: '1px solid #bfdbfe', borderRadius: 10, padding: 14, marginTop: 14, color: '#1e3a8a', fontSize: 13, lineHeight: 1.5 }}>
                Envía a la DGII el archivo firmado desde la opción <b>'Enviar archivo'</b>. Posteriormente marca la casilla de confirmación para avanzar.
              </div>
            )}
          </>
        );
      case 'roles-assignment':
        return (
          <>
            <div style={{ marginBottom: 14 }}>
              <h4 style={{ margin: '0 0 6px', fontSize: 15.5, fontWeight: 800, color: '#002d5d' }}>
                Esquema de Roles y Permisos en la Oficina Virtual
              </h4>
              <p style={{ margin: 0, fontSize: 13, color: '#64748b' }}>
                Acepta el rol de Representante Legal en la OFV y delega los permisos requeridos a tus colaboradores.
              </p>
            </div>
            <Howto title="Secuencia de Asignación de Roles en la OFV">
              <ol>
                <li>Aceptación de rol de administrador por el representante legal desde su Oficina Virtual personal.</li>
                <li>Delegación de roles específicos desde el menú de administración de usuarios.</li>
                <li>Aceptación de roles por los colaboradores delegados desde sus respectivas cuentas OFV.</li>
                <li>Confirmación final del representante legal.</li>
              </ol>
            </Howto>
          </>
        );
      case 'ncf-creation':
        return <NcfStep w={w} reload={reload} />;
      default:
        return null;
    }
  };

  return (
    <div className="wz-substep-container">
      {/* Guía e Indicaciones Paso a Paso con Enlaces a Portales DGII */}
      <StepGuideBox substepId={id} />

      {/* Contenido interactivo específico del paso */}
      <div className="wz-substep-content-body">
        {renderContent()}
      </div>
    </div>
  );
}

// ---------- Guía de Procesos Horizontal (1 -> 2 -> 3 -> 4 -> 5 -> 6) ----------
function HorizontalProcessGuide({ w }: { w: Wizard }) {
  const { current, completed } = w.state;
  const currentStepIdx = STEPS.findIndex((s) => s.substeps.some((x) => x.id === current));
  const activeStep = STEPS[currentStepIdx] || STEPS[0];
  const activeSubstepIdx = activeStep.substeps.findIndex((x) => x.id === current);

  return (
    <div className="wz-horizontal-stepper">
      {/* Guía de Procesos Principal 1 -> 2 -> 3 -> 4 -> 5 -> 6 */}
      <div className="wz-steps-track" role="tablist" aria-label="Procesos de Habilitación e-CF">
        {STEPS.map((step, idx) => {
          const isDone = step.substeps.every((x) => completed.includes(x.id));
          const isActive = idx === currentStepIdx;

          return (
            <div key={step.short} style={{ display: 'flex', alignItems: 'center', gap: 10 }}>
              <div
                className={`wz-step-item ${isDone ? 'is-done' : isActive ? 'is-active' : 'is-pending'}`}
                title={step.label}
              >
                <div className="wz-step-circle">
                  {isDone ? <Check size={18} strokeWidth={3} /> : step.stepNumber}
                </div>
                <div className="wz-step-meta">
                  <span className="wz-step-number">Etapa {step.stepNumber}</span>
                  <span className="wz-step-name">{step.short}</span>
                </div>
              </div>

              {idx < STEPS.length - 1 && (
                <div className="wz-step-arrow">
                  <ChevronRight size={18} strokeWidth={2.5} />
                </div>
              )}
            </div>
          );
        })}
      </div>

      {/* Sub-procesos de la etapa activa (Ej: 1.1 -> 1.2 -> 1.3) */}
      {activeStep.substeps.length > 1 && (
        <div className="wz-substeps-bar">
          <span style={{ fontSize: 11, fontWeight: 700, color: '#64748b', textTransform: 'uppercase', marginRight: 4 }}>
            Sub-procesos Etapa {activeStep.stepNumber}:
          </span>
          {activeStep.substeps.map((sub, sIdx) => {
            const isSubDone = completed.includes(sub.id);
            const isSubActive = sub.id === current;

            return (
              <div key={sub.id} style={{ display: 'flex', alignItems: 'center', gap: 6 }}>
                <span className={`wz-substep-pill ${isSubDone ? 'is-done' : isSubActive ? 'is-active' : ''}`}>
                  {isSubDone ? <Check size={12} strokeWidth={3} /> : `${activeStep.stepNumber}.${sIdx + 1}`}
                  <span>{sub.label}</span>
                </span>
                {sIdx < activeStep.substeps.length - 1 && (
                  <span style={{ color: '#cbd5e1', fontSize: 12 }}>→</span>
                )}
              </div>
            );
          })}
        </div>
      )}
    </div>
  );
}

// ---------- Pantallas de Inicio & Felicitaciones ----------
function Presentation({ onStart }: { onStart: () => void }) {
  return (
    <div style={{ maxWidth: 960, margin: '40px auto 60px', padding: '0 20px' }}>
      <div style={{ textAlign: 'center', marginBottom: 36 }}>
        <span style={{
          background: 'rgba(0, 45, 93, 0.08)',
          color: '#002d5d',
          fontWeight: 800,
          fontSize: 12,
          padding: '4px 12px',
          borderRadius: 20,
          letterSpacing: '0.04em',
          textTransform: 'uppercase',
          display: 'inline-block',
          marginBottom: 12
        }}>
          Cumplimiento Ley 32-23 · República Dominicana
        </span>
        <h1 style={{ fontSize: 32, fontWeight: 900, color: '#002d5d', margin: 0, letterSpacing: '-0.02em' }}>
          Habilitación de Facturación Electrónica (e-CF)
        </h1>
        <p style={{ fontSize: 15, color: '#475569', maxWidth: 640, margin: '10px auto 0', lineHeight: 1.5 }}>
          Te guiamos paso a paso en el proceso de certificación ante la DGII para comenzar a emitir comprobantes fiscales electrónicos de forma ágil, automatizada y con apego al marco de la Ley 32-23.
        </p>
      </div>

      <div style={{ display: 'grid', gridTemplateColumns: '1fr 1fr', gap: 24, alignItems: 'start' }}>
        <div className="card card-pad" style={{ borderRadius: 16, border: '1px solid var(--line)', padding: 28, background: '#ffffff' }}>
          <h3 style={{ margin: '0 0 16px', fontSize: 17, fontWeight: 800, color: '#002d5d' }}>
            Requisitos previos para comenzar:
          </h3>
          <div style={{ display: 'flex', flexDirection: 'column', gap: 14, marginBottom: 24 }}>
            <div style={{ display: 'flex', gap: 12, alignItems: 'flex-start' }}>
              <KeyRound size={20} color="#002d5d" style={{ flexShrink: 0, marginTop: 2 }} />
              <div>
                <b style={{ fontSize: 13.5, color: '#1e293b' }}>Acceso al Portal de Certificación</b>
                <p style={{ margin: '2px 0 0', fontSize: 12.5, color: '#64748b' }}>
                  Usuario y clave de la Oficina Virtual (OFV) en el <PortalLink>portal de certificación DGII</PortalLink>.
                </p>
              </div>
            </div>

            <div style={{ display: 'flex', gap: 12, alignItems: 'flex-start' }}>
              <ShieldCheck size={20} color="#002d5d" style={{ flexShrink: 0, marginTop: 2 }} />
              <div>
                <b style={{ fontSize: 13.5, color: '#1e293b' }}>Certificado Digital (.p12 / .pfx)</b>
                <p style={{ margin: '2px 0 0', fontSize: 12.5, color: '#64748b' }}>
                  Emitido por una entidad de certificación autorizada (Avansi o Cámara de Comercio) para procesos tributarios.
                </p>
              </div>
            </div>
          </div>

          <button
            className="btn primary"
            onClick={onStart}
            style={{
              width: '100%',
              height: 46,
              background: '#002d5d',
              color: '#ffffff',
              fontWeight: 800,
              fontSize: 15,
              borderRadius: 10,
              display: 'flex',
              alignItems: 'center',
              justifyContent: 'center',
              gap: 8,
              boxShadow: '0 4px 14px rgba(0, 45, 93, 0.25)'
            }}
          >
            Iniciar Asistente Guiado <ArrowRight size={16} />
          </button>
        </div>

        <div style={{ display: 'flex', flexDirection: 'column', gap: 14 }}>
          <div style={{ background: '#ffffff', border: '1px solid #e2e8f0', borderRadius: 14, padding: '18px', display: 'flex', gap: 14, alignItems: 'flex-start' }}>
            <TrendingUp size={22} color="#10b981" style={{ flexShrink: 0, marginTop: 2 }} />
            <div>
              <b style={{ fontSize: 14, color: '#1e293b' }}>Incentivos y Deducciones Fiscales</b>
              <p style={{ margin: '4px 0 0', fontSize: 12.5, color: '#64748b', lineHeight: 1.4 }}>
                Aprovecha los créditos fiscales establecidos en la Ley 32-23 para emisores electrónicos certificados.
              </p>
            </div>
          </div>

          <div style={{ background: '#ffffff', border: '1px solid #e2e8f0', borderRadius: 14, padding: '18px', display: 'flex', gap: 14, alignItems: 'flex-start' }}>
            <Zap size={22} color="#0284c7" style={{ flexShrink: 0, marginTop: 2 }} />
            <div>
              <b style={{ fontSize: 14, color: '#1e293b' }}>Emisión Instantánea y Conexión DGII</b>
              <p style={{ margin: '4px 0 0', fontSize: 12.5, color: '#64748b', lineHeight: 1.4 }}>
                Envío automático de XML, firma digital transparente y generación de código QR en tus facturas.
              </p>
            </div>
          </div>

          <div style={{ background: '#ffffff', border: '1px solid #e2e8f0', borderRadius: 14, padding: '18px', display: 'flex', gap: 14, alignItems: 'flex-start' }}>
            <BadgeCheck size={22} color="#002d5d" style={{ flexShrink: 0, marginTop: 2 }} />
            <div>
              <b style={{ fontSize: 14, color: '#1e293b' }}>Acompañamiento en 6 Fases</b>
              <p style={{ margin: '4px 0 0', fontSize: 12.5, color: '#64748b', lineHeight: 1.4 }}>
                Guía horizontal con flechas que te indica exactamente en qué sub-proceso te encuentras.
              </p>
            </div>
          </div>
        </div>
      </div>
    </div>
  );
}

function Congratulations() {
  const nav = useNavigate();
  return (
    <div style={{ maxWidth: 600, margin: '80px auto', textAlign: 'center', padding: '0 20px' }}>
      <div style={{
        width: 88,
        height: 88,
        margin: '0 auto 20px',
        borderRadius: '50%',
        display: 'grid',
        placeItems: 'center',
        background: '#dcfce7',
        color: '#15803d',
        boxShadow: '0 4px 16px rgba(16, 185, 129, 0.25)'
      }}>
        <BadgeCheck size={48} />
      </div>
      <h1 style={{ fontSize: 28, fontWeight: 850, color: '#002d5d', margin: '0 0 10px' }}>
        ¡Felicitaciones! Empresa Habilitada como Emisor e-CF
      </h1>
      <p style={{ fontSize: 15, color: '#475569', lineHeight: 1.6, margin: '0 0 28px' }}>
        Has completado exitosamente la certificación ante la Dirección General de Impuestos Internos. Tus secuencias electrónicas de la serie <b>E</b> ya están operativas en CUÁDRATE.
      </p>
      <div style={{ display: 'flex', gap: 12, justifyContent: 'center' }}>
        <button className="btn" onClick={() => nav('/')} style={{ fontWeight: 650 }}>
          Volver al Tablero Principal
        </button>
        <button
          className="btn primary"
          onClick={() => nav('/ingresos/facturas/nueva')}
          style={{ background: '#002d5d', color: '#ffffff', fontWeight: 800, padding: '10px 22px' }}
        >
          Emitir Primera Factura e-CF
        </button>
      </div>
    </div>
  );
}

// ---------- COMPONENTE PRINCIPAL ----------
export default function EcfWizard() {
  const nav = useNavigate();
  const toast = useToast();
  const { confirm, dialog } = useConfirm();
  const { data: w, error, reload } = useFetch<Wizard>('/ecf/wizard');
  const [started, setStarted] = useState(false);
  const [confirmed, setConfirmed] = useState(false);
  const [testData, setTestData] = useState<any>({});
  const [busy, setBusy] = useState(false);

  const current = w?.state.current;
  useEffect(() => { setConfirmed(false); }, [current]);
  useEffect(() => {
    if (w && current === 'test-data-creation') setTestData(w.state.test_item || w.suggested_item || {});
  }, [w, current]);

  if (error) return <div className="wz-page"><ErrorBox error={error} /></div>;
  if (!w) return <Loading />;

  const { state } = w;
  const index = w.substeps.indexOf(state.current);
  const progress = Math.round((state.completed.length / w.substeps.length) * 100);
  const showIntro = !started && !state.completed.length && !state.finished_at;

  const currentStepIdx = STEPS.findIndex((s) => s.substeps.some((x) => x.id === state.current));

  const act = async (path: string, body?: unknown) => {
    setBusy(true);
    try {
      await api.post(`/ecf/wizard/${path}`, body);
      reload();
      return true;
    } catch (e: any) {
      toast(e.message, 'error');
      return false;
    } finally {
      setBusy(false);
    }
  };

  const goNext = () => act('continue', { confirmed, ...(state.current === 'test-data-creation' ? { data: testData } : {}) });
  const finish = () => act('finish');

  const resetSimulation = async () => {
    if (
      (await confirm('Se reiniciarán tus pruebas de simulación desde la creación de datos de prueba. ¿Deseas continuar?', false)) &&
      (await act('reset-simulation'))
    ) {
      toast('Reinicio de pruebas de simulación exitoso', 'ok');
    }
  };

  const restart = async () => {
    if (await confirm('Esta acción reiniciará el flujo de habilitación desde el inicio. La información que ya se haya enviado a la DGII no se modificará. ¿Deseas continuar?')) {
      if (await act('restart')) setStarted(false);
    }
  };

  const needsConfirm = !!CONFIRM_LABEL[state.current];

  return (
    <div className="wz-page" style={{ background: '#f8fafc', minHeight: '100vh', display: 'flex', flexDirection: 'column' }}>
      {/* BARRA SUPERIOR ELEVADA */}
      <header
        style={{
          position: 'sticky',
          top: 0,
          zIndex: 10,
          height: 68,
          background: '#ffffff',
          borderBottom: '1px solid #e2e8f0',
          display: 'flex',
          alignItems: 'center',
          justifyContent: 'space-between',
          padding: '0 28px',
          boxShadow: '0 2px 8px rgba(15, 23, 42, 0.04)'
        }}
      >
        <div style={{ display: 'flex', alignItems: 'center', gap: 16 }}>
          <img src="/brand/cuadrate/logo-horizontal.svg" alt="CUÁDRATE" style={{ height: 28 }} />
          <span style={{
            background: '#002d5d',
            color: '#ffffff',
            fontSize: 11,
            fontWeight: 800,
            padding: '2px 8px',
            borderRadius: 6,
            letterSpacing: '0.04em',
            textTransform: 'uppercase'
          }}>
            Habilitación e-CF · DGII
          </span>
          <span className="small muted" style={{ display: 'inline-flex', alignItems: 'center', gap: 6 }}>
            <Building2 size={14} /> RNC: <b>{w.provider.rnc}</b> ({w.provider.name})
          </span>
        </div>

        <div style={{ display: 'flex', alignItems: 'center', gap: 14 }}>
          {/* Barra de progreso global */}
          {!showIntro && !state.finished_at && (
            <div style={{ display: 'flex', alignItems: 'center', gap: 10 }}>
              <div style={{ width: 140, height: 8, background: '#e2e8f0', borderRadius: 4, overflow: 'hidden' }}>
                <div style={{ width: `${progress}%`, height: '100%', background: '#002d5d', borderRadius: 4, transition: 'width 0.3s ease' }} />
              </div>
              <span style={{ fontSize: 12, fontWeight: 700, color: '#002d5d' }}>{progress}%</span>
            </div>
          )}

          <a
            href={PORTAL_URL}
            target="_blank"
            rel="noreferrer"
            className="btn sm"
            style={{ fontWeight: 700, fontSize: 12, display: 'inline-flex', alignItems: 'center', gap: 6 }}
          >
            <ExternalLink size={13} /> Portal Certificación DGII
          </a>

          {!showIntro && !state.finished_at && state.completed.length > 0 && (
            <button
              className="btn sm ghost"
              onClick={restart}
              style={{ fontSize: 12, color: '#64748b' }}
              title="Reiniciar asistente"
            >
              <RefreshCw size={14} /> Reiniciar
            </button>
          )}

          <button
            className="btn icon sm"
            aria-label="Cerrar"
            title="Cerrar asistente"
            onClick={() => nav('/configuracion?tab=facturacion-electronica')}
            style={{ borderRadius: 8 }}
          >
            <X size={18} />
          </button>
        </div>
      </header>

      {/* CONTENIDO PRINCIPAL */}
      {state.finished_at ? (
        <Congratulations />
      ) : showIntro ? (
        <Presentation onStart={() => setStarted(true)} />
      ) : (
        <main className="wz-card">
          {/* 1. GUÍA DE PROCESOS HORIZONTAL (1 -> 2 -> 3 -> 4 -> 5 -> 6) */}
          <HorizontalProcessGuide w={w} />

          {/* 2. CONTENIDO ACTIVO DEL SUB-PROCESO */}
          <section className="wz-main" data-test="wizard:main-content">
            <div className="wz-body" style={{ padding: '32px 36px', minHeight: 460 }}>
              <SubstepContent
                id={state.current}
                w={w}
                reload={reload}
                testData={testData}
                setTestData={setTestData}
                onResetSimulation={resetSimulation}
              />
              {needsConfirm && (
                <div style={{ marginTop: 14 }}>
                  <ConfirmBox id={state.current} checked={confirmed} onChange={setConfirmed} />
                </div>
              )}
            </div>

            {/* 3. FOOTER CON BOTONERA DE NAVEGACIÓN */}
            <footer
              className="wz-foot"
              style={{
                display: 'flex',
                alignItems: 'center',
                justifyContent: 'space-between',
                padding: '18px 36px',
                borderTop: '1px solid #e2e8f0',
                background: '#ffffff'
              }}
            >
              <div>
                {index > 0 && (
                  <button
                    className="btn"
                    disabled={busy}
                    onClick={() => act('back')}
                    style={{ fontWeight: 650, display: 'inline-flex', alignItems: 'center', gap: 6 }}
                  >
                    <ArrowLeft size={15} /> Anterior
                  </button>
                )}
              </div>

              <div>
                {state.current === 'ncf-creation' ? (
                  <button
                    className="btn primary"
                    disabled={busy || !state.ncf_configured.length}
                    onClick={finish}
                    style={{
                      background: '#10b981',
                      borderColor: '#10b981',
                      color: '#ffffff',
                      fontWeight: 800,
                      height: 44,
                      padding: '0 24px',
                      display: 'inline-flex',
                      alignItems: 'center',
                      gap: 8,
                      boxShadow: '0 4px 12px rgba(16, 185, 129, 0.25)'
                    }}
                  >
                    {busy ? <Loader2 size={16} className="spin" /> : <BadgeCheck size={18} />}
                    Finalizar Certificación e-CF
                  </button>
                ) : (
                  <button
                    className="btn primary"
                    disabled={busy || (needsConfirm && !confirmed)}
                    onClick={goNext}
                    style={{
                      background: '#002d5d',
                      color: '#ffffff',
                      fontWeight: 750,
                      height: 44,
                      padding: '0 24px',
                      display: 'inline-flex',
                      alignItems: 'center',
                      gap: 8,
                      boxShadow: '0 4px 12px rgba(0, 45, 93, 0.2)'
                    }}
                  >
                    {busy && <Loader2 size={15} className="spin" />}
                    <span>Continuar al Siguiente Paso</span>
                    <ArrowRight size={16} />
                  </button>
                )}
              </div>
            </footer>
          </section>
        </main>
      )}

      {dialog}
    </div>
  );
}
