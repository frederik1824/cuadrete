import { Link, useSearchParams } from 'react-router-dom';
import { useState, useEffect, type DragEvent } from 'react';
import {
  Upload, FileText, CheckCircle2, AlertTriangle, ArrowRight, Download, RefreshCw, FileSpreadsheet,
  Layers, SlidersHorizontal, Check, X, Info, HelpCircle, ExternalLink, ShieldCheck, Sparkles,
  Undo2, Database, Building2, ShoppingBag, Receipt, Wallet, ArrowLeft, History
} from 'lucide-react';
import { api, getToken } from '../lib/api';
import { PageHeader } from '../components/ui';
import { money, num } from '../lib/format';

interface MigrationSummary {
  contacts: { total: number; clients: number; providers: number };
  items: { total: number; stockEntries: number };
  receivables: { count: number; total: number };
  payables: { count: number; total: number };
  banks: { count: number };
  lastBatch: any;
}

interface AlegraStepMeta {
  id: string;
  kind: string;
  title: string;
  subtitle: string;
  icon: any;
  alegraMenuPath: string[];
  alegraTip: string;
  expectedHeaders: string[];
}

const ALEGRA_STEPS: AlegraStepMeta[] = [
  {
    id: 'step-contacts',
    kind: 'contacts',
    title: '1. Clientes y Proveedores',
    subtitle: 'RNC, Cédulas, correos, teléfonos y direcciones de cartera',
    icon: Building2,
    alegraMenuPath: ['Contactos', 'Todos', 'Exportar a Excel / CSV'],
    alegraTip: 'En Alegra ve a "Contactos" > "Todos" y exporta. Acepta directamente archivos como "Alegra - Contactos", reconociendo automáticamente "Nombre/Razón social", "RNC/Cédula", "Teléfono 1", "Dirección" y "Municipio" con validación DGII dominicana.',
    expectedHeaders: ['Nombre/Razón social', 'RNC/Cédula', 'Tipo de identificación', 'Teléfono 1', 'Correo', 'Dirección', 'Municipio'],
  },
  {
    id: 'step-products',
    kind: 'products',
    title: '2. Catálogo de Productos y Servicios',
    subtitle: 'Precios de venta, costos unitarios, referencias (SKU) y stock físico',
    icon: ShoppingBag,
    alegraMenuPath: ['Inventario', 'Valor de inventario / Ítems', 'Exportar'],
    alegraTip: 'En Alegra ve a "Inventario" > "Valor de inventario" o "Ítems de venta" y exporta. Puedes subir directamente el archivo comprimido .zip que descarga Alegra o el archivo .xlsx. Mapea "Producto/servicio", "Referencia", "Costo promedio" y "Cantidad".',
    expectedHeaders: ['Producto/servicio', 'Referencia', 'Costo promedio', 'Cantidad', 'Categoría', 'Precio de venta'],
  },
  {
    id: 'step-receivables',
    kind: 'opening_receivables',
    title: '3. Facturas por Cobrar (Saldos Iniciales)',
    subtitle: 'Crea un borrador de saldos iniciales; no registra ventas ni compras',
    icon: Receipt,
    alegraMenuPath: ['Ingresos', 'Facturas de venta / Transacciones', 'Filtro: Por cobrar', 'Exportar'],
    alegraTip: 'En Alegra ve a "Ingresos" > "Facturas de venta" con filtro "Por cobrar", o exporta tus "Transacciones" con NCF asociado. Mapea "RNC o Cédula", "Cliente", "Número", "Fecha" y "Valor".',
    expectedHeaders: ['RNC o Cédula', 'Cliente', 'Número', 'Fecha', 'Valor', 'Asociaciones'],
  },
  {
    id: 'step-payables',
    kind: 'opening_payables',
    title: '4. Cuentas por Pagar (Facturas de Suplidores)',
    subtitle: 'Crea un borrador de saldos iniciales; no registra ventas ni compras',
    icon: Wallet,
    alegraMenuPath: ['Gastos', 'Facturas de proveedores', 'Filtro: Por pagar', 'Exportar'],
    alegraTip: 'En Alegra ve a "Gastos" > "Facturas de proveedores", filtra por "Por pagar" y exporta a Excel. Permite registrar las facturas pendientes de suplidores.',
    expectedHeaders: ['Proveedor', 'RNC o Cédula', 'Número', 'Fecha', 'Valor'],
  },
  {
    id: 'step-banks',
    kind: 'banks',
    title: '5. Tesorería y Cuentas Bancarias',
    subtitle: 'Saldos de apertura en cuentas corrientes, de ahorros y caja general',
    icon: Database,
    alegraMenuPath: ['Bancos', 'Cuentas bancarias / Transacciones'],
    alegraTip: 'En Alegra ve a "Bancos" o exporta "Alegra - Transacciones". Detecta automáticamente nombres de cuentas ("Banco 1", "Caja general"...), fecha de corte y saldo inicial ("Valor").',
    expectedHeaders: ['Cuenta', 'Fecha', 'Valor', 'Observaciones'],
  },
];

const KINDS_MANUAL: [string, string, string][] = [
  ['contacts', 'Clientes y proveedores', 'Importa tu cartera de clientes o catálogo de suplidores con RNC, correo y teléfonos.'],
  ['products', 'Productos y servicios', 'Carga masiva de ítems, precios de venta, costos, referencias y tipos de inventario.'],
  ['opening_receivables', 'Saldos iniciales por cobrar', 'Crea un borrador de saldos iniciales; no registra ventas ni compras'],
  ['opening_payables', 'Saldos iniciales por pagar', 'Crea un borrador de saldos iniciales; no registra ventas ni compras'],
  ['stock', 'Existencias por almacén', 'Cantidades físicas iniciales por cada almacén o sucursal.'],
  ['banks', 'Saldos de bancos', 'Saldos de apertura para cuentas bancarias y cajas chicas.'],
];

const FIELD_LABELS: Record<string, string> = {
  name: 'Nombre / Razón Social',
  identification: 'Identificación (RNC / Cédula)',
  id_type: 'Tipo de identificación',
  email: 'Correo electrónico',
  phone: 'Teléfono / Móvil',
  address: 'Dirección principal',
  city: 'Ciudad / Municipio',
  reference: 'Referencia / Código SKU',
  price: 'Precio de venta',
  cost: 'Costo unitario',
  quantity: 'Existencia en inventario',
  warehouse: 'Almacén de destino',
  date: 'Fecha de emisión / corte',
  number: 'Número de factura original',
  balance: 'Saldo pendiente (RD$)',
  type: 'Tipo (Cliente / Proveedor)',
  item_type: 'Tipo de ítem (Producto / Servicio)',
};

const fieldLabel = (key: string) => FIELD_LABELS[key] || key;

export default function ImportCenter() {
  const [searchParams] = useSearchParams();
  const initialKind = ['opening_receivables', 'opening_payables'].includes(searchParams.get('tipo') || '') ? searchParams.get('tipo')! : 'contacts';
  const [openingBatch, setOpeningBatch] = useState<number | null>(null);
  const [activeTab, setActiveTab] = useState<'alegra' | 'manual'>(initialKind === 'contacts' ? 'alegra' : 'manual');
  const [currentStepIdx, setCurrentStepIdx] = useState(0);
  const [kind, setKind] = useState(initialKind);
  const [file, setFile] = useState<File | null>(null);
  const [isDragging, setIsDragging] = useState(false);
  const [preview, setPreview] = useState<any>(null);
  const [mapping, setMapping] = useState<Record<string, string>>({});
  const [lastBatch, setLastBatch] = useState<number | null>(null);
  const [message, setMessage] = useState('');
  const [messageType, setMessageType] = useState<'info' | 'success' | 'error'>('info');
  const [busy, setBusy] = useState(false);
  const [showAlegraGuide, setShowAlegraGuide] = useState(true);

  // Migration summary and history
  const [summary, setSummary] = useState<MigrationSummary | null>(null);
  const [batches, setBatches] = useState<any[]>([]);
  const [undoingBatchId, setUndoingBatchId] = useState<number | null>(null);

  const activeStep = ALEGRA_STEPS[currentStepIdx] || ALEGRA_STEPS[0];
  const selectedKindMeta = KINDS_MANUAL.find(([k]) => k === kind) || KINDS_MANUAL[0];

  useEffect(() => {
    loadSummaryAndBatches();
  }, []);

  // When switching steps in Alegra mode, update current kind
  const handleSelectAlegraStep = (idx: number) => {
    setCurrentStepIdx(idx);
    setKind(ALEGRA_STEPS[idx].kind);
    setFile(null);
    setPreview(null);
    setMessage('');
  };

  async function loadSummaryAndBatches() {
    try {
      const [sumRes, batchRes] = await Promise.all([
        api.get<MigrationSummary>('/import-center/migration-summary').catch(() => null),
        api.get<any[]>('/import-center/batches').catch(() => []),
      ]);
      if (sumRes) setSummary(sumRes);
      if (Array.isArray(batchRes)) setBatches(batchRes.slice(0, 6));
    } catch {
      // Non-blocking
    }
  }

  async function payload() {
    if (!file) throw new Error('Selecciona un archivo para continuar.');
    if (file.size > 5 * 1024 * 1024) throw new Error('El archivo supera el límite de 5 MB.');
    if (file.name.toLowerCase().endsWith('.xlsx') || file.name.toLowerCase().endsWith('.zip')) {
      const bytes = new Uint8Array(await file.arrayBuffer());
      let binary = '';
      const chunk = 8192;
      for (let i = 0; i < bytes.length; i += chunk) {
        binary += String.fromCharCode.apply(null, bytes.subarray(i, i + chunk) as any);
      }
      return { kind, filename: file.name, mapping, xlsx: btoa(binary) };
    }
    let csv: string;
    const buffer = await file.arrayBuffer();
    try {
      csv = new TextDecoder('utf-8', { fatal: true }).decode(buffer);
    } catch {
      csv = new TextDecoder('windows-1252').decode(buffer);
    }
    return { kind, filename: file.name, mapping, csv };
  }

  async function validate() {
    setBusy(true);
    setMessage('');
    try {
      const result = await api.post('/import-center/preview', await payload());
      setMapping((current) => (Object.keys(current).length ? current : result.mapping));
      setPreview(result);
      if (result.invalid > 0) {
        setMessage(
          `Análisis listo: ${result.valid} fila(s) válidas preparadas. Se omitirán ${result.invalid} fila(s) con inconsistencias.`
        );
        setMessageType('info');
      } else {
        setMessage(`¡Archivo validado con éxito! Todas las ${result.valid} filas están conformes y listas para migrar.`);
        setMessageType('success');
      }
    } catch (error: any) {
      setMessage(error.message);
      setMessageType('error');
    } finally {
      setBusy(false);
    }
  }

  async function confirm() {
    if (!preview) return;
    setBusy(true);
    setMessage('');
    try {
      const result = await api.post('/import-center/confirm', await payload());
      setLastBatch(result.rows_skipped > 0 ? result.id : null);
      setOpeningBatch(result.opening_batch_id || null);
      setMessage(result.opening_batch_id ? 'Se creó un borrador de lote.' :
        `¡Lote #${result.id} importado exitosamente! Se registraron ${result.rows_ok} fila(s) en tu empresa.${
          result.rows_skipped > 0 ? ` (${result.rows_skipped} omitidas con errores).` : ''
        }`
      );
      setMessageType('success');
      setPreview(null);
      setFile(null);
      loadSummaryAndBatches();

      // In Alegra mode, suggest advancing to next step if there is one
      if (!result.opening_batch_id && activeTab === 'alegra' && currentStepIdx < ALEGRA_STEPS.length - 1) {
        setTimeout(() => {
          if (confirmAdvance(currentStepIdx + 1)) {
            handleSelectAlegraStep(currentStepIdx + 1);
          }
        }, 800);
      }
    } catch (error: any) {
      setMessage(error.message);
      setMessageType('error');
    } finally {
      setBusy(false);
    }
  }

  function confirmAdvance(nextIdx: number) {
    return window.confirm(
      `¡Paso completado! ¿Deseas avanzar al siguiente paso de la migración: "${ALEGRA_STEPS[nextIdx].title}"?`
    );
  }

  async function undoBatch(batchId: number) {
    if (!window.confirm(`¿Estás seguro de deshacer la importación del Lote #${batchId}? Se revertirán los registros creados que aún no tengan movimientos.`)) {
      return;
    }
    setUndoingBatchId(batchId);
    try {
      await api.post(`/import-center/batches/${batchId}/undo`);
      setMessage(`Lote #${batchId} revertido con éxito.`);
      setMessageType('info');
      loadSummaryAndBatches();
    } catch (error: any) {
      setMessage(error.message);
      setMessageType('error');
    } finally {
      setUndoingBatchId(null);
    }
  }

  async function downloadErrors() {
    if (!lastBatch) return;
    const response = await fetch(`/api/import-center/batches/${lastBatch}/errors.csv`, {
      headers: { Authorization: `Bearer ${getToken()}` },
    });
    if (!response.ok) {
      setMessage('No se pudo descargar el informe de errores.');
      setMessageType('error');
      return;
    }
    const url = URL.createObjectURL(await response.blob());
    const link = document.createElement('a');
    link.href = url;
    link.download = `errores-lote-${lastBatch}.csv`;
    link.click();
    URL.revokeObjectURL(url);
  }

  async function downloadTemplate(presetAlegra = false) {
    try {
      const urlPath = `/import-center/templates/${kind}${presetAlegra ? '?preset=alegra' : ''}`;
      const result = await api.get<{ filename: string; csv: string }>(urlPath);
      const url = URL.createObjectURL(new Blob([result.csv], { type: 'text/csv;charset=utf-8' }));
      const link = document.createElement('a');
      link.href = url;
      link.download = result.filename;
      link.click();
      URL.revokeObjectURL(url);
    } catch (error: any) {
      setMessage(error.message);
      setMessageType('error');
    }
  }

  const handleDragOver = (e: DragEvent<HTMLDivElement>) => {
    e.preventDefault();
    setIsDragging(true);
  };

  const handleDragLeave = (e: DragEvent<HTMLDivElement>) => {
    e.preventDefault();
    setIsDragging(false);
  };

  const handleDrop = (e: DragEvent<HTMLDivElement>) => {
    e.preventDefault();
    setIsDragging(false);
    const droppedFile = e.dataTransfer.files?.[0];
    if (droppedFile) {
      setFile(droppedFile);
      setPreview(null);
      setMessage('');
    }
  };

  return (
    <div className="import-hub-container">
      <PageHeader
        title="Centro de Migración e Importación"
        sub="Migra tu empresa desde Alegra o cualquier ERP previo con continuidad fiscal, validación de RNC y control contable."
      />

      {/* Selector de Modo: Asistente Alegra vs Modo Manual */}
      <div className="import-mode-bar">
        <button
          type="button"
          className={`import-mode-tab ${activeTab === 'alegra' ? 'is-active is-source' : ''}`}
          onClick={() => {
            setActiveTab('alegra');
            setKind(ALEGRA_STEPS[currentStepIdx].kind);
            setPreview(null);
          }}
        >
          <span className="import-source-pill-icon">A</span>
          <div>
            <strong>Asistente de Migración desde Alegra</strong>
            <small>Auto-reconocimiento de columnas y flujo guiado en 5 pasos</small>
          </div>
          <span className="import-recommended-chip">Recomendado</span>
        </button>

        <button
          type="button"
          className={`import-mode-tab ${activeTab === 'manual' ? 'is-active' : ''}`}
          onClick={() => {
            setActiveTab('manual');
            setPreview(null);
          }}
        >
          <SlidersHorizontal size={18} />
          <div>
            <strong>Importación Estándar / Manual</strong>
            <small>Carga libre con plantilla personalizada o CSV genérico</small>
          </div>
        </button>
      </div>

      {/* MODO ASISTENTE ALEGRA */}
      {activeTab === 'alegra' && (
        <section className="migration-source-hero card card-pad">
          <div className="source-hero-top">
            <div className="source-badge-wrap">
              <span className="source-logo-chip">Alegra ↔ Devs ERP</span>
              <span className="source-status-tag">
                <Sparkles size={13} />
                <span>Reconoce las columnas más comunes</span>
              </span>
            </div>
            <h2 className="source-hero-title">Migra tu información de Alegra sin alterar tu contabilidad</h2>
            <p className="source-hero-desc">
              Descarga tus archivos directamente desde tu cuenta de Alegra y súbelos tal como están (.xlsx o .csv).
              El sistema traduce los nombres de campos de Alegra y respeta los números de comprobantes para evitar duplicidades ante la DGII.
            </p>
          </div>

          {/* Monitor en vivo de lo que ya se ha migrado */}
          {summary && (
            <div className="source-summary-strip">
              <div className="source-stat-pill">
                <Building2 size={15} color="#059669" />
                <span>
                  <strong>{num(summary.contacts.total)}</strong> contactos ({summary.contacts.clients} clientes, {summary.contacts.providers} prov.)
                </span>
              </div>
              <div className="source-stat-pill">
                <ShoppingBag size={15} color="#2563EB" />
                <span>
                  <strong>{num(summary.items.total)}</strong> productos/servicios en catálogo
                </span>
              </div>
              <div className="source-stat-pill">
                <Receipt size={15} color="#E11D48" />
                <span>
                  <strong>{num(summary.receivables.count)}</strong> facturas por cobrar ({money(summary.receivables.total)})
                </span>
              </div>
              <div className="source-stat-pill">
                <Wallet size={15} color="#D97706" />
                <span>
                  <strong>{num(summary.banks.count)}</strong> cuentas bancarias activas
                </span>
              </div>
            </div>
          )}

          {/* Stepper de 5 pasos secuenciales de Alegra */}
          <div className="source-steps-nav" role="tablist" aria-label="Pasos de la migración">
            {ALEGRA_STEPS.map((step, idx) => {
              const Icon = step.icon;
              const isActive = currentStepIdx === idx;
              const isDone = summary
                ? (idx === 0 && summary.contacts.total > 0) ||
                  (idx === 1 && summary.items.total > 0) ||
                  (idx === 2 && summary.receivables.count > 0) ||
                  (idx === 3 && summary.payables.count > 0) ||
                  (idx === 4 && summary.banks.count > 0)
                : false;

              return (
                <button
                  key={step.id}
                  type="button"
                  className={`source-step-card ${isActive ? 'is-active' : ''} ${isDone ? 'is-done' : ''}`}
                  onClick={() => handleSelectAlegraStep(idx)}
                >
                  <div className="source-step-top">
                    <span className="source-step-num-circle">
                      {isDone ? <Check size={14} /> : idx + 1}
                    </span>
                    <Icon size={16} />
                  </div>
                  <div className="source-step-meta">
                    <strong className="source-step-title">{step.title}</strong>
                    <span className="source-step-sub">{step.subtitle}</span>
                  </div>
                </button>
              );
            })}
          </div>

          {/* Tarjeta de Instrucciones exactas de Alegra */}
          <div className="source-instructions-box">
            <div className="source-inst-header">
              <div style={{ display: 'flex', alignItems: 'center', gap: 8 }}>
                <HelpCircle size={17} color="#EA580C" />
                <strong>¿Cómo exportar este archivo en tu cuenta de Alegra?</strong>
              </div>
              <button
                type="button"
                className="btn ghost sm"
                onClick={() => setShowAlegraGuide(!showAlegraGuide)}
                style={{ fontSize: 12, gap: 4 }}
              >
                {showAlegraGuide ? 'Ocultar guía' : 'Ver instrucciones'}
              </button>
            </div>

            {showAlegraGuide && (
              <div className="source-inst-body">
                <div className="source-breadcrumb-path">
                  <span>Ruta en Alegra:</span>
                  {activeStep.alegraMenuPath.map((item, i) => (
                    <span key={i} className="source-crumb">
                      <strong>{item}</strong>
                      {i < activeStep.alegraMenuPath.length - 1 && <span className="source-sep">›</span>}
                    </span>
                  ))}
                </div>
                <p className="source-inst-text">{activeStep.alegraTip}</p>
                <div className="source-expected-cols">
                  <span className="source-cols-label">Columnas que reconoce automáticamente de Alegra:</span>
                  <div className="source-tags-row">
                    {activeStep.expectedHeaders.map((hdr) => (
                      <span key={hdr} className="source-header-chip">
                        {hdr}
                      </span>
                    ))}
                  </div>
                </div>
              </div>
            )}
          </div>
        </section>
      )}

      {/* Alertas y Mensajes de Estado */}
      {message && (
        <div
          className={`alert ${messageType === 'error' ? 'error' : messageType === 'success' ? 'success' : 'info'}`}
          role="status"
          style={{ margin: '16px 0 20px' }}
        >
          <div style={{ display: 'flex', alignItems: 'center', gap: 10 }}>
            {messageType === 'error' && <AlertTriangle size={18} />}
            {messageType === 'success' && <CheckCircle2 size={18} />}
            {messageType === 'info' && <Info size={18} />}
            <div>{message} {openingBatch && messageType === 'success' && <Link to={`/contabilidad/saldos-iniciales/${openingBatch}`}><strong>Revísalo y confírmalo</strong></Link>}</div>
          </div>
        </div>
      )}

      {/* Banner de Errores Descargable */}
      {lastBatch && (
        <div
          className="card card-pad"
          style={{
            marginBottom: 20,
            background: '#FFFBEB',
            borderColor: '#FDE68A',
            display: 'flex',
            alignItems: 'center',
            justifyContent: 'space-between',
            flexWrap: 'wrap',
            gap: 12,
          }}
        >
          <div style={{ display: 'flex', alignItems: 'center', gap: 10 }}>
            <AlertTriangle size={20} color="#D97706" />
            <div>
              <strong style={{ color: '#92400E' }}>Algunas filas tenían inconsistencias y se omitieron</strong>
              <div className="small muted">Descarga el reporte detallado para corregir y reintentar esas filas.</div>
            </div>
          </div>
          <button
            className="btn sm"
            type="button"
            onClick={downloadErrors}
            style={{ borderColor: '#F59E0B', color: '#92400E', background: 'var(--card)' }}
          >
            <Download size={14} /> Descargar informe de errores CSV
          </button>
        </div>
      )}

      {/* GRID DE CARGA DE ARCHIVO */}
      <div className="import-center-grid">
        {/* Columna Izquierda: Configuración / Entidad */}
        <section className="card card-pad stack import-section-card">
          <div className="import-section-header">
            <div className="import-badge-num">1</div>
            <div>
              <h3 style={{ margin: 0, fontSize: 16 }}>
                {activeTab === 'alegra' ? activeStep.title : '¿Qué datos deseas importar?'}
              </h3>
              <p className="muted small" style={{ margin: 0 }}>
                {activeTab === 'alegra'
                  ? 'Revisa la plantilla o descarga un ejemplo con el formato de exportación de Alegra.'
                  : 'Selecciona la entidad y descarga la plantilla estándar.'}
              </p>
            </div>
          </div>

          {activeTab === 'manual' ? (
            <div className="stack" style={{ gap: 8 }}>
              <label htmlFor="import-kind" className="font-semibold" style={{ fontSize: 13, color: 'var(--slate-700)' }}>
                Tipo de registros
              </label>
              <select
                id="import-kind"
                className="input"
                value={kind}
                onChange={(event) => {
                  setKind(event.target.value);
                  setPreview(null);
                }}
                style={{ fontWeight: 600, height: 42 }}
              >
                {KINDS_MANUAL.map(([value, label]) => (
                  <option key={value} value={value}>
                    {label}
                  </option>
                ))}
              </select>
              <p className="muted small" style={{ margin: '2px 0 12px' }}>
                {selectedKindMeta[2]}
              </p>
            </div>
          ) : (
            <div className="source-selected-step-summary">
              <div className="source-mini-card">
                <div className="source-mini-label">Módulo objetivo:</div>
                <div className="source-mini-value">{activeStep.title}</div>
                <small className="muted">{activeStep.subtitle}</small>
              </div>
            </div>
          )}

          <div className="import-template-box">
            <div style={{ display: 'flex', alignItems: 'center', gap: 12 }}>
              <div className="import-template-icon">
                <FileSpreadsheet size={22} color={activeTab === 'alegra' ? '#EA580C' : '#0284C7'} />
              </div>
              <div>
                <strong style={{ fontSize: 13, color: 'var(--slate-800)' }}>
                  {activeTab === 'alegra' ? 'Plantilla de ejemplo con columnas similares' : 'Plantilla de ejemplo'}
                </strong>
                <div className="muted small">
                  {activeTab === 'alegra'
                    ? 'Ejemplo con los nombres exactos de columnas de exportación de Alegra'
                    : 'Formato CSV delimitado con encabezados recomendados'}
                </div>
              </div>
            </div>
            <button
              className="btn sm"
              type="button"
              onClick={() => downloadTemplate(activeTab === 'alegra')}
              style={{ gap: 6, fontWeight: 600 }}
            >
              <Download size={14} /> Descargar plantilla ejemplo
            </button>
          </div>
        </section>

        {/* Columna Derecha: Zona de Carga de Archivo */}
        <section className="card card-pad stack import-section-card">
          <div className="import-section-header">
            <div className="import-badge-num">2</div>
            <div>
              <h3 style={{ margin: 0, fontSize: 16 }}>Sube tu archivo exportado de {activeTab === 'alegra' ? 'Alegra' : 'Excel/CSV'}</h3>
              <p className="muted small" style={{ margin: 0 }}>Acepta formatos .XLSX de Excel o .CSV delimitado (máx. 5 MB).</p>
            </div>
          </div>

          <div
            className={`import-dropzone ${isDragging ? 'dragging' : ''} ${file ? 'has-file' : ''} ${
              activeTab === 'alegra' ? 'source-dropzone' : ''
            }`}
            onDragOver={handleDragOver}
            onDragLeave={handleDragLeave}
            onDrop={handleDrop}
          >
            <input
              id="import-file"
              className="import-file-input"
              type="file"
              accept=".csv,.xlsx,.zip,text/csv,application/vnd.openxmlformats-officedocument.spreadsheetml.sheet,application/zip,application/x-zip-compressed"
              onChange={(event) => {
                setFile(event.target.files?.[0] || null);
                setPreview(null);
                setMessage('');
              }}
            />
            {file ? (
              <div className="import-file-selected">
                <div className="import-file-icon">
                  <FileText size={28} color={activeTab === 'alegra' ? '#EA580C' : '#0284C7'} />
                </div>
                <div style={{ flex: 1, minWidth: 0, textAlign: 'left' }}>
                  <div
                    style={{
                      fontWeight: 650,
                      fontSize: 14,
                      textOverflow: 'ellipsis',
                      overflow: 'hidden',
                      whiteSpace: 'nowrap',
                    }}
                  >
                    {file.name}
                  </div>
                  <div className="muted small">
                    {Math.ceil(file.size / 1024)} KB · Formato {file.name.split('.').pop()?.toUpperCase()}
                  </div>
                </div>
                <button
                  type="button"
                  className="btn ghost icon sm"
                  title="Quitar archivo"
                  onClick={(e) => {
                    e.stopPropagation();
                    e.preventDefault();
                    setFile(null);
                    setPreview(null);
                  }}
                >
                  <X size={16} />
                </button>
              </div>
            ) : (
              <div className="import-dropzone-prompt">
                <div className="import-upload-circle" style={{ color: activeTab === 'alegra' ? '#EA580C' : 'var(--brand)' }}>
                  <Upload size={22} />
                </div>
                <div style={{ fontWeight: 600, fontSize: 14, color: 'var(--slate-800)', marginTop: 8 }}>
                  Arrastra aquí el archivo exportado de Alegra o haz clic para buscar
                </div>
                <span className="muted small">Reconocimiento automático de codificación UTF-8 y Windows-1252</span>
              </div>
            )}
          </div>

          <div
            style={{
              display: 'flex',
              alignItems: 'center',
              justifyContent: 'space-between',
              gap: 10,
              marginTop: 'auto',
              paddingTop: 12,
            }}
          >
            <div className="small muted">
              {file ? 'Listo para validar' : 'Selecciona un archivo para continuar'}
            </div>
            <button
              className={`btn ${preview ? '' : 'primary'}`}
              type="button"
              disabled={!file || busy}
              onClick={validate}
              style={{
                fontWeight: 600,
                minWidth: 160,
                background: activeTab === 'alegra' && !preview ? '#EA580C' : undefined,
                borderColor: activeTab === 'alegra' && !preview ? '#C2410C' : undefined,
              }}
            >
              {busy ? (
                <>
                  <RefreshCw size={15} className="spin" /> Analizando…
                </>
              ) : (
                <>
                  Validar y Mapear <ArrowRight size={15} />
                </>
              )}
            </button>
          </div>
        </section>
      </div>

      {/* RESULTADOS DE VALIDACIÓN Y VISTA PREVIA (PASO 3) */}
      {preview && (
        <section className="card card-pad stack import-center-preview" aria-live="polite" style={{ marginTop: 24 }}>
          <div
            style={{
              display: 'flex',
              alignItems: 'center',
              justifyContent: 'space-between',
              flexWrap: 'wrap',
              gap: 16,
            }}
          >
            <div>
              <div style={{ display: 'flex', alignItems: 'center', gap: 8 }}>
                <h2 style={{ margin: 0, fontSize: 18, color: 'var(--slate-900)' }}>Pre-Flight Check: Análisis de Migración</h2>
                {activeTab === 'alegra' && (
                  <span className="badge green" style={{ gap: 4 }}>
                    <Sparkles size={12} /> Auto-Mapeo Alegra Activo
                  </span>
                )}
              </div>
              <p className="muted small" style={{ margin: '4px 0 0' }}>
                Revisión de integridad referencial, duplicados y validación de RNC/Cédula según el algoritmo DGII.
              </p>
            </div>
            <div className="row wrap" style={{ gap: 10 }}>
              <span className="badge green" style={{ padding: '6px 12px', fontSize: 13, gap: 6 }}>
                <CheckCircle2 size={15} /> {preview.valid} fila(s) conformes
              </span>
              <span
                className={preview.invalid ? 'badge red' : 'badge gray'}
                style={{ padding: '6px 12px', fontSize: 13, gap: 6 }}
              >
                {preview.invalid > 0 && <AlertTriangle size={15} />} {preview.invalid} con advertencias
              </span>
              <span
                className="badge"
                style={{
                  padding: '6px 12px',
                  fontSize: 13,
                  background: 'var(--surface-2)',
                  border: '1px solid #CBD5E1',
                  color: 'var(--slate-700)',
                }}
              >
                {preview.rows} filas en archivo
              </span>
            </div>
          </div>

          {/* Banner de confirmación */}
          <div className="import-action-banner">
            <div>
              <strong>¿Proceder con la importación?</strong>
              <div className="muted small">
                {preview.invalid > 0
                  ? `Se migrarán únicamente las ${preview.valid} filas que cumplen con los requisitos. Las ${preview.invalid} omitidas podrán descargarse en un reporte de errores.`
                  : `Se migrarán las ${preview.valid} filas directamente a tu empresa.`}
              </div>
            </div>
            <button
              className="btn primary"
              type="button"
              disabled={busy || preview.valid === 0}
              onClick={confirm}
              style={{
                padding: '10px 24px',
                fontSize: 14,
                fontWeight: 700,
                background: activeTab === 'alegra' ? '#EA580C' : undefined,
                borderColor: activeTab === 'alegra' ? '#C2410C' : undefined,
              }}
            >
              {busy ? 'Guardando registros…' : `Confirmar y migrar ${preview.valid} fila(s)`}
            </button>
          </div>

          {/* Mapeo de columnas con detección inteligente */}
          <details
            className="import-mapping"
            style={{
              border: '1px solid var(--line)',
              borderRadius: 'var(--radius-md)',
              padding: '14px 18px',
              background: 'var(--surface-2)',
            }}
          >
            <summary
              style={{
                cursor: 'pointer',
                fontWeight: 650,
                color: 'var(--slate-800)',
                display: 'flex',
                alignItems: 'center',
                gap: 8,
              }}
            >
              <SlidersHorizontal size={16} /> Columnas detectadas y mapeo de campos ({preview.columns.length})
            </summary>
            <p className="muted small" style={{ margin: '10px 0 14px' }}>
              El sistema vinculó automáticamente las columnas de Alegra a nuestro modelo de datos. Puedes modificar el destino si lo requieres:
            </p>
            <div className="grid g3" style={{ gap: 12 }}>
              {preview.columns.map((column: string) => (
                <label
                  className="stack"
                  key={column}
                  style={{
                    gap: 4,
                    background: 'var(--card)',
                    padding: '10px 12px',
                    borderRadius: 'var(--radius-sm)',
                    border: '1px solid #E2E8F0',
                  }}
                >
                  <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center' }}>
                    <span className="small font-semibold" style={{ color: 'var(--slate-700)' }}>
                      {column}
                    </span>
                    <span className="badge gray" style={{ fontSize: 10, padding: '1px 5px' }}>
                      {fieldLabel(column)}
                    </span>
                  </div>
                  <select
                    className="input"
                    aria-label={`Importar ${column} como`}
                    value={mapping[column] || column}
                    onChange={(event) => {
                      setMapping({ ...mapping, [column]: event.target.value });
                      setPreview(null);
                    }}
                    style={{ fontSize: 12, padding: '4px 8px', height: 34 }}
                  >
                    {Object.keys(FIELD_LABELS).map((field) => (
                      <option key={field} value={field}>
                        {fieldLabel(field)}
                      </option>
                    ))}
                  </select>
                </label>
              ))}
            </div>
          </details>

          {/* Filas de Muestra Previa */}
          {preview.preview?.length > 0 && (
            <div className="stack" style={{ gap: 10, marginTop: 12 }}>
              <div style={{ display: 'flex', alignItems: 'center', gap: 8 }}>
                <Layers size={16} color="var(--brand)" />
                <h3 style={{ margin: 0, fontSize: 15 }}>Vista Previa de los Datos (Primeras filas)</h3>
              </div>
              <div className="table-wrap" style={{ border: '1px solid var(--line)', borderRadius: 'var(--radius-md)' }}>
                <table className="table">
                  <thead>
                    <tr>
                      {preview.columns.map((column: string) => (
                        <th key={column} style={{ whiteSpace: 'nowrap' }}>
                          {fieldLabel(column)}
                        </th>
                      ))}
                    </tr>
                  </thead>
                  <tbody>
                    {preview.preview.slice(0, 5).map((row: any, index: number) => (
                      <tr key={index}>
                        {preview.columns.map((column: string) => (
                          <td
                            key={column}
                            className="small"
                            style={{
                              maxWidth: 200,
                              overflow: 'hidden',
                              textOverflow: 'ellipsis',
                              whiteSpace: 'nowrap',
                            }}
                          >
                            {row[column] ?? <span className="muted">—</span>}
                          </td>
                        ))}
                      </tr>
                    ))}
                  </tbody>
                </table>
              </div>
            </div>
          )}

          {/* Reporte de Errores e Inconsistencias */}
          {preview.errors.length > 0 && (
            <div className="stack" style={{ gap: 10, marginTop: 12 }}>
              <div style={{ display: 'flex', alignItems: 'center', gap: 8, color: '#DC2626' }}>
                <AlertTriangle size={16} />
                <h3 style={{ margin: 0, fontSize: 15, color: '#DC2626' }}>
                  Advertencias detectadas ({preview.errors.length})
                </h3>
              </div>
              <p className="muted small" style={{ margin: 0 }}>
                Estas filas contienen datos que no cumplen los requisitos (ej. RNC incorrecto o campos requeridos vacíos) y se omitirán para proteger la integridad contable.
              </p>
              <div
                className="table-wrap"
                style={{
                  border: '1px solid #FECACA',
                  borderRadius: 'var(--radius-md)',
                  background: '#FEF2F2',
                }}
              >
                <table className="table">
                  <thead>
                    <tr>
                      <th style={{ width: 80 }}>Fila</th>
                      <th style={{ width: 180 }}>Campo afectado</th>
                      <th>Detalle del problema</th>
                    </tr>
                  </thead>
                  <tbody>
                    {preview.errors.slice(0, 20).map((error: any, index: number) => (
                      <tr key={`${error.row}-${index}`}>
                        <td className="mono font-semibold" style={{ color: '#DC2626' }}>
                          #{error.row}
                        </td>
                        <td style={{ fontWeight: 600 }}>{fieldLabel(error.column)}</td>
                        <td className="small" style={{ color: '#991B1B' }}>
                          {error.message}
                        </td>
                      </tr>
                    ))}
                  </tbody>
                </table>
              </div>
            </div>
          )}
        </section>
      )}

      {/* HISTORIAL DE LOTES DE MIGRACIÓN & REVERSIÓN (ROLLBACK) */}
      {batches.length > 0 && (
        <section className="card card-pad stack" style={{ marginTop: 24 }}>
          <div style={{ display: 'flex', alignItems: 'center', justifyContent: 'space-between' }}>
            <div style={{ display: 'flex', alignItems: 'center', gap: 8 }}>
              <History size={18} color="var(--brand)" />
              <h3 style={{ margin: 0, fontSize: 16 }}>Historial de Lotes de Migración</h3>
            </div>
            <span className="small muted">Puedes revertir cualquier lote si cargaste un archivo equivocado.</span>
          </div>

          <div className="table-wrap">
            <table className="table">
              <thead>
                <tr>
                  <th>Lote</th>
                  <th>Tipo / Módulo</th>
                  <th>Archivo original</th>
                  <th style={{ textAlign: 'center' }}>Filas aplicadas</th>
                  <th style={{ textAlign: 'center' }}>Omitidas</th>
                  <th>Estado</th>
                  <th>Fecha de carga</th>
                  <th style={{ textAlign: 'right' }}>Acción</th>
                </tr>
              </thead>
              <tbody>
                {batches.map((b) => (
                  <tr key={b.id}>
                    <td className="mono font-semibold">#{b.id}</td>
                    <td>
                      <span className="badge gray" style={{ fontSize: 11 }}>
                        {fieldLabel(b.kind) || b.kind}
                      </span>
                    </td>
                    <td className="small">{b.filename || 'Carga directa'}</td>
                    <td style={{ textAlign: 'center', fontWeight: 600, color: '#059669' }}>
                      {num(b.rows_ok)}
                    </td>
                    <td style={{ textAlign: 'center', color: b.rows_skipped > 0 ? '#DC2626' : 'var(--muted)' }}>
                      {num(b.rows_skipped)}
                    </td>
                    <td>
                      <span
                        className={`badge ${b.status === 'applied' ? 'green' : 'gray'}`}
                        style={{ fontSize: 11 }}
                      >
                        {b.status === 'applied' ? 'Aplicado' : 'Revertido'}
                      </span>
                    </td>
                    <td className="small muted">{b.created_at?.slice(0, 16).replace('T', ' ')}</td>
                    <td style={{ textAlign: 'right' }}>
                      {b.status === 'applied' && (
                        <button
                          type="button"
                          className="btn ghost sm"
                          disabled={undoingBatchId === b.id}
                          onClick={() => undoBatch(b.id)}
                          style={{ color: '#DC2626', gap: 4, fontSize: 12 }}
                          title="Deshacer y eliminar los registros de este lote"
                        >
                          <Undo2 size={13} />
                          {undoingBatchId === b.id ? 'Revirtiendo…' : 'Deshacer'}
                        </button>
                      )}
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        </section>
      )}
    </div>
  );
}
