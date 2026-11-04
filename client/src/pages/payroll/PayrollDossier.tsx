import { useState, useEffect } from 'react';
import { FolderOpen, FileText, Plus, Trash2, Printer, CheckCircle2, Building, Mail, ShieldCheck } from 'lucide-react';
import { useFetch, useToast, Modal, Loading, Empty } from '../../components/ui';
import { api } from '../../lib/api';
import { formatRnc, fdate, money } from '../../lib/format';

export default function PayrollDossier() {
  const toast = useToast();
  const { data: employees, loading: loadingEmployees } = useFetch<any[]>('/payroll/employees');

  const [selectedEmployeeId, setSelectedEmployeeId] = useState<string>('');

  useEffect(() => {
    if (employees && employees.length > 0 && !selectedEmployeeId) {
      setSelectedEmployeeId(String(employees[0].id));
    }
  }, [employees, selectedEmployeeId]);

  // Documentos del colaborador seleccionado
  const { data: docs, loading: loadingDocs, reload: reloadDocs } = useFetch<any[]>(
    selectedEmployeeId ? `/payroll/documents?employee_id=${selectedEmployeeId}` : null
  );

  // Modal Agregar Documento
  const [showDocModal, setShowDocModal] = useState(false);
  const [docForm, setDocForm] = useState({
    title: '',
    document_type: 'cedula',
    file_name: '',
    notes: '',
  });

  // Generador de Cartas Laborales
  const [letterType, setLetterType] = useState('trabajo_general');
  const [addressedTo, setAddressedTo] = useState('A QUIEN PUEDA INTERESAR');
  const [showSalary, setShowSalary] = useState(true);
  const [previewData, setPreviewData] = useState<any>(null);
  const [loadingPreview, setLoadingPreview] = useState(false);
  const [showPrintModal, setShowPrintModal] = useState(false);

  // Cargar previsualización de carta
  const fetchLetterPreview = async () => {
    if (!selectedEmployeeId) return;
    try {
      setLoadingPreview(true);
      const res = await api.get(
        `/payroll/letters/preview?employee_id=${selectedEmployeeId}&letter_type=${letterType}&addressed_to=${encodeURIComponent(
          addressedTo
        )}&show_salary=${showSalary ? '1' : '0'}`
      );
      setPreviewData(res);
    } catch (err: any) {
      toast(err.message || 'Error al generar la previsualización de la carta.', 'error');
    } finally {
      setLoadingPreview(false);
    }
  };

  useEffect(() => {
    if (selectedEmployeeId) {
      fetchLetterPreview();
    }
  }, [selectedEmployeeId, letterType, addressedTo, showSalary]);

  const handleSaveDoc = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!docForm.title) {
      toast('El título es requerido.', 'error');
      return;
    }
    try {
      await api.post('/payroll/documents', {
        ...docForm,
        employee_id: Number(selectedEmployeeId),
      });
      toast('Documento añadido al expediente');
      setShowDocModal(false);
      setDocForm({ title: '', document_type: 'cedula', file_name: '', notes: '' });
      reloadDocs();
    } catch (err: any) {
      toast(err.message || 'Error al guardar documento.', 'error');
    }
  };

  const handleDeleteDoc = async (id: number) => {
    if (!window.confirm('¿Seguro que deseas eliminar este documento del expediente?')) return;
    try {
      await api.del(`/payroll/documents/${id}`);
      toast('Documento eliminado');
      reloadDocs();
    } catch (err: any) {
      toast(err.message || 'Error al eliminar documento.', 'error');
    }
  };

  const selectedEmployee = employees?.find((e) => String(e.id) === selectedEmployeeId);

  return (
    <div>
      {/* Selector de Colaborador */}
      <div className="card" style={{ padding: '14px 18px', marginBottom: 18 }}>
        <div style={{ display: 'flex', alignItems: 'center', gap: 14, flexWrap: 'wrap' }}>
          <span style={{ fontSize: 13, color: 'var(--text-muted)' }}>Colaborador:</span>
          <select
            className="input"
            value={selectedEmployeeId}
            onChange={(e) => setSelectedEmployeeId(e.target.value)}
            style={{ width: 300, fontWeight: 600 }}
          >
            {employees?.map((emp) => (
              <option key={emp.id} value={emp.id}>
                {emp.first_name} {emp.last_name} — {emp.job_title} ({formatRnc(emp.identification)})
              </option>
            ))}
          </select>

          {selectedEmployee && (
            <div style={{ fontSize: 12, color: 'var(--text-muted)', display: 'flex', gap: 12 }}>
              <span>Dpto: {selectedEmployee.department || 'General'}</span>
              <span>Ingreso: {selectedEmployee.hire_date}</span>
              <span>Salario: {money(selectedEmployee.salary_monthly)}</span>
            </div>
          )}
        </div>
      </div>

      <div style={{ display: 'grid', gridTemplateColumns: 'repeat(auto-fit, minmax(320px, 1fr))', gap: 18, alignItems: 'start' }}>
        {/* ========================================================= */}
        {/* PANEL IZQUIERDO: EXPEDIENTE DIGITAL */}
        {/* ========================================================= */}
        <div className="card" style={{ padding: 18 }}>
          <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', marginBottom: 14 }}>
            <div style={{ display: 'flex', alignItems: 'center', gap: 8 }}>
              <FolderOpen size={17} style={{ color: 'var(--brand)' }} />
              <h3 style={{ margin: 0, fontSize: 15, fontWeight: 600 }}>
                Expediente Digital
              </h3>
            </div>
            <button
              className="btn btn-sm btn-primary"
              onClick={() => setShowDocModal(true)}
              style={{ display: 'flex', alignItems: 'center', gap: 6 }}
            >
              <Plus size={14} /> Adjuntar
            </button>
          </div>

          {loadingDocs ? (
            <Loading text="Cargando expediente..." />
          ) : !docs || docs.length === 0 ? (
            <div style={{ padding: '24px 0', textAlign: 'center', color: 'var(--text-muted)' }}>
              <FileText size={30} style={{ margin: '0 auto 8px', opacity: 0.3 }} />
              <div style={{ fontWeight: 500, fontSize: 13 }}>Sin documentos adjuntos</div>
              <div style={{ fontSize: 12, marginTop: 2, color: 'var(--text-muted)' }}>
                Agrega copias de Cédula, Contrato o Evaluaciones.
              </div>
            </div>
          ) : (
            <div style={{ display: 'flex', flexDirection: 'column', gap: 8 }}>
              {docs.map((d: any) => (
                <div
                  key={d.id}
                  style={{
                    display: 'flex',
                    justifyContent: 'space-between',
                    alignItems: 'center',
                    padding: '10px 12px',
                    borderRadius: 6,
                    background: 'var(--bg-card-subtle)',
                    border: '1px solid var(--border)',
                  }}
                >
                  <div>
                    <div style={{ fontWeight: 600, fontSize: 13 }}>{d.title}</div>
                    <div style={{ fontSize: 11, color: 'var(--text-muted)', display: 'flex', gap: 8, marginTop: 2 }}>
                      <span className="badge gray" style={{ textTransform: 'capitalize', fontSize: 10 }}>
                        {d.document_type.replace('_', ' ')}
                      </span>
                      {d.file_name && <span>{d.file_name}</span>}
                      <span>{fdate(d.created_at)}</span>
                    </div>
                  </div>

                  <button
                    className="btn btn-sm btn-light"
                    onClick={() => handleDeleteDoc(d.id)}
                    title="Eliminar documento"
                  >
                    <Trash2 size={13} color="#ef4444" />
                  </button>
                </div>
              ))}
            </div>
          )}
        </div>

        {/* ========================================================= */}
        {/* PANEL DERECHO: GENERADOR DE CARTAS LABORALES */}
        {/* ========================================================= */}
        <div className="card" style={{ padding: 18 }}>
          <div style={{ display: 'flex', alignItems: 'center', gap: 8, marginBottom: 14 }}>
            <FileText size={17} style={{ color: 'var(--brand)' }} />
            <h3 style={{ margin: 0, fontSize: 15, fontWeight: 600 }}>
              Generador de Cartas Laborales
            </h3>
          </div>

          <div style={{ display: 'grid', gridTemplateColumns: '1fr 1fr', gap: 10, marginBottom: 12 }}>
            <div>
              <label style={{ display: 'block', fontSize: 12, color: 'var(--text-muted)', marginBottom: 4 }}>
                Tipo de Carta
              </label>
              <select
                className="input"
                value={letterType}
                onChange={(e) => setLetterType(e.target.value)}
                style={{ width: '100%', fontSize: 13 }}
              >
                <option value="trabajo_general">A Quien Pueda Interesar</option>
                <option value="consulado_visa">Para Consulado / Visa</option>
                <option value="banco_credito">Para Banco / Crédito</option>
              </select>
            </div>

            <div>
              <label style={{ display: 'block', fontSize: 12, color: 'var(--text-muted)', marginBottom: 4 }}>
                Destinatario
              </label>
              <input
                type="text"
                className="input"
                value={addressedTo}
                onChange={(e) => setAddressedTo(e.target.value)}
                placeholder="A QUIEN PUEDA INTERESAR"
                style={{ width: '100%', fontSize: 13 }}
              />
            </div>
          </div>

          <div style={{ marginBottom: 14 }}>
            <label style={{ display: 'flex', alignItems: 'center', gap: 8, fontSize: 12, cursor: 'pointer', color: 'var(--text-muted)' }}>
              <input
                type="checkbox"
                checked={showSalary}
                onChange={(e) => setShowSalary(e.target.checked)}
              />
              Hacer constar el salario mensual en letras y números
            </label>
          </div>

          {/* Previsualización del Contenido Minimalista */}
          <div
            style={{
              padding: 14,
              background: 'var(--bg-card-subtle)',
              border: '1px solid var(--border)',
              borderRadius: 6,
              fontSize: 12,
              lineHeight: 1.6,
              marginBottom: 14,
              maxHeight: 220,
              overflowY: 'auto',
              color: 'var(--text)',
            }}
          >
            <div style={{ fontWeight: 600, marginBottom: 4, textTransform: 'uppercase' }}>{addressedTo}</div>
            <div style={{ whiteSpace: 'pre-line', color: 'var(--text-muted)' }}>{previewData?.body || 'Generando texto...'}</div>
          </div>

          <div style={{ display: 'flex', justifyContent: 'flex-end', gap: 10 }}>
            <button
              className="btn btn-sm btn-primary"
              onClick={() => setShowPrintModal(true)}
              style={{ display: 'flex', alignItems: 'center', gap: 6 }}
            >
              <Printer size={14} /> Imprimir carta
            </button>
          </div>
        </div>
      </div>

      {/* MODAL: ADJUNTAR DOCUMENTO */}
      {showDocModal && (
        <Modal title="Adjuntar Documento al Expediente" onClose={() => setShowDocModal(false)}>
          <form onSubmit={handleSaveDoc}>
            <div style={{ marginBottom: 14 }}>
              <label style={{ display: 'block', fontSize: 13, fontWeight: 600, marginBottom: 4 }}>
                Título del Documento *
              </label>
              <input
                type="text"
                className="input"
                placeholder="Ej. Contrato de Trabajo Indefinido 2026"
                value={docForm.title}
                onChange={(e) => setDocForm((p) => ({ ...p, title: e.target.value }))}
                required
                style={{ width: '100%' }}
              />
            </div>

            <div style={{ display: 'grid', gridTemplateColumns: '1fr 1fr', gap: 12, marginBottom: 14 }}>
              <div>
                <label style={{ display: 'block', fontSize: 13, fontWeight: 600, marginBottom: 4 }}>
                  Tipo de Documento *
                </label>
                <select
                  className="input"
                  value={docForm.document_type}
                  onChange={(e) => setDocForm((p) => ({ ...p, document_type: e.target.value }))}
                  required
                  style={{ width: '100%' }}
                >
                  <option value="cedula">Copia de Cédula / Pasaporte</option>
                  <option value="contrato">Contrato de Trabajo</option>
                  <option value="curriculum">Currículum Vitae</option>
                  <option value="titulo">Título / Certificación</option>
                  <option value="acuerdo_confidencialidad">Acuerdo de Confidencialidad</option>
                  <option value="amonestacion">Amonestación / Registro Disciplinario</option>
                  <option value="evaluacion">Evaluación de Desempeño</option>
                  <option value="otro">Otro</option>
                </select>
              </div>

              <div>
                <label style={{ display: 'block', fontSize: 13, fontWeight: 600, marginBottom: 4 }}>
                  Nombre del Archivo (Referencia)
                </label>
                <input
                  type="text"
                  className="input"
                  placeholder="ej. contrato_firmado.pdf"
                  value={docForm.file_name}
                  onChange={(e) => setDocForm((p) => ({ ...p, file_name: e.target.value }))}
                  style={{ width: '100%' }}
                />
              </div>
            </div>

            <div style={{ marginBottom: 16 }}>
              <label style={{ display: 'block', fontSize: 13, fontWeight: 600, marginBottom: 4 }}>Notas</label>
              <textarea
                className="input"
                rows={2}
                value={docForm.notes}
                onChange={(e) => setDocForm((p) => ({ ...p, notes: e.target.value }))}
                placeholder="Detalles sobre el documento..."
                style={{ width: '100%' }}
              />
            </div>

            <div style={{ display: 'flex', justifyContent: 'flex-end', gap: 10 }}>
              <button type="button" className="btn btn-light" onClick={() => setShowDocModal(false)}>
                Cancelar
              </button>
              <button type="submit" className="btn btn-primary">
                Guardar en Expediente
              </button>
            </div>
          </form>
        </Modal>
      )}

      {/* MODAL: CARTA OFICIAL IMPRIMIBLE */}
      {showPrintModal && previewData && (
        <Modal title="Carta de trabajo" onClose={() => setShowPrintModal(false)} size="lg">
          <div style={{ padding: 24, background: '#fff', color: '#111', fontFamily: 'serif' }}>
            {/* Membrete */}
            <div style={{ borderBottom: '1px solid #111', paddingBottom: 14, marginBottom: 20, textAlign: 'center' }}>
              <h2 style={{ margin: 0, fontSize: 18, color: '#111', textTransform: 'uppercase', letterSpacing: 0.5 }}>
                {previewData.company?.name || 'DEVSDESIGN SRL'}
              </h2>
              <div style={{ fontSize: 12, color: '#555', marginTop: 4 }}>
                RNC: {formatRnc(previewData.company?.rnc) || '131-23456-7'}
                {previewData.company?.address && ` · ${previewData.company?.address}`}
                {previewData.company?.phone && ` · Tel: ${previewData.company?.phone}`}
              </div>
            </div>

            {/* Encabezado de la Carta */}
            <div style={{ marginBottom: 18 }}>
              <div style={{ fontSize: 13, fontWeight: 700, textTransform: 'uppercase' }}>
                {previewData.addressed_to}
              </div>
              <div style={{ fontSize: 12, color: '#555', fontStyle: 'italic', marginTop: 2 }}>
                Distinguida institución / A quien pueda interesar:
              </div>
            </div>

            <div style={{ textAlign: 'center', margin: '16px 0', fontSize: 14, fontWeight: 700, textDecoration: 'underline' }}>
              CONSTANCIA DE TRABAJO
            </div>

            {/* Cuerpo de la Carta */}
            <div style={{ fontSize: 13, lineHeight: 1.8, textAlign: 'justify', marginBottom: 36, whiteSpace: 'pre-line' }}>
              {previewData.body}
            </div>

            {/* Firma y Sello */}
            <div style={{ display: 'grid', gridTemplateColumns: '1fr 1fr', gap: 40, marginTop: 50, textAlign: 'center' }}>
              <div>
                <div style={{ borderTop: '1px solid #111', width: '80%', margin: '0 auto', paddingTop: 6 }}>
                  <div style={{ fontWeight: 700, fontSize: 12 }}>Dirección de Gestión Humana</div>
                  <div style={{ fontSize: 11, color: '#666' }}>{previewData.company?.name}</div>
                </div>
              </div>

              <div>
                <div style={{ border: '1px dashed #bbb', height: 60, width: 130, margin: '0 auto', display: 'flex', alignItems: 'center', justifyContent: 'center', color: '#999', fontSize: 11 }}>
                  Sello de la empresa
                </div>
              </div>
            </div>
          </div>

          <div style={{ display: 'flex', justifyContent: 'flex-end', gap: 10, marginTop: 18, paddingTop: 12, borderTop: '1px solid var(--border)' }}>
            <button className="btn btn-light" onClick={() => setShowPrintModal(false)}>
              Cerrar
            </button>
            <button
              className="btn btn-primary"
              onClick={() => window.print()}
              style={{ display: 'flex', alignItems: 'center', gap: 6 }}
            >
              <Printer size={15} /> Imprimir Carta
            </button>
          </div>
        </Modal>
      )}
    </div>
  );
}
