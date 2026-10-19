import { useState, useRef, useId } from 'react';
import { Upload, CheckCircle2, FileText, Download, Copy, AlertCircle, ArrowRight, Inbox } from 'lucide-react';
import { api } from '../lib/api';
import { EXPENSE_TYPES, fdate, money, orderedEntries, round2 } from '../lib/format';
import { ErrorBox, Modal, useFetch, useToast } from './ui';

interface EcfInboxModalProps {
  isOpen: boolean;
  onClose: () => void;
  onSuccess: () => void;
}

interface ExtractedEcf {
  rnc: string;
  name: string;
  ncf: string;
  date: string;
  subtotal: number;
  itbis: number;
  total: number;
  provider_id: number;
  contact_id: number;
}

export function EcfInboxModal({ isOpen, onClose, onSuccess }: EcfInboxModalProps) {
  const toast = useToast();
  const fileInputRef = useRef<HTMLInputElement>(null);
  const [xmlContent, setXmlContent] = useState('');
  const [extracted, setExtracted] = useState<ExtractedEcf | null>(null);
  const [loading, setLoading] = useState(false);
  const [error, setError] = useState('');

  // Approval form state
  const { data: categories } = useFetch<any[]>('/expense-categories');
  const { data: taxes } = useFetch<any[]>('/taxes');
  const { data: received } = useFetch<any[]>('/ecf/received');
  const pending = (received || []).filter((r) => r.status === 'received');
  const [expenseType, setExpenseType] = useState('02');
  const [categoryId, setCategoryId] = useState<number | ''>('');
  const [description, setDescription] = useState('');
  const [notes, setNotes] = useState('Recibida y aprobada desde la bandeja e-CF');
  const [approvalResult, setApprovalResult] = useState<{ purchase_doc_id: number; ncf: string; acknowledgement_xml: string | null } | null>(null);

  const fileInputId = useId();
  const xmlTextareaId = useId();
  const expenseTypeId = useId();
  const categoryIdId = useId();
  const descriptionId = useId();
  const notesId = useId();

  if (!isOpen) return null;

  const handleFileChange = (e: React.ChangeEvent<HTMLInputElement>) => {
    const file = e.target.files?.[0];
    if (!file) return;
    const reader = new FileReader();
    reader.onload = (ev) => {
      const text = ev.target?.result as string;
      setXmlContent(text);
      processXml(text);
    };
    reader.readAsText(file);
  };

  const processXml = async (xml: string) => {
    if (!xml.trim()) {
      setError('Por favor selecciona o pega un archivo XML válido.');
      return;
    }
    setLoading(true);
    setError('');
    try {
      const res = await api.post<ExtractedEcf>('/ecf/inbox/upload', { xml });
      setExtracted(res);
      setDescription(`Compra recibida según e-CF ${res.ncf}`);
    } catch (err: any) {
      setError(err.message || 'No se pudo procesar el comprobante electrónico.');
    } finally {
      setLoading(false);
    }
  };

  const loadReceived = async (id: number) => {
    setLoading(true);
    setError('');
    try {
      const { xml } = await api.get<{ xml: string }>(`/ecf/received/${id}/xml`);
      setXmlContent(xml);
      await processXml(xml);
    } catch (err: any) {
      setError(err.message || 'No se pudo cargar el comprobante recibido.');
      setLoading(false);
    }
  };

  const handleApprove = async () => {
    if (!extracted) return;
    setLoading(true);
    setError('');

    try {
      // Find ITBIS tax matching the itbis percentage or default 18%
      let taxId: number | null = null;
      if (extracted.itbis > 0 && taxes && taxes.length) {
        const rate = round2((extracted.itbis / extracted.subtotal) * 100);
        const matched = taxes.find((t: any) => Math.abs(t.percentage - rate) < 0.5) || taxes.find((t: any) => t.type === 'ITBIS');
        if (matched) taxId = matched.id;
      }

      const payload = {
        contact_id: extracted.contact_id,
        ncf: extracted.ncf,
        date: extracted.date,
        subtotal: extracted.subtotal,
        itbis: extracted.itbis,
        total: extracted.total,
        expense_type: expenseType,
        notes,
        items: [
          {
            category_id: categoryId ? Number(categoryId) : null,
            description: description || `e-CF ${extracted.ncf}`,
            quantity: 1,
            price: extracted.subtotal,
            tax_id: taxId,
          },
        ],
      };

      const res = await api.post<{ ok: boolean; purchase_doc_id: number; ncf: string; acknowledgement_xml: string | null }>(
        '/ecf/inbox/approve',
        payload
      );

      setApprovalResult(res);
      toast('¡Factura de proveedor aprobada y registrada exitosamente!');
      onSuccess();
    } catch (err: any) {
      setError(err.message || 'No se pudo aprobar el comprobante e-CF.');
    } finally {
      setLoading(false);
    }
  };

  const handleDownloadAcuse = () => {
    if (!approvalResult?.acknowledgement_xml) return;
    const blob = new Blob([approvalResult.acknowledgement_xml], { type: 'application/xml;charset=utf-8' });
    const url = URL.createObjectURL(blob);
    const a = document.createElement('a');
    a.href = url;
    a.download = `AcuseRecibo_${approvalResult.ncf}.xml`;
    a.click();
    URL.revokeObjectURL(url);
  };

  const handleCopyAcuse = () => {
    if (!approvalResult?.acknowledgement_xml) return;
    navigator.clipboard.writeText(approvalResult.acknowledgement_xml);
    toast('Acuse de recibo copiado al portapapeles');
  };

  const resetAll = () => {
    setXmlContent('');
    setExtracted(null);
    setApprovalResult(null);
    setError('');
    if (fileInputRef.current) fileInputRef.current.value = '';
  };

  return (
    <Modal title="Bandeja de Recepción e-CF (Facturas de Proveedor)" onClose={onClose} size="lg">
      <ErrorBox error={error} />

      {approvalResult ? (
        <div style={{ display: 'flex', flexDirection: 'column', gap: 16, padding: '12px 0' }}>
          <div className="alert success" style={{ display: 'flex', alignItems: 'center', gap: 12 }}>
            <CheckCircle2 size={24} style={{ color: '#047857', flexShrink: 0 }} />
            <div>
              <div style={{ fontWeight: 600, fontSize: 15 }}>¡Comprobante Comercial Aprobado Exitosamente!</div>
              <div style={{ fontSize: 13, marginTop: 2 }}>
                Se ha generado la Factura de Proveedor con NCF <strong className="mono">{approvalResult.ncf}</strong> e integrado a tus cuentas por pagar y reportes fiscales (606).
              </div>
            </div>
          </div>

          {approvalResult.acknowledgement_xml ? (
            <div className="card" style={{ padding: 16 }}>
              <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', marginBottom: 12 }}>
                <div style={{ fontWeight: 600, fontSize: 14 }}>Acuse de Recibo Comercial (DGII)</div>
                <div style={{ display: 'flex', gap: 8 }}>
                  <button className="btn sm" onClick={handleCopyAcuse}>
                    <Copy size={14} /> Copiar XML
                  </button>
                  <button className="btn primary sm" onClick={handleDownloadAcuse}>
                    <Download size={14} /> Descargar Acuse XML
                  </button>
                </div>
              </div>
              <pre
                style={{
                  maxHeight: 180,
                  overflowY: 'auto',
                  background: 'var(--slate-100)',
                  padding: 12,
                  borderRadius: 6,
                  fontSize: 12,
                  fontFamily: 'monospace',
                }}
              >
                {approvalResult.acknowledgement_xml}
              </pre>
            </div>
          ) : (
            <div className="alert info" style={{ fontSize: 13 }}>
              Nota: Para emitir y firmar automáticamente el Acuse de Recibo XML para la DGII, asegúrate de tener tu certificado digital (.p12) configurado en <strong>Configuración → Facturación electrónica</strong>.
            </div>
          )}

          <div style={{ display: 'flex', justifyContent: 'flex-end', gap: 8, marginTop: 8 }}>
            <button className="btn" onClick={resetAll}>
              Recibir otro e-CF
            </button>
            <button className="btn primary" onClick={onClose}>
              Finalizar y Ver Facturas
            </button>
          </div>
        </div>
      ) : !extracted ? (
        <div style={{ display: 'flex', flexDirection: 'column', gap: 16 }}>
          <p className="muted" style={{ margin: 0, fontSize: 13.5 }}>
            Carga el comprobante fiscal electrónico en formato <strong>XML</strong> emitido por tu proveedor (e-CF tipos <strong>E31, E34, E41, etc.</strong>). El sistema verificará los sellos DGII, comprobará el RNC emisor y autocompletará los totales para tu aprobación comercial.
          </p>

          {pending.length > 0 && (
            <div className="card" style={{ padding: 0, overflow: 'hidden' }}>
              <div style={{ display: 'flex', alignItems: 'center', gap: 8, padding: '10px 14px', background: 'var(--slate-50)', fontWeight: 600, fontSize: 13.5 }}>
                <Inbox size={16} /> Recibidos electrónicamente ({pending.length})
              </div>
              {pending.map((r) => (
                <div key={r.id} style={{ display: 'flex', alignItems: 'center', gap: 12, padding: '10px 14px', borderTop: '1px solid var(--line)', fontSize: 13.5 }}>
                  <div style={{ flex: 1, minWidth: 0 }}>
                    <div style={{ fontWeight: 600 }}>{r.name_emisor || `RNC ${r.rnc_emisor}`}</div>
                    <div className="muted small"><span className="mono">{r.encf}</span> · {fdate(r.date)} · RNC {r.rnc_emisor}</div>
                  </div>
                  <b>{money(r.total)}</b>
                  <button className="btn sm" disabled={loading} onClick={() => loadReceived(r.id)}>Revisar</button>
                </div>
              ))}
            </div>
          )}

          <div
            style={{
              border: '2px dashed var(--slate-300)',
              borderRadius: 8,
              padding: 28,
              textAlign: 'center',
              backgroundColor: 'var(--slate-50)',
              cursor: 'pointer',
              transition: 'border-color 0.15s ease',
            }}
            onClick={() => fileInputRef.current?.click()}
          >
            <Upload size={36} style={{ color: 'var(--brand)', margin: '0 auto 8px' }} />
            <div style={{ fontWeight: 600, fontSize: 15, color: 'var(--slate-800)' }}>
              Haz clic para seleccionar el archivo XML del comprobante
            </div>
            <div style={{ fontSize: 12, color: 'var(--slate-500)', marginTop: 4 }}>
              Archivos permitidos: .xml (Tamaño máximo 5 MB)
            </div>
            <input
              id={fileInputId}
              type="file"
              ref={fileInputRef}
              accept=".xml,text/xml,application/xml"
              onChange={handleFileChange}
              style={{ display: 'none' }}
              aria-label="Archivo XML de comprobante electrónico"
            />
          </div>

          <div style={{ textAlign: 'center', fontSize: 12, color: 'var(--slate-400)', margin: '4px 0' }}>
            — O pega el contenido XML directamente abajo —
          </div>

          <div>
            <label htmlFor={xmlTextareaId} style={{ display: 'block', fontSize: 12, fontWeight: 500, marginBottom: 4 }}>
              Contenido XML del e-CF
            </label>
            <textarea
              id={xmlTextareaId}
              className="input mono"
              rows={4}
              value={xmlContent}
              onChange={(e) => setXmlContent(e.target.value)}
              placeholder="<ECF><Encabezado><Emisor>...</ECF>"
              style={{ width: '100%', fontSize: 12 }}
            />
          </div>

          <div style={{ display: 'flex', justifyContent: 'flex-end', gap: 8, marginTop: 8 }}>
            <button className="btn" onClick={onClose} disabled={loading}>
              Cancelar
            </button>
            <button
              className="btn primary"
              onClick={() => processXml(xmlContent)}
              disabled={loading || !xmlContent.trim()}
            >
              {loading ? 'Validando comprobante…' : 'Validar e Importar XML'}
            </button>
          </div>
        </div>
      ) : (
        <div style={{ display: 'flex', flexDirection: 'column', gap: 16 }}>
          <div className="alert success" style={{ display: 'flex', alignItems: 'center', gap: 8, fontSize: 13 }}>
            <CheckCircle2 size={18} style={{ color: '#047857' }} />
            <span>Comprobante e-CF verificado y validado con éxito ante los estándares de la DGII.</span>
          </div>

          {/* Resumen del Comprobante Extraído */}
          <div className="card" style={{ padding: 16 }}>
            <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'flex-start', flexWrap: 'wrap', gap: 12 }}>
              <div>
                <span className="badge info" style={{ marginBottom: 4 }}>
                  Proveedor Validado
                </span>
                <div style={{ fontWeight: 700, fontSize: 16 }}>{extracted.name}</div>
                <div className="muted" style={{ fontSize: 13 }}>
                  RNC: <strong className="mono">{extracted.rnc}</strong>
                </div>
              </div>
              <div style={{ textAlign: 'right' }}>
                <span className="badge warning" style={{ marginBottom: 4 }}>
                  e-NCF Electrónico
                </span>
                <div className="mono" style={{ fontWeight: 700, fontSize: 16 }}>
                  {extracted.ncf}
                </div>
                <div className="muted" style={{ fontSize: 13 }}>
                  Fecha Emisión: {extracted.date}
                </div>
              </div>
            </div>

            <hr style={{ margin: '14px 0', borderColor: 'var(--slate-200)' }} />

            <div style={{ display: 'grid', gridTemplateColumns: 'repeat(auto-fit, minmax(140px, 1fr))', gap: 12 }}>
              <div style={{ background: 'var(--slate-50)', padding: 10, borderRadius: 6 }}>
                <div className="muted" style={{ fontSize: 11, textTransform: 'uppercase', fontWeight: 600 }}>
                  Monto Gravado
                </div>
                <div className="mono" style={{ fontSize: 15, fontWeight: 700 }}>
                  {money(extracted.subtotal)}
                </div>
              </div>
              <div style={{ background: 'var(--slate-50)', padding: 10, borderRadius: 6 }}>
                <div className="muted" style={{ fontSize: 11, textTransform: 'uppercase', fontWeight: 600 }}>
                  ITBIS Facturado
                </div>
                <div className="mono" style={{ fontSize: 15, fontWeight: 700, color: 'var(--brand)' }}>
                  {money(extracted.itbis)}
                </div>
              </div>
              <div style={{ background: '#F0FDF4', padding: 10, borderRadius: 6, border: '1px solid #BBF7D0' }}>
                <div style={{ fontSize: 11, textTransform: 'uppercase', fontWeight: 600, color: '#166534' }}>
                  Total a Pagar
                </div>
                <div className="mono" style={{ fontSize: 17, fontWeight: 800, color: '#15803D' }}>
                  {money(extracted.total)}
                </div>
              </div>
            </div>
          </div>

          {/* Formulario de Aprobación Comercial */}
          <div style={{ display: 'flex', flexDirection: 'column', gap: 12 }}>
            <div style={{ fontWeight: 600, fontSize: 14 }}>Datos de Clasificación y Registro de la Factura</div>

            <div style={{ display: 'grid', gridTemplateColumns: 'repeat(auto-fit, minmax(240px, 1fr))', gap: 12 }}>
              <div>
                <label htmlFor={expenseTypeId} style={{ display: 'block', fontSize: 12, fontWeight: 500, marginBottom: 4 }}>
                  Tipo de Gasto DGII (Reporte 606)
                </label>
                <select
                  id={expenseTypeId}
                  className="input"
                  value={expenseType}
                  onChange={(e) => setExpenseType(e.target.value)}
                  style={{ width: '100%' }}
                >
                  {orderedEntries(EXPENSE_TYPES).map(([k, v]) => (
                    <option key={k} value={k}>
                      {k} - {v}
                    </option>
                  ))}
                </select>
              </div>

              <div>
                <label htmlFor={categoryIdId} style={{ display: 'block', fontSize: 12, fontWeight: 500, marginBottom: 4 }}>
                  Categoría Contable de Gasto
                </label>
                <select
                  id={categoryIdId}
                  className="input"
                  value={categoryId}
                  onChange={(e) => setCategoryId(e.target.value ? Number(e.target.value) : '')}
                  style={{ width: '100%' }}
                >
                  <option value="">(Categoría por defecto según tipo de gasto)</option>
                  {(categories || []).map((c: any) => (
                    <option key={c.id} value={c.id}>
                      {c.name}
                    </option>
                  ))}
                </select>
              </div>
            </div>

            <div>
              <label htmlFor={descriptionId} style={{ display: 'block', fontSize: 12, fontWeight: 500, marginBottom: 4 }}>
                Concepto / Descripción del Detalle
              </label>
              <input
                id={descriptionId}
                className="input"
                type="text"
                value={description}
                onChange={(e) => setDescription(e.target.value)}
                style={{ width: '100%' }}
              />
            </div>

            <div>
              <label htmlFor={notesId} style={{ display: 'block', fontSize: 12, fontWeight: 500, marginBottom: 4 }}>
                Notas Internas
              </label>
              <input
                id={notesId}
                className="input"
                type="text"
                value={notes}
                onChange={(e) => setNotes(e.target.value)}
                style={{ width: '100%' }}
              />
            </div>
          </div>

          <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', marginTop: 8 }}>
            <button className="btn" onClick={resetAll} disabled={loading}>
              Cambiar XML
            </button>
            <div style={{ display: 'flex', gap: 8 }}>
              <button className="btn" onClick={onClose} disabled={loading}>
                Cancelar
              </button>
              <button className="btn primary" onClick={handleApprove} disabled={loading}>
                {loading ? 'Aprobando y creando factura…' : 'Aprobar Comercial y Crear Factura'}
              </button>
            </div>
          </div>
        </div>
      )}
    </Modal>
  );
}
