import { useState, type DragEvent } from 'react';
import {
  Upload, FileText, CheckCircle2, AlertTriangle, ArrowRight, Download, RefreshCw, FileSpreadsheet,
  Layers, SlidersHorizontal, Check, X, Info
} from 'lucide-react';
import { api, getToken } from '../lib/api';
import { PageHeader } from '../components/ui';

const kinds: [string, string, string][] = [
  ['contacts', 'Clientes y proveedores', 'Importa tu cartera de clientes o catálogo de suplidores con RNC, correo y teléfonos.'],
  ['products', 'Productos y servicios', 'Carga masiva de ítems, precios de venta, costos, referencias y tipos de inventario.'],
  ['opening_receivables', 'Saldos iniciales por cobrar', 'Facturas pendientes por cobrar para iniciar operaciones contables.'],
  ['opening_payables', 'Saldos iniciales por pagar', 'Cuentas por pagar a suplidores previas al inicio en el sistema.'],
  ['stock', 'Existencias por almacén', 'Cantidades físicas iniciales por cada almacén o sucursal.'],
  ['banks', 'Saldos de bancos', 'Saldos de apertura para cuentas bancarias y cajas chicas.'],
];

// Nombres internos de los campos, en español para el usuario.
const FIELD_LABELS: Record<string, string> = {
  name: 'Nombre', identification: 'Identificación (RNC/cédula)', id_type: 'Tipo de identificación', email: 'Correo', phone: 'Teléfono',
  address: 'Dirección', reference: 'Referencia', price: 'Precio de venta', cost: 'Costo', quantity: 'Existencia', warehouse: 'Almacén',
  date: 'Fecha', number: 'Número de documento', balance: 'Saldo', type: 'Tipo (cliente/proveedor)', item_type: 'Tipo de ítem',
};
const fieldLabel = (key: string) => FIELD_LABELS[key] || key;

export default function ImportCenter() {
  const [kind, setKind] = useState('contacts');
  const [file, setFile] = useState<File | null>(null);
  const [isDragging, setIsDragging] = useState(false);
  const [preview, setPreview] = useState<any>(null);
  const [mapping, setMapping] = useState<Record<string, string>>({});
  const [lastBatch, setLastBatch] = useState<number | null>(null);
  const [message, setMessage] = useState('');
  const [messageType, setMessageType] = useState<'info' | 'success' | 'error'>('info');
  const [busy, setBusy] = useState(false);

  const selectedKindMeta = kinds.find(([k]) => k === kind) || kinds[0];

  async function payload() {
    if (!file) throw new Error('Selecciona un archivo para continuar.');
    if (file.size > 5 * 1024 * 1024) throw new Error('El archivo supera el límite de 5 MB.');
    if (file.name.toLowerCase().endsWith('.xlsx')) {
      const bytes = new Uint8Array(await file.arrayBuffer());
      let binary = '';
      bytes.forEach((byte) => { binary += String.fromCharCode(byte); });
      return { kind, filename: file.name, mapping, xlsx: btoa(binary) };
    }
    let csv: string;
    const buffer = await file.arrayBuffer();
    try { csv = new TextDecoder('utf-8', { fatal: true }).decode(buffer); }
    catch { csv = new TextDecoder('windows-1252').decode(buffer); }
    return { kind, filename: file.name, mapping, csv };
  }

  async function validate() {
    setBusy(true);
    setMessage('');
    try {
      const result = await api.post('/import-center/preview', await payload());
      setMapping((current) => Object.keys(current).length ? current : result.mapping);
      setPreview(result);
      if (result.invalid > 0) {
        setMessage(`Se detectaron ${result.invalid} fila(s) con errores que se omitirán. Puedes revisarlas abajo.`);
        setMessageType('info');
      } else {
        setMessage(`Archivo listo: todas las ${result.valid} filas son válidas y están listas para importar.`);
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
      setMessage(`¡Lote #${result.id} importado con éxito! Se aplicaron ${result.rows_ok} fila(s) válidas.${result.rows_skipped > 0 ? ` (${result.rows_skipped} omitidas).` : ''}`);
      setMessageType('success');
      setPreview(null);
      setFile(null);
    } catch (error: any) {
      setMessage(error.message);
      setMessageType('error');
    } finally {
      setBusy(false);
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

  async function downloadTemplate() {
    try {
      const result = await api.get<{ filename: string; csv: string }>(`/import-center/templates/${kind}`);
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
    <>
      <PageHeader
        title="Centro de Importación de Datos"
        sub="Migra tu información masiva desde Excel o CSV de forma rápida, validada y segura."
      />

      {/* Stepper informativo */}
      <div className="import-wizard-stepper">
        <div className={`import-step-pill ${!preview ? 'active' : 'completed'}`}>
          <span className="step-num">{preview ? <Check size={14} /> : '1'}</span>
          <div className="step-text">
            <strong>Tipo y plantilla</strong>
            <span>Selecciona qué cargar</span>
          </div>
        </div>
        <div className="import-step-divider" />
        <div className={`import-step-pill ${file && !preview ? 'active' : preview ? 'completed' : ''}`}>
          <span className="step-num">{preview ? <Check size={14} /> : '2'}</span>
          <div className="step-text">
            <strong>Archivo</strong>
            <span>CSV o XLSX</span>
          </div>
        </div>
        <div className="import-step-divider" />
        <div className={`import-step-pill ${preview ? 'active' : ''}`}>
          <span className="step-num">3</span>
          <div className="step-text">
            <strong>Validación y mapeo</strong>
            <span>Verifica y aplica</span>
          </div>
        </div>
      </div>

      {message && (
        <div className={`alert ${messageType === 'error' ? 'error' : messageType === 'success' ? 'success' : 'info'}`} role="status" style={{ marginBottom: 20 }}>
          <div style={{ display: 'flex', alignItems: 'center', gap: 10 }}>
            {messageType === 'error' && <AlertTriangle size={18} />}
            {messageType === 'success' && <CheckCircle2 size={18} />}
            {messageType === 'info' && <Info size={18} />}
            <div>{message}</div>
          </div>
        </div>
      )}

      {lastBatch && (
        <div className="card card-pad" style={{ marginBottom: 20, background: '#FFFBEB', borderColor: '#FDE68A', display: 'flex', alignItems: 'center', justifyContent: 'space-between', flexWrap: 'wrap', gap: 12 }}>
          <div style={{ display: 'flex', alignItems: 'center', gap: 10 }}>
            <AlertTriangle size={20} color="#D97706" />
            <div>
              <strong style={{ color: '#92400E' }}>Algunas filas no pudieron importarse</strong>
              <div className="small muted">Descarga el reporte detallado para corregir los registros con inconvenientes.</div>
            </div>
          </div>
          <button className="btn sm" type="button" onClick={downloadErrors} style={{ borderColor: '#F59E0B', color: '#92400E', background: 'var(--card)' }}>
            <Download size={14} /> Descargar informe de errores CSV
          </button>
        </div>
      )}

      <div className="import-center-grid">
        {/* Paso 1: Configuración de Datos */}
        <section className="card card-pad stack import-section-card">
          <div className="import-section-header">
            <div className="import-badge-num">1</div>
            <div>
              <h3 style={{ margin: 0, fontSize: 16 }}>¿Qué datos deseas importar?</h3>
              <p className="muted small" style={{ margin: 0 }}>Elige la entidad y descarga la plantilla oficial de ejemplo.</p>
            </div>
          </div>

          <div className="stack" style={{ gap: 8 }}>
            <label htmlFor="import-kind" className="font-semibold" style={{ fontSize: 13, color: 'var(--slate-700)' }}>Tipo de registros</label>
            <select
              id="import-kind"
              className="input"
              value={kind}
              onChange={(event) => { setKind(event.target.value); setPreview(null); }}
              style={{ fontWeight: 600, height: 42 }}
            >
              {kinds.map(([value, label]) => <option key={value} value={value}>{label}</option>)}
            </select>
            <p className="muted small" style={{ margin: '2px 0 12px' }}>
              {selectedKindMeta[2]}
            </p>
          </div>

          <div className="import-template-box">
            <div style={{ display: 'flex', alignItems: 'center', gap: 12 }}>
              <div className="import-template-icon">
                <FileSpreadsheet size={22} color="#0284C7" />
              </div>
              <div>
                <strong style={{ fontSize: 13, color: 'var(--slate-800)' }}>Plantilla oficial recomendada</strong>
                <div className="muted small">Formato CSV delimitado con encabezados oficiales</div>
              </div>
            </div>
            <button className="btn sm" type="button" onClick={downloadTemplate} style={{ gap: 6, fontWeight: 600 }}>
              <Download size={14} /> Descargar plantilla
            </button>
          </div>
        </section>

        {/* Paso 2: Carga de Archivo */}
        <section className="card card-pad stack import-section-card">
          <div className="import-section-header">
            <div className="import-badge-num">2</div>
            <div>
              <h3 style={{ margin: 0, fontSize: 16 }}>Selecciona o arrastra tu archivo</h3>
              <p className="muted small" style={{ margin: 0 }}>Formatos compatibles: .CSV o .XLSX (máx. 5 MB).</p>
            </div>
          </div>

          <div
            className={`import-dropzone ${isDragging ? 'dragging' : ''} ${file ? 'has-file' : ''}`}
            onDragOver={handleDragOver}
            onDragLeave={handleDragLeave}
            onDrop={handleDrop}
          >
            <input
              id="import-file"
              className="import-file-input"
              type="file"
              accept=".csv,.xlsx,text/csv"
              onChange={(event) => {
                setFile(event.target.files?.[0] || null);
                setPreview(null);
                setMessage('');
              }}
            />
            {file ? (
              <div className="import-file-selected">
                <div className="import-file-icon">
                  <FileText size={28} color="#0284C7" />
                </div>
                <div style={{ flex: 1, minWidth: 0, textAlign: 'left' }}>
                  <div style={{ fontWeight: 650, fontSize: 14, textOverflow: 'ellipsis', overflow: 'hidden', whiteSpace: 'nowrap' }}>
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
                <div className="import-upload-circle">
                  <Upload size={22} color="var(--brand)" />
                </div>
                <div style={{ fontWeight: 600, fontSize: 14, color: 'var(--slate-800)', marginTop: 8 }}>
                  Haz clic aquí para seleccionar o arrastra el archivo
                </div>
                <span className="muted small">Soporta codificación UTF-8 y Windows-1252</span>
              </div>
            )}
          </div>

          <div style={{ display: 'flex', alignItems: 'center', justifyContent: 'flex-end', gap: 10, marginTop: 'auto', paddingTop: 12 }}>
            <button
              className={`btn ${preview ? '' : 'primary'}`}
              type="button"
              disabled={!file || busy}
              onClick={validate}
              style={{ fontWeight: 600, minWidth: 150 }}
            >
              {busy ? (
                <>
                  <RefreshCw size={15} className="spin" /> Procesando…
                </>
              ) : (
                <>
                  Validar archivo <ArrowRight size={15} />
                </>
              )}
            </button>
          </div>
        </section>
      </div>

      {/* Paso 3: Resultados de Validación y Vista Previa */}
      {preview && (
        <section className="card card-pad stack import-center-preview" aria-live="polite" style={{ marginTop: 24 }}>
          <div style={{ display: 'flex', alignItems: 'center', justifyContent: 'space-between', flexWrap: 'wrap', gap: 16 }}>
            <div>
              <h2 style={{ margin: 0, fontSize: 18, color: 'var(--slate-900)' }}>Resultado del Análisis</h2>
              <p className="muted small" style={{ margin: '4px 0 0' }}>
                Revisión automática de estructura, tipos de datos y restricciones antes de guardar.
              </p>
            </div>
            <div className="row wrap" style={{ gap: 10 }}>
              <span className="badge green" style={{ padding: '6px 12px', fontSize: 13, gap: 6 }}>
                <CheckCircle2 size={15} /> {preview.valid} fila(s) válidas
              </span>
              <span className={preview.invalid ? 'badge red' : 'badge gray'} style={{ padding: '6px 12px', fontSize: 13, gap: 6 }}>
                {preview.invalid > 0 && <AlertTriangle size={15} />} {preview.invalid} con errores
              </span>
              <span className="badge" style={{ padding: '6px 12px', fontSize: 13, background: 'var(--surface-2)', border: '1px solid #CBD5E1', color: 'var(--slate-700)' }}>
                {preview.rows} filas en total
              </span>
            </div>
          </div>

          {/* Botón de acción principal de importación */}
          <div className="import-action-banner">
            <div>
              <strong>¿Listo para importar?</strong>
              <div className="muted small">
                {preview.invalid > 0
                  ? `Se importarán únicamente las ${preview.valid} filas que cumplen con los requisitos.`
                  : `Se importarán las ${preview.valid} filas de tu archivo directamente a la base de datos.`}
              </div>
            </div>
            <button
              className="btn primary"
              type="button"
              disabled={busy || preview.valid === 0}
              onClick={confirm}
              style={{ padding: '10px 20px', fontSize: 14, fontWeight: 700 }}
            >
              {busy ? 'Importando registros…' : `Importar ${preview.valid} fila(s) válidas`}
            </button>
          </div>

          {/* Tabla de Mapeo de Columnas */}
          <details className="import-mapping" style={{ border: '1px solid var(--line)', borderRadius: 'var(--radius-md)', padding: '14px 18px', background: 'var(--surface-2)' }}>
            <summary style={{ cursor: 'pointer', fontWeight: 650, color: 'var(--slate-800)', display: 'flex', alignItems: 'center', gap: 8 }}>
              <SlidersHorizontal size={16} /> Ajustar mapeo de columnas (opcional)
            </summary>
            <p className="muted small" style={{ margin: '10px 0 14px' }}>
              El sistema reconoció las columnas automáticamente según los encabezados. Si alguna requiere un mapeo distinto, cámbiala a continuación:
            </p>
            <div className="grid g3" style={{ gap: 12 }}>
              {preview.columns.map((column: string) => (
                <label className="stack" key={column} style={{ gap: 4, background: 'var(--card)', padding: '10px 12px', borderRadius: 'var(--radius-sm)', border: '1px solid #E2E8F0' }}>
                  <span className="small font-semibold" style={{ color: 'var(--slate-700)' }}>{fieldLabel(column)}</span>
                  <select
                    className="input"
                    aria-label={`Importar ${fieldLabel(column)} como`}
                    value={mapping[column] || column}
                    onChange={(event) => {
                      setMapping({ ...mapping, [column]: event.target.value });
                      setPreview(null);
                    }}
                    style={{ fontSize: 12, padding: '4px 8px', height: 34 }}
                  >
                    {Object.keys(FIELD_LABELS).map((field) => (
                      <option key={field} value={field}>{fieldLabel(field)}</option>
                    ))}
                  </select>
                </label>
              ))}
            </div>
          </details>

          {/* Primeras filas de vista previa */}
          {preview.preview?.length > 0 && (
            <div className="stack" style={{ gap: 10, marginTop: 12 }}>
              <div style={{ display: 'flex', alignItems: 'center', gap: 8 }}>
                <Layers size={16} color="var(--brand)" />
                <h3 style={{ margin: 0, fontSize: 15 }}>Primeras filas del archivo (muestra previa)</h3>
              </div>
              <div className="table-wrap" style={{ border: '1px solid var(--line)', borderRadius: 'var(--radius-md)' }}>
                <table className="table">
                  <thead>
                    <tr>
                      {preview.columns.map((column: string) => (
                        <th key={column} style={{ whiteSpace: 'nowrap' }}>{fieldLabel(column)}</th>
                      ))}
                    </tr>
                  </thead>
                  <tbody>
                    {preview.preview.slice(0, 5).map((row: any, index: number) => (
                      <tr key={index}>
                        {preview.columns.map((column: string) => (
                          <td key={column} className="small" style={{ maxWidth: 200, overflow: 'hidden', textOverflow: 'ellipsis', whiteSpace: 'nowrap' }}>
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

          {/* Filas con errores */}
          {preview.errors.length > 0 && (
            <div className="stack" style={{ gap: 10, marginTop: 12 }}>
              <div style={{ display: 'flex', alignItems: 'center', gap: 8, color: '#DC2626' }}>
                <AlertTriangle size={16} />
                <h3 style={{ margin: 0, fontSize: 15, color: '#DC2626' }}>Filas con inconsistencias ({preview.errors.length})</h3>
              </div>
              <p className="muted small" style={{ margin: 0 }}>
                Estas filas no se importarán. Puedes corregir el archivo y volver a validarlo, o importar únicamente las filas correctas ahora.
              </p>
              <div className="table-wrap" style={{ border: '1px solid #FECACA', borderRadius: 'var(--radius-md)', background: '#FEF2F2' }}>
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
                        <td className="mono font-semibold" style={{ color: '#DC2626' }}>#{error.row}</td>
                        <td style={{ fontWeight: 600 }}>{fieldLabel(error.column)}</td>
                        <td className="small" style={{ color: '#991B1B' }}>{error.message}</td>
                      </tr>
                    ))}
                  </tbody>
                </table>
                {preview.errors.length > 20 && (
                  <div style={{ padding: '8px 12px', fontSize: 12, color: '#991B1B', textAlign: 'center', background: '#FEE2E2', borderTop: '1px solid #FECACA' }}>
                    Mostrando las primeras 20 advertencias de {preview.errors.length}. Descarga el informe si necesitas la lista completa.
                  </div>
                )}
              </div>
            </div>
          )}
        </section>
      )}
    </>
  );
}
